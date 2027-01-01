/**
 * Where each application and router of a service is served (P436).
 *
 * An application answers at the root, or where it is mounted; a router answers
 * wherever something includes it, once for each. The way up is followed from
 * the thing a route is on, and every step of it has to be known: where one is
 * not, the place is lost and says why, and nothing is drawn there.
 */
import type { Flow } from './flow.js';
import type { FunctionInfo, Making, Meaning } from './meaning.js';
import type { Modules } from './modules.js';
import type { JoinNote, Note, WrapNote } from './notes.js';
import type { ModuleRoutes } from './routes.js';
import type { Expression } from './syntax/index.js';

/** Something handed to `dependencies=[…]` on the way to a route. */
export interface InFront {
  readonly dependencies: Meaning;
  readonly scope: 'global' | 'module' | 'route';
  readonly source: string;
  readonly file: string;
  readonly line: number;
}

/** A setting an address holds the written value of. */
export interface Assumed {
  readonly setting: string;
  readonly text: string;
  readonly file: string;
  readonly line: number;
}

/** One place a thing is served at. */
export interface Place {
  /** What stands in front of every path of it, as text. */
  readonly prefix: string;
  readonly conditional: boolean;
  /** One of several it may be, at the one address: what is in front of it is not the same for each. */
  readonly maybe?: true;
  readonly assumed: readonly Assumed[];
  readonly front: readonly InFront[];
  /** The applications a request goes through, the outermost first. */
  readonly through: readonly Making[];
  /** When each step on the way was registered: the first of two at one address answers. */
  readonly order: readonly number[];
}

/** Why a place is not known: the application was moved, or one call on the way could not be read. */
export type Lost =
  | { readonly kind: 'moved'; readonly why: string; readonly hint?: string }
  | { readonly kind: 'join'; readonly file: string; readonly note: JoinNote; readonly reason: 'route-path-dynamic' | 'router-include-unread'; readonly why: string; readonly hint: string };

export interface Places {
  readonly at: readonly Place[];
  readonly lost: readonly Lost[];
}

/** One call that serves a thing under another. */
interface Join {
  readonly file: string;
  readonly note: JoinNote;
  readonly under: readonly Making[];
  /** The function it is written in, where nothing here calls that. */
  readonly uncalled: string | undefined;
}

export interface Placing {
  readonly file: string;
  readonly note: Note;
}

const NOWHERE: Places = { at: [], lost: [] };

/** Places past this many are not told apart: a router included by routers included by routers. */
const MAX_PLACES = 500;
/** The names a row holds before it says how many more there are. */
export const NAMED = 5;

const PREFIX_HINT = 'Write the prefix as a string, or as a name given one once: it is part of every address of the router, and a request to one of these is not joined.';

/** Whether a function was followed from somewhere it is called: what it did on its own is then not what it does. */
export class Covering {
  readonly #known = new Map<FunctionInfo, boolean>();

  covers(info: FunctionInfo): boolean {
    const known = this.#known.get(info);
    if (known !== undefined) return known;
    // Two functions that call each other, and nobody else either of them, are read from the one asked about first.
    this.#known.set(info, false);
    const covered = info.callers.some((roots) => !roots.includes(info) && roots.every((root) => !this.covers(root)));
    this.#known.set(info, covered);
    return covered;
  }

  isLive({ roots }: { readonly roots: readonly FunctionInfo[] }): boolean {
    return roots.every((root) => !this.covers(root));
  }
}

/** The function around a note that nothing here calls, where what the note is about was not made in it. */
export const uncalledAround = (roots: readonly FunctionInfo[], on: readonly Making[], { survey }: Modules): FunctionInfo | undefined =>
  roots.find((root) => !root.decorated && !survey.isUsed(root.fn.name) && !on.every((each) => each.roots.includes(root)));

export const UNCALLED_HINT = 'Call the function where the application is made, or remove it: nothing here says that it runs.';

const FILES = /^(fastapi|starlette)\.staticfiles\.StaticFiles$/;

const isApplication = (making: Making): boolean => making.kind === 'application';

const wrappedHint = (by: string): string =>
  `Where ${by} leaves the addresses as they are, keep what it gives under another name, served = ${by}, and serve that: the routes of the application are read then. Where it moves them, a request to one of these is not joined.`;

export class Addresses {
  readonly #joins = new Map<Making, Join[]>();
  readonly #moved = new Map<Expression, Extract<Lost, { kind: 'moved' }>>();
  readonly #places = new Map<Making, Places>();
  /** For a mount whose argument is not one known application, the ones it may be. */
  readonly handedTo = new Map<JoinNote, string>();
  /** Mounts whose application is known: what they come to is said with its routes. */
  readonly followed = new Set<JoinNote>();
  /** Joins that say nothing of what they add: a row of their own. */
  readonly unread: { readonly file: string; readonly note: JoinNote; readonly why: 'under' | 'handed' | 'package'; readonly routers: readonly Making[] }[] = [];

  constructor(
    notes: readonly Placing[],
    read: readonly ModuleRoutes[],
    private readonly modules: Modules,
    private readonly flow: Flow,
  ) {
    const names = new Map<Expression, string>();
    for (const { file, made } of read) {
      for (const { call, line, name, kind } of made) {
        if (kind !== 'application') continue;
        flow.makes(file, call);
        names.set(call, name === '' ? `the application made at ${file}:${line}` : `${name} (${file}:${line})`);
      }
    }
    for (const { file, note } of notes) if (note.kind === 'join') this.#join(file, note, names);
    for (const { file, note } of notes) if (note.kind === 'wrap') this.#wrap(file, note);
  }

  /** The applications or the routers a thing is, where it is one thing for certain. */
  known(meaning: Meaning): readonly Making[] {
    const all = this.modules.followAll(meaning);
    const [only] = all;
    return all.length === 1 && only !== undefined && 'made' in only && (only.kind === 'application' || only.kind === 'around' || only.kind === 'router') ? only.made : [];
  }

  #applicationsIn(meaning: Meaning): readonly Making[] {
    return this.modules.followAll(meaning).flatMap((found) => (found.kind === 'application' || found.kind === 'around' ? found.made : []));
  }

  #add(child: Making, join: Join): void {
    const had = this.#joins.get(child);
    if (had === undefined) this.#joins.set(child, [join]);
    else had.push(join);
  }

  #move(call: Expression, why: string, hint?: string): void {
    if (!this.#moved.has(call)) this.#moved.set(call, { kind: 'moved', why, ...(hint === undefined ? {} : { hint }) });
  }

  #join(file: string, note: JoinNote, names: ReadonlyMap<Expression, string>): void {
    const { modules, flow } = this;
    const { under, handed, within, text, at, how } = note;
    const isInclude = how === 'include_router';
    if (under !== undefined && modules.isElse(under.meaning, how)) return;
    const known = under === undefined ? [] : this.known(under.meaning);
    const [first] = handed;
    const child = first === undefined || handed.length !== 1 ? [] : this.known(first.meaning);
    const isHost = how === 'host';
    const isRead = note.open !== true && known.length > 0 && (note.said !== true || isHost);

    const uncalled = uncalledAround(note.roots, known, modules)?.label;
    if (isInclude) {
      if (child.length > 0 && child.every((each) => each.kind === 'router')) {
        if (isRead) for (const each of child) this.#add(each, { file, note, under: known, uncalled });
        else this.unread.push({ file, note, why: 'under', routers: child });
        return;
      }
      this.unread.push({ file, note, why: first !== undefined && this.#isOutside(first.meaning) ? 'package' : 'handed', routers: [] });
    } else if (isRead && child.length > 0 && child.every(isApplication)) {
      for (const each of child) if (!known.includes(each)) this.#add(each, { file, note, under: known, uncalled });
      this.followed.add(note);
      return;
    }

    // What is mounted is not one known application: every one it may be is served somewhere nobody can say.
    const mount = under === undefined || known.length > 0 ? new Set(known.map(({ call }) => call)) : undefined;
    const above = under === undefined || mount !== undefined ? { made: mount ?? new Set<Expression>(), open: false } : flow.reach(under.expression, file, within);
    const calls = new Set(known.map((each) => each.call));
    // One that is the only one it can be mounted on is not the one mounted.
    const isAbove = (made: Expression): boolean => calls.has(made) || (above.made.size === 1 && above.made.has(made));
    const maybe = new Set<Expression>(note.open === true && handed.length === 0 && flow.applications.size > 1 ? flow.applications : []);
    for (const { meaning, expression } of handed) {
      const exact = this.known(meaning).length > 0 ? this.#applicationsIn(meaning) : [];
      for (const { call } of exact) {
        if (!isAbove(call)) this.#moved.set(call, { kind: 'moved', why: 'is mounted under another application, whose address is not followed' });
      }
      if (exact.length > 0 || this.#isFiles(meaning)) continue;
      const { made, open } = flow.reach(expression, file, within);
      for (const each of made) maybe.add(each);
      for (const { call } of this.#applicationsIn(meaning)) maybe.add(call);
      // What is mounted on an application of the service, where there is one, is not that one.
      const canBeOurs = under === undefined || (flow.applications.size > 1 && (above.made.size > 0 || above.open));
      if (open && !isInclude && canBeOurs) for (const each of flow.applications) maybe.add(each);
    }
    const candidates = [...maybe].filter((each) => !isAbove(each));
    if (candidates.length === 0) return;
    for (const each of candidates) this.#move(each, `may be what ${text} at ${file}:${at.line} mounts, so the address it is served at is not known`);
    const said = candidates.slice(0, NAMED).map((each) => names.get(each) ?? 'an application');
    const more = candidates.length - said.length;
    this.handedTo.set(note, `may be ${said.join(' or ')}${more > 0 ? ` or one of ${more} more` : ''}`);
  }

  #wrap(file: string, { meanings, by, at }: WrapNote): void {
    for (const { call } of meanings.flatMap((each) => this.#applicationsIn(each))) {
      this.#move(call, `is wrapped by ${by} at ${file}:${at.line}, which may serve it at another address`, wrappedHint(by));
    }
  }

  /** Whether a thing is of another package, made there or here, with nothing of this service known to be in it. */
  isForeign(meaning: Meaning): boolean {
    return this.#isOutside(meaning);
  }

  /** Whether a thing serves files: of the framework, or of a class of this service built on that. */
  #isFiles(meaning: Meaning): boolean {
    const { modules } = this;
    return modules.followAll(meaning).every((each) => {
      if (each.kind !== 'instance') return false;
      const of = modules.follow(each.of);
      return of.kind === 'import' ? FILES.test(of.path) : of.kind === 'class' && modules.isBuiltOn(of.info, (path) => FILES.test(path));
    });
  }

  #isOutside(meaning: Meaning): boolean {
    if (this.#isFiles(meaning)) return true;
    return this.modules.followAll(meaning).every((each) => {
      if (each.kind === 'import') return this.modules.isOutside(each);
      return each.kind === 'instance' && each.typed !== true && this.#isOutside(each.of);
    });
  }

  /** Every place a thing is served at, and every one that is not known. */
  placesOf(making: Making, inside: readonly Making[] = []): Places {
    const known = this.#places.get(making);
    if (known !== undefined) return known;
    if (inside.includes(making)) return NOWHERE;
    const at: Place[] = [];
    const lost: Lost[] = [];
    const joins = this.#joins.get(making) ?? [];
    const isApp = making.kind === 'application';
    const moved = isApp ? this.#moved.get(making.call) : undefined;
    if (moved !== undefined) lost.push(moved);
    const own = this.#front(making);
    if (isApp && moved === undefined && joins.length === 0) at.push({ prefix: '', conditional: false, assumed: [], front: own, through: [making], order: [] });
    let circular = false;
    for (const join of joins) {
      if (join.under.some((each) => inside.includes(each) || each === making)) {
        circular = true;
        lost.push(this.#lost(join, 'goes round: the router is included in itself on the way', 'Include each router in one that is not itself part of it: the program does not come to an end here.'));
        continue;
      }
      if (join.uncalled !== undefined) {
        lost.push(this.#lost(join, `is in ${join.uncalled}, which nothing here calls`, UNCALLED_HINT));
        continue;
      }
      const above = this.#placesOfAll(join.under, join, [...inside, making]);
      lost.push(...above.lost);
      const under = this.#under(making, join);
      if ('why' in under) {
        // Where what it is on is nowhere, that is said, and not this too.
        if (above.at.length > 0) lost.push(under);
        continue;
      }
      for (const place of above.at) {
        if (at.length >= MAX_PLACES) break;
        at.push({
          prefix: `${place.prefix}${under.prefix}`,
          conditional: place.conditional || join.note.conditional,
          ...(place.maybe === true ? { maybe: true as const } : {}),
          assumed: [...place.assumed, ...under.assumed],
          front: isApp ? own : [...place.front, ...this.#given(join), ...own],
          through: isApp ? [...place.through, making] : place.through,
          order: [...place.order, join.note.order],
        });
      }
    }
    const places = { at, lost };
    // What was asked on the way round is not the whole answer.
    if (!circular && inside.length === 0) this.#places.set(making, places);
    return places;
  }

  /** A router and every one it is included in, however far up. */
  withAbove(making: Making): ReadonlySet<Making> {
    const all = new Set([making]);
    for (const each of all) for (const { under } of this.#joins.get(each) ?? []) for (const above of under) all.add(above);
    return all;
  }

  /** The places of a thing that is one of several made in different branches: known only where they all are, and are the same. */
  #placesOfAll(all: readonly Making[], join: Join, inside: readonly Making[]): Places {
    const [first, ...rest] = all.map((each) => this.placesOf(each, inside));
    if (first === undefined) return NOWHERE;
    if (rest.every((each) => isSame(each, first))) return eitherOf(first, rest);
    return { at: [], lost: [this.#lost(join, 'is on one of several applications, each served at an address of its own', 'Make the application in one place, and give it what differs between the branches.')] };
  }

  /** The same, for what a route is on. */
  placesOfRoute(all: readonly Making[]): Places {
    const [first, ...rest] = all.map((each) => this.placesOf(each));
    if (first === undefined) return NOWHERE;
    if (rest.every((each) => isSame(each, first))) return eitherOf(first, rest);
    const moved = [first, ...rest].flatMap(({ lost }) => lost)[0];
    return { at: [], lost: [moved ?? { kind: 'moved', why: 'is one of several applications, each served at an address of its own' }] };
  }

  /** What one join puts in front of the thing, or why that is not known. */
  #under(making: Making, join: Join): { readonly prefix: string; readonly assumed: readonly Assumed[] } | Extract<Lost, { kind: 'join' }> {
    const { note, file } = join;
    const read = this.modules.textOf(note.prefix);
    if (note.how === 'host') {
      return this.#lost(join, 'serves it on a host of its own, which is no part of an address', 'Mount it at a path to have it in the graph there too: a request is joined by its path, and nothing here says which host it asks.');
    }
    if (note.how === 'mount') {
      if (!join.under.every(isApplication)) {
        return this.#lost(join, 'mounts it on a router, and what is mounted on a router does not go where the router is included', 'Mount the application on the application itself.');
      }
      if (read === undefined) return this.#lost(join, 'mounts it at a path that is decided when the program runs', 'Write the path of the mount as a string that starts with "/".');
      if (read.text !== '' && !read.text.startsWith('/')) return this.#lost(join, 'mounts it at a path that does not start with "/", which the framework refuses', 'Start the path of the mount with "/".');
      return { prefix: read.text.replace(/\/+$/, ''), assumed: read.assumed.map((setting) => ({ setting, text: read.text, file, line: note.at.line })) };
    }
    if (read === undefined) return this.#lost(join, 'includes it under a prefix that is decided when the program runs', PREFIX_HINT);
    const own = this.modules.textOf(making.prefix);
    const { file: at, line } = making;
    if (own === undefined) return this.#lost(join, `includes a router whose own prefix, at ${at}:${line}, is decided when the program runs`, PREFIX_HINT);
    for (const { text } of [read, own]) {
      if (text !== '' && (!text.startsWith('/') || text.endsWith('/'))) {
        return this.#lost(join, `includes it under ${JSON.stringify(text)}, and the framework refuses a prefix that does not start with "/" or that ends with one`, PREFIX_HINT);
      }
    }
    return {
      prefix: `${read.text}${own.text}`,
      assumed: [...read.assumed.map((setting) => ({ setting, text: read.text, file, line: note.at.line })), ...own.assumed.map((setting) => ({ setting, text: own.text, file: at, line }))],
    };
  }

  #lost({ file, note }: Join, why: string, hint: string): Extract<Lost, { kind: 'join' }> {
    return { kind: 'join', file, note, reason: 'route-path-dynamic', why, hint };
  }

  #front({ kind, dependencies, file, line, name }: Making): readonly InFront[] {
    if (dependencies === undefined) return [];
    return [{ dependencies, scope: kind === 'application' ? 'global' : 'module', source: name === '' ? kind : name, file, line }];
  }

  #given({ file, note }: Join): readonly InFront[] {
    if (note.dependencies === undefined) return [];
    return [{ dependencies: note.dependencies, scope: 'module', source: note.text.replace('(…)', ''), file, line: note.at.line }];
  }
}

/** The same places, each with what is in front of it for every one of those it may be. */
const eitherOf = (first: Places, rest: readonly Places[]): Places =>
  rest.length === 0 ? first : { at: [first, ...rest].flatMap(({ at }) => at.map((each) => ({ ...each, maybe: true as const }))).slice(0, MAX_PLACES), lost: [] };

const isSame = (a: Places, b: Places): boolean => {
  const told = ({ at }: Places): string => [...new Set(at.map(({ prefix }) => prefix))].sort().join('\n');
  return a.lost.length === 0 && b.lost.length === 0 && told(a) === told(b);
};

/** Which of two places was registered first. */
export const inOrder = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const [one, other] = [a[i] ?? -1, b[i] ?? -1];
    if (one !== other) return one - other;
  }
  return 0;
};
