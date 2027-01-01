/**
 * The crossings that run and are not in what ships, the gaps that are new with
 * it, and which of the second may be the place of the first (R241).
 *
 * A publish that was taken out and a publish that is no longer read look the
 * same from the crossing: it is not there. What tells them apart is a gap that
 * is new at the same place. Which reason the gap has says nothing: a bus cast
 * to `any` is a call that lands nowhere, a gap inside a service by its name.
 *
 * Both sides are matched by one relation, of a method that runs to one that
 * ships: the same one, the same one in another file, or the same one under
 * another name. It pairs the crossings first and then the gaps, each once, so
 * that a rename makes neither a crossing gone nor an old gap new. Least sure of
 * all, a method may have handed its crossing over to one it calls, or given it
 * back to those that called it.
 */
import { causePartsOf, isMessageTypeNode, wasMissed, type GraphEdge, type GraphNode, type Unresolved } from '@flowatlas/core';
import type { LostJoin, PerhapsJoin, SettledJoin } from '@flowatlas/linker';
import type { Crossing, OpenOptions } from './check-open.js';

export interface SideGraph {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  unresolved?: readonly Unresolved[];
}

interface Sides {
  deployed: SideGraph;
  candidate: SideGraph;
}

/* ── methods ── */

/** A method or a function where it is; an empty name for the code of a file outside any. */
interface Method {
  service: string;
  file: string;
  name: string;
}

/** An id without its line: code that only moved is the same. */
const lineless = (id: string): string => id.replace(/:\d+(?::\d+)?(?:@\d+)?$/, '');

/** `consumer:orders#src/a.ts:Orders.place` in its three parts. A route, or anything of no file, is its own name. */
const methodOf = (id: string): Method => {
  const [, service, file, name] = /^(?:[a-z_]+:)?([^:#]+)#([^:]+)(?::(.*))?$/.exec(lineless(id)) ?? [];
  return service === undefined || file === undefined ? { service: id.split(':')[1] ?? '', file: '', name: id } : { service, file, name: name ?? '' };
};

/** The other end of what has none, such as a gap. */
const NOWHERE: Method = { service: '', file: '', name: '' };

const memberOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1);
const classOf = (name: string): string => name.slice(0, Math.max(0, name.lastIndexOf('.')));

/** Where each method of one side is: by its node, by a crossing it is an end of, or by a gap that is in it. */
class Methods {
  readonly #files = new Map<string, Set<string>>();

  add({ service, file, name }: Method): void {
    for (const key of [`${service}|${name}`, `${service}|`]) {
      const files = this.#files.get(key);
      if (files === undefined) this.#files.set(key, new Set([file]));
      else files.add(file);
    }
  }

  filesOf({ service, name }: Pick<Method, 'service' | 'name'>): ReadonlySet<string> {
    return this.#files.get(`${service}|${name}`) ?? new Set();
  }

  has(method: Method): boolean {
    return this.filesOf(method).has(method.file);
  }

  hasFile({ service, file }: Pick<Method, 'service' | 'file'>): boolean {
    return this.has({ service, file, name: '' });
  }
}

/** How a method that runs may be one that ships; the lower, the surer. */
const SAME = 0;
const MOVED = 1;
const RENAMED = 2;

class Relation {
  constructor(
    readonly were: Methods,
    readonly are: Methods,
  ) {}

  /** Not there any more, and not in a file that did not have it either: then it moved. */
  isGone(was: Method): boolean {
    return !this.are.has(was) && [...this.are.filesOf(was)].every((file) => this.were.has({ ...was, file }));
  }

  isFresh(now: Method): boolean {
    return !this.were.has(now) && [...this.were.filesOf(now)].every((file) => this.are.has({ ...now, file }));
  }

  of(was: Method, now: Method): number | undefined {
    if (was.service !== now.service) return undefined;
    if (was.name === now.name) {
      if (was.file === now.file) return SAME;
      return this.are.has(was) ? undefined : MOVED;
    }
    return was.name !== '' && now.name !== '' && this.isGone(was) && this.isFresh(now) ? RENAMED : undefined;
  }
}

/** Of several names one may have now, the one that kept its class or its own part. */
const isAlike = (was: Method, now: Method): boolean =>
  was.name === now.name || memberOf(was.name) === memberOf(now.name) || (classOf(was.name) !== '' && classOf(was.name) === classOf(now.name));

const names = new WeakMap<Method, string>();
/** Written once for each method: a busy channel asks for the same ones over and over. */
const said = (method: Method): string => {
  let name = names.get(method);
  if (name === undefined) names.set(method, (name = `${method.service}|${method.file}|${method.name}`));
  return name;
};

/** Who calls whom on one side, by method. */
class Calls {
  readonly #to = new Map<string, Map<string, Method>>();
  readonly #from = new Map<string, Map<string, Method>>();
  readonly #reached = new Map<string, ReadonlySet<string>>();
  /** By where a way ends, and then by where it starts. */
  readonly #over = new Map<string, Map<string, ReadonlySet<string>>>();

  constructor(edges: readonly GraphEdge[]) {
    const add = (map: Map<string, Map<string, Method>>, key: string, method: Method): void => {
      const held = map.get(key);
      if (held === undefined) map.set(key, new Map([[said(method), method]]));
      else held.set(said(method), method);
    };
    for (const { type, from, to } of edges) {
      if (type !== 'calls') continue;
      const [caller, callee] = [methodOf(from), methodOf(to)];
      add(this.#to, said(caller), callee);
      add(this.#from, said(callee), caller);
    }
  }

  callersOf(method: Method): Method[] {
    return [...(this.#from.get(said(method))?.values() ?? [])];
  }

  /** Every method a call from it leads to, over however many. */
  reachedFrom(method: Method): ReadonlySet<string> {
    const start = said(method);
    const known = this.#reached.get(start);
    if (known !== undefined) return known;
    const reached = new Set<string>();
    const open = [start];
    for (let key = open.pop(); key !== undefined; key = open.pop()) {
      for (const next of this.#to.get(key)?.keys() ?? []) {
        if (reached.has(next)) continue;
        reached.add(next);
        open.push(next);
      }
    }
    this.#reached.set(start, reached);
    return reached;
  }

  leads(from: Method, to: Method): boolean {
    return this.reachedFrom(from).has(said(to));
  }

  /**
   * The methods every way from one to the other goes over, the other among
   * them; none where there is no way. Found in one walk: along the shortest
   * way, one is passed by all where nothing before it leads further than it.
   */
  overAll(from: Method, to: Method): ReadonlySet<string> {
    const [start, target] = [said(from), said(to)];
    const known = this.#over.get(target)?.get(start);
    if (known !== undefined) return known;
    const over = new Set<string>();
    const cameFrom = new Map<string, string>();
    if (start !== target && this.reachedFrom(from).has(target)) {
      cameFrom.set(start, '');
      const open = [start];
      for (const key of open) {
        if (key === target) break;
        for (const next of this.#to.get(key)?.keys() ?? []) {
          if (cameFrom.has(next)) continue;
          cameFrom.set(next, key);
          open.push(next);
        }
      }
      const way = [target];
      while (way[way.length - 1] !== start) way.push(cameFrom.get(way[way.length - 1]!)!);
      way.reverse();
      const places = new Map(way.map((key, at) => [key, at]));
      const seen = new Set<string>();
      let furthest = 0;
      way.slice(0, -1).forEach((passed, at) => {
        const walk = [passed];
        for (let key = walk.pop(); key !== undefined; key = walk.pop()) {
          for (const next of this.#to.get(key)?.keys() ?? []) {
            const place = places.get(next);
            if (place !== undefined) furthest = Math.max(furthest, place);
            else if (!seen.has(next)) {
              seen.add(next);
              walk.push(next);
            }
          }
        }
        if (furthest === at + 1) over.add(way[at + 1]!);
      });
    }
    const held = this.#over.get(target);
    if (held === undefined) this.#over.set(target, new Map([[start, over]]));
    else held.set(start, over);
    return over;
  }
}

/* ── pairs ── */

/** What is paired: by the methods at its ends, and by its id where those are the same. */
interface Pairing<T> {
  endsOf: (row: T) => readonly [Method, Method];
  idOf: (row: T) => string;
  isExcused: (row: T) => boolean;
  /** How the one may be the other, where their methods allow it. */
  fits: (was: T, now: T) => boolean;
}

/** In which order equal ones are taken: by id, a line as a number. */
const byName = new Intl.Collator('en', { numeric: true });
const inOrder = (a: string, b: string): number => byName.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** The levels of `Relation`, each for a name that is alike and then for one that is not. */
const STEPS = [SAME, MOVED, RENAMED].flatMap((level) => [true, false].map((alike) => ({ level, alike })));
type Step = (typeof STEPS)[number];

/** How sure two are one, by how sure each end is: the lower, the surer, from the left. */
const sureness = (from: Step, to: Step): readonly [number, number, number] => [Math.max(from.level, to.level), from.level + to.level, from.alike && to.alike ? 0 : 1];
const bySureness = (a: readonly number[], b: readonly number[]): number => a.map((each, at) => each - (b[at] ?? 0)).find((each) => each !== 0) ?? 0;

/** The steps of both ends, those that are equally sure together, the surest first. */
const ROUNDS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = (() => {
  const all = STEPS.flatMap((from, a) => STEPS.map((to, b) => ({ at: [a, b] as const, cost: sureness(from, to) }))).sort((a, b) => bySureness(a.cost, b.cost));
  const rounds: Array<{ cost: readonly number[]; steps: Array<readonly [number, number]> }> = [];
  for (const { at, cost } of all) {
    const last = rounds.at(-1);
    if (last !== undefined && bySureness(last.cost, cost) === 0) last.steps.push(at);
    else rounds.push({ cost, steps: [at] });
  }
  return rounds.map((round) => round.steps);
})();

/** Excused with excused first, then with any: what is left over is never silently one that is excused. */
const EXCUSED_ROUNDS = [[true, true], [true, false], [false, false], [false, true]] as const;

const stepOf = (relation: Relation, was: Method, now: Method): number | undefined => {
  const level = relation.of(was, now);
  return level === undefined ? undefined : level * 2 + (isAlike(was, now) ? 0 : 1);
};

/** The methods at one end of all rows, numbered; and for each that runs, those that ship by how sure they are it. */
class Ends<T> {
  readonly #numbers = new Map<string, number>();
  readonly #steps = new Map<string, number[][]>();

  constructor(relation: Relation, were: readonly T[], are: readonly T[], endOf: (row: T) => Method) {
    const distinct = (rows: readonly T[]): Array<[string, Method]> => [...new Map(rows.map((row) => [said(endOf(row)), endOf(row)]))].sort(([a], [b]) => inOrder(a, b));
    const now = distinct(are);
    now.forEach(([key], at) => this.#numbers.set(key, at));
    for (const [key, method] of distinct(were)) {
      const steps: number[][] = STEPS.map(() => []);
      now.forEach(([, other], at) => {
        const step = stepOf(relation, method, other);
        if (step !== undefined) steps[step]!.push(at);
      });
      this.#steps.set(key, steps);
    }
  }

  get size(): number {
    return this.#numbers.size;
  }

  numberOf(method: Method): number {
    return this.#numbers.get(said(method)) ?? -1;
  }

  stepsOf(method: Method): number[][] {
    return this.#steps.get(said(method)) ?? [];
  }
}

/**
 * Pairs two lists, the surest first, each row once. A busy channel has every
 * publish with every consumer, so the pairs are looked up by the methods at
 * their ends and never all written down.
 */
const pairUp = <T>(relation: Relation, were: readonly T[], are: readonly T[], { endsOf, idOf, isExcused, fits }: Pairing<T>): Map<T, T> => {
  const pairs = new Map<T, T>();
  if (were.length === 0 || are.length === 0) return pairs;
  const sorted = (rows: readonly T[]): T[] => [...rows].sort((a, b) => inOrder(idOf(a), idOf(b)));
  const from = new Ends(relation, were, are, (row) => endsOf(row)[0]);
  const to = new Ends(relation, were, are, (row) => endsOf(row)[1]);
  /** What ships and is not taken yet, by both its methods. */
  const free: Array<T[] | undefined> = [];
  const placeOf = (row: T): number => from.numberOf(endsOf(row)[0]) * to.size + to.numberOf(endsOf(row)[1]);
  const byId = new Map<string, T[]>();
  for (const row of sorted(are)) {
    (free[placeOf(row)] ??= []).push(row);
    const same = byId.get(idOf(row));
    if (same === undefined) byId.set(idOf(row), [row]);
    else same.push(row);
  }
  let open = sorted(were).map((row) => ({ row, steps: [from.stepsOf(endsOf(row)[0]), to.stepsOf(endsOf(row)[1])] as const }));
  const take = (was: T, place: number, isIt: (now: T) => boolean): boolean => {
    const rows = free[place];
    const at = rows?.findIndex((now) => isIt(now) && fits(was, now)) ?? -1;
    if (rows === undefined || at < 0) return false;
    pairs.set(was, rows[at]!);
    if (rows.length === 1) free[place] = undefined;
    else rows.splice(at, 1);
    return true;
  };
  const anyOf = (was: T, froms: readonly number[], tos: readonly number[], isIt: (now: T) => boolean): boolean => froms.some((a) => tos.some((b) => take(was, a * to.size + b, isIt)));
  for (const steps of ROUNDS) {
    // On the line it was on, it is that one.
    for (const { row, steps: [a, b] } of open) {
      for (const now of byId.get(idOf(row)) ?? []) {
        const [x, y] = [from.numberOf(endsOf(now)[0]), to.numberOf(endsOf(now)[1])];
        if (steps.some(([s, t]) => a[s]?.includes(x) === true && b[t]?.includes(y) === true) && take(row, x * to.size + y, (each) => each === now)) break;
      }
    }
    for (const [was, now] of EXCUSED_ROUNDS) {
      for (const [s, t] of steps) {
        for (const { row, steps: [a, b] } of open) {
          if (isExcused(row) !== was || pairs.has(row)) continue;
          anyOf(row, a[s] ?? [], b[t] ?? [], (each) => isExcused(each) === now);
        }
      }
    }
    open = open.filter(({ row }) => !pairs.has(row));
    if (open.length === 0) break;
  }
  return pairs;
};

/** The same, first among those with one key: most rows of a large project did not change. */
const pairOff = <T>(relation: Relation, were: readonly T[], are: readonly T[], keys: ReadonlyArray<(row: T) => string>, pairing: Pairing<T>): Map<T, T> => {
  const pairs = new Map<T, T>();
  for (const by of keys) {
    const used = new Set(pairs.values());
    const left = groupBy(are.filter((row) => !used.has(row)), by);
    for (const [group, rows] of groupBy(were.filter((row) => !pairs.has(row)), by)) {
      for (const [was, now] of pairUp(relation, rows, left.get(group) ?? [], pairing)) pairs.set(was, now);
    }
  }
  return pairs;
};

/* ── crossings ── */

interface Row {
  crossing: Crossing;
  id: string;
  from: Method;
  to: Method;
  /** The kind of crossing and its route or channel. */
  over: string;
  /** What a lost join may name it by. */
  targets: readonly string[];
  /** The same without the types of message on them. */
  media: readonly string[];
}

const crossingId = ({ exchange: { edge } }: Crossing): string => `${edge.from}|${edge.type}|${edge.to}`;

const groupBy = <T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group === undefined) groups.set(key(row), [row]);
    else group.push(row);
  }
  return groups;
};

/** Each crossing of one side that has both ends, once: a request and its answer are one, and a channel nobody listens to is none. */
const rowsOf = (crossings: readonly Crossing[], { nodes, edges }: SideGraph): Row[] => {
  const types = new Set(nodes.filter(isMessageTypeNode).map((node) => node.id));
  const sent = groupBy(edges.filter((edge) => edge.type === 'emits'), (edge) => edge.from);
  const taken = groupBy(edges.filter((edge) => edge.type === 'consumes'), (edge) => edge.to);
  const rows = new Map<string, Row>();
  for (const crossing of crossings) {
    const { edge, symbols } = crossing.exchange;
    const [from, to] = symbols;
    const id = crossingId(crossing);
    if (from === undefined || to === undefined || rows.has(id)) continue;
    const heard = new Set((taken.get(edge.to) ?? []).map((each) => each.from));
    const channels = (sent.get(edge.from) ?? []).map((each) => each.to).filter((channel) => heard.has(channel));
    const targets = edge.type === 'emits' ? channels : [edge.to];
    // A type of message is on its channel, and may be called otherwise at both ends at once.
    const media = targets.filter((target) => !types.has(target));
    rows.set(id, { crossing, id, from: methodOf(from), to: methodOf(to), over: [edge.type, ...[...media].sort()].join('|'), targets, media });
  }
  return [...rows.values()];
};

const CROSSING: Pairing<Row> = {
  endsOf: ({ from, to }) => [from, to],
  idOf: ({ id }) => id,
  isExcused: ({ crossing }) => crossing.isExcused,
  fits: () => true,
};

/** How sure two crossings over one route or channel are the same; undefined where they are not. */
const surenessOf = (relation: Relation, was: Row, now: Row): readonly number[] | undefined => {
  const from = stepOf(relation, was.from, now.from);
  const to = from === undefined ? undefined : stepOf(relation, was.to, now.to);
  return from === undefined || to === undefined ? undefined : sureness(STEPS[from]!, STEPS[to]!);
};

/* ── handed over ── */

const isSame = (a: Method, b: Method): boolean => said(a) === said(b);
const NONE: ReadonlySet<string> = new Set();

/**
 * Where the code of a method may be now that is not in it any more: in a method
 * it calls (extracted), or, with it gone, in one that called it (inlined).
 */
class Handover {
  readonly #relation: Relation;
  readonly #were: Calls;
  readonly #are: Calls;
  /** What the crossings say of names: each method that was renamed, and each class. */
  readonly #renamed: ReadonlyMap<string, Method>;
  readonly #classes: ReadonlyMap<string, string>;
  readonly #nows = new Map<string, readonly Method[]>();

  constructor(relation: Relation, { deployed, candidate }: Sides, renames: ReadonlyArray<readonly [Method, Method]>, classes: ReadonlyArray<readonly [service: string, was: string, now: string]>) {
    this.#relation = relation;
    this.#were = new Calls(deployed.edges);
    this.#are = new Calls(candidate.edges);
    this.#renamed = new Map(renames.map(([was, now]) => [said(was), now]));
    this.#classes = new Map(classes.map(([service, was, now]) => [`${service}|${was}`, now]));
  }

  /** The method itself in what ships, wherever it is and whatever it is called; none where it is gone. */
  nowOf(was: Method): readonly Method[] {
    const key = said(was);
    let nows = this.#nows.get(key);
    if (nows === undefined) this.#nows.set(key, (nows = this.#findNow(was)));
    return nows;
  }

  #findNow(was: Method): readonly Method[] {
    const { were, are } = this.#relation;
    if (are.has(was)) return [was];
    const freshOf = (name: string): Method[] => [...are.filesOf({ ...was, name })].map((file) => ({ ...was, name, file })).filter((method) => !were.has(method));
    const moved = freshOf(was.name);
    if (moved.length > 0) return moved;
    const renamed = this.#renamed.get(said(was));
    if (renamed !== undefined) return [renamed];
    const inClass = this.#classes.get(`${was.service}|${classOf(was.name)}`);
    return inClass === undefined ? [] : freshOf(`${inClass}.${memberOf(was.name)}`);
  }

  /** The method, or with it gone those that called it, and those that called them: as each was, and as it is. */
  heirsOf(was: Method, seen = new Set<string>()): Array<{ was: Method; now: Method }> {
    if (seen.has(said(was))) return [];
    seen.add(said(was));
    const nows = this.nowOf(was);
    return nows.length > 0 ? nows.map((now) => ({ was, now })) : this.#were.callersOf(was).flatMap((caller) => this.heirsOf(caller, seen));
  }

  /** Whether a method is one that an heir calls now, by however many calls, and did not before. */
  isNewlyLed(was: Method, now: Method): boolean {
    return this.heirsOf(was).some((heir) => this.#are.leads(heir.now, now) && !this.#were.leads(heir.was, now));
  }

  /** Whether the code of a method may be in this one. Of one still there, whatever it calls; of its callers, what is new to them. */
  isLed(was: Method, now: Method): boolean {
    if (was.service !== now.service) return false;
    const nows = this.nowOf(was);
    return nows.length > 0 ? nows.some((each) => this.#are.leads(each, now)) : this.heirsOf(was).some((heir) => isSame(heir.now, now)) || this.isNewlyLed(was, now);
  }

  /**
   * Whether what stands for one crossing stands for another alone: the first is led to it only over the method of the
   * other, which it called before as well and which had a crossing of its own. So the one of its own is gone.
   */
  isOnlyOf(other: Row, row: Row, now: Row): boolean {
    const isBetween = (outer: Method, inner: Method): boolean => !isSame(outer, inner) && this.#were.leads(outer, inner) && !this.#were.leads(inner, outer);
    if (isSame(row.to, other.to) && isBetween(row.from, other.from)) {
      const nows = this.nowOf(row.from);
      return nows.length > 0 && nows.every((from) => this.nowOf(other.from).some((over) => this.#are.overAll(from, now.from).has(said(over))));
    }
    if (!isSame(row.from, other.from) || !isBetween(other.to, row.to)) return false;
    const nows = this.nowOf(row.to);
    return nows.length > 0 && nows.every((to) => this.nowOf(other.to).some((over) => this.#are.overAll(now.to, to).has(said(over))));
  }

  /** The methods, as they are now, that the other of {@link isOnlyOf} can have at the end that sends it, and at the end that takes it. */
  overBoth(row: Row, now: Row): { from: ReadonlySet<string>; to: ReadonlySet<string> } {
    const [from] = this.nowOf(row.from);
    const [to] = this.nowOf(row.to);
    return { from: from === undefined ? NONE : this.#are.overAll(from, now.from), to: to === undefined ? NONE : this.#are.overAll(now.to, to) };
  }

  /** Whether everything that called a method calls this one now. */
  isCalledFor(was: Method, now: Method): boolean {
    const callers = this.#were.callersOf(was);
    return callers.length > 0 && callers.every((caller) => this.nowOf(caller).some((each) => this.#are.leads(each, now)));
  }

  /**
   * The crossing of what ships that stands for one that is gone. A method that
   * already led to it before has lost its own all the same; with the method
   * gone, each of its callers has to have it, or one lost it. Each end is asked
   * by itself: a handover at one does not excuse a loss at the other.
   */
  standsFor(row: Row, among: Arrivals, taken: ReadonlySet<Row>): Row | undefined {
    const known = new Map<string, Row | undefined>();
    const open = new Set<string>();
    const isIt = (was: Method, now: Row, before: Row | undefined): boolean => {
      if (taken.has(now)) return false;
      const isHeard = this.#isHeard(row.to, now, before ?? among.takerBefore(now));
      if (!isHeard && this.#relation.of(row.to, now.to) === undefined) return false;
      const sent = (isHeard ? undefined : before) ?? among.senderBefore(now);
      // With another at the end that takes it, its own publish is no pair of crossings and still its own.
      const isOwn = sent !== undefined && sent !== before && senderOf(sent) === senderOf(row);
      return sent === undefined || isOwn || !(isSame(was, sent.from) || this.#were.leads(was, sent.from));
    };
    const ofCallers = (was: Method): Row | undefined => {
      open.add(said(was));
      const found = this.#were.callersOf(was).filter((caller) => !open.has(said(caller))).map(from);
      open.delete(said(was));
      return found.every((each) => each !== undefined) ? found[0] : undefined;
    };
    const from = (was: Method): Row | undefined => {
      const key = said(was);
      if (known.has(key)) return known.get(key);
      const nows = this.nowOf(was);
      const itsOwn = (): ReadonlySet<string> => new Set(nows.flatMap((each) => [said(each), ...this.#are.reachedFrom(each)]));
      const found = nows.length > 0 ? among.find(row, itsOwn(), (now, before) => isIt(was, now, before)) : ofCallers(was);
      known.set(key, found);
      return found;
    };
    return from(row.from);
  }

  /** The crossing whose publish is that of one that is gone, in a method of another name, where the handler was handed over as well. */
  renamedInto(row: Row, among: Arrivals, taken: ReadonlySet<Row>): Row | undefined {
    if (this.nowOf(row.from).length > 0) return undefined;
    return among.sentAs(row).find((now) => !taken.has(now) && this.#isHeard(row.to, now, among.before(now) ?? among.takerBefore(now)));
  }

  /** The same at the end that takes it: a new method that takes it and calls the old one, or, with that gone, one it called. */
  #isHeard(was: Method, now: Row, before: Row | undefined): boolean {
    if (was.service !== now.to.service || isSame(was, now.to)) return false;
    const nows = this.nowOf(was);
    if (nows.length === 0) return before === undefined && this.#were.leads(was, now.to);
    return nows.some((each) => this.#are.leads(now.to, each)) && !(before !== undefined && this.#were.leads(before.to, was));
  }
}

const senderOf = ({ crossing: { exchange: { edge } } }: Row): string => edge.from;
const takerOf = ({ crossing: { exchange: { edge } } }: Row): string => edge.to;

/** For one end of a crossing that ships, a crossing with that end as it was, whoever was at the other. */
const endsBefore = (relation: Relation, were: readonly Row[], are: readonly Row[], idOf: (row: Row) => string, methodAt: (row: Row) => Method): ((now: Row) => Row | undefined) => {
  const over = (row: Row): string => `${row.over}|${row.targets.join('|')}`;
  const keyOf = (row: Row): string => `${over(row)}|${idOf(row)}`;
  const once = (rows: readonly Row[]): Row[] => [...groupBy(rows, keyOf).values()].map((same) => same[0]!);
  const pairs = pairOff(relation, once(were), once(are), [(row) => `${over(row)}|${said(methodAt(row))}`, (row) => `${row.over}|${said(methodAt(row))}`, (row) => row.over], {
    endsOf: (row) => [methodAt(row), NOWHERE],
    idOf,
    isExcused: ({ crossing }) => crossing.isExcused,
    fits: () => true,
  });
  const before = new Map([...pairs].map(([was, now]) => [keyOf(now), was]));
  return (now) => before.get(keyOf(now));
};

/** The crossings of what ships by route or channel and the method they are from, each with the one it was. */
class Arrivals {
  readonly #rows = new Map<string, Map<string, Row[]>>();
  readonly #before: ReadonlyMap<Row, Row>;
  readonly #ends: (end: 'from' | 'to') => (now: Row) => Row | undefined;
  #senders: ((now: Row) => Row | undefined) | undefined;
  #takers: ((now: Row) => Row | undefined) | undefined;
  readonly #all: readonly Row[];
  #sent: ReadonlyMap<string, readonly Row[]> | undefined;

  constructor(relation: Relation, were: readonly Row[], rows: readonly Row[], pairs: ReadonlyMap<Row, Row>) {
    this.#all = rows;
    this.#ends = (end) => endsBefore(relation, were, rows, end === 'from' ? senderOf : takerOf, (row) => row[end]);
    this.#before = new Map([...pairs].map(([was, now]) => [now, was]));
    for (const [over, same] of groupBy(rows, (row) => row.over)) this.#rows.set(over, groupBy(same, (row) => said(row.from)));
  }

  before(row: Row): Row | undefined {
    return this.#before.get(row);
  }

  /** What its publish was, whoever took it. Paired when first asked: most comparisons never do. */
  senderBefore(row: Row): Row | undefined {
    return (this.#senders ??= this.#ends('from'))(row);
  }

  /** What its handler was, whoever published. */
  takerBefore(row: Row): Row | undefined {
    return (this.#takers ??= this.#ends('to'))(row);
  }

  /** What ships of a publish that ran, by {@link senderBefore}, over the same route or channel. */
  sentAs(was: Row): readonly Row[] {
    const keyOf = (row: Row): string => `${row.over}|${senderOf(row)}`;
    this.#sent ??= groupBy(
      this.#all.filter((now) => !now.crossing.isExcused && this.senderBefore(now) !== undefined),
      (now) => keyOf(this.senderBefore(now)!),
    );
    return this.#sent.get(keyOf(was)) ?? [];
  }

  /** The first from one of these methods that is it. One that is excused never stands for one that is not. */
  find(was: Row, methods: ReadonlySet<string>, isIt: (now: Row, before: Row | undefined) => boolean): Row | undefined {
    const byMethod = this.#rows.get(was.over);
    if (byMethod === undefined) return undefined;
    // Whichever is shorter is gone through, the order is that of the crossings.
    const keys = methods.size < byMethod.size ? [...methods].filter((key) => byMethod.has(key)).sort(inOrder) : [...byMethod.keys()].filter((key) => methods.has(key)).sort(inOrder);
    for (const key of keys) {
      const found = byMethod.get(key)!.find((now) => !now.crossing.isExcused && isIt(now, this.#before.get(now)));
      if (found !== undefined) return found;
    }
    return undefined;
  }
}

/**
 * The crossings that are gone and that one of what ships stands for, by their
 * ends: hundreds may be merged into one, and each is asked about all others.
 */
class Claims {
  /** Each with its place in the order they came in. */
  readonly rows = new Map<Row, number>();
  /** By the method at the one end, and then by what the one at the other is called now. */
  readonly #bySender = new Map<string, Map<string, Row[]>>();
  readonly #byTaker = new Map<string, Map<string, Row[]>>();
  readonly #handover: Handover;
  readonly #now: Row;
  #count = 0;

  constructor(handover: Handover, now: Row) {
    this.#handover = handover;
    this.#now = now;
  }

  add(row: Row): void {
    this.rows.set(row, (this.#count += 1));
    const put = (map: Map<string, Map<string, Row[]>>, end: Method, other: Method): void => {
      let held = map.get(said(end));
      if (held === undefined) map.set(said(end), (held = new Map()));
      for (const now of this.#handover.nowOf(other)) {
        const rows = held.get(said(now));
        if (rows === undefined) held.set(said(now), [row]);
        else rows.push(row);
      }
    };
    put(this.#bySender, row.to, row.from);
    put(this.#byTaker, row.from, row.to);
  }

  /** The first of the others that this one is only of. */
  otherOf(row: Row): Row | undefined {
    if (this.rows.size < 2) return undefined;
    const over = this.#handover.overBoth(row, this.#now);
    let first: Row | undefined;
    let at = Infinity;
    for (const [held, keys] of [[this.#bySender.get(said(row.to)), over.from], [this.#byTaker.get(said(row.from)), over.to]] as const) {
      if (held === undefined || held.size < 2) continue;
      for (const key of keys) {
        for (const each of held.get(key) ?? []) {
          const place = this.rows.get(each);
          if (place === undefined || place >= at || !this.#handover.isOnlyOf(each, row, this.#now)) continue;
          first = each;
          at = place;
        }
      }
    }
    return first;
  }
}

/**
 * Where one crossing that ships stands for two and is one of them's alone
 * ({@link Handover.isOnlyOf}), another is looked for, for either; with none,
 * the crossing it is not is gone. Several that were merged into one, each of
 * them calling it, are left as they are.
 */
const eachItsOwn = (handed: Map<Row, Row>, handover: Handover, arrivals: Arrivals): void => {
  const stoodFor = new Map<Row, Claims>();
  const open: Row[] = [];
  const queued = new Set<Row>();
  const give = (row: Row, now: Row): void => {
    handed.set(row, now);
    let claims = stoodFor.get(now);
    if (claims === undefined) stoodFor.set(now, (claims = new Claims(handover, now)));
    claims.add(row);
    if (queued.has(now)) return;
    queued.add(now);
    open.push(now);
  };
  const looked = new Map<Row, { passed: Set<Row>; found: Row | undefined }>();
  const anotherFor = (row: Row, now: Row): Row | undefined => {
    const before = looked.get(row);
    if (before?.passed.has(now) === true) return before.found;
    const passed = (before?.passed ?? new Set<Row>()).add(now);
    const found = handover.standsFor(row, arrivals, passed);
    looked.set(row, { passed, found });
    return found;
  };
  for (const [row, now] of [...handed]) give(row, now);
  for (let now = open.pop(); now !== undefined; now = open.pop()) {
    queued.delete(now);
    const claims = stoodFor.get(now)!;
    for (const row of claims.rows.keys()) {
      for (let other = claims.otherOf(row); other !== undefined; other = claims.otherOf(row)) {
        const its = anotherFor(row, now);
        const others = its === undefined ? anotherFor(other, now) : undefined;
        const [moves, to] = others === undefined ? [row, its] : [other, others];
        claims.rows.delete(moves);
        if (to === undefined) handed.delete(moves);
        else give(moves, to);
        if (moves === row) break;
      }
    }
  }
};

/**
 * Of two handlers of one publish, one went and a new one takes it that calls
 * the other: it wraps that other, and is not the one that went under a new
 * name (R246). So the pair is the other's, and the one that went is gone. One
 * that kept its own part of the name is renamed all the same, and one that
 * called the other before may be.
 */
const giveToWrapped = (pairs: Map<Row, Row>, were: readonly Row[], relation: Relation, { deployed, candidate }: Sides): void => {
  const publishOf = (row: Row): string => `${row.over}|${senderOf(row)}`;
  const left = groupBy(were.filter((row) => !pairs.has(row) && !row.crossing.isExcused && relation.are.has(row.to)), publishOf);
  if (left.size === 0) return;
  let calls: { were: Calls; are: Calls } | undefined;
  for (const [was, now] of [...pairs]) {
    const others = left.get(publishOf(was));
    if (others === undefined || relation.of(was.to, now.to) !== RENAMED || memberOf(was.to.name) === memberOf(now.to.name)) continue;
    calls ??= { were: new Calls(deployed.edges), are: new Calls(candidate.edges) };
    const { were: before, are: after } = calls;
    const at = others.findIndex((other) => after.leads(now.to, other.to) && !before.leads(was.to, other.to));
    if (at < 0) continue;
    pairs.delete(was);
    pairs.set(others[at]!, now);
    others.splice(at, 1);
  }
};

/* ── gaps ── */

/** One place that is not read. */
export interface Gap {
  reason: string;
  service: string;
  /** Where it is; undefined for one a folded row counts and does not place. */
  file?: string;
  line?: number;
  /** The files it may be in, where the row does not say which. */
  files: readonly string[];
  /** Set where it may as well be an old one: a folded row changed, and does not say how. */
  isGuess?: true;
  /** Set where it is an old one that a method handed over. */
  isMoved?: true;
}

interface Site extends Gap {
  file: string;
  method: Method;
  /** What it says, but for the method it is in. */
  text: string;
  message?: string;
}

interface Sites {
  placed: Site[];
  /** Those past a folded row's samples, by service and reason. */
  counted: Map<string, { sites: number; files: string[] }>;
}

const bucketOf = ({ service, reason }: { service: string; reason: string }): string => `${service}|${reason}`;

const sitesOf = ({ unresolved, edges, nodes }: SideGraph): Sites => {
  const ids = new Set(nodes.map((node) => node.id));
  const callers = new Map(edges.filter((edge) => edge.type === 'calls').map((edge) => [edge.to, edge.from]));
  const sites: Sites = { placed: [], counted: new Map() };
  for (const row of unresolved ?? []) {
    if (!wasMissed(row)) continue;
    const { reason, service = '' } = row;
    for (const part of causePartsOf(row)) {
      for (const { file, line, symbol = '' } of part.samples) {
        const isId = symbol.includes('#');
        const message = isId ? row.message : undefined;
        // `Orders.place -> (this.bus as any).publish`; a publish's own row has that in its message.
        const [, label, rest] = /^(\S+) -> (.*)$/s.exec(isId ? (message ?? '') : symbol) ?? [];
        const caller = isId ? callers.get(symbol) : undefined;
        // `Orders.list`, a method of the graph; any other word is what the row is about.
        const bare = ids.has(`${service}#${file}:${symbol}`) ? symbol : '';
        const name = label ?? (caller === undefined ? bare : methodOf(caller).name);
        const text = (rest ?? (isId || name !== '' ? '' : symbol)).replace(/:\d+:\d+/g, '');
        const words = isId ? (label === undefined ? message : undefined) : row.message;
        sites.placed.push({ reason, service, file, files: [file], ...(line > 0 ? { line } : {}), method: { service, file, name }, text, ...(words === undefined ? {} : { message: words.replace(/:\d+:\d+/g, '') }) });
      }
      const more = part.sites - part.samples.length;
      if (more <= 0) continue;
      const held = sites.counted.get(bucketOf({ service, reason })) ?? { sites: 0, files: [] };
      sites.counted.set(bucketOf({ service, reason }), { sites: held.sites + more, files: [...held.files, ...part.samples.map((sample) => sample.file), ...(part.files ?? [])] });
    }
  }
  return sites;
};

/** The gaps that are new: not one that runs, wherever its method is now and whatever it is called. */
const newGapsOf = (were: Sites, are: Sites, relation: Relation, handover: Handover, renamed: (text: string) => string): Gap[] => {
  const says = (was: Site, now: Site): boolean => was.message === undefined || now.message === undefined || was.message === now.message || was.message === renamed(now.message);
  const textOf = (site: Site): string => `${bucketOf(site)}|${site.text}`;
  const pairs = pairOff(relation, were.placed, are.placed, [(site) => `${textOf(site)}|${said(site.method)}`, textOf], {
    endsOf: ({ method }) => [method, NOWHERE],
    idOf: ({ file, line = 0 }) => `${file}:${line}`,
    isExcused: () => false,
    fits: says,
  });
  const used = new Set(pairs.values());
  // One that went along with the code of its method into another: old, but where a crossing of that method is gone.
  const moved: Gap[] = [];
  const left = groupBy(are.placed.filter((site) => !used.has(site) && site.method.name !== ''), textOf);
  for (const was of were.placed) {
    if (pairs.has(was) || was.method.name === '') continue;
    const now = left.get(textOf(was))?.find((site) => !used.has(site) && says(was, site) && handover.isLed(was.method, site.method));
    if (now === undefined) continue;
    pairs.set(was, now);
    used.add(now);
    moved.push({ ...now, isGuess: true, isMoved: true });
  }
  const added = groupBy(are.placed.filter((site) => !used.has(site)), bucketOf);
  const removed = groupBy(were.placed.filter((site) => !pairs.has(site)), bucketOf);
  const filesWere = groupBy(were.placed, bucketOf);
  const fresh: Gap[] = [...moved];
  for (const bucket of new Set([...added.keys(), ...are.counted.keys()])) {
    const before = were.counted.get(bucket) ?? { sites: 0, files: [] };
    const now = are.counted.get(bucket) ?? { sites: 0, files: [] };
    const named = added.get(bucket) ?? [];
    const went = removed.get(bucket)?.length ?? 0;
    // A folded row names the first of its places and counts the others: one that went lets a counted one be named, which is not new.
    let unfolded = Math.min(before.sites, before.sites + went - now.sites);
    for (const site of named) {
      if (unfolded > 0 && before.files.includes(site.file)) unfolded -= 1;
      else fresh.push(site);
    }
    if (now.sites === 0) continue;
    const at = bucket.indexOf('|');
    const counted = { service: bucket.slice(0, at), reason: bucket.slice(at + 1) };
    const known = new Set([...before.files, ...(filesWere.get(bucket) ?? []).map((site) => site.file)]);
    const more = now.sites - before.sites - went;
    const novel = now.files.filter((file) => !known.has(file) && relation.were.hasFile({ service: counted.service, file }));
    const [only, ...others] = novel;
    if (more > 0 || novel.length > 0) fresh.push({ ...counted, ...(only !== undefined && others.length === 0 ? { file: only } : {}), files: novel.length > 0 ? novel : now.files });
    // Some went and some came, and the row does not say which: enough to ask about a crossing that is gone, and not to say.
    else if (named.length > 0 || went > 0 || now.sites !== before.sites) fresh.push({ ...counted, files: now.files, isGuess: true });
  }
  return fresh;
};

/* ── both ── */

/** A crossing that is gone; where several with one name could be it, each of them. */
export interface Gone {
  crossing: Crossing;
  /** Whether a lost join of the comparison says it already. */
  isLost: boolean;
}

export interface Comparison {
  gone: Gone[];
  gaps: Gap[];
  /** The gone crossing a new gap may be the place of, one not taken before others, and the crossing to name for it. */
  at: (gap: Gap, taken: ReadonlySet<Gone>) => { gone: Gone; crossing: Crossing } | undefined;
}

/** Two ends of a channel something else is said of already: that they are apart, or that nobody can say (R254). */
type EndsSaid = Pick<SettledJoin | PerhapsJoin, 'kind' | 'channel' | 'publishers' | 'consumers'>;

export const compareCrossings = (crossings: OpenOptions['crossings'], { deployed, candidate }: Sides, lost: readonly LostJoin[], settled: readonly EndsSaid[] = []): Comparison => {
  // By id, so that the order they come in never says which is named.
  const inIdOrder = (rows: Row[]): Row[] => rows.sort((a, b) => inOrder(a.id, b.id));
  const were = inIdOrder(rowsOf(crossings?.deployed ?? [], deployed));
  const are = inIdOrder(rowsOf(crossings?.candidate ?? [], candidate));
  const sitesWere = sitesOf(deployed);
  const sitesAre = sitesOf(candidate);
  const methodsOf = (graph: SideGraph, rows: readonly Row[], sites: Sites): Methods => {
    const methods = new Methods();
    for (const { id, repo, file } of graph.nodes) {
      if (id.includes('#') && !id.startsWith('channel:')) methods.add(methodOf(id));
      if (file !== undefined) methods.add({ service: repo, file, name: '' });
    }
    for (const { from, to } of rows) for (const end of [from, to]) methods.add(end);
    for (const { method } of sites.placed) methods.add(method);
    return methods;
  };
  const relation = new Relation(methodsOf(deployed, were, sitesWere), methodsOf(candidate, are, sitesAre));
  const pairs = pairOff(relation, were, are, [(row) => `${row.over}|${said(row.from)}|${said(row.to)}`, (row) => row.over], CROSSING);
  giveToWrapped(pairs, were, relation, { deployed, candidate });

  const renames = [
    ...new Map([...pairs].flatMap(([was, now]) => [[was.from, now.from], [was.to, now.to]] as const).filter(([was, now]) => was.name !== now.name).map((each) => [`${said(each[0])}|${said(each[1])}`, each])).values(),
  ];
  const classes = renames.flatMap(([was, now]) => (memberOf(was.name) === memberOf(now.name) && classOf(now.name) !== '' ? [[was.service, classOf(was.name), classOf(now.name)] as const] : []));
  const words = [...new Map([...renames.map(([was, now]) => [was.name, now.name] as const), ...classes.map(([, was, now]) => [was, now] as const)].map((each) => [each.join('|'), each])).values()];
  /** What a message said before the methods and classes it names were renamed. */
  const renamed = (text: string): string => words.reduce((all, [was, now]) => all.split(now).join(was), text);

  // What no method has under its own name or a new one may have been handed over, several to one.
  const handover = new Handover(relation, { deployed, candidate }, renames, classes);
  const arrivals = new Arrivals(relation, were, are, pairs);
  const handed = new Map<Row, Row>();
  /** Those of them whose publish is in a method of another name. */
  const sentByOther = new Set<Row>();
  const takenBy = new Map<string, Set<Row>>();
  for (const row of were) {
    if (pairs.has(row) || row.crossing.isExcused) continue;
    // Two of one method are two: one it calls now stands for one of them.
    const key = `${said(row.from)}|${said(row.to)}`;
    const taken = takenBy.get(key) ?? new Set();
    const stands = handover.standsFor(row, arrivals, taken);
    const now = stands ?? handover.renamedInto(row, arrivals, taken);
    if (now === undefined) continue;
    if (stands === undefined) sentByOther.add(row);
    takenBy.set(key, taken.add(now));
    handed.set(row, now);
  }
  eachItsOwn(handed, handover, arrivals);
  // Taken for renamed, and what another handed over: nothing says that it is the renamed one. Where all that called the
  // old one call it, it stood for it already.
  const claimedBy = groupBy([...handed], ([, now]) => now.id);
  for (const row of sentByOther) {
    const now = handed.get(row);
    if (now === undefined) continue;
    if ((claimedBy.get(now.id) ?? []).some(([other]) => said(other.from) !== said(row.from))) handed.delete(row);
  }
  // It was taken for one renamed, and is another's: the renamed one is that only where its callers call it.
  for (const now of new Set(handed.values())) {
    const before = arrivals.before(now);
    if (before !== undefined && relation.of(before.from, now.from) === RENAMED && !handover.isCalledFor(before.from, now.from)) pairs.delete(before);
  }

  const count = (nodes: readonly GraphNode[]): Map<string, number> => new Map([...groupBy(nodes, (node) => lineless(node.id))].map(([id, rows]) => [id, rows.length]));
  const idsWere = count(deployed.nodes);
  const idsAre = count(candidate.nodes);
  /** The ends that went: with a publish gone, the consumer that is still there is not the place. Both, where neither did. */
  const endsOf = ({ crossing: { exchange }, from, to }: Row): Method[] => {
    const went = ([[exchange.edge.from, from], [exchange.edge.to, to]] as const).filter(([id]) => (idsAre.get(lineless(id)) ?? 0) < (idsWere.get(lineless(id)) ?? 0));
    return went.length === 0 ? [from, to] : went.map(([, end]) => end);
  };
  const isAt = (row: Row, gap: Gap & Partial<Site>): boolean =>
    endsOf(row).some((end) => {
      if (end.service !== gap.service) return false;
      if (gap.files.some((file) => file === end.file || (!relation.were.hasFile({ ...end, file }) && !relation.are.hasFile(end)))) return true;
      if (gap.method === undefined || gap.method.name === '') return false;
      if (end === row.from && handover.isLed(end, gap.method)) return true;
      const level = relation.of(end, gap.method);
      // By its own name in a class of another: the class was renamed, or the method moved.
      return level === MOVED || (level === RENAMED && memberOf(end.name) === memberOf(gap.method.name));
    });

  const isIn = ({ from, to }: Row, { method }: Gap & Partial<Site>): boolean =>
    method !== undefined &&
    method.name !== '' &&
    (handover.isLed(from, method) || [from, to].some((end) => relation.of(end, method) !== undefined && (end.name === method.name || memberOf(end.name) === memberOf(method.name))));

  const isLost = ({ crossing: { exchange: { edge } }, targets }: Row): boolean =>
    lost.some((join) => targets.includes(join.target) && [edge.from, edge.to].some((id) => lineless(id) === lineless(join.caller)));

  /** Both ends are there, and what is said of the two says it already (R254). */
  const isSettled = ({ crossing: { exchange: { edge } }, media }: Row): boolean =>
    edge.type === 'emits' &&
    media.length > 0 &&
    media.every((channel) =>
      settled.some(
        (each) =>
          each.channel === channel &&
          each.kind !== 'gone' &&
          each.publishers.some((id) => lineless(id) === lineless(edge.from)) &&
          each.consumers.some((id) => lineless(id) === lineless(edge.to)),
      ),
    );

  const goneAs = (row: Row): Gone => ({ crossing: row.crossing, isLost: isLost(row) });
  const left = were.filter((row) => !pairs.has(row) && !handed.has(row) && !row.crossing.isExcused && !isSettled(row));
  const paired = new Map([...groupBy([...pairs].filter(([was]) => !was.crossing.isExcused), ([was]) => was.over)].map(([over, rows]) => [over, [...groupBy(rows, ([, now]) => said(now.from)).values()]]));
  const gone = left.map((row) => {
    let rows: Row[] | undefined;
    return {
      gone: goneAs(row),
      row,
      /** One that is as sure a pair for the same crossing of what ships could be the one that is gone in its place. Asked only where there is a gap. */
      rows: (): Row[] =>
        (rows ??= [
          row,
          ...(paired.get(row.over) ?? [])
            .filter((same) => relation.of(row.from, same[0]![1].from) !== undefined)
            .flat()
            .filter(([was, now]) => {
              const mine = surenessOf(relation, row, now);
              const held = mine === undefined ? undefined : surenessOf(relation, was, now);
              return mine !== undefined && held !== undefined && bySureness(mine, held) === 0;
            })
            .map(([was]) => was),
        ]),
    };
  });

  /**
   * A crossing taken for one handed over, while a gap is in the method it was
   * in, or in another one that method calls now: that one may be its place, and
   * what was handed over another.
   */
  const handedOver = [...handed].map(([was, now]) => ({ gone: goneAs(was), was, now, heirs: handover.heirsOf(was.from) }));
  const isHandedAt = ({ was, now, heirs }: (typeof handedOver)[number], gap: Gap & Partial<Site>): boolean => {
    if (was.from.service !== gap.service) return false;
    const others = heirs.map((heir) => heir.now).filter((each) => !isSame(each, now.from));
    const { method } = gap;
    if (method === undefined || method.name === '') return others.some((each) => gap.files.includes(each.file));
    return !isSame(method, now.from) && (others.some((each) => isSame(each, method)) || handover.isNewlyLed(was.from, method));
  };

  /**
   * A crossing taken for a rename, while a gap is in another method that is
   * new: that one may be the method under its new name, and the crossing not
   * read any more.
   */
  const doubted = [...pairs, ...[...handed].filter(([was]) => sentByOther.has(was))]
    .filter(([was, now]) => !was.crossing.isExcused && (relation.of(was.from, now.from) === RENAMED || relation.of(was.to, now.to) === RENAMED))
    .map(([was, now]) => ({ gone: { crossing: was.crossing, isLost: isLost(was) }, was, now }));
  const isDoubtedAt = ({ was, now }: (typeof doubted)[number], gap: Gap & Partial<Site>): boolean => {
    const { method } = gap;
    if (method === undefined || method.name === '' || !relation.isFresh(method)) return false;
    return ([[was.from, now.from], [was.to, now.to]] as const).some(
      ([before, after]) => before.service === method.service && relation.of(before, after) === RENAMED && said(after) !== said(method) && !isExplained(method, before) && gap.files.includes(before.file),
    );
  };
  const explained = new Map<string, Method[]>();
  for (const node of deployed.nodes) {
    if (!node.id.includes('#') || node.id.startsWith('channel:')) continue;
    const method = methodOf(node.id);
    if (method.name === '' || !relation.isGone(method)) continue;
    const key = `${method.service}|${memberOf(method.name)}`;
    explained.set(key, [...(explained.get(key) ?? []), method]);
  }
  /** Whether a new method is another one that went, in a class of another name. */
  const isExplained = (method: Method, but: Method): boolean => (explained.get(`${method.service}|${memberOf(method.name)}`) ?? []).some((each) => said(each) !== said(but));

  return {
    gone: gone.map((each) => each.gone),
    gaps: newGapsOf(sitesWere, sitesAre, relation, handover, renamed),
    at: (gap, taken) => {
      // One whose own method has the gap before one that is only in the file; of an old gap that moved, only that.
      const found = gone
        .map((each) => ({ ...each, here: each.rows().filter((row) => isAt(row, gap) && (gap.isMoved !== true || isIn(row, gap))) }))
        .filter(({ here }) => here.length > 0)
        .sort((a, b) => Number(taken.has(a.gone)) - Number(taken.has(b.gone)) || Number(!a.here.some((row) => isIn(row, gap))) - Number(!b.here.some((row) => isIn(row, gap))));
      const [first] = found;
      if (first !== undefined) {
        const exact = first.here.find(({ crossing: { exchange } }) => gap.line !== undefined && exchange.edge.from.includes(`#${gap.file}:${gap.line}:`));
        return { gone: first.gone, crossing: (exact ?? first.here[0]!).crossing };
      }
      if (gap.isMoved === true) return undefined;
      const doubt = doubted.find((each) => isDoubtedAt(each, gap)) ?? handedOver.find((each) => isHandedAt(each, gap));
      return doubt === undefined ? undefined : { gone: doubt.gone, crossing: doubt.gone.crossing };
    },
  };
};
