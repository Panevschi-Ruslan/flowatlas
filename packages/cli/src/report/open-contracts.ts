/**
 * What the contracts of a change leave open, in the words the documents have
 * for it (R259): crossings with more types than are compared, or whose ends
 * read a type in two states and would not agree in one (R262), and mismatches
 * a base side read by an earlier flowatlas could not have had.
 */
import { crossingsOf, isReadLess, lookupOf, type ContractFinding, type ContractReport, type Crossing, type LeftOpen } from '@flowatlas/contracts';
import { isChannelId, isEntryId, KNOWN_META, PARAM_PLACEHOLDER, type ProjectGraph } from '@flowatlas/core';
import type { DiffContracts, SpecUncompared } from '@flowatlas/linker';
import { crossingKey } from './behind-ends.js';

const PART: Readonly<Record<ContractFinding['direction'], string>> = { request: 'body', response: 'response', payload: 'payload' };

const rowOf = (
  graph: ProjectGraph,
  { edge, direction, sender, receiver }: Pick<ContractFinding, 'edge' | 'direction' | 'sender' | 'receiver'>,
  field: string,
  behind: SpecUncompared['behind'],
): SpecUncompared => {
  const at = graph.nodes.find(({ id }) => id === sender.symbol);
  const route = graph.nodes.find(({ id, kind }) => id === edge.to && kind === 'http');
  const [type] = /type:[^#]+#\w+/.exec(sender.typeId ?? '') ?? [];
  return {
    service: sender.service,
    operation: route?.label ?? edge.to,
    field: field === '' ? PART[direction] : `${PART[direction]}.${field}`,
    side: 'both',
    ...(at?.file === undefined ? {} : { file: at.file }),
    ...(at?.line === undefined ? {} : { line: at.line }),
    users: [receiver.service],
    ...(type === undefined ? {} : { type }),
    behind,
  };
};

const joined = (a: SpecUncompared, b: SpecUncompared): SpecUncompared => {
  const usedAt = [...new Map([...(a.usedAt ?? []), ...(b.usedAt ?? [])].map((each) => [JSON.stringify([each.service, each.file, each.line]), each])).values()];
  return { ...a, users: [...new Set([...a.users, ...b.users])].sort(), ...(usedAt.length === 0 ? {} : { usedAt }) };
};

/**
 * The rows with each place in one of them, and everybody who uses it. A place
 * is found once for each rule that says something of it, once for each other
 * end, and once for each document a message is written in.
 */
export const oncePerPlace = (rows: readonly SpecUncompared[]): SpecUncompared[] => {
  const found = new Map<string, SpecUncompared>();
  for (const row of rows) {
    const { users: _users, usedAt: _usedAt, ...place } = row;
    const key = JSON.stringify(Object.entries(place).sort(([a], [b]) => (a < b ? -1 : 1)));
    const known = found.get(key);
    found.set(key, known === undefined ? row : joined(known, row));
  }
  return [...found.values()];
};

/**
 * What is not known of the other end, without the places a document says the
 * same of: where nothing was kept of a type, nothing was at either end, and
 * the row of the service names who uses it.
 */
export const notSaidOf = (documents: readonly SpecUncompared[], others: readonly SpecUncompared[]): SpecUncompared[] =>
  others.filter((row) => !(row.behind === 'unknown' && documents.some(({ behind, operation, field, users }) => behind === 'unknown' && operation === row.operation && field === row.field && users.includes(row.service))));

/** Whether a graph has what the text of a type does not say, which an earlier flowatlas did not keep. */
export const keepsKnown = ({ types }: ProjectGraph): boolean => Object.values(types).some(({ meta }) => meta?.[KNOWN_META] !== undefined);

const groupedBy = (crossings: Iterable<Crossing>, keyOf: (crossing: Crossing) => string): Map<string, Crossing[]> => {
  const groups = new Map<string, Crossing[]>();
  for (const crossing of crossings) {
    const key = keyOf(crossing);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [crossing]);
    else group.push(crossing);
  }
  return groups;
};

/** What a crossing is about, wherever the code at either end is written. One of no route and no channel is known by its place alone. */
const aboutKey = ({ edge, channel, direction, sender, receiver }: Crossing): string => {
  const routes = [channel ?? '', edge.from, edge.to].filter((id) => isEntryId(id) || isChannelId(id));
  return JSON.stringify([edge.type, routes.length > 0 ? routes : [edge.from, edge.to], direction, sender.service, receiver.service]);
};

/** Takes one of the crossings with an input out of a list, where it has one. */
const taken = (from: Crossing[], input: string): boolean => {
  const at = from.findIndex((crossing) => crossing.input?.() === input);
  if (at >= 0) from.splice(at, 1);
  return at >= 0;
};

/**
 * The crossings that were not compared, with those among them that are what
 * they were. One with the same at both ends as before has nothing new in it,
 * looked at or not: only one that is new, or with another type at an end,
 * leaves something open.
 *
 * One is found again by its place. Where its file has another name it is found
 * by what it is about, among those whose place is gone: one that is still
 * there says nothing of another.
 */
const leftIn = (was: ContractReport, now: ContractReport): { open: Crossing[]; asBefore: Set<Crossing> } => {
  const all = crossingsOf(now);
  const open = all.filter(({ left }) => left !== undefined);
  const asBefore = new Set<Crossing>();
  if (open.length === 0) return { open, asBefore };
  const known = new Map<Crossing, string | undefined>();
  const inputOf = (crossing: Crossing): string | undefined => {
    if (!known.has(crossing)) known.set(crossing, crossing.input?.());
    return known.get(crossing);
  };
  const withInput = (crossings: readonly Crossing[]): Crossing[] => crossings.map((crossing) => (crossing.input === undefined ? crossing : { ...crossing, input: () => inputOf(crossing) ?? '' }));

  const before = groupedBy(crossingsOf(was), crossingKey);
  const moved: Crossing[] = [];
  const gone: Crossing[] = [];
  for (const [key, here] of groupedBy(all, crossingKey)) {
    const there = withInput(before.get(key) ?? []);
    before.delete(key);
    const others = here.filter((crossing) => {
      const input = inputOf(crossing);
      const isSame = input !== undefined && taken(there, input);
      if (isSame) asBefore.add(crossing);
      return !isSame;
    });
    // As many as were at this place are still there, with another type; only what is beyond them came or went.
    const stayed = Math.min(there.length, others.length);
    gone.push(...there.slice(stayed));
    moved.push(...others.slice(stayed));
  }
  gone.push(...[...before.values()].flatMap(withInput));
  const perhaps = groupedBy(gone, aboutKey);
  for (const crossing of moved) {
    const input = inputOf(crossing);
    if (input !== undefined && taken(perhaps.get(aboutKey(crossing)) ?? [], input)) asBefore.add(crossing);
  }
  return { open, asBefore };
};

const LEFT_AS: Readonly<Record<LeftOpen, SpecUncompared['behind']>> = { many: 'large', place: 'several', states: 'states' };

/** The rows of a crossing that was not compared to its end: one of the whole, or one for each place that would be wrong once services are built again. */
const rowsLeft = (graph: ProjectGraph, crossing: Crossing): SpecUncompared[] => {
  const { left, onceBuilt } = crossing;
  if (left === undefined) return [];
  if (onceBuilt === undefined) return [rowOf(graph, crossing, '', LEFT_AS[left])];
  return onceBuilt.at.map((field) => ({ ...rowOf(graph, crossing, field, LEFT_AS[left]), build: [...onceBuilt.build] }));
};

/**
 * The rows of the crossings that were not compared: those that are new or
 * changed, and those that are what they were. `isUnkept` where an earlier
 * flowatlas read the base side and kept nothing of what a type is where it is
 * written, which has a row of its own.
 */
export const notComparedOf = (was: ContractReport, now: ContractReport, head: ProjectGraph, isUnkept = false): { open: SpecUncompared[]; asBefore: SpecUncompared[] } => {
  const { open: all, asBefore } = leftIn(was, now);
  const open = isUnkept ? all.filter(({ left }) => left !== 'place') : all;
  const rowsOf = (crossings: readonly Crossing[]): SpecUncompared[] => crossings.flatMap((crossing) => rowsLeft(head, crossing));
  return { open: rowsOf(open.filter((crossing) => !asBefore.has(crossing))), asBefore: rowsOf([...asBefore]) };
};

/** An operation as the graph names it, `GET /items/:param`, where a document has the names of what is in its path, `GET /items/{id}`. */
export const withoutNames = (operation: string): string => operation.replace(/\{[^{}]*\}/g, PARAM_PLACEHOLDER);

/** Whether two rows are of one place between the same two services, whichever of them each row is of. */
const isAtPlace = (a: SpecUncompared, b: SpecUncompared): boolean =>
  withoutNames(a.operation) === withoutNames(b.operation) &&a.field === b.field && [a.service, ...a.users].filter((name) => name === b.service || b.users.includes(name)).length > 1;

/**
 * The rows of the documents with those of the contracts, each place said once:
 * a document only knows that a type says nothing where the contracts know that
 * it may be one of several, and one that says what changed there says more.
 */
export const withContracts = (documents: readonly SpecUncompared[], contracts: readonly SpecUncompared[]): SpecUncompared[] => {
  const added = contracts.filter((row) => !(row.behind === 'several' && documents.some((other) => other.behind !== undefined && isAtPlace(row, other))));
  const isSaid = (row: SpecUncompared): boolean => row.behind === undefined && row.users.every((user) => added.some((other) => other.behind === 'several' && isAtPlace({ ...row, users: [user] }, other)));
  return oncePerPlace([...documents.filter((row) => !isSaid(row)), ...added]);
};

const kept = new WeakMap<object, readonly SpecUncompared[]>();

/** Keeps beside a report which crossings were not compared and are what they were, which is no news and no part of it. */
export const keepUnchanged = <Report extends object>(report: Report, rows: readonly SpecUncompared[]): Report => {
  kept.set(report, rows);
  return report;
};

export const unchangedIn = (report: object): readonly SpecUncompared[] => kept.get(report) ?? [];

/** One side's graph with the report made of it. */
export interface Checked {
  readonly graph: ProjectGraph;
  readonly report: ContractReport;
}

/**
 * Whether the base side has a finding's crossing and read less of a type at an
 * end of it than the head side did (R256): it could not have had the finding.
 * One that is at no crossing of the base is of a call that is new.
 */
const readLessIn = (base: Checked, head: Checked): ((finding: ContractFinding) => boolean) => {
  const [was, now] = [lookupOf(base.graph), lookupOf(head.graph)];
  const [then, since] = [crossingsOf(base.report), crossingsOf(head.report)];
  const [atPlace, about, here] = [groupedBy(then, crossingKey), groupedBy(then, aboutKey), groupedBy(since, crossingKey)];
  return (finding) => {
    const crossing = here.get(crossingKey(finding))?.[0];
    const before = atPlace.get(crossingKey(finding)) ?? (crossing === undefined ? undefined : about.get(aboutKey(crossing))) ?? [];
    return before.some((each) => isReadLess({ lookup: was, crossing: each }, { lookup: now, crossing: finding }, finding.field));
  };
};

/**
 * The findings of a head side without those the base side, read by another
 * flowatlas, could not have had: in what is under any key of an object, where
 * that one kept nothing of it, and on a type it read less of (R256). Whether
 * they are new is not known, and they are said as that. One that breaks nobody
 * is left out.
 */
export const withoutUnseen = (contracts: DiffContracts, base: Checked, { graph: head, report }: Checked): { contracts: DiffContracts; unseen: SpecUncompared[] } => {
  if (contracts.new.length === 0) return { contracts, unseen: [] };
  const isUnkept = !keepsKnown(base.graph);
  const isReadLessThen = readLessIn(base, { graph: head, report });
  const found = new Set(contracts.new.filter((finding) => (isUnkept && finding.field.split('.').some((step) => step.startsWith('*'))) || isReadLessThen(finding)));
  if (found.size === 0) return { contracts, unseen: [] };
  const isUnseen = (finding: ContractFinding): boolean => found.has(finding);
  return {
    contracts: { ...contracts, new: contracts.new.filter((finding) => !isUnseen(finding)) },
    unseen: oncePerPlace(contracts.new.filter((finding) => isUnseen(finding) && finding.severity !== 'info').map((finding) => rowOf(head, finding, finding.field, 'apart'))),
  };
};
