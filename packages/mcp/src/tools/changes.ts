import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hashConfig, loadConfig, type DetailLevel } from '@flowatlas/core';
import {
  endOfReadingSaid,
  findingKindOf,
  flowChanged,
  isCheckDocument,
  NEVER_PRODUCED,
  otherConfigurationSaid,
  otherVersionSaid,
  parseCheckReport,
  parseGraphDiff,
  perhapsBroken,
  perhapsSaid,
  sayStep,
  sectionsMissing,
  settledSaid,
  type BlastEntry,
  type FlowChange,
  type DiffReport,
  type DiffSide,
  type GapRef,
  type GraphDb,
  type LinkInputs,
  type LostJoin,
  type PerhapsJoin,
  type SettledJoin,
  type SpecChange,
  type SpecChangeLevel,
} from '@flowatlas/linker';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { REVERSE_EDGES } from '../query/flow.js';
import { movedAfter } from '../query/fresh.js';
import { MAX_NEXT, withNext } from '../query/next.js';
import { loadObservedCounts, nodeSeen, type ObservedCounts } from '../query/observed.js';
import { truncationMessage } from '../query/types.js';
import { bound, callOf, commonInput, completeOf, pagedNext, pageInput, READ_ONLY, respond, serviceInput, type ToolContext } from './common.js';

/**
 * What a branch changed, as `flowatlas diff` last worked it out (P72).
 *
 * The comparison itself builds the graph at two revisions in detached
 * checkouts, which takes minutes and writes to disk; a tool call is the wrong
 * place for that. `flowatlas diff <base>` leaves `diff.json` beside the
 * database, and this reads it: the same document, cut to what a session asks
 * next — which nodes moved, which ways in reach them, which contracts broke.
 */
export const DIFF_FILE = 'diff.json';

/**
 * A way in a change reaches. At `detail` 0 its id, type and the changed node
 * it reaches; from 1 what it is and whose (P93).
 */
export interface ChangedEntry {
  id: string;
  type: string;
  kind?: string;
  label?: string;
  service?: string;
  confidence?: string;
  /** The changed node it reaches, nearest first. */
  reaches: string;
  /** What its flow does now that it did not before, when it changed (P116). */
  flow?: FlowSaid;
}

/**
 * A way in's flow, compared step by step (P116): how many steps were added,
 * removed and changed, and from detail 1 the changed steps as text
 * (`+ orders → billing POST /invoices`), never a diagram, at most
 * `MAX_STEP_LINES` of them.
 */
export interface FlowSaid {
  /** `both`, or `head`/`base` for a way in only that side has. */
  side: FlowChange['side'];
  added: number;
  removed: number;
  changed: number;
  steps?: string[];
}

/** How many changed steps a flow says as text; the rest are counted in a last line. */
export const MAX_STEP_LINES = 12;

/** A changed flow's steps said for an agent: the ones that changed, in order. */
export const flowSaid = (flow: FlowChange): FlowSaid => {
  const lines = flow.steps.filter((step) => step.status !== 'same').map((step) => sayStep(step, flow.participants));
  const steps = lines.length > MAX_STEP_LINES ? [...lines.slice(0, MAX_STEP_LINES), `… ${lines.length - MAX_STEP_LINES} more changed steps; get_flow on the entry`] : lines;
  return { side: flow.side, added: flow.counts.added, removed: flow.counts.removed, changed: flow.counts.changed, steps };
};

/** A changed node: its id at 0, whose and its label from 1, the fields that changed at 2. */
export interface ChangedNode {
  id: string;
  service?: string;
  label?: string;
  fields?: string[];
}

/** One side of the comparison said in words (P96): `head: null` read as "no head". */
export interface SideSaid {
  /** The ref asked for, or null where the working tree was read. */
  ref: string | null;
  /** `working tree`, or the ref and the commit each service was read at. */
  label: string;
}

export interface WhatChanged {
  base: SideSaid;
  head: SideSaid;
  generatedAt: string;
  /**
   * How long each list is before `maxNodes` cut it, of the service asked
   * about when one was (P96): set beside the list, each count shows the cut.
   */
  counts: {
    nodes: { added: number; removed: number; changed: number; moved: number };
    edges: { added: number; removed: number; changed: number };
    types: { added: number; removed: number; changed: number };
    entries: number;
    /** `notCompared` in place of `fixed` where another version of flowatlas built the base (R242). */
    contracts: { new: number; breaks: number; fixed: number; notCompared?: number };
    /** Gap ids added and removed, gaps and findings (format 2). */
    gaps: { added: number; removed: number };
    /** Calls and channel ends that stopped joining (format 2). */
    lostJoins: number;
    /** Ways in whose flow changed (format 3). */
    flows: number;
    /** API and message changes by their level from use, where the diff compared the documents (`--spec`, `check_change`; P402). */
    api?: { errors: number; warnings: number; infos: number };
  };
  nodes: {
    added: string[];
    removed: string[];
    changed: ChangedNode[];
  };
  types: { added: string[]; removed: string[]; changed: string[] };
  /** The ways in a change reaches; left out when `verdict` ranks them under `retest`. */
  entries?: ChangedEntry[];
  /**
   * Each API or message change a consumer feels or may feel, with its verdict
   * from use (P390), in the words `flowatlas diff --spec` gives it, errors
   * first (P402); the infos are counted under `counts.api`.
   */
  api?: ApiChangeSaid[];
  breaks: Array<{ message: string; edge: { from: string; to: string; type: string }; field: string }>;
  warnings: string[];
  /** Rows left past this page, over every list, and where the next page starts. */
  truncated?: string;
  /** The `offset` of the next page, which pages every list at once. */
  nextOffset?: number;
  /** Set when the service asked about is in no part of the diff. */
  note?: string;
  verdict?: VerdictWord;
  because?: string[];
  newGaps?: NewGap[];
  vanishedTargets?: VanishedTarget[];
  retest?: RetestEntry[];
  newFindings?: NewFinding[];
}

/**
 * One API or message change as the spec diff judged it by what the code on
 * the other end does (P390): its level from use, the operation and field,
 * and the verdict sentence `diff --spec` prints after `api break:`.
 */
export interface ApiChangeSaid {
  level: SpecChangeLevel;
  operation: string;
  field?: string;
  /** The verdict from use, or the document comparison's message where it was not judged by use. */
  verdict: string;
  /** Who ships first, where some consumer meets the change. */
  deploy?: string;
}

const API_LEVELS: Readonly<Record<SpecChangeLevel, number>> = { error: 0, warning: 1, info: 2 };

/** The level a change was given: by use where it was judged so, else by its kind and callers. */
const apiLevel = (change: SpecChange): SpecChangeLevel => change.use?.level ?? change.level;

/** The spec diff's changes a service is in: as the one that changed, or as a consumer of it. */
const apiChangesOf = (report: DiffReport, service: string | undefined): SpecChange[] =>
  (report.spec?.changes ?? [])
    .filter((change) => service === undefined || change.service === service || change.callers.some((caller) => caller.service === service))
    .sort((a, b) => API_LEVELS[apiLevel(a)] - API_LEVELS[apiLevel(b)] || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

const apiSaid = (change: SpecChange): ApiChangeSaid => ({
  level: apiLevel(change),
  operation: change.operation,
  ...(change.field === null ? {} : { field: change.field }),
  verdict: change.use?.verdict ?? change.message,
  ...(change.use?.deployOrder === undefined ? {} : { deploy: change.use.deployOrder.said }),
});

/* ── The verdict (P96) ── */

/** What a branch is, said as a rule with its reasons (D1). */
export const VERDICTS = ['safe', 'unsafe', 'unknown'] as const;
export type VerdictWord = (typeof VERDICTS)[number];

/** A gap id the head has and the base does not, with the call that shows it. */
export interface NewGap {
  id: string;
  reason: string;
  service: string;
  file: string;
  line?: number;
  /** The method the gap is in, when the graph draws it. */
  node?: string;
  sites: number;
  /** Set when the base held this gap id too: the sites both have; `sites` are the new ones beside them (P194). */
  kept?: number;
  /** Set when the gap sits on a path from a changed node to a way in: the change cannot be seen past. */
  onChangedPath?: true;
  next: string;
}

/** A caller whose target the branch took away: the base side's join, and what the head side says instead. */
export interface VanishedTarget {
  caller: string;
  target: string;
  now: string;
}

/** A way in to retest: how many changed nodes it reaches, and how often real traffic came through it. */
export interface RetestEntry extends ChangedEntry {
  changed: number;
  observed?: number;
}

/** Something the branch says about the code that it did not before (P95's kinds); never unsafe on its own. */
export interface NewFinding {
  kind: string;
  id: string;
  service: string;
  loc?: string;
  /** The gap id of a row finding; a contract warning names its receiving side under `to`. */
  gapId?: string;
  to?: string;
  message?: string;
}

export interface Verdict {
  verdict: VerdictWord;
  because: string[];
  /** What could not be read at all, whatever the verdict, beside `newGaps` and the document's `spec.uncompared`: what `check --env` cannot decide past (R241). */
  open: string[];
  newGaps: NewGap[];
  vanishedTargets: VanishedTarget[];
  retest: RetestEntry[];
  newFindings: NewFinding[];
}

/** What the verdict reads beside the report: the head graph, for paths, and run-time counts, for ranking. */
export interface VerdictOptions {
  service?: string;
  /** The current graph. Without it a gap is on a changed path only when it is in a changed node or its file. */
  db?: GraphDb;
  observed?: ObservedCounts;
  /** Which side each service that was not compared could not be read on, when the run that compared them says. */
  notRead?: NotRead;
  /** What the comparison rests on that is not as it is now, each a sentence (R236). */
  notNow?: readonly string[];
  /** Why what was found may not be the change's, each a sentence (R265): it is listed, and the verdict is `unknown`. */
  cannotTell?: readonly string[];
}

/** The services one side of a comparison could not give, so that one graph stands on both (R233). */
export interface NotRead {
  head: string[];
  base: string[];
}

/** Warnings that mean a service was read from its working tree on both sides, or not read at all. */
const UNREAD_WARNINGS: ReadonlySet<string> = new Set(['ref-not-found', 'not-a-git-repo', 'base-extract-failed']);

/** The `diff.json` sections the verdict is decided by; a document without one of them is `unknown` (I11). */
const VERDICT_SECTIONS: ReadonlySet<string> = new Set(['unresolved', 'joins', 'rules']);

/**
 * The service an id names, for a row the report and the graph both lost:
 * `orders#src/…`, `entry:orders:…`, `http_out:orders#…`, `type:orders#Name`.
 * A channel is nobody's.
 */
export const serviceInId = (id: string): string | undefined => {
  if (id.startsWith('channel:')) return undefined;
  const entry = /^entry:([^:]+):/.exec(id);
  if (entry !== null) return entry[1];
  const hash = id.indexOf('#');
  if (hash <= 0) return undefined;
  const head = id.slice(0, hash);
  const colon = head.lastIndexOf(':');
  return colon < 0 ? head : head.slice(colon + 1);
};

const short = (sha: string): string => sha.slice(0, 8);

/** `working tree`, or `main (billing 392089da, orders 08ad86ef; gateway from the working tree)`. */
export const sideLabel = (side: DiffSide): string => {
  if (side.ref === null) return 'working tree';
  const names = Object.keys(side.services).sort();
  const read = names.flatMap((name) => {
    const sha = side.services[name]?.sha;
    return sha === null || sha === undefined ? [] : [`${name} ${short(sha)}`];
  });
  const tree = names.filter((name) => (side.services[name]?.sha ?? null) === null);
  const parts = [read.join(', '), tree.length === 0 ? '' : `${tree.join(', ')} from the working tree`].filter((part) => part !== '');
  return parts.length === 0 ? side.ref : `${side.ref} (${parts.join('; ')})`;
};

const said = (side: DiffSide): SideSaid => ({ ref: side.ref, label: sideLabel(side) });

/** Every service the diff names anywhere: read on a side, owning a change, or reached by one. */
const servicesIn = (report: DiffReport): Set<string> =>
  new Set([
    ...Object.keys(report.base.services),
    ...Object.keys(report.head.services),
    ...report.nodes.changed.map((change) => change.service),
    ...report.impact.flatMap((row) => [row.service, ...row.services]),
    ...report.unresolved.added.map((ref) => ref.service),
    ...report.unresolved.removed.map((ref) => ref.service),
  ]);

/** The report's rows of one service, before any cut: the lists every count and the verdict read. */
interface Scoped {
  changed: DiffReport['nodes']['changed'];
  added: string[];
  removed: string[];
  moved: string[];
  edges: DiffReport['edges'];
  types: { added: string[]; removed: string[]; changed: string[] };
  entries: Map<string, RetestEntry>;
  fresh: DiffReport['contracts']['new'];
  breaks: DiffReport['contracts']['new'];
  /** New violations of a rule at error along edges that are not guesses (P114). */
  ruleBreaks: DiffReport['rules']['new'];
  fixed: number;
  /** What the base alone has, where another version built it (R242). */
  notCompared: number | undefined;
  gapsAdded: GapRef[];
  gapsRemoved: GapRef[];
  lost: LostJoin[];
  /** Channel ends one side joins by a guess, and those that are apart and that the change did not part (R254). */
  perhaps: PerhapsJoin[];
  settled: SettledJoin[];
  /** The changed flows of the ways in kept (P116). */
  flows: FlowChange[];
  known: boolean;
}

const scopeOf = (report: DiffReport, service: string | undefined, serviceOf?: (id: string) => string | undefined): Scoped => {
  const keep = (owner: string | null | undefined): boolean => service === undefined || owner === service;
  // A removed node is gone from the current graph; the impact row walked on the
  // base side still says whose it was, and the id says it of the rest.
  const owners = new Map(report.impact.map((row) => [row.node, row.service]));
  const ownerOf = (id: string): string | undefined => owners.get(id) ?? serviceOf?.(id) ?? serviceInId(id);
  const byService = (ids: readonly string[]): string[] => (service === undefined ? [...ids] : ids.filter((id) => ownerOf(id) === service));
  const byEdge = <T extends { from: string }>(edges: readonly T[]): T[] => (service === undefined ? [...edges] : edges.filter((edge) => ownerOf(edge.from) === service));
  const byType = (ids: readonly string[]): string[] => (service === undefined ? [...ids] : ids.filter((id) => serviceInId(id) === service));

  const flows = new Map(report.flows.filter(flowChanged).map((flow) => [flow.entry, flow]));
  const entries = new Map<string, RetestEntry>();
  for (const row of report.impact) {
    if (service !== undefined && !row.services.includes(service)) continue;
    for (const entry of row.entries as BlastEntry[]) {
      if (!keep(entry.service)) continue;
      const held = entries.get(entry.id);
      if (held !== undefined) {
        held.changed += 1;
        continue;
      }
      const flow = flows.get(entry.id);
      entries.set(entry.id, {
        id: entry.id,
        type: entry.type,
        kind: entry.kind,
        label: entry.label,
        service: entry.service,
        confidence: entry.confidence,
        reaches: row.node,
        ...(flow === undefined ? {} : { flow: flowSaid(flow) }),
        changed: 1,
      });
    }
  }
  const touches = (finding: { sender: { service: string }; receiver: { service: string } }): boolean =>
    service === undefined || finding.sender.service === service || finding.receiver.service === service;
  const fresh = report.contracts.new.filter(touches);
  return {
    changed: report.nodes.changed.filter((change) => keep(change.service)),
    added: byService(report.nodes.added),
    removed: byService(report.nodes.removed),
    moved: byService(report.nodes.moved),
    edges: { added: byEdge(report.edges.added), removed: byEdge(report.edges.removed), changed: byEdge(report.edges.changed) },
    types: {
      added: byType(report.types.added),
      removed: byType(report.types.removed),
      changed: byType(report.types.changed.map((change) => change.id)),
    },
    entries,
    fresh,
    breaks: fresh.filter((finding) => finding.severity === 'error'),
    // A guessed violation is listed by the CLI and never decides a verdict (P114 D4).
    ruleBreaks: report.rules.new.filter(
      (item) => item.severity === 'error' && !item.heuristic && (service === undefined || item.fromService === service || item.toService === service),
    ),
    fixed: report.contracts.fixed.filter(touches).length,
    notCompared: report.contracts.notCompared?.filter(touches).length,
    gapsAdded: report.unresolved.added.filter((ref) => keep(ref.service)),
    gapsRemoved: report.unresolved.removed.filter((ref) => keep(ref.service)),
    lost: report.joins.lost.filter((join) => keep(join.service) || (service !== undefined && join.targetService === service)),
    // Asked of the service that may have carried the messages, too: it is where the change was made.
    perhaps: (report.joins.perhaps ?? []).filter(
      ({ publishers, consumers, calls }) =>
        service === undefined || [...publishers, ...consumers].some((id) => ownerOf(id) === service) || calls.some((call) => call === service || call.startsWith(`${service} (`) || call.startsWith(`${service}: `)),
    ),
    settled: (report.joins.settled ?? []).filter(({ publishers, consumers }) => service === undefined || [...publishers, ...consumers].some((id) => ownerOf(id) === service)),
    flows: [...flows.values()].filter((flow) => keep(flow.service) || flow.participants.some((participant) => participant.service === service)),
    known: service === undefined || servicesIn(report).has(service),
  };
};

/**
 * The nodes on a path from a changed or added node back to a way in: the
 * nodes themselves and everything that reaches them, on the head graph. A gap
 * in one of them is a change the reader can no longer see past. Each node is
 * asked once and none is left out: a walk of every path to it takes twice as
 * long with each service that calls all later ones, and one bounded in how
 * many it lists ends before a gap it should have found (R246).
 */
const changedPaths = (report: DiffReport, db: GraphDb | undefined): Set<string> => {
  const on = new Set([...report.nodes.changed.map((change) => change.id), ...report.nodes.added]);
  if (db === undefined) return on;
  // A set is walked in the order it is filled, what is added on the way included.
  for (const id of on) for (const { from } of db.edgesTo(id, REVERSE_EDGES)) on.add(from);
  return on;
};

/** Whether a gap sits on a changed path: its method is on one, or it names none and its file holds a change. */
const onPath = (ref: GapRef, paths: ReadonlySet<string>, changedFiles: ReadonlySet<string>): boolean =>
  ref.node !== undefined ? paths.has(ref.node) : changedFiles.has(`${ref.service}#${ref.file}`);

/** `orders#src/a.ts` of every changed or added symbol id, for gaps that name no method. */
const changedFilesOf = (report: DiffReport): Set<string> =>
  new Set(
    [...report.nodes.changed.map((change) => change.id), ...report.nodes.added].flatMap((id) => {
      const match = /^(?:[a-z_]+:)?([^:#]+#[^:]+):/.exec(id);
      return match === null ? [] : [match[1]!];
    }),
  );

const quoted = (id: string): string => `\`${id}\``;

const plural = (count: number, one: string, many: string = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

const firstOf = <T>(rows: readonly T[], say: (row: T) => string): string => (rows.length === 0 ? '' : `: ${say(rows[0]!)}${rows.length > 1 ? ', …' : ''}`);

const CROSSING = /^(?:entry|http_out|producer|consumer|channel):/;

/** Whether a change could have moved a field another service reads or sends: one of a crossing, or of any type. */
const mayMoveFields = ({ nodes, edges, types }: DiffReport): boolean =>
  types.added.length + types.removed.length + types.changed.length > 0 ||
  [...nodes.added, ...nodes.removed, ...nodes.changed.map(({ id }) => id)].some((id) => CROSSING.test(id)) ||
  [...edges.added, ...edges.removed, ...edges.changed].some(({ from, to }) => CROSSING.test(from) || CROSSING.test(to));

/**
 * Safe, unsafe or unknown, each for a reason written down (D1).
 *
 * Unsafe: a new contract error; a new violation of an architecture rule at
 * `error` along edges that are not guesses (P114); a call whose target went, or a channel end
 * left with nothing at the other end; a removed way in another service still
 * calls. Unknown: a service read from its working tree on both sides (or not
 * read), a new gap on a path from a change to a way in, code that moved since
 * it was compared (R236), a base another version of flowatlas built (R242),
 * or a `diff.json` too old to hold gaps, lost joins and
 * rule violations. Safe otherwise. Every reason is a sentence
 * under `because`, unsafe ones first, so a reviewer disagrees with a reason
 * rather than with a score. Findings are listed and never decide it.
 */
export const verdictOf = (report: DiffReport, options: VerdictOptions = {}): Verdict => {
  const { service, db } = options;
  const scoped = scopeOf(report, service, db === undefined ? undefined : (id) => db.node(id)?.repo);
  const unsafe: string[] = [];
  const unknown: string[] = [];

  if (scoped.breaks.length > 0) {
    unsafe.push(`${plural(scoped.breaks.length, 'new contract error')}${firstOf(scoped.breaks, (finding) => finding.message)}`);
  }
  // An API or message change a consumer in the project feels, as `diff --fail-on-api-break` fails on it (P402).
  const apiChanges = apiChangesOf(report, service);
  const apiBreaks = apiChanges.filter((change) => apiLevel(change) === 'error');
  if (apiBreaks.length > 0) {
    unsafe.push(`${plural(apiBreaks.length, 'API change')} a consumer in the project feels, listed under api`);
  }
  if (scoped.ruleBreaks.length > 0) {
    unsafe.push(
      `${plural(scoped.ruleBreaks.length, 'new violation')} of an architecture rule${firstOf(scoped.ruleBreaks, (item) => `${quoted(item.rule)}: ${item.message}`)}`,
    );
  }
  const targets = scoped.lost.filter((join) => join.kind === 'target-gone');
  if (targets.length > 0) {
    unsafe.push(
      `${plural(targets.length, 'call')} lost ${targets.length === 1 ? 'its' : 'their'} target${firstOf(targets, (join) => `${quoted(join.caller)} joined ${quoted(join.target)} and is now ${join.now}`)}`,
    );
  }
  const ends = scoped.lost.filter((join) => join.kind !== 'target-gone');
  if (ends.length > 0) {
    unsafe.push(
      `${plural(ends.length, 'channel end')} lost the other end${firstOf(ends, (join) => join.now === NEVER_PRODUCED ? `${quoted(join.target)} has no producer for the new ${quoted(join.caller)}` : `${quoted(join.target)} has ${join.kind === 'no-producer' ? 'no producer' : 'no consumer'} left for ${quoted(join.caller)}`)}`,
    );
  }
  const removedEntries = [
    ...new Set(
      targets
        .filter((join) => join.targetRemoved && join.target.startsWith('entry:') && join.targetService !== null && join.targetService !== join.service)
        .map((join) => `${quoted(join.target)} (called from ${join.service})`),
    ),
  ];
  if (removedEntries.length > 0) {
    unsafe.push(`${plural(removedEntries.length, 'removed way in is', 'removed ways in are')} still called from another service: ${removedEntries.join(', ')}`);
  }

  // A guess that ended may have been right: what carried the messages is then what the change took away (R254).
  unknown.push(...perhapsSaid(perhapsBroken(scoped.perhaps)));

  // Only the sections the verdict reads: a document with no flows says nothing
  // less about whether a branch is safe.
  const missing = sectionsMissing(report).filter((section) => VERDICT_SECTIONS.has(section));
  if (missing.length > 0) {
    unknown.push(`diff.json is format ${report.diffFormatVersion}, which holds no ${missing.join(' or ')}; rerun flowatlas diff for new gaps, lost joins and rule violations`);
  }
  // The one section missing by choice, not by age (R240): written without `--spec` before it was always compared.
  if ((report.spec ?? null) === null && missing.length === 0 && mayMoveFields(report)) {
    unknown.push('the fields of bodies, answers and events were not compared, and a crossing or a type changed; rerun flowatlas diff, which compares them');
  }
  // Read before and not now: whatever happened to those fields is in what was not read (R240).
  const uncompared = (report.spec?.uncompared ?? []).filter((each) => service === undefined || each.service === service || each.users.includes(service));
  const lost = uncompared.filter((each) => each.side === 'head' && each.behind === undefined);
  const typesLost = `the fields of ${plural(lost.length, 'crossing')} could not be compared, since a type is no longer read${firstOf(lost, (each) => `${quoted(`${each.operation} ${each.field}`)} in ${each.service}${each.file === undefined ? '' : ` ${each.file}${each.line === undefined ? '' : `:${each.line}`}`}`)}`;
  if (lost.length > 0) unknown.push(typesLost);
  // Neither side reads on there, and what the source declares behind it is not the same (R259).
  const behind = uncompared.filter((each) => each.behind !== undefined);
  const behindSaid = `${plural(behind.length, 'place')} where the reading of a type ends ${behind.length === 1 ? 'is' : 'are'} not known to have the same behind ${behind.length === 1 ? 'it' : 'them'} as before${firstOf(behind, (each) => `${quoted(`${each.operation} ${each.field}`)} in ${each.service}${each.file === undefined ? '' : ` ${each.file}${each.line === undefined ? '' : `:${each.line}`}`}, ${endOfReadingSaid(each)}`)}`;
  if (behind.length > 0) unknown.push(behindSaid);
  const unread = [
    ...new Set(
      report.warnings
        .filter((warning) => UNREAD_WARNINGS.has(warning.reason) && warning.service !== null && (service === undefined || warning.service === service))
        .map((warning) => warning.service as string),
    ),
  ].sort();
  // What a service reaches in the repository and is not read is the same on both sides, whatever changed in it (R235).
  const partly = [...new Set(report.warnings.flatMap(({ reason, service: name }) => (reason === 'package-not-read' && name !== null && (service === undefined || name === service) ? [name] : [])))].sort();
  if (partly.length > 0) unknown.push(`${partly.join(', ')} ${partly.length === 1 ? 'imports' : 'import'} code or types that changed and are not read, so that part was not compared; the package-not-read warning says which, and what would have it read`);
  const { notRead } = options;
  const inTree = unread.filter((name) => notRead?.head.includes(name) === true);
  for (const [names, where] of [
    [unread.filter((name) => !inTree.includes(name)), 'at the base ref'],
    [inTree, report.head.ref === null ? 'in the working tree' : `at ${report.head.ref}`],
  ] as const) {
    if (names.length === 0) continue;
    unknown.push(`${names.join(', ')} ${names.length === 1 ? 'was' : 'were'} not read ${where}, so ${names.length === 1 ? 'it is' : 'they are'} reported unchanged without being compared`);
  }

  const open = unknown.filter((said) => said !== typesLost && said !== behindSaid);

  const gapRefs = scoped.gapsAdded.filter((ref) => ref.kind === 'gap');
  // Asked of a gap in a method alone.
  const paths = gapRefs.some((ref) => ref.node !== undefined) ? changedPaths(report, db) : new Set<string>();
  const files = changedFilesOf(report);
  const newGaps: NewGap[] = gapRefs
    .map((ref): NewGap => {
      const path = onPath(ref, paths, files);
      return {
        id: ref.id,
        reason: ref.reason,
        service: ref.service,
        file: ref.file,
        ...(ref.line === undefined ? {} : { line: ref.line }),
        ...(ref.node === undefined ? {} : { node: ref.node }),
        sites: ref.sites,
        ...(ref.kept === undefined ? {} : { kept: ref.kept }),
        ...(path ? { onChangedPath: true as const } : {}),
        next:
          ref.node === undefined
            ? callOf('search', { query: ref.file, kinds: ['gaps'] })
            : callOf('get_source', { symbol: ref.node }),
      };
    })
    // The ones a change cannot be seen past first: they are the verdict's.
    .sort((a, b) => Number(b.onChangedPath === true) - Number(a.onChangedPath === true));
  const hidden = newGaps.filter((gap) => gap.onChangedPath === true);
  if (hidden.length > 0) {
    unknown.push(
      `${plural(hidden.length, 'new gap')} on a path from a change to a way in, which the reading cannot see past${firstOf(hidden, (gap) => `${gap.reason} in ${quoted(gap.node ?? `${gap.service} ${gap.file}`)}`)}`,
    );
  }
  // Two versions may read one code differently, both ways: what the older did not read, the change may have broken (R242).
  const otherVersion = otherVersionSaid(report);
  if (otherVersion !== undefined) unknown.push(otherVersion);
  unknown.push(...(options.notNow ?? []));
  if (!scoped.known) unknown.push(`no such service in the diff: ${quoted(service ?? '')}`);

  const newFindings: NewFinding[] = [
    ...scoped.gapsAdded
      .filter((ref) => ref.kind === 'finding')
      .map((ref): NewFinding => ({
        kind: findingKindOf(ref.reason),
        id: ref.node ?? ref.id,
        service: ref.service,
        loc: ref.line === undefined ? ref.file : `${ref.file}:${ref.line}`,
        gapId: ref.id,
      })),
    ...scoped.fresh
      .filter((finding) => finding.severity === 'warning')
      .map((finding): NewFinding => ({
        kind: 'contract-break',
        id: finding.edge.from,
        service: finding.sender.service,
        to: finding.edge.to,
        message: finding.message,
      })),
  ];

  const counts = options.observed;
  const retest = [...scoped.entries.values()]
    .map((entry) => {
      const seen = counts === undefined ? undefined : nodeSeen(counts, entry.id);
      return seen === undefined ? entry : { ...entry, observed: seen };
    })
    .sort((a, b) => b.changed - a.changed || (b.observed ?? 0) - (a.observed ?? 0));

  // A configuration decides what is read at all, so what looks broken against another may be a crossing it never had
  // read (R261): what was found is still listed, and decides nothing.
  const otherConfiguration = otherConfigurationSaid(report);
  // The same where a package came in beside an edit, and what it let be read can't be told from the edit (R265).
  const undecided = [...(otherConfiguration === undefined ? [] : [otherConfiguration]), ...(options.cannotTell ?? [])];
  const verdict: VerdictWord = undecided.length > 0 ? 'unknown' : unsafe.length > 0 ? 'unsafe' : unknown.length > 0 ? 'unknown' : 'safe';
  const because = [...undecided, ...unsafe, ...unknown];
  if (verdict === 'safe') {
    because.push('no new contract error, no new violation of an architecture rule, no call or channel lost what it joined, and no new gap on a path from a change to a way in');
    const off = newGaps.length - hidden.length;
    if (off > 0) because.push(`${plural(off, 'new gap')} off every changed path, listed under newGaps`);
  }
  if (newFindings.length > 0) {
    because.push(`${plural(newFindings.length, 'new finding')}, listed under newFindings, which do not decide the verdict`);
  }
  because.push(...perhapsSaid(scoped.perhaps.filter(({ kind }) => kind === 'guessed')), ...settledSaid(scoped.settled));
  const apiToCheck = apiChanges.filter((change) => apiLevel(change) === 'warning');
  if (apiToCheck.length > 0) {
    because.push(`${plural(apiToCheck.length, 'API change')} to check, listed under api, which ${apiToCheck.length === 1 ? 'does' : 'do'} not decide the verdict`);
  }
  return {
    verdict,
    because,
    open,
    newGaps,
    vanishedTargets: scoped.lost.map((join) => ({ caller: join.caller, target: join.target, now: join.now })),
    retest,
    newFindings,
  };
};

/**
 * The report cut to a service, a level and a page, with every list counted
 * before it was cut.
 *
 * One `offset` pages every list at once (P93): the rows a list has past the
 * page are counted together, and the next page is the same call from
 * `nextOffset`. `detail` is 2 when not given, the whole row. Under `service`
 * every count is that service's (P96), and with `verdict` the answer adds the
 * verdict and its lists, paged with the rest, the ways in ranked under
 * `retest` in place of `entries`.
 */
export const summariseChanges = (
  report: DiffReport,
  options: {
    service?: string;
    maxNodes: number;
    offset?: number;
    detail?: DetailLevel;
    /** The service a node belongs to in the current graph, for ids the report names bare. */
    serviceOf?: (id: string) => string | undefined;
    /** Ask for the verdict, read with these (P96). */
    verdict?: Omit<VerdictOptions, 'service'>;
  },
): WhatChanged => {
  const { service, maxNodes } = options;
  const offset = options.offset ?? 0;
  const detail = options.detail ?? 2;
  let cut = 0;
  const bounded = <T>(rows: readonly T[]): T[] => {
    const page = rows.slice(offset, offset + maxNodes);
    cut += Math.max(rows.length - offset - page.length, 0);
    return page;
  };
  const changedNode = ({ id, service: owner, label, fields }: { id: string; service: string; label: string; fields: string[] }): ChangedNode =>
    detail <= 0 ? { id } : detail === 1 ? { id, service: owner, label } : { id, service: owner, label, fields };
  // At detail 0 a flow is its counts; its steps as text from 1.
  const flowAt = (flow: FlowSaid | undefined): { flow?: FlowSaid } => {
    if (flow === undefined) return {};
    const { steps: _steps, ...counts } = flow;
    return { flow: detail <= 0 ? counts : flow };
  };
  const changedEntry = (entry: RetestEntry): ChangedEntry => {
    const { changed: _changed, observed: _observed, ...row } = entry;
    return detail <= 0 ? { id: row.id, type: row.type, reaches: row.reaches, ...flowAt(row.flow) } : row;
  };
  const retestEntry = (entry: RetestEntry): RetestEntry =>
    detail <= 0
      ? {
          id: entry.id,
          type: entry.type,
          reaches: entry.reaches,
          ...flowAt(entry.flow),
          changed: entry.changed,
          ...(entry.observed === undefined ? {} : { observed: entry.observed }),
        }
      : entry;

  const scoped = scopeOf(report, service, options.serviceOf);
  const apiChanges = apiChangesOf(report, service);
  const apiFelt = apiChanges.filter((change) => apiLevel(change) !== 'info');
  const result: WhatChanged = {
    base: said(report.base),
    head: said(report.head),
    generatedAt: report.generatedAt,
    counts: {
      nodes: { added: scoped.added.length, removed: scoped.removed.length, changed: scoped.changed.length, moved: scoped.moved.length },
      edges: { added: scoped.edges.added.length, removed: scoped.edges.removed.length, changed: scoped.edges.changed.length },
      types: { added: scoped.types.added.length, removed: scoped.types.removed.length, changed: scoped.types.changed.length },
      entries: scoped.entries.size,
      contracts: { new: scoped.fresh.length, breaks: scoped.breaks.length, fixed: scoped.fixed, ...(scoped.notCompared === undefined ? {} : { notCompared: scoped.notCompared }) },
      gaps: { added: scoped.gapsAdded.length, removed: scoped.gapsRemoved.length },
      lostJoins: scoped.lost.length,
      flows: scoped.flows.length,
      ...(report.spec === null || report.spec === undefined
        ? {}
        : {
            api: {
              errors: apiChanges.filter((change) => apiLevel(change) === 'error').length,
              warnings: apiChanges.filter((change) => apiLevel(change) === 'warning').length,
              infos: apiChanges.filter((change) => apiLevel(change) === 'info').length,
            },
          }),
    },
    nodes: {
      added: bounded(scoped.added),
      removed: bounded(scoped.removed),
      changed: bounded(scoped.changed).map(changedNode),
    },
    types: {
      added: bounded(scoped.types.added),
      removed: bounded(scoped.types.removed),
      changed: bounded(scoped.types.changed),
    },
    ...(options.verdict === undefined ? { entries: bounded([...scoped.entries.values()]).map(changedEntry) } : {}),
    // A change no consumer feels is counted under counts.api, not listed.
    ...(apiFelt.length === 0 ? {} : { api: bounded(apiFelt).map(apiSaid) }),
    breaks: bounded(scoped.breaks).map((finding) => ({ message: finding.message, edge: finding.edge, field: finding.field })),
    warnings: report.warnings.map((warning) => warning.message),
  };
  if (!scoped.known) result.note = 'no such service in the diff';
  if (options.verdict !== undefined) {
    const verdict = verdictOf(report, { ...options.verdict, ...(service === undefined ? {} : { service }) });
    result.verdict = verdict.verdict;
    result.because = verdict.because;
    result.newGaps = bounded(verdict.newGaps);
    result.vanishedTargets = bounded(verdict.vanishedTargets);
    result.retest = bounded(verdict.retest).map(retestEntry);
    result.newFindings = bounded(verdict.newFindings);
  }
  if (cut > 0) {
    result.truncated = truncationMessage(cut, true, { nextOffset: offset + maxNodes });
    result.nextOffset = offset + maxNodes;
  }
  return result;
};

/** The calls that take what a change names: trace the first way in, weigh the first changed node. */
const nextOf = (changes: WhatChanged): string[] => {
  const hints: string[] = [];
  const entry = changes.entries?.[0];
  if (entry !== undefined && entry.type === 'entry') hints.push(callOf('get_flow', { entry: entry.id }));
  const node = changes.nodes.changed[0]?.id ?? changes.nodes.added[0];
  if (node !== undefined) hints.push(callOf('impact', { symbol: node }), callOf('get_source', { symbol: node }));
  const type = changes.types.changed[0];
  if (type !== undefined) hints.push(callOf('get_type', { type }));
  return hints.slice(0, MAX_NEXT);
};

/**
 * The calls a verdict hands on (P96): trace the way in to retest first, check
 * the first break, read the method the first new gap is in (one on a changed
 * path first), then the caller that lost its target.
 */
const verdictNextOf = (changes: WhatChanged): string[] => {
  const hints: string[] = [];
  const top = changes.retest?.find((entry) => entry.type === 'entry');
  if (top !== undefined) hints.push(callOf('get_flow', { entry: top.id }));
  const brk = changes.breaks[0];
  if (brk !== undefined) hints.push(callOf('check_contract', { from: brk.edge.from, to: brk.edge.to }));
  const gap = changes.newGaps?.[0];
  if (gap !== undefined) hints.push(gap.next);
  const lost = changes.vanishedTargets?.[0];
  if (lost !== undefined) hints.push(callOf('who_calls', { symbol: lost.caller }));
  return hints.length > 0 ? hints.slice(0, MAX_NEXT) : nextOf(changes);
};

/** A document `what_changed` may be pointed at: `diff.json`, or a `check.<env>.json` (P117), beside the database. */
const READABLE = /^(?:diff\.json|check\.[A-Za-z0-9][A-Za-z0-9._-]*\.json)$/;

/** The documents `what_changed` reads that are beside the database, by name: what it is listed by (P201). */
export const changeDocumentsBeside = (dbPath: string): string[] => {
  try {
    return readdirSync(dirname(dbPath)).filter((name) => READABLE.test(name)).sort();
  } catch {
    return [];
  }
};

/** What a check document adds to the answer: which environment, and its verdict (P117). */
export interface CheckSaid {
  environment: string;
  verdict: string;
  /** The reasons it is not deployable, or why it could not decide. */
  because: string[];
}

/**
 * The last `flowatlas diff`, or (`file`) a check document, read into one
 * `DiffReport`: a check's `diff` is its deployed side as base and the
 * candidate as head, so every reader of a diff reads it too.
 */
export const readDiff = (dbPath: string, file: string = DIFF_FILE): { report: DiffReport; check?: CheckSaid } | { error: string } => {
  if (!READABLE.test(file)) {
    return { error: `${JSON.stringify(file)} is not a document what_changed reads: diff.json, or check.<env>.json beside the database` };
  }
  const path = join(dirname(dbPath), file);
  if (!existsSync(path)) {
    return {
      error: file === DIFF_FILE ? `no ${DIFF_FILE} beside the database; run flowatlas diff <base-ref> first` : `no ${file} beside the database; run flowatlas check --env <name> first`,
    };
  }
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!isCheckDocument(value)) return { report: parseGraphDiff(value) };
    const check = parseCheckReport(value);
    const because =
      check.verdict.verdict === 'undecided'
        ? check.verdict.undecided.map((refusal) => `${refusal.message}. ${refusal.hint}`)
        : check.verdict.reasons.map((reason) => reason.message);
    const said: CheckSaid = { environment: check.environment, verdict: check.verdict.verdict, because };
    if (check.diff === null) return { error: `${file} holds no comparison: ${check.environment} is ${check.verdict.verdict}; ${because.join('; ')}` };
    return { report: check.diff, check: said };
  } catch (cause) {
    return {
      error: `cannot read ${path}: ${cause instanceof Error ? cause.message : String(cause)}; run ${file === DIFF_FILE ? 'flowatlas diff' : 'flowatlas check'} again`,
    };
  }
};

/** Every `check.<env>.json` beside the database and its verdict, for `start_here` (P117). */
export const checksBeside = (dbPath: string): Record<string, string> => {
  const found: Record<string, string> = {};
  let names: string[];
  try {
    names = readdirSync(dirname(dbPath));
  } catch {
    return found;
  }
  for (const name of names.sort()) {
    if (name === DIFF_FILE || !READABLE.test(name)) continue;
    try {
      const check = parseCheckReport(JSON.parse(readFileSync(join(dirname(dbPath), name), 'utf8')));
      found[check.environment] = check.verdict.verdict;
    } catch {
      // A document this build cannot read says nothing about a deploy.
    }
  }
  return found;
};

/**
 * Whether the last diff can still be read as this database's (P96): there is
 * one, and no build replaced the database after it was written. A build after
 * the diff means the head it compared is no longer the graph being asked.
 */
export const diffState = (dbPath: string): { state: 'missing' | 'older' | 'fresh'; path: string } => {
  const path = join(dirname(dbPath), DIFF_FILE);
  if (!existsSync(path)) return { state: 'missing', path };
  try {
    return { state: existsSync(dbPath) && statSync(path).mtimeMs < statSync(dbPath).mtimeMs ? 'older' : 'fresh', path };
  } catch {
    return { state: 'missing', path };
  }
};

/**
 * What moved since the document was written, where its head side is the
 * working tree (R236): `diff.json` stays while the code goes on, and `safe` of
 * code nobody compared would be a guess. Counted from when the run began, so
 * an edit made while it read is one it may not have seen. A head that is a ref
 * is what was compared, whatever the working tree holds - but any side is read
 * with the configuration, so another one now (`configPath`) is another reading,
 * as it is for `check-change`. A document that does not say which it was read
 * with is dated against the file. Both sides are joined with today's compose
 * files, charts and declared documents too, so other ones (`inputsNow`) are
 * another reading as well (R241); one that does not say which it was joined
 * with cannot be told from another.
 */
export const movedSinceCompared = (dbPath: string, report: DiffReport, file: string = DIFF_FILE, configPath?: string, inputsNow?: () => LinkInputs | undefined): string[] => {
  let began: number;
  try {
    began = statSync(join(dirname(dbPath), file)).mtimeMs - report.timing.totalMs;
  } catch {
    return [];
  }
  const inTree = Object.entries(report.head.services).flatMap(([name, source]) => (source.sha === null ? [name] : []));
  const again = file === DIFF_FILE ? 'flowatlas diff' : 'flowatlas check';
  const isReconfigured = configPath !== undefined && isOtherConfig(configPath, report.config, began);
  return [
    ...(isReconfigured ? [`the configuration changed since this was compared, so it is not what a comparison reads now: run ${again} again`] : otherInputs(report.inputs, inputsNow).map((what) => `${what}: run ${again} again`)),
    ...movedAfter(dbPath, began, inTree).map(({ service, file: moved }) => `${service} changed since it was compared (${moved}), so this is not about the code as it is now: run ${again} again`),
  ];
};

/** Whether the configuration is another than the one a comparison was made with; one that cannot be read any more is. */
const isOtherConfig = (configPath: string, then: string | undefined, began: number): boolean => {
  try {
    return then === undefined ? statSync(configPath).mtimeMs > began : hashConfig(loadConfig(configPath).config) !== then;
  } catch {
    return true;
  }
};

/** What the services are joined with beside their code that is another now than when they were compared (R241). */
const otherInputs = (then: LinkInputs | undefined, inputsNow: (() => LinkInputs | undefined) | undefined): string[] => {
  if (inputsNow === undefined) return [];
  if (then === undefined) return ['an earlier flowatlas compared this and did not keep which compose files and charts it read, so whether they changed since is not known'];
  const now = inputsNow();
  if (now === undefined) return ['the compose files, charts and documents this was compared with cannot be read now'];
  const documents = [...new Set([...Object.keys(then.documents), ...Object.keys(now.documents)])].filter((name) => then.documents[name] !== now.documents[name]).sort();
  return [
    ...(then.settings === now.settings ? [] : ['a compose file, a chart or another file the services are joined by changed since this was compared']),
    ...documents.map((name) => `the document ${name} is read from changed since this was compared`),
  ];
};

/* ── check_change (P387) ── */

/** What `check_change` is asked: compare with a base ref in place of the built graph, read only these services, stop after this long. */
export interface ChangeCheckInput {
  base?: string;
  services?: string[];
  timeoutMs: number;
}

/**
 * The working tree (or a base ref) compared with the built graph, as the
 * command line worked it out: the same document `flowatlas diff` writes, the
 * services it read from the working tree, and what it could not check.
 */
export interface ChangeCheck {
  report: DiffReport;
  /** The services read again for the comparison; every other one is the built graph's on both sides. */
  read: string[];
  /** What was not checked, each a sentence: a service not read, a file the build has no stamp for, a timeout. */
  unchecked: string[];
  /** The services that were not compared, by the side that could not be read. */
  notRead?: NotRead;
  /** Services read again that did not change, since the build read an older one: as they are now, on both sides (R236). */
  readAsNow?: string[];
  /** What the comparison rests on that is not as it is now, each a sentence: with one the verdict is never `safe` (R236). */
  notNow?: string[];
  /** Services edited and given a package they lacked since the build, where the two can't be told apart, each a sentence: with one the verdict is `unknown` (R265). */
  cannotTell?: string[];
  /** The settings files a comparison with the base does not see that are as at the last build, by service (R261): the answer counts them in one line. */
  settingsNotCompared?: Record<string, string[]>;
  ms: number;
}

/**
 * Runs the comparison (P387). The server builds nothing itself: the command
 * line that started it hands this in, and runs the build in a process of its
 * own, stopped at `timeoutMs`.
 */
export type ChangeChecker = (input: ChangeCheckInput) => Promise<ChangeCheck | { error: string; unchecked?: string[] }>;

/** How long a check runs when nobody says, and the most it may be asked for, in seconds. */
export const CHECK_CHANGE_SECONDS = 120;
export const CHECK_CHANGE_SECONDS_MAX = 600;

/**
 * A check's answer: the verdict and its reasons first, then what it rests on -
 * calls and channel ends that lost what they joined (`vanishedTargets`), new
 * contract errors (`breaks`), new findings and gaps, and the ways in the
 * changed code reaches (`retest`) - with the services read and what was not
 * checked, `complete` only when nothing was left out.
 */
export const checkChangeAnswer = (
  check: ChangeCheck,
  options: { service?: string; maxNodes: number; offset?: number; detail?: DetailLevel; db?: GraphDb },
): object => {
  const { db } = options;
  const changes = summariseChanges(check.report, {
    ...(options.service === undefined ? {} : { service: options.service }),
    ...(db === undefined ? {} : { serviceOf: (id: string) => db.node(id)?.repo }),
    maxNodes: options.maxNodes,
    ...(options.offset === undefined ? {} : { offset: options.offset }),
    ...(options.detail === undefined ? {} : { detail: options.detail }),
    verdict: { ...(db === undefined ? {} : { db }), ...(check.notRead === undefined ? {} : { notRead: check.notRead }), ...(check.notNow === undefined ? {} : { notNow: check.notNow }), ...(check.cannotTell === undefined ? {} : { cannotTell: check.cannotTell }) },
  });
  const { base, head, generatedAt: _generatedAt, verdict, because, truncated, nextOffset, warnings: _warnings, ...rest } = changes;
  // Each with what to do about it: the command that brings what is not here (R233).
  const unchecked = [...check.unchecked, ...(check.notNow ?? []), ...(check.cannotTell ?? []),...check.report.warnings.map(({ message, hint }) => (hint === '' ? message : `${message}. ${hint}`))];
  return {
    verdict,
    because,
    compared: `${head.label} against ${base.label}`,
    read: check.read,
    ...(check.readAsNow === undefined ? {} : { readAsNow: check.readAsNow }),
    ms: check.ms,
    ...rest,
    ...(truncated === undefined ? {} : { truncated }),
    ...(nextOffset === undefined ? {} : { nextOffset }),
    ...(check.settingsNotCompared === undefined ? {} : { settingsNotCompared: check.settingsNotCompared }),
    ...completeOf([...unchecked.map((said) => `unchecked: ${said}`), truncated === undefined ? undefined : `page: ${truncated}`]),
  };
};

/** How long a check is kept for the pages after its first. */
const KEEP_CHECK_MS = 10 * 60_000;

export const registerChanges = (server: McpServer, ctx: ToolContext): void => {
  let lastCheck: { key: string; at: number; checked: ChangeCheck } | undefined;
  server.registerTool(
    'what_changed',
    {
      title: 'What a branch changed',
      description: 'The last `flowatlas diff` (or `check`): what changed, the ways in it reaches, contracts broken; `verdict`: safe, and why.',
      inputSchema: {
        service: serviceInput,
        file: z.string().optional(),
        verdict: z.boolean().optional(),
        ...commonInput,
        ...pageInput,
      },
      annotations: READ_ONLY,
    },
    (input) => {
      const read = readDiff(ctx.handle.path, input.file);
      if ('error' in read) return respond({ error: read.error });
      const { detail, maxNodes, note } = bound(input);
      const opened = ctx.handle.open();
      const db = 'db' in opened ? opened.db : undefined;
      const observed: ObservedCounts | undefined = input.verdict === true ? loadObservedCounts(ctx.handle.path) : undefined;
      const changes = summariseChanges(read.report, {
        ...(input.service === undefined ? {} : { service: input.service }),
        ...(db === undefined ? {} : { serviceOf: (id: string) => db.node(id)?.repo }),
        maxNodes,
        offset: input.offset,
        detail,
        ...(input.verdict === true
          ? { verdict: { ...(db === undefined ? {} : { db }), ...(observed === undefined ? {} : { observed }), notNow: movedSinceCompared(ctx.handle.path, read.report, input.file, ctx.handle.configPath, ctx.linkInputs) } }
          : {}),
      });
      const args = { service: input.service, file: input.file, verdict: input.verdict, detail: input.detail, maxNodes };
      const notes = [changes.note, note].filter((text): text is string => text !== undefined);
      return respond(
        withNext(
          { ...(read.check === undefined ? {} : { check: read.check }), ...changes, ...(notes.length === 0 ? {} : { note: notes.join('; ') }) },
          pagedNext(
            { tool: 'what_changed', args, nextOffset: changes.nextOffset },
            input.verdict === true ? verdictNextOf(changes) : nextOf(changes),
          ),
        ),
      );
    },
  );

  server.registerTool(
    'check_change',
    {
      title: 'Check the working tree',
      description:
        'Before committing: the working tree against the built graph (or a `base` ref): lost joins, new contract errors and findings, ways in the change reaches, what was not checked.',
      inputSchema: {
        base: z.string().optional(),
        services: z.array(z.string()).optional(),
        timeoutSeconds: z.number().int().min(10).max(CHECK_CHANGE_SECONDS_MAX).optional(),
        service: serviceInput,
        ...commonInput,
        ...pageInput,
      },
      annotations: READ_ONLY,
    },
    async (input) => {
      if (ctx.changeChecker === undefined) {
        return respond({ error: 'check_change builds the changed services, which this server was started without; run flowatlas mcp with --config, or flowatlas check-change' });
      }
      const { detail, maxNodes, note } = bound(input);
      // A later page reads the check the first page ran, rather than building again.
      const key = JSON.stringify([input.base ?? null, input.services ?? null]);
      const kept = (input.offset ?? 0) > 0 && lastCheck?.key === key && Date.now() - lastCheck.at < KEEP_CHECK_MS ? lastCheck.checked : undefined;
      const checked =
        kept ??
        (await ctx.changeChecker({
          ...(input.base === undefined ? {} : { base: input.base }),
          ...(input.services === undefined ? {} : { services: input.services }),
          timeoutMs: (input.timeoutSeconds ?? CHECK_CHANGE_SECONDS) * 1000,
        }));
      if (!('error' in checked)) lastCheck = { key, at: Date.now(), checked };
      if ('error' in checked) return respond({ error: checked.error, ...(checked.unchecked === undefined ? {} : { unchecked: checked.unchecked }) });
      const opened = ctx.handle.open();
      const answer = checkChangeAnswer(checked, {
        ...(input.service === undefined ? {} : { service: input.service }),
        maxNodes,
        offset: input.offset,
        detail,
        ...('db' in opened ? { db: opened.db } : {}),
      }) as WhatChanged & { nextOffset?: number };
      const args = { base: input.base, services: input.services, service: input.service, detail: input.detail, maxNodes };
      return respond(
        withNext(
          { ...answer, ...(note === undefined ? {} : { note }) },
          pagedNext({ tool: 'check_change', args, nextOffset: answer.nextOffset }, verdictNextOf(answer)),
        ),
      );
    },
  );
};
