/**
 * Which caller of an operation was which before (R243).
 *
 * A request's id holds the line it is written at, so one that only moved has
 * another, and may even have the one its neighbour had. It is known by the
 * function it stands in first; where that has another name, by what else is
 * known of the function; then by its place, its file and its service.
 */
import type { SpecCaller } from '@flowatlas/linker';

export interface CallerFacts {
  /** The function a caller stands in, or its own id where it is one. */
  ownerOf: (side: 'base' | 'head', caller: SpecCaller) => string;
  /** What is known of that function but for its name and its place. */
  likenessOf: (side: 'base' | 'head', caller: SpecCaller) => string;
  /** How much of what it sends and takes was read, the more the higher. */
  readOf: (side: 'base' | 'head', caller: SpecCaller) => number;
}

/** Those with a key; one with none is in no group. */
const grouped = (callers: readonly SpecCaller[], keyOf: (caller: SpecCaller) => string | undefined): Map<string, SpecCaller[]> => {
  const groups = new Map<string, SpecCaller[]>();
  for (const caller of callers) {
    const key = keyOf(caller);
    if (key === undefined) continue;
    const same = groups.get(key);
    if (same === undefined) groups.set(key, [caller]);
    else same.push(caller);
  }
  return groups;
};

/** Each caller there is now with the one it was, one to one; one that is new has none. Both sides come in the order they are written in. */
export const sameCallers = (before: readonly SpecCaller[], now: readonly SpecCaller[], { ownerOf, likenessOf, readOf }: CallerFacts): ReadonlyMap<SpecCaller, SpecCaller> => {
  const found = new Map<SpecCaller, SpecCaller>();
  const taken = new Set<SpecCaller>();
  const byKey = (keyOf: (side: 'base' | 'head', caller: SpecCaller) => string | undefined): void => {
    const were = grouped(before.filter((each) => !taken.has(each)), (caller) => keyOf('base', caller));
    const are = grouped(now.filter((each) => !found.has(each)), (caller) => keyOf('head', caller));
    for (const [key, group] of are) {
      const olds = were.get(key) ?? [];
      // As many as before: each is where it was among them. Else which one came or went is not known, and those most is
      // read of are paired first, so that where less is read than before, one of them is said to be read no more.
      const isAsMany = olds.length === group.length;
      const inOrder = (side: 'base' | 'head', callers: readonly SpecCaller[]): readonly SpecCaller[] => (isAsMany ? callers : [...callers].sort((a, b) => readOf(side, b) - readOf(side, a)));
      const left = inOrder('base', olds);
      inOrder('head', group).forEach((is, at) => {
        const was = left[at];
        if (was === undefined) return;
        found.set(is, was);
        taken.add(was);
      });
    }
  };
  const inFile = (caller: SpecCaller): string => JSON.stringify([caller.service, caller.file]);
  const inService = (caller: SpecCaller): string => caller.service;
  byKey((side, caller) => JSON.stringify([caller.service, ownerOf(side, caller)]));
  // Where one is gone or new among those of another name, one that is like it or stands where it stood may still be
  // either: a function that was read may have been given what the other takes. Then nothing but how much is read counts.
  const isAsManyIn = (scopeOf: (caller: SpecCaller) => string): ((caller: SpecCaller) => boolean) => {
    const more = new Map<string, number>();
    const count = (callers: readonly SpecCaller[], by: number): void => callers.forEach((each) => more.set(scopeOf(each), (more.get(scopeOf(each)) ?? 0) + by));
    count(before.filter((each) => !taken.has(each)), -1);
    count(now.filter((each) => !found.has(each)), 1);
    return (caller) => more.get(scopeOf(caller)) === 0;
  };
  const [isEvenInFile, isEvenInService] = [isAsManyIn(inFile), isAsManyIn(inService)];
  const isEven = (caller: SpecCaller): boolean => isEvenInFile(caller) || isEvenInService(caller);
  byKey((side, caller) => (isEven(caller) ? JSON.stringify([inFile(caller), likenessOf(side, caller)]) : undefined));
  byKey((_side, caller) => (isEven(caller) ? JSON.stringify([inFile(caller), caller.id]) : undefined));
  byKey((_side, caller) => inFile(caller));
  byKey((side, caller) => (isEvenInService(caller) ? JSON.stringify([caller.service, likenessOf(side, caller)]) : undefined));
  byKey((_side, caller) => inService(caller));
  return found;
};
