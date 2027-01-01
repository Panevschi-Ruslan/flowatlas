/**
 * What stands in front of a route (P436): the middleware of its application,
 * and the dependencies that can refuse a request.
 *
 * Every dependency is called, and only one that can refuse is a guard: a route
 * with a database session in front of it is not a protected one. A guard is
 * `static` where it is recognised as a check that turns away a caller without a
 * credential; what may refuse and may not is drawn as a guess, or leaves the
 * front of the route unread.
 */
import { ACCESS_META, makeSymbolId, reasonSaid, unreadSaid, type AccessGuard, type AccessReason, type AccessUnread, type RouteAccess } from '@flowatlas/core';
import type { InFront, Place } from './addresses.js';
import type { Calls, CallWriting } from './calls.js';
import { amongOf, type Decoration, type Dependency, type FunctionInfo, type Making, type Meaning } from './meaning.js';
import type { MiddlewareNote } from './notes.js';
import type { Refusals } from './refusals.js';

interface Gate {
  readonly to: string;
  readonly name: string;
  readonly confidence: 'static' | 'heuristic';
  /** Why it is a guess, where it is one. */
  readonly unsure: readonly AccessReason[];
  readonly file: string;
  readonly line: number;
  readonly scope: InFront['scope'];
  readonly layer: 'guard' | 'middleware';
  readonly source: string;
  /** How it was put there, in words. */
  readonly via: string;
  readonly ensure: () => void;
}

/** One thing in front of a route: a gate, or what was not read and why. */
type Seen = Gate | AccessUnread;

const isUnread = (seen: Seen): seen is AccessUnread => 'why' in seen;

/** The same gate, as one that may not be there. */
const doubted = (gate: Gate, ...reasons: readonly AccessReason[]): Gate => ({
  ...gate,
  confidence: 'heuristic',
  unsure: [...new Map([...gate.unsure, ...reasons].map((each) => [reasonSaid(each), each])).values()],
});

const onceEach = (unread: readonly AccessUnread[]): readonly AccessUnread[] => [...new Map(unread.map((each) => [unreadSaid(each), each])).values()];

export interface FrontOfRoute {
  /** Whether all of it was read, and nothing in it is a guess. */
  readonly whole: boolean;
  readonly gates: readonly Gate[];
  readonly unread: readonly AccessUnread[];
  /** Middleware that is there by a condition. */
  readonly maybe: readonly { readonly file: string; readonly note: MiddlewareNote }[];
}

/** A dependency a condition chooses: what it is one of. */
export interface Choice {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly among: readonly string[];
}

/** The methods of a class that is a middleware, by which it is handed a request. */
const DISPATCHING = ['dispatch', '__call__'] as const;

const MAY_PASS = 'a 401 or a 403 may come out of it, and a way past that was seen or could not be ruled out';
const NOT_ALL_READ = 'no 401 or 403 was seen in it, and not all of what it runs was read';

export class Front {
  /** Every dependency chosen by a condition, by where it is written. */
  readonly choices = new Map<string, Choice>();
  /** Middleware that a condition installs, by where that is written, and the ways in it may be in front of. */
  readonly conditional = new Map<string, { readonly file: string; readonly note: MiddlewareNote; readonly ways: Set<string> }>();

  constructor(
    private readonly middleware: readonly { readonly file: string; readonly note: MiddlewareNote }[],
    private readonly calls: Calls,
    private readonly refusals: Refusals,
    private readonly options: CallWriting,
  ) {}

  of(place: Place, own: readonly InFront[], handler: Meaning, below = -1): FrontOfRoute {
    const gates: Gate[] = [];
    const unread: AccessUnread[] = [];
    const add = (found: readonly Seen[]): void => {
      for (const each of found) {
        if (isUnread(each)) unread.push(each);
        else gates.push(each);
      }
    };
    // A mounted application is behind the middleware of the one it is mounted on, and the last one added runs first.
    const installed = place.through.flatMap((making) => this.#installed(making));
    for (const each of installed) add([this.#gateOf(each.file, each.note)]);
    const { info } = handler.kind === 'function' ? handler : { info: undefined };
    for (const front of [...place.front, ...own]) add(this.#listed(front, info));
    if (info !== undefined) {
      this.calls.dependencies(info);
      for (const each of info.depends) add(this.#guards(each, 'route', each.security ? 'Security' : 'Depends', false));
      // What stands above the decorator of the route is around the function, and not around what was registered.
      for (const each of info.decorations) if (each.place > below) add(this.#wrapping(each, info));
    }
    if (!gates.some(({ layer }) => layer === 'guard') && this.refusals.answersUnseen) {
      unread.push({ what: 'the exception handlers and the validators of models', why: 'one of them may answer with a 401 or a 403 that no call in front of the route shows' });
    }
    const whole = unread.length === 0 && gates.every(({ confidence }) => confidence === 'static');
    return { whole, gates, unread: onceEach(unread), maybe: installed.filter(({ note }) => note.conditional) };
  }

  /**
   * The front of one route as it is when it runs, given each it may have: a
   * router included with a guard in one branch and without it in the other has
   * a guard nobody can be sure of.
   */
  together(fronts: readonly FrontOfRoute[]): FrontOfRoute {
    const [first] = fronts;
    if (first === undefined || fronts.length === 1) return first ?? { whole: false, gates: [], unread: [], maybe: [] };
    const keyOf = ({ to, layer }: Gate): string => `${layer} ${to}`;
    const gates = new Map<string, Gate>();
    for (const each of fronts.flatMap((front) => front.gates)) {
      const key = keyOf(each);
      if (gates.has(key)) continue;
      const same = fronts.map((front) => front.gates.filter((other) => keyOf(other) === key));
      const isSure = same.every((found) => found.some(({ confidence }) => confidence === 'static'));
      const missing = same.some((found) => found.length === 0) ? [{ why: 'the route is registered in more than one way, and not every one has it in front', file: each.file, line: each.line }] : [];
      gates.set(key, isSure ? each : doubted(each, ...same.flat().flatMap(({ unsure }) => unsure), ...missing));
    }
    const all = [...gates.values()];
    return {
      whole: fronts.every((each) => each.whole) && all.every(({ confidence }) => confidence === 'static'),
      gates: all,
      unread: onceEach(fronts.flatMap(({ unread }) => unread)),
      maybe: fronts.flatMap(({ maybe }) => maybe),
    };
  }

  /** The same as the answer a reader of the graph asks for (P76, P437): each check, how sure it is and why, and what was not read. */
  #accessOf({ gates, unread }: FrontOfRoute): RouteAccess | undefined {
    if (gates.length === 0 && unread.length === 0) return undefined;
    const guards = new Map<string, AccessGuard>();
    for (const { to, name, layer, scope, via, file, line, confidence, unsure } of gates) {
      const had = guards.get(`${layer} ${to}`);
      // One put there twice is as sure as the surer of the two.
      if (had !== undefined && (had.confidence === undefined || confidence === 'heuristic')) continue;
      const doubts = confidence === 'static' ? {} : { confidence, ...(unsure.length === 0 ? {} : { unsure: [...unsure] }) };
      guards.set(`${layer} ${to}`, { id: to, name, layer, where: scope, via, file, line, ...doubts });
    }
    return { guards: [...guards.values()], ...(unread.length === 0 ? {} : { unread: [...unread] }) };
  }

  draw(entry: string, front: FrontOfRoute): void {
    const { gates, maybe } = front;
    const access = this.#accessOf(front);
    const node = access === undefined ? undefined : this.options.builder.getNode(entry);
    if (node !== undefined) node.meta = { ...node.meta, [ACCESS_META]: access };
    for (const { file, note } of maybe) {
      // A function that makes the application may be run for several of them.
      const at = `${file}:${note.at.line} ${note.source} ${note.text}`;
      const had = this.conditional.get(at) ?? { file, note, ways: new Set<string>() };
      this.conditional.set(at, had);
      had.ways.add(entry);
    }
    gates.forEach(({ to, confidence, file, line, scope, layer, source, ensure }, order) => {
      ensure();
      // `static`: recognised as a check that turns away a caller without a credential, and no proof that nobody passes.
      this.options.builder.addEdge({ from: entry, to, type: 'guarded_by', confidence, file, line, meta: { order, scope, layer, source } });
    });
  }

  #installed(making: Making): readonly { readonly file: string; readonly note: MiddlewareNote }[] {
    return this.middleware.filter(({ note: { on } }) => 'made' in on && on.made.includes(making)).reverse();
  }

  #gateOf(file: string, { what, source, text, at, conditional }: MiddlewareNote): Seen {
    const { line } = at;
    const shared = {
      confidence: conditional ? 'heuristic' : 'static',
      unsure: conditional ? [{ why: 'it is installed by a condition', file, line }] : [],
      file,
      line,
      scope: 'global',
      layer: 'middleware',
      source,
      via: source,
    } as const;
    const { modules } = this.options;
    const found = modules.follow(what);
    if (found.kind === 'function') return { ...shared, ...this.#inside(found.info) };
    if (found.kind === 'class') {
      for (const name of DISPATCHING) {
        const method = modules.memberOf(found.info, name);
        if (method?.kind === 'function') return { ...shared, ...this.#inside(method.info) };
      }
    }
    if (found.kind !== 'import' || !modules.isOutside(found)) return { what: text === '' ? source : text, why: 'what this middleware runs was not read', file, line };
    return { ...shared, ...this.#outside(file, text, line, 'middleware') };
  }

  #inside(info: FunctionInfo): Pick<Gate, 'to' | 'name' | 'ensure'> {
    return { to: info.id, name: info.label, ensure: () => void this.calls.ensure(info) };
  }

  /** A thing of another package, by what it is called where it is used. */
  #outside(file: string, text: string, line: number, type: 'middleware' | 'guard'): Pick<Gate, 'to' | 'name' | 'ensure'> {
    const { service, builder } = this.options;
    const id = makeSymbolId(service, file, text);
    return { to: id, name: text, ensure: () => void builder.addNode({ id, type, label: text, repo: service, file, line, kind: 'external' }) };
  }

  /** The guard a decorator of a handler is. */
  #wrapping(decoration: Decoration, { file, label }: FunctionInfo): readonly Seen[] {
    const verdict = this.refusals.ofDecorator(decoration);
    const { what, text, line } = decoration;
    if (verdict === 'no') return [];
    if (verdict === 'maybe') return [{ what: `@${text}`, why: NOT_ALL_READ, file, line }];
    const found = this.options.modules.called(what);
    const at = found.kind === 'function' ? { file: found.info.file, line: found.info.fn.line } : { file, line };
    const shared = {
      file,
      line,
      scope: 'route',
      layer: 'guard',
      source: `@${text}`,
      via: `@${text} on ${label}`,
      confidence: verdict === 'sure' ? 'static' : 'heuristic',
      unsure: verdict === 'sure' ? [] : [{ why: MAY_PASS, ...at }],
    } as const;
    if (found.kind === 'function') return [{ ...shared, ...this.#inside(found.info) }];
    return [{ ...shared, ...this.#outside(file, text, line, 'guard') }];
  }

  /** What is in one `dependencies=[…]`. */
  #listed({ dependencies, scope, source, file, line }: InFront, info: FunctionInfo | undefined): readonly Seen[] {
    const { modules } = this.options;
    const list = modules.follow(dependencies);
    const notRead = (why: string): AccessUnread => ({ what: `the dependencies of ${source}`, why, file, line });
    const guards = (items: readonly Meaning[]): readonly Seen[] =>
      items.flatMap((item): readonly Seen[] => {
        const found = modules.follow(item);
        if (found.kind !== 'depends') return [notRead('one of them was not read as a Depends or a Security')];
        if (info !== undefined) this.calls.depend(info, found.dependency);
        return this.#guards(found.dependency, scope, source, true);
      });
    const lists = amongOf(list).map((each) => modules.follow(each));
    if (lists.length > 1) {
      const said = lists.map((each) => {
        if (each.kind !== 'sequence') return 'something not read';
        return each.items.length === 0 ? 'none' : each.items.map((item) => this.#named(modules.follow(item))).join(' and ');
      });
      this.#choose({ file, line, text: 'dependencies' }, said);
      const chosen = { why: `the list it is in is chosen by a condition or given more than once: ${[...new Set(said)].join(' or ')}`, file, line };
      return lists.flatMap((each) => (each.kind === 'sequence' ? this.#guess(guards(each.items), chosen) : [notRead('one of the lists a condition chooses among was not read')]));
    }
    if (list.kind !== 'sequence') return [notRead('the list was not read')];
    return [...guards(list.items), ...(list.whole ? [] : [notRead('part of the list was not read')])];
  }

  /** The same guards, each of which may not be there. */
  #guess(guards: readonly Seen[], why: AccessReason): readonly Seen[] {
    return guards.map((each) => (isUnread(each) ? each : doubted(each, why)));
  }

  #named(meaning: Meaning): string {
    if (meaning.kind === 'depends') return meaning.dependency.text;
    if (meaning.kind === 'function') return meaning.info.label;
    if (meaning.kind === 'class') return meaning.info.name;
    if (meaning.kind === 'import') return meaning.path;
    if (meaning.kind !== 'instance') return meaning.kind === 'other' ? 'nothing' : 'something not read';
    const name = meaning.site?.name ?? '';
    return name === '' ? this.#named(this.options.modules.follow(meaning.of)) : name;
  }

  #choose({ file, line, text }: Omit<Choice, 'among'>, among: readonly string[]): void {
    const key = `${file}:${line} ${text}`;
    if (!this.choices.has(key)) this.choices.set(key, { file, line, text, among: [...new Set(among)] });
  }

  /** The guards a dependency is: none where it was read and refuses nobody, `unread` where nobody can say. */
  #guards(dependency: Dependency, scope: InFront['scope'], source: string, listed: boolean): readonly Seen[] {
    const { on, file, line, text } = dependency;
    if (on === undefined) return [{ what: text === '' ? `${source}()` : text, why: 'what it depends on was not read', file, line }];
    const among = amongOf(this.options.modules.follow(on)).map((each) => this.options.modules.follow(each));
    if (among.length < 2) return this.#guard({ ...dependency, on }, scope, source, listed);
    const names = among.map((each) => this.#named(each));
    this.#choose({ file, line, text }, names);
    const chosen = { why: `it is chosen by a condition or given more than once: ${[...new Set(names)].join(' or ')}`, file, line };
    return this.#guess(among.flatMap((each) => (each.kind === 'other' ? [] : this.#guard({ ...dependency, on: each }, scope, source, listed))), chosen);
  }

  /** Why nobody can say that a dependency turns away every caller without a credential. */
  #doubtsOf(on: Meaning, verdict: 'likely' | 'maybe', at: { readonly file: string; readonly line: number }): readonly AccessReason[] {
    const replaced = this.refusals.mayBeReplaced(on) ? [{ why: 'app.dependency_overrides may put another in its place, or in the place of what it runs' }] : [];
    if (this.refusals.schemeOf(on) === 'unread') return [{ why: 'whether it refuses by itself (auto_error) was not read', ...at }, ...replaced];
    return [{ why: verdict === 'likely' ? MAY_PASS : NOT_ALL_READ, ...at }, ...replaced];
  }

  #guard({ on, security, text, file, line }: Dependency & { readonly on: Meaning }, scope: InFront['scope'], source: string, listed: boolean): readonly Seen[] {
    const verdict = this.refusals.of(on);
    if (verdict === 'no') return [];
    const target = this.calls.targetOf(on);
    const at = target.kind === 'function' ? { file: target.info.file, line: target.info.fn.line } : { file, line };
    // Named for what it does and not for what it gives: what is only listed is there to refuse, or to be counted.
    // `Depends()` alone depends on the class its parameter is annotated with.
    const what = text === '' ? this.#named(on) : text;
    if (verdict === 'maybe' && this.refusals.isOther(on)) return [{ what, why: 'what it raises itself is no 401 or 403, and not all of what it runs was read', ...at }];
    if (verdict === 'maybe' && !listed && !security) return [{ what, why: NOT_ALL_READ, ...at }];
    const { modules, service, builder } = this.options;
    const shared = {
      file,
      line,
      scope,
      layer: 'guard',
      source,
      via: listed ? `the dependencies of ${source}` : source,
      confidence: verdict === 'sure' ? 'static' : 'heuristic',
      unsure: verdict === 'sure' ? [] : this.#doubtsOf(on, verdict, at),
    } as const;
    const found = modules.follow(on);
    if (found.kind === 'instance' && this.refusals.schemeOf(on) !== undefined) {
      const { site } = found;
      const named = site !== undefined && site.name !== '';
      const [at, name, from] = named ? [site.file, site.name, site.line] : [file, text, line];
      const id = makeSymbolId(service, at, name);
      return [{ ...shared, to: id, name, ensure: () => void builder.addNode({ id, type: 'guard', label: name, repo: service, file: at, line: from }) }];
    }
    if (target.kind === 'function') return [{ ...shared, ...this.#inside(target.info) }];
    return target.kind === 'outside' ? [{ ...shared, ...this.#outside(file, text, line, 'guard') }] : [{ what, why: 'what it runs was not read', file, line }];
  }
}
