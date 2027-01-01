/**
 * Where in a type that is sent a pair of types is met, when each pair is
 * compared once (R259).
 *
 * A type may be reached by a million ways. What is wrong with it is said once,
 * at the shortest of them, with how many others there are; whoever has to know
 * them, since code may read any, is told the first few dozen.
 */

/** One reference in what was compared: the path to it from the pair it is in, and the pair it leads to. */
export interface Way {
  readonly at: string;
  readonly to: string;
}

export interface Places {
  readonly shortest: string;
  /** The others, the shortest first. A type that leads to itself is met again and again, which is in the list and not in the count. */
  readonly others: readonly string[];
  readonly count: number;
  /** There are more than were looked for. */
  readonly isMore: boolean;
}

/** How many ways to one pair are told, and how many beginnings are tried to find them. */
export const MOST_PLACES = 64;
const MOST_TRIED = 20_000;

/** How much longer than the shortest a way may be that is told. */
const MOST_STEPS_MORE = 8;

/** The path of a place inside another. */
export const placeIn = (path: string, inside: string): string => (path === '' || inside === '' || inside.startsWith('[') ? `${path}${inside}` : `${path}.${inside}`);

/** The path from `path` to a place inside it. */
export const placeFrom = (path: string, place: string): string => {
  const inside = place.slice(path.length);
  return inside.startsWith('.') ? inside.slice(1) : inside;
};

export const stepsIn = (path: string): number => path.match(/[^.[\]]+|\[\]/g)?.length ?? 0;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Takes what was added with the fewest steps first. What is added is never nearer than what was taken last. */
class Shortest<T> {
  readonly #bySteps: T[][] = [];
  #at = 0;

  add(steps: number, each: T): void {
    (this.#bySteps[steps] ??= []).push(each);
  }

  /** Of those as near as each other the last one, so that a way is followed to its end before the next is begun. */
  next(): T | undefined {
    for (; this.#at < this.#bySteps.length; this.#at += 1) {
      const found = this.#bySteps[this.#at]?.pop();
      if (found !== undefined) return found;
    }
    return undefined;
  }
}

/** The shortest way from `root` to each pair it leads to, `root` among them; of two as short the first in the alphabet. */
export const shortestWays = (waysOf: (key: string) => readonly Way[], root: string): ReadonlyMap<string, string> => {
  const found = new Map<string, string>();
  const bySteps: Array<Array<{ key: string; path: string }>> = [[{ key: root, path: '' }]];
  for (let steps = 0; steps < bySteps.length; steps += 1) {
    for (const { key, path } of bySteps[steps] ?? []) {
      if (found.has(key)) continue;
      found.set(key, path);
      for (const { at, to } of [...waysOf(key)].sort((a, b) => cmp(a.at, b.at))) {
        if (found.has(to)) continue;
        const there = placeIn(path, at);
        (bySteps[steps + stepsIn(at)] ??= []).push({ key: to, path: there });
      }
    }
  }
  return found;
};

/** Something found in a pair, at `inside`; two with one `same` are one thing found twice. */
export interface Found<T> {
  readonly key: string;
  readonly inside: string;
  readonly same: string;
  readonly value: T;
}

/** That with every place it is at, the nearest first, and how many the others are. */
export interface Placed<T> {
  readonly key: string;
  readonly value: T;
  readonly all: readonly string[];
  readonly count: number;
  readonly isMore: boolean;
}

/** Each thing once. The same two types may be a pair twice, as what is sent and as a part of it. */
export const placedOnce = <T>(rows: Iterable<Found<T>>, placesOf: (key: string) => Places): Array<Placed<T>> => {
  const once = new Map<string, Placed<T>>();
  const known = new Map<string, Places>();
  for (const { key, inside, same, value } of rows) {
    const places = known.get(key) ?? placesOf(key);
    known.set(key, places);
    const all = [places.shortest, ...places.others].map((place) => placeIn(place, inside));
    const own: Placed<T> = { key, value, all, count: places.count, isMore: places.isMore };
    const other = once.get(same);
    if (other === undefined) {
      once.set(same, own);
      continue;
    }
    const [near, far] = stepsIn(all[0] as string) < stepsIn(other.all[0] as string) ? [own, other] : [other, own];
    // Inside what is sent as a whole it is there again only because that is in itself.
    const isAgain = near.all[0] === inside;
    once.set(same, { ...near, all: [...new Set([...near.all, ...far.all])], count: near.count + (isAgain ? 0 : far.count + 1), isMore: near.isMore || far.isMore });
  }
  return [...once.values()];
};

/** `elsewhere` of a report: how many other places there are, where there are any, and no more than are looked for. */
export const elsewhereOf = ({ count }: Pick<Placed<unknown>, 'count'>): { elsewhere?: number } => (count === 0 ? {} : { elsewhere: Math.min(count, MOST_PLACES) });

/** Every place of the pairs asked for. */
export const placesOver = (waysOf: (key: string) => readonly Way[], root: string): { reached: ReadonlyMap<string, string>; placesOf: (key: string) => Places } => {
  const reached = shortestWays(waysOf, root);
  const toRoot = new Map([...reached].map(([key, path]) => [key, stepsIn(path)]));
  const back = new Map<string, Array<{ from: string; at: string }>>();
  for (const from of reached.keys()) {
    const seen = new Set<string>();
    for (const { at, to } of waysOf(from)) {
      if (seen.has(`${at}\n${to}`)) continue;
      seen.add(`${at}\n${to}`);
      const into = back.get(to);
      if (into === undefined) back.set(to, [{ from, at }]);
      else into.push({ from, at });
    }
  }
  // Where there are more than are looked for, which of them are found is not to depend on what was declared first.
  for (const into of back.values()) into.sort((a, b) => cmp(a.at, b.at) || cmp(a.from, b.from));
  return {
    reached,
    placesOf: (key) => {
      const shortest = reached.get(key) ?? '';
      const most = stepsIn(shortest) + MOST_STEPS_MORE;
      const found = new Map<string, boolean>();
      const waiting = new Shortest<{ key: string; path: string; met: ReadonlySet<string>; isAgain: boolean }>();
      waiting.add(0, { key, path: '', met: new Set([key]), isAgain: false });
      let tried = 0;
      let next = waiting.next();
      for (; next !== undefined && tried < MOST_TRIED && found.size <= MOST_PLACES; next = waiting.next(), tried += 1) {
        const { key: here, path, met, isAgain } = next;
        if (here === root) found.set(path, found.get(path) === false ? false : isAgain);
        for (const { from, at } of back.get(here) ?? []) {
          const longer = placeIn(at, path);
          const steps = stepsIn(longer) + (toRoot.get(from) ?? 0);
          if (steps <= most) waiting.add(steps, { key: from, path: longer, met: new Set([...met, from]), isAgain: isAgain || met.has(from) });
        }
      }
      found.delete(shortest);
      const others = [...found.keys()].sort((a, b) => stepsIn(a) - stepsIn(b) || cmp(a, b)).slice(0, MOST_PLACES);
      return { shortest, others, count: others.filter((path) => found.get(path) === false).length, isMore: next !== undefined };
    },
  };
};
