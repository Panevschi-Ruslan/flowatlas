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
import { makeSymbolId } from '@flowatlas/core';
import type { InFront, Place } from './addresses.js';
import type { Calls, CallWriting } from './calls.js';
import { amongOf, type Decoration, type Dependency, type FunctionInfo, type Making, type Meaning } from './meaning.js';
import type { MiddlewareNote } from './notes.js';
import type { Refusals } from './refusals.js';

interface Gate {
  readonly to: string;
  readonly confidence: 'static' | 'heuristic';
  readonly file: string;
  readonly line: number;
  readonly scope: InFront['scope'];
  readonly layer: 'guard' | 'middleware';
  readonly source: string;
  readonly ensure: () => void;
}

export interface FrontOfRoute {
  /** Whether all of it was read, and nothing in it is a guess. */
  readonly whole: boolean;
  readonly gates: readonly Gate[];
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
    let whole = true;
    const add = (found: readonly (Gate | 'unread')[]): void => {
      for (const each of found) {
        if (each === 'unread' || each.confidence === 'heuristic') whole = false;
        if (each !== 'unread') gates.push(each);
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
    if (!gates.some(({ layer }) => layer === 'guard') && this.refusals.answersUnseen) whole = false;
    return { whole, gates, maybe: installed.filter(({ note }) => note.conditional) };
  }

  /**
   * The front of one route as it is when it runs, given each it may have: a
   * router included with a guard in one branch and without it in the other has
   * a guard nobody can be sure of.
   */
  together(fronts: readonly FrontOfRoute[]): FrontOfRoute {
    const [first] = fronts;
    if (first === undefined || fronts.length === 1) return first ?? { whole: false, gates: [], maybe: [] };
    const keyOf = ({ to, layer }: Gate): string => `${layer} ${to}`;
    const gates = new Map<string, Gate>();
    for (const each of fronts.flatMap((front) => front.gates)) {
      const key = keyOf(each);
      if (gates.has(key)) continue;
      const isSure = fronts.every((front) => front.gates.some((other) => keyOf(other) === key && other.confidence === 'static'));
      gates.set(key, isSure ? each : { ...each, confidence: 'heuristic' });
    }
    const all = [...gates.values()];
    return { whole: fronts.every((each) => each.whole) && all.every(({ confidence }) => confidence === 'static'), gates: all, maybe: fronts.flatMap(({ maybe }) => maybe) };
  }

  draw(entry: string, { gates, maybe }: FrontOfRoute): void {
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

  #gateOf(file: string, { what, source, text, at, conditional }: MiddlewareNote): Gate | 'unread' {
    const shared = { confidence: conditional ? 'heuristic' : 'static', file, line: at.line, scope: 'global', layer: 'middleware', source } as const;
    const { modules } = this.options;
    const found = modules.follow(what);
    if (found.kind === 'function') return { ...shared, to: found.info.id, ensure: () => void this.calls.ensure(found.info) };
    if (found.kind === 'class') {
      for (const name of DISPATCHING) {
        const method = modules.memberOf(found.info, name);
        if (method?.kind === 'function') return { ...shared, to: method.info.id, ensure: () => void this.calls.ensure(method.info) };
      }
      return 'unread';
    }
    if (found.kind !== 'import' || !modules.isOutside(found)) return 'unread';
    return { ...shared, ...this.#outside(file, text, at.line, 'middleware') };
  }

  /** A thing of another package, by what it is called where it is used. */
  #outside(file: string, text: string, line: number, type: 'middleware' | 'guard'): Pick<Gate, 'to' | 'ensure'> {
    const { service, builder } = this.options;
    const id = makeSymbolId(service, file, text);
    return { to: id, ensure: () => void builder.addNode({ id, type, label: text, repo: service, file, line, kind: 'external' }) };
  }

  /** The guard a decorator of a handler is. */
  #wrapping(decoration: Decoration, { file }: FunctionInfo): readonly (Gate | 'unread')[] {
    const verdict = this.refusals.ofDecorator(decoration);
    if (verdict === 'no') return [];
    if (verdict === 'maybe') return ['unread'];
    const { what, text, line } = decoration;
    const shared = { file, line, scope: 'route', layer: 'guard', source: `@${text}`, confidence: verdict === 'sure' ? 'static' : 'heuristic' } as const;
    const found = this.options.modules.called(what);
    if (found.kind === 'function') return [{ ...shared, to: found.info.id, ensure: () => void this.calls.ensure(found.info) }];
    return [{ ...shared, ...this.#outside(file, text, line, 'guard') }];
  }

  /** What is in one `dependencies=[…]`. */
  #listed({ dependencies, scope, source, file, line }: InFront, info: FunctionInfo | undefined): readonly (Gate | 'unread')[] {
    const { modules } = this.options;
    const list = modules.follow(dependencies);
    const guards = (items: readonly Meaning[]): readonly (Gate | 'unread')[] =>
      items.flatMap((item) => {
        const found = modules.follow(item);
        if (found.kind !== 'depends') return ['unread' as const];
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
      return lists.flatMap((each) => (each.kind === 'sequence' ? this.#guess(guards(each.items)) : ['unread' as const]));
    }
    if (list.kind !== 'sequence') return ['unread'];
    return [...guards(list.items), ...(list.whole ? [] : ['unread' as const])];
  }

  /** The same guards, each of which may not be there. */
  #guess(guards: readonly (Gate | 'unread')[]): readonly (Gate | 'unread')[] {
    return guards.map((each) => (each === 'unread' ? each : { ...each, confidence: 'heuristic' }));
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
  #guards(dependency: Dependency, scope: InFront['scope'], source: string, listed: boolean): readonly (Gate | 'unread')[] {
    const { on, file, line, text } = dependency;
    if (on === undefined) return ['unread'];
    const among = amongOf(this.options.modules.follow(on)).map((each) => this.options.modules.follow(each));
    if (among.length < 2) return this.#guard({ ...dependency, on }, scope, source, listed);
    this.#choose({ file, line, text }, among.map((each) => this.#named(each)));
    return this.#guess(among.flatMap((each) => (each.kind === 'other' ? [] : this.#guard({ ...dependency, on: each }, scope, source, listed))));
  }

  #guard({ on, security, text, file, line }: Dependency & { readonly on: Meaning }, scope: InFront['scope'], source: string, listed: boolean): readonly (Gate | 'unread')[] {
    const verdict = this.refusals.of(on);
    if (verdict === 'no') return [];
    const target = this.calls.targetOf(on);
    // Named for what it does and not for what it gives: what is only listed is there to refuse, or to be counted.
    if (verdict === 'maybe' && ((!listed && !security) || this.refusals.isOther(on))) return ['unread'];
    const { modules, service, builder } = this.options;
    const shared = { file, line, scope, layer: 'guard', source, confidence: verdict === 'sure' ? 'static' : 'heuristic' } as const;
    const found = modules.follow(on);
    if (found.kind === 'instance' && this.refusals.schemeOf(on) !== undefined) {
      const { site } = found;
      const named = site !== undefined && site.name !== '';
      const [at, name, from] = named ? [site.file, site.name, site.line] : [file, text, line];
      const id = makeSymbolId(service, at, name);
      return [{ ...shared, to: id, ensure: () => void builder.addNode({ id, type: 'guard', label: name, repo: service, file: at, line: from }) }];
    }
    if (target.kind === 'function') return [{ ...shared, to: target.info.id, ensure: () => void this.calls.ensure(target.info) }];
    return target.kind === 'outside' ? [{ ...shared, ...this.#outside(file, text, line, 'guard') }] : ['unread'];
  }
}
