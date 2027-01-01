/**
 * Whether deploying the candidate side is safe, read off the comparison of
 * the deployed side with it (P117).
 *
 * The comparison is `diff`'s, so `check` and `diff` cannot disagree about
 * what changed: only who is asked differs. A reason is something the
 * candidate introduces against what runs - a contract error, a violation of
 * an architecture rule at `error`, a call or a channel end left with nothing
 * to join. What the deployed side already does wrong is somebody else's
 * incident (D1): listed under `already`, never failing the run.
 */
import { lineFreeKey, type ContractFinding } from '@flowatlas/contracts';
import type { Confidence, GraphEdge, GraphNode, Unresolved } from '@flowatlas/core';
import {
  edgeKeyOf,
  NEVER_PRODUCED,
  perhapsSaid,
  ruleFailures,
  settledSaid,
  type CheckPlace,
  type CheckReason,
  type CheckRefusal,
  type DiffReport,
  type LostJoin,
  type RuleViolation,
  type SpecChange,
  type SpecChangeKind,
  type SpecUseReader,
} from '@flowatlas/linker';
import { KEYS } from '../sarif/fingerprints.js';
import { partyPlace } from '../sarif/contracts.js';
import { bare, checkPlace, excusedBy, NO_TARGET_REASONS, openOf, placeSaid, type FieldUse, type OpenOptions } from './check-open.js';
import { contractBreaks } from './contract-delta.js';
import { ruleBreaks } from './rule-delta.js';

/** One side's graph, as much of it as a reason is placed and weighed with. */
export interface CheckGraph {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  unresolved?: readonly Unresolved[];
}

/** A graph looked up by node id and by edge key. */
interface Indexed {
  node(id: string): GraphNode | undefined;
  edge(from: string, type: string, to: string): GraphEdge | undefined;
}

const indexOf = (graph: CheckGraph): Indexed => {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const edges = new Map(graph.edges.map((edge) => [edgeKeyOf(edge), edge]));
  return {
    node: (id) => nodes.get(id),
    edge: (from, type, to) => edges.get(edgeKeyOf({ from, type, to })),
  };
};

const placeOfNode = (node: GraphNode | undefined): CheckPlace | undefined =>
  node?.file === undefined ? undefined : { service: node.repo, file: node.file, ...(node.line === undefined ? {} : { line: node.line }) };

const heuristic = (confidence: Confidence): boolean => confidence === 'heuristic';

/** A contract finding as a reason: placed at the sender, weighed by the edge it was checked along. */
const contractReason = (finding: ContractFinding, graph: Indexed): CheckReason => {
  const confidence = graph.edge(finding.edge.from, finding.edge.type, finding.edge.to)?.confidence ?? 'static';
  const placeOfParty = (party: ContractFinding['sender']): CheckPlace | undefined => {
    const placed = partyPlace(party, graph);
    return checkPlace(placed?.service ?? party.service, placed?.file, placed?.line);
  };
  const at = placeOfParty(finding.sender);
  const other = placeOfParty(finding.receiver);
  return {
    kind: 'contract',
    code: finding.kind,
    message: `${finding.sender.service} → ${finding.receiver.service}: ${finding.message}${heuristic(confidence) ? ' (along a guessed edge)' : ''}`,
    key: lineFreeKey(finding),
    service: finding.sender.service,
    ...(at === undefined ? {} : { at }),
    ...(other === undefined ? {} : { other }),
    confidence,
    heuristic: heuristic(confidence),
  };
};

const ruleReason = (violation: RuleViolation): CheckReason => ({
  kind: 'rule',
  code: violation.rule,
  message: `${violation.rule}: ${violation.message}${violation.heuristic ? ' (along a guessed edge)' : ''}`,
  key: violation.key,
  service: violation.fromService,
  ...(violation.at === undefined
    ? {}
    : { at: { service: violation.at.service, file: violation.at.file, ...(violation.at.line === undefined ? {} : { line: violation.at.line }) } }),
  confidence: violation.confidence,
  heuristic: violation.heuristic,
});

const channelName = (id: string, graph: Indexed): string => graph.node(id)?.label ?? id.replace(/^channel:/, '');

/** What each kind of lost join is, said of the deploy rather than of a branch. */
const JOIN_SAY: Readonly<Record<LostJoin['kind'], (join: LostJoin, caller: string, target: string) => string>> = {
  // A request's own label is the route it asks for, so it is said once.
  'target-gone': (join, caller, target) =>
    `${join.service}${caller === target ? '' : ` ${caller}`} calls ${target}${join.targetService === null ? '' : ` on ${join.targetService}`}, which ${join.targetRemoved ? 'is gone' : 'it no longer reaches'} after this deploy (now ${join.now})`,
  'no-producer': (join, caller, target) =>
    join.now === NEVER_PRODUCED
      ? `${join.service} ${caller} is a new handler of ${target}, which nothing deployed publishes`
      : `${join.service} ${caller} handles ${target}, which nothing deployed publishes after this deploy`,
  'no-consumer': (join, caller, target) => `${join.service} ${caller} publishes ${target}, which nothing deployed handles after this deploy`,
};

/** The edge a lost join is weighed by: the deployed side's request, or the candidate's remaining end. */
const joinEdge = (join: LostJoin, deployed: Indexed, candidate: Indexed): GraphEdge | undefined => {
  if (join.kind === 'target-gone') return deployed.edge(join.caller, join.edge, join.target);
  if (join.edge === 'consumes') return candidate.edge(join.target, 'consumes', join.caller);
  return candidate.edge(join.caller, 'emits', join.target);
};

const joinReason = (join: LostJoin, deployed: Indexed, candidate: Indexed): CheckReason => {
  const callerNode = candidate.node(join.caller) ?? deployed.node(join.caller);
  const confidence = joinEdge(join, deployed, candidate)?.confidence ?? 'static';
  const target = join.kind === 'target-gone' ? (deployed.node(join.target)?.label ?? join.target) : channelName(join.target, candidate.node(join.target) === undefined ? deployed : candidate);
  const at = placeOfNode(callerNode);
  return {
    kind: 'join',
    code: join.kind,
    message: `${JOIN_SAY[join.kind](join, callerNode?.label ?? join.caller, target)}${heuristic(confidence) ? ' (along a guessed edge)' : ''}`,
    key: `join|${KEYS.join(join)}`,
    service: join.service === '' ? null : join.service,
    ...(at === undefined ? {} : { at }),
    confidence,
    heuristic: heuristic(confidence),
  };
};

/**
 * A request the candidate side added that joins no route anything deployed
 * serves: a join never made rather than one lost, read off the gap ids the
 * candidate has and the deployed side does not. A caller that lost its
 * target is `target-gone` already and not said twice.
 */
const noTargetReasons = (report: DiffReport, candidate: Indexed): CheckReason[] => {
  const lost = new Set(report.joins.lost.filter((join) => join.kind === 'target-gone').map((join) => join.caller));
  return report.unresolved.added
    .filter((ref) => ref.kind === 'gap' && NO_TARGET_REASONS.has(ref.reason) && (ref.node === undefined || !lost.has(ref.node)))
    .map((ref) => {
      const label = ref.node === undefined ? undefined : candidate.node(ref.node)?.label;
      return {
        kind: 'join',
        code: 'no-target',
        message: `${ref.service} ${label === undefined ? 'makes a request' : `calls ${label}`}, which nothing deployed serves (${ref.reason})`,
        key: `join|no-target|${ref.id}`,
        service: ref.service,
        at: { service: ref.service, file: ref.file, ...(ref.line === undefined ? {} : { line: ref.line }) },
        confidence: 'static',
        heuristic: false,
      };
    });
};

/* ── fields (R241) ── */

/** Changes said of a field that are of no field: a status, a guard. Listed by the diff, and no question of a field. */
const NOT_A_FIELD: ReadonlySet<SpecChangeKind> = new Set(['response-status-removed', 'response-status-added', 'security-added']);

/** Each use once: a publish is written for its channel and again for its type of message, each with a consumer of its own for one line of code. */
const fieldUses = (report: DiffReport): FieldUse[] => {
  const uses = new Map<string, FieldUse>();
  for (const change of report.spec?.changes ?? []) {
    if (change.field === null || NOT_A_FIELD.has(change.kind)) continue;
    for (const reader of change.use?.readers ?? []) {
      const at = checkPlace(reader.service, reader.file, reader.line);
      const key = `${change.kind}|${change.service}|${change.operation.split('#')[0]}|${change.field}|${at?.line === undefined ? reader.id : placeSaid(at)}`;
      const held = uses.get(key);
      // The louder of the two, where one of them was read further.
      if (held === undefined || (held.reader.level !== 'error' && reader.level === 'error')) uses.set(key, { change, reader });
    }
  }
  return [...uses.values()];
};

const fieldKey = (change: SpecChange, reader: SpecUseReader): string => `field|${change.kind}|${change.service}|${change.format}|${change.field}|${reader.id}`;

/** Whether one of the findings is of this field between these two ends. */
const isCovered = ({ change, reader }: FieldUse, findings: readonly ContractFinding[]): boolean =>
  findings.some((finding) => (finding.edge.from === reader.id || finding.edge.to === reader.id) && [finding.sender.service, finding.receiver.service].includes(change.service) && bare(finding.field) === bare(change.field ?? ''));

/** Where the operation is in what ships, or where it was. */
const operationPlace = (change: SpecChange): CheckPlace | undefined => {
  const anchor = change.use?.anchor;
  return checkPlace(change.service, anchor?.file ?? change.place?.file, anchor?.file === undefined ? change.place?.line : anchor.line);
};

/** A field the other end needs, placed at the end that changed. */
const fieldReason = ({ change, reader }: FieldUse, moved: ReadonlySet<string>): CheckReason => {
  const isTakers = change.kind.endsWith('-read-unsent');
  const operation = operationPlace(change);
  const user = checkPlace(reader.service, reader.file, reader.line);
  const [at, other] = isTakers ? [user, operation] : [operation, user];
  // Both ends at once: no order helps, since what is about to run together does not fit.
  const order = moved.has(change.service) && moved.has(reader.service) ? undefined : change.use?.deployOrder?.said;
  const isGuess = heuristic(change.confidence);
  return {
    kind: 'field',
    code: change.kind,
    message: `${change.service} ${change.message}${isTakers ? '' : `; ${reader.service} ${reader.said}`}${isGuess ? ' (along a guessed edge)' : ''}`,
    key: fieldKey(change, reader),
    service: isTakers ? reader.service : change.service,
    ...(at === undefined ? {} : { at }),
    ...(other === undefined ? {} : { other }),
    ...(order === undefined ? {} : { order }),
    confidence: change.confidence,
    heuristic: isGuess,
  };
};

/** Which end of a contract goes first: the one that is not shipping, since the one that ships needs it changed. */
const contractOrder = (finding: ContractFinding, moved: ReadonlySet<string>): string | undefined => {
  const sender = finding.sender.service;
  const receiver = finding.receiver.service;
  if (moved.has(sender) === moved.has(receiver)) return undefined;
  const what = finding.field === '' ? 'it' : `\`${finding.field}\``;
  if (!moved.has(sender)) return `${sender} first: send ${what} as ${receiver} will need it, then ${receiver}`;
  return `${receiver} first: ${finding.kind === 'missing_required' ? `stop needing ${what}` : `take ${what} as ${sender} will send it`}, then ${sender}`;
};

/** What the comparison of the fields is asked beside the document. */
export interface FieldOptions extends OpenOptions {
  /** The services that ship. */
  moved?: readonly string[];
}

/** The reasons and the problems already running, what could not be compared, and notes on what was listed and not counted. */
export interface CheckReasons {
  reasons: CheckReason[];
  already: CheckReason[];
  /** What was known of what runs and is not of what ships, where nothing else says it is not deployable (R241). */
  undecided: CheckRefusal[];
  notes: string[];
}

/**
 * What deploying the candidate introduces, and what already runs.
 *
 * New contract errors, new rule violations at `error` (a guessed one only with
 * `failOnHeuristic`, as `diff --fail-on-rule-break`), every lost join,
 * every new request that joins no deployed route, and every field of a body,
 * an answer or an event that the other end needs and that no contract error
 * is about already (R241): a
 * join along a guessed edge still counts and says so (I4), because the
 * alternative is a green tick resting on a guess nobody looked at.
 */
export const checkReasonsOf = (
  report: DiffReport,
  graphs: { deployed: CheckGraph; candidate: CheckGraph },
  options: { failOnHeuristic?: boolean } & FieldOptions = {},
): CheckReasons => {
  const moved = new Set(options.moved ?? []);
  const deployed = indexOf(graphs.deployed);
  const candidate = indexOf(graphs.candidate);
  const nodes = { deployed: deployed.node, candidate: candidate.node };
  const excused = excusedBy(options.crossings, nodes);
  // Excused stays excused, and what runs wrong already is listed as that.
  const said = [...contractBreaks(report.contracts), ...report.contracts.ignored, ...report.contracts.preexisting.filter((finding) => finding.severity === 'error')];
  const uses = fieldUses(report).filter((use) => !isCovered(use, said) && !excused.use(use));
  const failOnHeuristic = options.failOnHeuristic === true;
  const newRules = ruleBreaks(report.rules, failOnHeuristic);
  const reasons = [
    ...contractBreaks(report.contracts).map((finding) => {
      const order = contractOrder(finding, moved);
      return { ...contractReason(finding, candidate), ...(order === undefined ? {} : { order }) };
    }),
    ...newRules.map(ruleReason),
    ...report.joins.lost.map((join) => joinReason(join, deployed, candidate)),
    ...noTargetReasons(report, candidate),
    ...uses.filter((use) => use.reader.level === 'error').map((use) => fieldReason(use, moved)),
  ];
  const already = [
    ...report.contracts.preexisting.filter((finding) => finding.severity === 'error').map((finding) => contractReason(finding, deployed)),
    ...ruleFailures({ violations: report.rules.existing, unchecked: [] }, 'error', failOnHeuristic).violations.map(ruleReason),
  ];
  // One that may be broken is among what `verdictOf` leaves open.
  const notes: string[] = [...perhapsSaid((report.joins.perhaps ?? []).filter(({ kind }) => kind === 'guessed')), ...settledSaid(report.joins.settled)];
  const warned = report.contracts.new.filter((finding) => finding.severity !== 'error').length;
  if (warned > 0) notes.push(`${warned} new contract finding${warned === 1 ? '' : 's'} below error, in the document and not counted`);
  const guessed = report.rules.new.filter((item) => item.severity === 'error' && item.heuristic && !failOnHeuristic).length;
  if (guessed > 0) {
    notes.push(`${guessed} new rule violation${guessed === 1 ? '' : 's'} along a guessed edge, not counted without rulesSettings.failOnHeuristic`);
  }
  const open = openOf(report, uses, nodes, graphs, options);
  notes.push(...open.notes);
  // One reason is enough for no: what was not compared is then said beside it.
  if (reasons.length > 0) notes.push(...open.refusals.map((refusal) => `not compared: ${refusal.message}`));
  return { reasons, already, undecided: reasons.length > 0 ? [] : open.refusals, notes };
};
