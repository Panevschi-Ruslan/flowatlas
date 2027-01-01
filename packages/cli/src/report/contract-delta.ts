/**
 * What this revision did to the contract findings, rather than how many there are.
 *
 * A project with a backlog of drift has a hundred findings before anybody
 * touches it, and a check that fails on all of them fails on every branch and
 * is therefore switched off within a week. What a reviewer needs is the four
 * words: new, fixed, still there, excused.
 */
import { comparePlaces, crossingsOf, findingKey, foundAtOf, lineFreeKey, placeOfFinding, stepsIn, withoutLine, type ContractFinding, type ContractReport } from '@flowatlas/contracts';
import { isEntryId, type ProjectGraph } from '@flowatlas/core';
import type { DiffContracts } from '@flowatlas/linker';

/** The graphs the two reports were made of. */
interface ComparedGraphs {
  readonly base: ProjectGraph;
  readonly head: ProjectGraph;
}

const byPlace = (a: ContractFinding, b: ContractFinding): number => comparePlaces(placeOfFinding(a), placeOfFinding(b));

/** How bad it is and where in the type it is: what makes one that was there a new break. */
const stateOf = (finding: ContractFinding): readonly string[] => [finding.severity, JSON.stringify(foundAtOf(finding)?.places ?? [])];

/** The two ends and the functions they stand in, without what is said of the type. */
const endsAlone = (finding: ContractFinding): ContractFinding => ({ ...finding, typeId: '', field: '' });

/**
 * The same without the function that serves a route: the route says which it is,
 * whatever serves it, and has one in a graph. A handler of a channel is left:
 * a service may have several of one.
 */
const byRoute = (finding: ContractFinding): ContractFinding => {
  if (!isEntryId(finding.edge.to)) return finding;
  const end = finding.direction === 'request' ? 'receiver' : 'sender';
  return { ...finding, [end]: { ...finding[end], symbol: '' } };
};

/** Every function there is on a side, one that sends and takes nothing too: the graph has those, and a report alone does not. */
const functionsIn = (report: ContractReport, graph: ProjectGraph | undefined): ReadonlySet<string> =>
  new Set([...(graph?.nodes ?? []).map(({ id }) => id), ...crossingsOf(report).flatMap(({ sender, receiver }) => [sender.symbol, receiver.symbol])].map(withoutLine));

/** The functions of the two ends that `others` has as well, so that neither of them is one of another name there. */
const keptIn = (others: ReadonlySet<string>, { sender, receiver }: ContractFinding): readonly string[] =>
  [sender, receiver].map(({ symbol }) => withoutLine(symbol)).map((name) => (others.has(name) ? name : ''));

/**
 * Which finding of the base each finding of the head is, one to one (R243).
 *
 * A call's id has the line it is written at, so one that moved has another, and
 * may have the one its neighbour had. It is the same finding where it is in the
 * same function; two that nothing but the line tells apart are taken by what
 * they are, and then in the order they are written, one as bad as it is first,
 * so where one of them is gone, one is. Where the
 * function has another name it is the same only where it stands as it stood, and
 * neither side has the other's name.
 */
const sameFindings = (before: ContractReport, now: ContractReport, graphs: Partial<ComparedGraphs>): ReadonlyMap<ContractFinding, ContractFinding> => {
  // Excused on the head side, which is the side that ships. Never counted
  // against the change, and never left out of the report either (plan §7).
  const [base, head] = [before.findings, [...now.findings, ...now.ignored]];
  const [then, since] = [functionsIn(before, graphs.base), functionsIn(now, graphs.head)];
  const isOfBase = new Set(base);
  const found = new Map<ContractFinding, ContractFinding>();
  const taken = new Set<ContractFinding>();
  const byKey = (partsOf: (finding: ContractFinding) => readonly string[]): void => {
    const were = new Map<string, ContractFinding[]>();
    for (const finding of base.filter((each) => !taken.has(each)).sort(byPlace)) {
      const key = JSON.stringify(partsOf(finding));
      const same = were.get(key);
      if (same === undefined) were.set(key, [finding]);
      else same.push(finding);
    }
    for (const finding of head.filter((each) => !found.has(each)).sort(byPlace)) {
      const same = were.get(JSON.stringify(partsOf(finding))) ?? [];
      const asBad = same.findIndex(({ severity }) => severity === finding.severity);
      const [was] = same.splice(Math.max(asBad, 0), 1);
      if (was === undefined) continue;
      found.set(finding, was);
      taken.add(was);
    }
  };
  const placeless = (finding: ContractFinding): string => lineFreeKey(byRoute(finding));
  byKey((finding) => [findingKey(finding), placeless(finding), ...stateOf(finding)]);
  byKey((finding) => [placeless(finding), ...stateOf(finding)]);
  byKey((finding) => [findingKey(finding), placeless(finding)]);
  byKey((finding) => [placeless(finding)]);
  byKey((finding) => [findingKey(finding), ...keptIn(isOfBase.has(finding) ? since : then, byRoute(finding))]);
  // The same mismatch of the same two types is said at another place where the nearest way to them is another.
  byKey((finding) => {
    const { expected, actual } = finding;
    const within = foundAtOf(finding)?.within;
    return within === undefined ? [placeless(finding)] : [placeless(endsAlone(finding)), String(expected), String(actual), within];
  });
  return found;
};

/** Whether a mismatch is where it was not: it is one finding however many places have it, and a new one is a new break (R259). */
const isSpread = (finding: ContractFinding, was: ContractFinding): boolean => {
  const [now, before] = [foundAtOf(finding), foundAtOf(was)];
  if (now === undefined || before === undefined) return false;
  // Only the nearest are listed where there are many, so of one further away it is not known whether it was there.
  const furthest = before.isMore ? Math.max(...before.places.map(stepsIn)) : Infinity;
  return now.places.some((place) => !before.places.includes(place) && stepsIn(place) < furthest);
};

/** Whether nothing there failed a build before: what made a warning of an error may be gone, and the break is then this change's (R262). */
const isRaised = (finding: ContractFinding, was: ContractFinding): boolean => finding.severity === 'error' && was.severity !== 'error';

/**
 * The two reports read against each other.
 *
 * With a base another version read (R242), one that is gone may be one this
 * version does not make of the same code: it is not compared, and not fixed.
 * Without the graphs, a function that sent and took nothing is not known to have been there.
 */
export const classifyContracts = (base: ContractReport, head: ContractReport, isOtherVersion = false, graphs: Partial<ComparedGraphs> = {}): DiffContracts => {
  const was = sameFindings(base, head, graphs);
  // A finding that is gone because somebody annotated it is not a finding
  // that was fixed. The two shapes still disagree; a person decided the
  // disagreement is deliberate. Counting it as fixed would let a branch that
  // annotated a break read as a branch that repaired one.
  const kept = new Set(was.values());
  const gone = base.findings.filter((finding) => !kept.has(finding));
  const isNew = (finding: ContractFinding): boolean => {
    const same = was.get(finding);
    return same === undefined || isSpread(finding, same) || isRaised(finding, same);
  };
  // One that was there is new for what it is now, which its place alone does not tell.
  const said = (finding: ContractFinding): ContractFinding => {
    const same = was.get(finding);
    return same === undefined || !isRaised(finding, same) ? finding : { ...finding, message: `${finding.message} (${same.severity === 'warning' ? 'a warning' : 'an info row'} before)` };
  };
  return {
    new: head.findings.filter(isNew).map(said),
    fixed: isOtherVersion ? [] : gone,
    preexisting: head.findings.filter((finding) => !isNew(finding)),
    ignored: head.ignored,
    ...(isOtherVersion ? { notCompared: gone } : {}),
  };
};

/**
 * Whether this revision introduced something that breaks.
 *
 * Only `new`, and only `error`. A pre-existing error is somebody else's
 * problem and an excused one is nobody's.
 */
export const contractBreaks = (contracts: DiffContracts): ContractFinding[] =>
  contracts.new.filter((finding) => finding.severity === 'error');
