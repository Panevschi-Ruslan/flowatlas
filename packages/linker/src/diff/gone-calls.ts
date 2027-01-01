/**
 * Which of the calls that were not read on the base side are not there on the
 * head side (R254).
 *
 * A call is known by its file and its text, since a line moves with every edit
 * above it. A graph names the first places of calls alike, by file and line, and
 * keeps a key of each other: so every one is asked, and one that is gone and was
 * not named is counted. One made before those were kept, or with too many, has
 * their number alone, which says how many are gone at the least: where one was
 * taken out and another put in and neither is named, nothing there tells.
 *
 * Two texts alike but for the values left out of them are told apart by the mark
 * of those. Python's calls had their values left out before there was one, so a
 * text without it is on one side only: all of that text are then compared by it
 * alone, which misses a value that was changed and names no call that was not.
 */
import { callKeyWithoutMark, messageCallKey, type MessageCallAt, type MessageCallsUnread } from '@flowatlas/core';
import { groupOf, marksOf, type Mark } from '../unread-ends.js';

type Groups = readonly MessageCallsUnread[];

const isCut = ({ calls, at }: MessageCallsUnread): boolean => calls > at.length;
/** Whether every call of it can be told from another. */
const isWhole = ({ calls, at, others = [] }: MessageCallsUnread): boolean => calls === at.length + others.length;

const allKeysOf = ({ at, others = [] }: MessageCallsUnread): readonly string[] => [...at.map(messageCallKey), ...others];

/** What the calls of both sides are compared by. */
interface Keys {
  readonly at: (at: MessageCallAt) => string;
  readonly all: (group: MessageCallsUnread) => readonly string[];
}

const keysFor = (groups: Groups): Keys => {
  const unmarked = new Set(groups.flatMap(allKeysOf).filter((key) => callKeyWithoutMark(key) === key));
  const comparable = (key: string): string => (unmarked.has(callKeyWithoutMark(key)) ? callKeyWithoutMark(key) : key);
  return { at: (at) => comparable(messageCallKey(at)), all: (group) => allKeysOf(group).map(comparable) };
};

const countOf = (keys: readonly string[]): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
};

/** How many of each key the first has and the second has not. */
const lessOf = (had: ReadonlyMap<string, number>, has: ReadonlyMap<string, number>) => (key: string): number => Math.max(0, (had.get(key) ?? 0) - (has.get(key) ?? 0));

const some = (service: string, count: number, group: MessageCallsUnread): Mark => ({
  service,
  what: `${count} of ${group.calls} calls${group.package === undefined ? '' : ` of ${group.package}`} that were not read, of which only the first ${group.at.length} are kept by their place`,
  count: 1,
});

/** The calls named that are gone, by the file each is in. Which of several that read alike in one file it was, their lines do not say. */
const namedGone = (service: string, group: MessageCallsUnread, { at: keyOf }: Keys, lostOf: (key: string) => number):readonly { readonly file: string; readonly lost: number; readonly marks: readonly Mark[] }[] => {
  const marks = marksOf(service, group);
  const keys = group.at.map(keyOf);
  return [...new Set(keys)].flatMap((key) => {
    const alike = marks.filter((_, i) => keys[i] === key);
    const lost = Math.min(alike.length, lostOf(key));
    const [first] = alike;
    if (first === undefined || lost === 0) return [];
    const { file = '', what } = first;
    return [{ file, lost, marks: lost === alike.length ? alike.map((mark): Mark => ({ ...mark, count: 1 })) : [{ service, what: `${lost} of ${alike.length} in ${file}: ${what}`, count: 1 }] }];
  });
};

/** Where every call of both sides has a key. */
const goneByKey = (service: string, group: MessageCallsUnread, base: Groups, head: Groups, keys: Keys): readonly Mark[] => {
  const [mine, had, has] = [countOf(keys.all(group)), countOf(base.flatMap(keys.all)), countOf(head.flatMap(keys.all))];
  const lostOf = lessOf(had, has);
  const lost = [...mine].reduce((sum, [key, count]) => sum + Math.min(count, lostOf(key)), 0);
  if (lost === group.calls) return marksOf(service, group);
  const named = namedGone(service, group, keys, lostOf);
  const unnamed = lost - named.reduce((sum, each) => sum + each.lost, 0);
  return [...named.flatMap(({ marks }) => marks), ...(unnamed > 0 ? [some(service, unnamed, group)] : [])];
};

/** Whether one in this file comes before the last place that is kept, and so would be kept itself. */
const isKept = (file: string, group: MessageCallsUnread): boolean => !isCut(group) || file < (group.at.at(-1)?.file ?? '');

/** By the places that are named and the number of all. */
const goneByNumber = (service: string, group: MessageCallsUnread, base: Groups, head: Groups, keys: Keys): readonly Mark[] => {
  const id = groupOf(group);
  const now = head.find((each) => groupOf(each) === id);
  const elsewhere = (groups: Groups): Groups => groups.filter((each) => groupOf(each) !== id);
  const named = (groups: Groups): ReadonlyMap<string, number> => countOf(groups.flatMap(({ at }) => at.map(keys.at)));
  const [had, has] = [named(base), named(head)];
  // One whose package is known now is of another kind and is the same call.
  const movedTo = lessOf(named(elsewhere(head)), named(elsewhere(base)));
  const isRekinded = group.at.some((each) => movedTo(keys.at(each)) > 0);
  const callsOf = (groups: Groups, like: MessageCallsUnread): number => groups.find((each) => groupOf(each) === groupOf(like))?.calls ?? 0;
  const rekinded = isRekinded ? elsewhere(head).reduce((sum, each) => sum + Math.max(0, each.calls - callsOf(base, each)), 0) : 0;
  const left = (now?.calls ?? 0) + rekinded;
  if (left === 0) return marksOf(service, group);

  const isSure = (file: string): boolean => (now === undefined || isKept(file, now)) && !(isRekinded && elsewhere(head).some(isCut));
  const all = namedGone(service, group, keys, lessOf(had, has));
  const [gone, unsure] = [all.filter(({ file }) => isSure(file)), all.filter(({ file }) => !isSure(file))];
  const numberOf = (each: typeof all): number => each.reduce((sum, { lost }) => sum + lost, 0);
  const newOf = lessOf(has, had);
  const added = [...new Set((now?.at ?? []).filter(({ file }) => isKept(file, group)).map(keys.at))].reduce((sum, key) => sum + newOf(key), 0);
  const rest = group.calls + added - left - numberOf(gone);
  const sure = gone.flatMap(({ marks }) => marks);
  if (rest <= 0) return sure;
  return !isCut(group) && unsure.length > 0 && rest >= numberOf(unsure) ? [...sure, ...unsure.flatMap(({ marks }) => marks)] : [...sure, some(service, rest, group)];
};

/** Those of one kind, `group` of the base side, that are gone from the service. */
export const goneOfGroup = (service: string, group: MessageCallsUnread, base: Groups, head: Groups): readonly Mark[] =>
  ([...base, ...head].every(isWhole) ? goneByKey : goneByNumber)(service, group, base, head, keysFor([...base, ...head]));
