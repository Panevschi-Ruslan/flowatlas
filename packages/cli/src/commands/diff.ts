/**
 * `flowatlas diff <base-ref> [head-ref]` — what a branch does to the whole project.
 *
 * Builds the graph at both revisions without touching the working tree, says
 * which nodes, edges and declarations moved, walks backwards from every one of
 * them to the buttons, bot presses and channel handlers that reach it, re-checks
 * the contracts on both sides, and prints the answer as a document.
 *
 * This is the phase where the graph stops describing and starts deciding: with
 * `--fail-on-contract-break` a pipeline blocks a merge on a boundary this branch
 * broke — and only on the ones it broke. `--fail-on-rule-break` does the same
 * for the architecture rules (P114): a violation this branch introduced.
 * `--fail-on-broken-call` (P384) for a call between the services the branch
 * breaks: a join the base side made that the head side loses, or a new request
 * to a route nothing serves, as `check` counts them. `--fail-on-api-break`
 * (P390) for an API or message change a consumer in the project feels: one
 * that reads the removed or retyped field, sends one now invalid, omits one
 * now required or calls a route that is gone (it compares the API documents,
 * as `--spec` does).
 *
 * `--env <name>` puts what an environment runs in place of the base ref
 * (P193): each service at its pin, read the way `check --env` reads it, and
 * the same document `check` carries under its verdict, without the verdict.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { transportsOfPackage } from '@flowatlas/adapters-broker';
import { checkContracts, type CheckOptions } from '@flowatlas/contracts';
import { transportsOfModule } from '@flowatlas/extractor-python';
import {
  hashConfig,
  isWithinDir,
  listDeclarations,
  loadConfig,
  ruleSetOf,
  SCHEMA_VERSION,
  type LoadedConfig,
} from '@flowatlas/core';
import {
  blastRadius,
  diffGraphs,
  DIFF_FORMAT_VERSION,
  endOfReadingSaid,
  graphDiffSchema,
  otherConfigurationSaid,
  otherVersionSaid,
  impactedNodes,
  openGraphDb,
  perhapsBroken,
  perhapsSaid,
  reachedServices,
  reachingOf,
  reachingOfKind,
  readInPart,
  readInPartLines,
  type BlastRow,
  type DiffReport,
  type DiffSide,
  type DiffWarning,
  type GraphDb,
  type ReachedServices,
} from '@flowatlas/linker';
import { DEFAULT_WALK_NODES } from '@flowatlas/mcp';
import type { Command } from 'commander';
import { DIFF_FILE } from '../build/output-files.js';
import { cannotRun, CliError, EXIT } from '../exit.js';
import { filesInCommit, filesSaid, notComparedAmong } from '../git/ignored-files.js';
import { commitAtRef, extentOf, forgetRepository } from '../git/superproject.js';
import { temporaryDir } from '../made-by-run.js';
import { buildAtRef, type BuildAtRefOptions, type BuildAtRefResult } from '../git/build-at-ref.js';
import { comparedProject, enclosingOf, type ComparedProject } from '../git/folder-at-ref.js';
import { packagesNotRead } from '../git/local-packages.js';
import { sameCodeOf } from '../git/same-code.js';
import { environmentNameOf, pinSourcesOf, readEnvironment, type EnvironmentSaid, type PinFlags } from '../git/environment.js';
import { isDirty, realPath } from '../git/worktree.js';
import { processIo, type QueryIo } from '../query/answer.js';
import { environmentLead } from '../report/check-render.js';
import { checkReasonsOf } from '../report/check-verdict.js';
import { classifyContracts, contractBreaks } from '../report/contract-delta.js';
import { otherConfigurationsIn, otherConfigurationWarning, pulledConfigures, refConfigures } from '../report/other-configuration.js';
import { keepsKnown, keepUnchanged, notComparedOf, withContracts, withoutUnseen } from '../report/open-contracts.js';
import { otherVersionsIn, otherVersionWarning, TEAM_BUILDS } from '../report/other-version.js';
import { DIFF_MARKDOWN_DEFAULTS, DIFF_SECTIONS, renderDiffMarkdown, saysNotCompared, summariseDiff } from '../report/diff-markdown.js';
import { pulledSide } from '../team/pulled-side.js';
import { isDeclared } from '../build/declared.js';
import { sourceRootOptionsOf } from '../build/extractor.js';
import { isCheckedOut, pulledStandIns, serviceFilesOf } from '../team/stand-in.js';
import { COMMENT_FILE, commentFacts, commentMarker, renderDiffComment } from '../report/diff-comment.js';

/** What a comment's marker and verdict take of `--max-chars`. */
const COMMENT_HEADER_ROOM = 600;
import { flowChanges } from '../report/flow-changes.js';
import { pinsSaid, printedCommands } from '../report/printed-commands.js';
import { staleDocsOf, type StaleDocs } from '../report/stale-docs.js';
import { classifyRules, ruleBreaks } from '../report/rule-delta.js';
import { specBetween } from '../report/spec-delta.js';
import { linkInputsOf } from './build.js';
import { ruleReportOf } from './rules.js';
import { sequenceDetailOf } from './flow.js';
import {
  deliverSarif,
  diffFindings,
  joinNotes,
  lookupOf,
  sarifBound,
  sarifLevelFlag,
  sarifPathsOf,
  toSarif,
  withSarifOptions,
} from '../sarif/index.js';
import { VERSION } from '../version.js';
import { registerCache } from './cache.js';

/** `comment` is the Markdown as a pull request's comment, with its verdict first and a marker to find it by (P231). */
export const FORMATS = ['markdown', 'json', 'sarif', 'comment'] as const;
export type DiffFormat = (typeof FORMATS)[number];

export { DIFF_FILE };

/** `--pin`, `--pins` and `FLOWATLAS_PIN_*` count only with `--env`, as in `check`. */
export interface DiffOptions extends PinFlags {
  config?: string;
  /** The base side is the team's pulled graph (P236): main as CI built it, read rather than built. */
  pulled?: boolean;
  /**
   * Repositories to compare. Every other one is the same on both sides: its
   * head, or with `--env` what the environment runs.
   */
  service?: string[];
  /** The base side is what this environment runs, in place of a base ref (P193). */
  env?: string;
  format?: string;
  /**
   * Where to write what was printed. The JSON document is always written too.
   * With `--format sarif`, the log goes there instead of stdout (P115).
   */
  output?: string;
  /**
   * Keep the head side's graph at this file (P231), for a later `docs --check
   * --db` or query to read the branch as `diff` read it, without a second build.
   */
  headDb?: string;
  /** With `--format sarif`: paths relative to this checkout. */
  sarifRoot?: string;
  /** With `--format sarif`: the least level written. */
  sarifLevel?: string;
  failOnContractBreak?: boolean;
  /** Exit 1 when this revision introduces a violation of an architecture rule at `error` (P114). */
  failOnRuleBreak?: boolean;
  /** Exit 1 when this revision breaks a call between the services: a join lost, or a new request to no route (P384). */
  failOnBrokenCall?: boolean;
  /** Exit 1 when an API or message change is an error from use: a consumer in the project feels it (P390). Implies `spec`. */
  failOnApiBreak?: boolean;
  maxEntries?: string;
  /** Most changed nodes to walk backwards from. The rest are counted (I9). */
  maxNodes?: string;
  /** Commander sets this to false for `--no-cache`. */
  cache?: boolean;
  keepWorktrees?: boolean;
  concurrency?: string;
  /** Where `diff.json` and `cache/` go. Defaults to the configured output. */
  out?: string;
  /** Fixed timestamp, for output that is the same on two runs. */
  generatedAt?: string;
  /** Most changed flows drawn in the Markdown; the rest are named and counted (P116). */
  maxDiagrams?: string;
  /** Unchanged steps kept on each side of a change; longer runs fold to a count. */
  context?: string;
  /** `service` or `class`: what a participant of a flow's diagram is. */
  sequenceDetail?: string;
  /** About the most characters the Markdown may take; diagrams go first, from the last. */
  maxChars?: string;
  /** Commander sets this to false for `--no-diagrams`: step lists without the Mermaid. */
  diagrams?: boolean;
  /** Most ways in walked for `flows`; the rest are counted in a warning. */
  maxFlows?: string;
  /** List the API and message changes in the printed report (P118); they are compared, and in `diff.json`, without it (R240). */
  spec?: boolean;
  /** Only these parts of the Markdown, e.g. `impact`; `diff.json` stays whole. */
  section?: string[];
}

export interface DiffRun {
  report: DiffReport;
  text: string;
  /** Where the complete document was written. */
  file: string;
  exitCode: number;
  /** Services neither ref could be read for, when there were any. */
  unread?: string[];
  /** The head side's doc blocks the branch makes stale, and those stale already (P120). */
  docs: StaleDocs;
  /** What a failing run failed on: a new contract error, a new rule violation, a call it breaks. */
  failedOn?: Array<'contract' | 'rule' | 'call' | 'api'>;
  /** With `--env`: what the environment runs and what moved, as `check` says it. */
  environment?: EnvironmentSaid;
}

export const oneOf = <T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
  flag: string,
): T => {
  if (value === undefined) return fallback;
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) {
    throw cannotRun(`${flag} must be one of ${allowed.join(', ')}, not ${JSON.stringify(value)}`);
  }
  return found;
};

export const whole = (value: string | undefined, fallback: number, flag: string): number => {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw cannotRun(`${flag} must be a whole number of at least 1, not ${JSON.stringify(value)}`);
  }
  return parsed;
};

/** A count that may be zero: `--context 0` folds every unchanged step. */
export const count = (value: string | undefined, fallback: number, flag: string): number => {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw cannotRun(`${flag} must be a whole number of at least 0, not ${JSON.stringify(value)}`);
  }
  return parsed;
};

/** How many ways in a run walks for its flows when nobody says. */
export const DEFAULT_MAX_FLOWS = 50;

const sideOf = (ref: string | null, built: BuildAtRefResult): DiffSide => ({
  ref,
  services: built.sources,
});

/**
 * Which repositories this run compares.
 *
 * `--service` names one; everything else then uses its head graph on both
 * sides, so the comparison is of that repository and nothing else.
 */
const wantedServices = (loaded: LoadedConfig, names: readonly string[] | undefined): string[] => {
  const known = loaded.config.services.map((service) => service.name);
  if (names === undefined || names.length === 0) return known;
  const unknown = names.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw cannotRun(`no service named ${unknown.map((name) => JSON.stringify(name)).join(', ')}`, [
      `Known services: ${[...known].sort().join(', ')}.`,
    ]);
  }
  return [...names];
};

/**
 * A note for the case a reviewer is most likely to be caught out by.
 *
 * Naming a head ref while there is uncommitted work means the work is not in
 * the comparison. That is the right behaviour and a surprising one, so it is
 * said rather than assumed.
 */
const dirtyWarnings = async (loaded: LoadedConfig, headRef: string | null): Promise<DiffWarning[]> => {
  if (headRef === null) return [];
  const found: DiffWarning[] = [];
  const places = loaded.config.services.map((service) => enclosingOf(loaded.repoDir(service)));
  for (const [at, service] of loaded.config.services.entries()) {
    // Another service of the same repository answers for its own folder (R235).
    const own = places[at];
    const others = places.flatMap((each) => (each === undefined || own === undefined || each.top !== own.top || each.folder === '' || isWithinDir(`/${own.folder}`, `/${each.folder}`) ? [] : [each.folder]));
    if (!(await isDirty(loaded.repoDir(service), others))) continue;
    found.push({
      reason: 'dirty-working-tree',
      service: service.name,
      message: `${service.name} has uncommitted changes, which are not in this comparison because a head ref was named`,
      hint: `Leave the head ref out to compare ${service.name} as it stands.`,
    });
  }
  return found;
};

/**
 * The source files git ignores in the working tree that the base has not
 * (R261). They are read, and on that side alone: what they break is found, and
 * what was in them before is not known to anybody. `ref` is the base's where
 * it has one name for every repository.
 */
const ignoredWarnings = (loaded: LoadedConfig, base: BuildAtRefResult, head: BuildAtRefResult, ref: string | undefined): DiffWarning[] =>
  loaded.config.services.flatMap((service): DiffWarning[] => {
    const { name } = service;
    const [then, now] = [base.sources[name], head.sources[name]];
    if (isDeclared(service) || then === undefined || then.sha === null || now === undefined || now.sha !== null || head.repoGraphs[name] === undefined) return [];
    const dir = loaded.repoDir(service);
    if (!isCheckedOut(loaded, service)) return [];
    const files = [...serviceFilesOf(loaded, service), ...listDeclarations(dir, service.readTestDirectories, sourceRootOptionsOf(service, dir, loaded.config, loaded.rootDir))];
    const { ignored, unknown } = notComparedAmong(dir, files);
    if (ignored.length + unknown.length === 0) return [];
    const own = enclosingOf(dir)?.top;
    const commitOf = (top: string): string | undefined => {
      if (realPath(top) === own) return then.sha ?? undefined;
      const at = ref === undefined ? undefined : commitAtRef(top, ref, extentOf(loaded));
      return at?.kind === 'commit' || at?.kind === 'own-ref' ? at.sha : undefined;
    };
    const known = filesInCommit(dir, [...ignored, ...unknown], commitOf);
    const warn = (some: readonly string[], messageOf: (them: string, it: string) => string): DiffWarning[] => {
      const only = some.filter((file) => !known.has(file));
      if (only.length === 0) return [];
      return [{ reason: 'ignored-files-read', service: name, message: `${name}: ${messageOf(filesSaid(only), only.length === 1 ? 'it' : 'them')}`, hint: 'What changed there since the last build is what flowatlas check-change says.' }];
    };
    return [
      ...warn(ignored, (them, it) => `git ignores ${them}, which the working tree has and the base does not, so everything in ${it} is new in this comparison`),
      ...warn(unknown, (them, it) => `git did not say whether it ignores ${them}, and the base may not have ${it}, so what is in ${it} may be new in this comparison alone`),
    ];
  });

/**
 * The blast radius, bounded by how many changed nodes are worth walking.
 *
 * A revision that touches a thousand nodes would otherwise be a thousand
 * traversals, and a document nobody reads. The bound is on the walking rather
 * than on the diff: `nodes.changed` is always complete in the file.
 */
const impactOf = (
  dbs: { head: GraphDb; base: GraphDb },
  diff: ReturnType<typeof diffGraphs>,
  limits: { maxEntries: number; maxNodes: number },
): { rows: BlastRow[]; skipped: number } => {
  const wanted = impactedNodes(diff);
  const taken = wanted.slice(0, limits.maxNodes);
  const rows: BlastRow[] = [];
  const onHead = taken.filter((item) => item.side === 'head').map((item) => item.id);
  const onBase = taken.filter((item) => item.side === 'base').map((item) => item.id);
  rows.push(...blastRadius(dbs.head, onHead, { maxEntries: limits.maxEntries, side: 'head' }).rows);
  rows.push(...blastRadius(dbs.base, onBase, { maxEntries: limits.maxEntries, side: 'base' }).rows);
  return { rows, skipped: wanted.length - taken.length };
};

/**
 * The services what changed can be reached in from another one, each with how
 * (R265): by the ways in that reach a changed node, by the node itself where
 * it is one, and by the messages it sends, which another service may take.
 */
const reachedByOthers = (dbs: { head: GraphDb; base: GraphDb }, rows: readonly BlastRow[]): ReachedServices =>
  reachedServices(
    rows.flatMap((row) => {
      const db = dbs[row.side];
      const node = db.node(row.node);
      const isSender = node?.type === 'producer' || db.edgesFrom(row.node, ['emits']).length > 0;
      return [
        ...Object.keys(row.counts).map((key) => ({ service: key.slice(0, key.lastIndexOf(':')), by: reachingOfKind(key.slice(key.lastIndexOf(':') + 1)) })),
        { service: row.service, by: [...(node === undefined ? [] : reachingOf(node)), ...(isSender ? (['message'] as const) : [])] },
      ];
    }),
  );

/** Both sides' databases, open for as long as `use` reads them. */
export const withGraphs = <T>(built: { head: BuildAtRefResult; base: BuildAtRefResult }, use: (dbs: { head: GraphDb; base: GraphDb }) => T): T => {
  const head = openGraphDb(built.head.dbPath);
  const base = openGraphDb(built.base.dbPath);
  try {
    return use({ head, base });
  } finally {
    head.close();
    base.close();
  }
};

/** What `compareBuilt` reads: the two sides as built, and the bounds of the walking. */
export interface CompareInput {
  loaded: ComparedProject;
  base: BuildAtRefResult;
  head: BuildAtRefResult;
  /** How each side is named in the document: the ref, an environment, or null for the working tree. */
  baseRef: string | null;
  headRef: string | null;
  limits: { maxEntries: number; maxNodes: number; maxFlows: number };
  sequenceDetail: ReturnType<typeof sequenceDetailOf>;
  generatedAt: string;
  /** When the run started, for `timing.totalMs`. */
  started: number;
  /** What builds the base again where another version built it, or read a service in it (R242); the team's graph where it is not said. */
  again?: string;
  /** The same where a part of the base was read under another configuration (R261). */
  configuredAgain?: string;
  /** Said beside the two sides' own warnings. */
  warnings?: readonly DiffWarning[];
}

/**
 * The whole comparison of two built sides, as the document `diff.json` is
 * (P117 shares it with `check`): the node, edge and type diff, the lost joins,
 * the blast radius, the changed flows, the contracts and the rules, each
 * classified by what the head side did to the base side's.
 */
export const compareBuilt = (input: CompareInput): DiffReport => {
  const { loaded, base: builtBase, head: builtHead, limits } = input;
  const others = otherVersionsIn(builtBase, builtHead);
  const isOtherVersion = others !== undefined;
  const configurations = otherConfigurationsIn(builtBase, builtHead);
  // What is gone from a base read otherwise was not seen to be fixed.
  const isReadOtherwise = isOtherVersion || configurations !== undefined;
  const { maxEntries, maxNodes, maxFlows } = limits;
  const diffStarted = Date.now();
  const settings = loaded.config.contracts;
  const check: CheckOptions = {
    depth: settings.depth,
    isWhole: true,
    disableRules: settings.rules.disable,
    ignoreEdges: settings.ignoreEdges,
    generatedAt: input.generatedAt,
  };
  const diff = diffGraphs(builtBase.graph, builtHead.graph, {
    depth: settings.depth,
    disableRules: settings.rules.disable,
    isSameCode: sameCodeOf(loaded, builtBase, builtHead),
    transportsOf: (name) => [...transportsOfPackage(name), ...transportsOfModule(name)],
  });
  // The head's rules on both sides, excused by the head's accepted.json: the
  // question is what this revision does to the rules the project has now.
  const ruleSet = ruleSetOf(loaded.config);
  const acceptedBeside = join(loaded.outputDir, 'graph.db');
  const { impact, inPart, flows, rules, spec } = withGraphs({ head: builtHead, base: builtBase }, (dbs) => {
    const rows = impactOf(dbs, diff, { maxEntries, maxNodes });
    return {
      // Each API change with what it does to the code that uses it (P390), read off both sides' graphs.
      // Always compared, asked for or not (R240): the verdict weighs a field as it does a route, and it costs a fraction
      // of a second where the two sides cost a minute.
      spec: specBetween(loaded, builtBase.graph, builtHead.graph, { use: dbs, isEarlier: isOtherVersion && !keepsKnown(builtBase.graph) }),
      rules: classifyRules(ruleReportOf(dbs.base, ruleSet, acceptedBeside), ruleReportOf(dbs.head, ruleSet, acceptedBeside), isReadOtherwise),
      impact: rows,
      inPart: readInPartLines(readInPart(builtHead.graph.unresolved, reachedByOthers(dbs, rows.rows))),
      flows: flowChanges({ impact: rows.rows, nodes: diff.nodes, types: diff.types }, dbs, {
        maxFlows,
        maxNodes: DEFAULT_WALK_NODES,
        detail: input.sequenceDetail,
      }),
    };
  });
  const checked = checkContracts(builtHead.graph, check);
  const checkedBefore = checkContracts(builtBase.graph, check);
  const classified = classifyContracts(checkedBefore, checked, isReadOtherwise, { base: builtBase.graph, head: builtHead.graph });
  const { contracts, unseen } = isOtherVersion ? withoutUnseen(classified, { graph: builtBase.graph, report: checkedBefore }, { graph: builtHead.graph, report: checked }) : { contracts: classified, unseen: [] };
  const left = notComparedOf(checkedBefore, checked, builtHead.graph, isOtherVersion && !keepsKnown(builtBase.graph));
  const open = [...left.open, ...unseen];
  const diffMs = Date.now() - diffStarted;

  const warnings: DiffWarning[] = [
    ...(isOtherVersion ? [otherVersionWarning(others, input.again ?? `build the base again: ${TEAM_BUILDS}`)] : []),
    ...(configurations === undefined ? [] : [otherConfigurationWarning(configurations, input.configuredAgain ?? refConfigures([...configurations.keys()]))]),
    ...builtHead.warnings,
    ...builtBase.warnings,
    ...(input.warnings ?? []),
    // What to do is in the line itself: `what_changed` hands on the message alone.
    ...inPart.map((line): DiffWarning => ({ reason: 'service-read-in-part', ...line, hint: '' })),
  ];
  if (impact.skipped > 0) {
    warnings.push({
      reason: 'impact-truncated',
      service: null,
      message: `${impact.skipped} changed nodes were not walked backwards; the diff below them is complete, the impact table is not`,
      hint: `Raise --max-nodes above ${maxNodes}, or narrow the run with --service.`,
    });
  }
  if (flows.skipped > 0) {
    warnings.push({
      reason: 'flows-truncated',
      service: null,
      message: `${flows.skipped} ways in were not walked for their flows; the impact table lists them, Changed flows does not`,
      hint: `Raise --max-flows above ${maxFlows}, or narrow the run with --service.`,
    });
  }

  const report: DiffReport = {
    diffFormatVersion: DIFF_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    generatedAt: input.generatedAt,
    // The project as it is today: what is asked later whether the document is still about it.
    config: hashConfig((loaded.today ?? loaded).config),
    inputs: linkInputsOf(loaded.today ?? loaded),
    base: { ...sideOf(input.baseRef, builtBase), ...(isOtherVersion ? { flowatlasVersion: others.builtBy === undefined ? VERSION : others.builtBy } : {}) },
    head: { ...sideOf(input.headRef, builtHead), ...(isOtherVersion ? { flowatlasVersion: VERSION } : {}) },
    nodes: diff.nodes,
    edges: diff.edges,
    types: diff.types,
    counts: diff.counts,
    unresolved: diff.unresolved,
    joins: diff.joins,
    impact: impact.rows,
    flows: flows.flows,
    contracts,
    rules,
    spec: open.length === 0 ? spec : { ...spec, uncompared: withContracts(spec.uncompared ?? [], open) },
    warnings,
    timing: {
      baseMs: builtBase.ms,
      headMs: builtHead.ms,
      diffMs,
      totalMs: Date.now() - input.started,
    },
  };
  return keepUnchanged(report, left.asBefore);
};

/** How both sides are read: where, from which cache, and how many at a time. */
export const sharedBuild = (
  workDir: string,
  outputDir: string,
  options: { cache?: boolean; keepWorktrees?: boolean; concurrency?: string },
): Omit<BuildAtRefOptions, 'side'> => ({
  workDir,
  cacheDir: outputDir,
  ...(options.cache === false ? { cache: false } : {}),
  ...(options.keepWorktrees === true ? { keepWorktrees: true } : {}),
  ...(options.concurrency === undefined ? {} : { concurrency: whole(options.concurrency, 1, '--concurrency') }),
});

/**
 * Both sides built, as `diff` and `spec diff` read them (one cache): the head
 * side first, and in full - it is what ships, it is what the blast radius is
 * walked on, and it is what a repository the base ref does not reach falls
 * back to - then the base side of the repositories compared. One that is not
 * checked out here is the team's pulled graph on both, where there is one (R236).
 */
export const buildSides = async (
  loaded: ComparedProject,
  baseRef: string,
  headRef: string | null,
  services: readonly string[],
  shared: Omit<BuildAtRefOptions, 'side'>,
): Promise<{ head: BuildAtRefResult; base: BuildAtRefResult }> => {
  const pulled = pulledStandIns(loaded, [baseRef, ...(headRef === null ? [] : [headRef])]);
  const isRead = (name: string): boolean => pulled.repoGraphs[name] === undefined;
  const head = await buildAtRef(loaded, headRef, {
    ...shared,
    side: 'head',
    services: loaded.config.services.map((service) => service.name).filter(isRead),
    against: baseRef,
    inherit: pulled.repoGraphs,
    inheritSources: pulled.sources,
  });
  head.warnings.push(...pulled.warnings);
  const base = await buildAtRef(loaded, baseRef, {
    ...shared,
    side: 'base',
    // A service the head side could not be read for is one graph on both, compared with nothing (R233).
    services: services.filter((name) => isRead(name) && !head.uncompared.includes(name)),
    inherit: head.repoGraphs,
    inheritSources: head.sources,
    standIn: head,
  });
  base.warnings.push(...packagesNotRead(loaded, base, head));
  return { head, base };
};

/**
 * Both sides of `diff --env` (P193), as `check --env` reads them: the base
 * every pinned service at its pin, the head the same with the services that
 * move (`--service`, or every one whose head differs from its pin) at the
 * head ref or the working tree. A pin that names nothing to read stops the
 * run (exit 2): a comparison with an environment never assumes a service is
 * what its working tree is.
 */
const environmentSides = async (
  loaded: LoadedConfig,
  environment: string,
  headRef: string | null,
  shipped: readonly string[] | undefined,
  pinFlags: PinFlags,
  shared: Omit<BuildAtRefOptions, 'side'>,
): Promise<{ head: BuildAtRefResult; base: BuildAtRefResult; said: EnvironmentSaid }> => {
  const sources = pinSourcesOf(loaded, pinFlags);
  const read = await readEnvironment(environment, { loaded, sources, shipped, head: headRef, build: shared });
  if (read.sides === null) {
    const [first, ...rest] = read.refusals;
    throw cannotRun(`cannot read what ${environment} runs: ${first?.message ?? 'nothing pinned'}`, [
      ...(first === undefined ? [] : [first.hint]),
      ...rest.map((refusal) => `${refusal.message}. ${refusal.hint}`),
    ]);
  }
  const said: EnvironmentSaid = {
    environment,
    pinsFile: sources.file,
    pins: read.pins,
    moved: read.moved,
    notDeployed: read.notDeployed,
    notes: read.moved.length === 0 && shipped === undefined ? [...read.notes, `nothing differs from what ${environment} runs`] : read.notes,
  };
  return { head: read.sides.candidate, base: read.sides.deployed, said };
};

/**
 * Both sides of `diff --pulled` (P236): the base is the team's pulled graph,
 * read and not built; the head reads the repositories checked out here and
 * takes every other one from it, as `build --on-pulled` does.
 */
const pulledSides = async (
  loaded: LoadedConfig,
  headRef: string | null,
  shared: Omit<BuildAtRefOptions, 'side'>,
): Promise<{ head: BuildAtRefResult; base: BuildAtRefResult }> => {
  let base: BuildAtRefResult;
  try {
    base = pulledSide(loaded);
  } catch (cause) {
    throw cannotRun(cause instanceof Error ? cause.message : String(cause));
  }
  const pulled = pulledStandIns(loaded, headRef === null ? [] : [headRef]);
  const here = loaded.config.services.map((service) => service.name).filter((name) => pulled.repoGraphs[name] === undefined);
  const head = await buildAtRef(loaded, headRef, {
    ...shared,
    side: 'head',
    services: here,
    standIn: base,
    inherit: Object.fromEntries(Object.entries(base.repoGraphs).filter(([name]) => !here.includes(name))),
    inheritSources: Object.fromEntries(Object.entries(base.sources).filter(([name]) => !here.includes(name))),
  });
  head.warnings.push(...pulled.warnings);
  base.warnings.push(...packagesNotRead(loaded, base, head));
  return { head, base };
};

/** What the base side is: a ref every repository is read at, what an environment runs, or the team's pulled graph (P236). */
type BaseSide = { kind: 'ref'; ref: string } | { kind: 'environment'; environment: string } | { kind: 'pulled' };

/**
 * The base side the arguments name. `<base-ref>` and `--env` are exclusive;
 * the pins flags say what an environment runs, so they need one.
 */
const baseSideOf = (baseRef: string | undefined, options: DiffOptions): BaseSide => {
  if (options.pulled === true) {
    if (baseRef !== undefined || options.env !== undefined) {
      throw cannotRun('--pulled is the base side: the team\'s graph as CI built it, so it takes no base ref and no --env', [
        'Name the head alone: flowatlas diff --pulled [head-ref].',
      ]);
    }
    return { kind: 'pulled' };
  }
  if (options.env !== undefined) {
    const environment = environmentNameOf(options.env);
    if (baseRef !== undefined) {
      throw cannotRun(`--env ${environment} and the base ref ${baseRef} are exclusive: the environment is the base side`, [
        `Name the head alone: flowatlas diff --env ${environment} [head-ref].`,
      ]);
    }
    return { kind: 'environment', environment };
  }
  if (baseRef === undefined) {
    throw cannotRun('a base ref is required: flowatlas diff <base-ref> [head-ref], or flowatlas diff --env <name> [head-ref]');
  }
  if ((options.pin ?? []).length > 0 || options.pins !== undefined) {
    throw cannotRun('--pin and --pins say what an environment runs, so they need --env <name>');
  }
  return { kind: 'ref', ref: baseRef };
};

/**
 * Runs the comparison and draws it.
 *
 * The document is written before anything is printed or any exit code is
 * decided, so a run that fails a pipeline still leaves the artefact explaining
 * why it failed.
 */
export const runDiff = async (
  baseRef: string | undefined,
  headRef: string | undefined,
  options: DiffOptions,
  io: QueryIo = processIo,
): Promise<DiffRun> => {
  const started = Date.now();
  const format = oneOf(options.format, FORMATS, 'markdown', '--format');
  const maxEntries = whole(options.maxEntries, 150, '--max-entries');
  const maxNodes = whole(options.maxNodes, 100, '--max-nodes');
  const maxFlows = count(options.maxFlows, DEFAULT_MAX_FLOWS, '--max-flows');
  const markdown = {
    maxDiagrams: count(options.maxDiagrams, DIFF_MARKDOWN_DEFAULTS.maxDiagrams, '--max-diagrams'),
    context: count(options.context, DIFF_MARKDOWN_DEFAULTS.context, '--context'),
    maxChars: whole(options.maxChars, DIFF_MARKDOWN_DEFAULTS.maxChars, '--max-chars'),
    diagrams: options.diagrams !== false,
  };
  const sections = (options.section ?? []).map((name) => oneOf(name, DIFF_SECTIONS, 'impact', '--section'));
  if (sections.length > 0 && format !== 'markdown' && format !== 'comment') {
    throw cannotRun(`--section picks parts of the Markdown, and --format ${format} writes the whole report`, [
      'Leave out --format, or leave out --section.',
    ]);
  }
  const sequenceDetail = sequenceDetailOf(options.sequenceDetail);
  const sarifLevel = sarifLevelFlag(options.sarifLevel);

  const against = baseSideOf(baseRef, options);

  forgetRepository();
  const loaded = loadConfig(options.config ?? process.cwd());
  const head = headRef ?? null;
  // With the services this change takes out of the configuration (R235), which are on the base side alone.
  const compared = against.kind === 'ref' ? comparedProject(loaded, [against.ref, head]) : loaded;
  const services = wantedServices(compared, options.service);

  const outputDir = options.out === undefined ? loaded.outputDir : resolve(options.out);
  mkdirSync(outputDir, { recursive: true });
  const { dir: workDir, remove } = temporaryDir('flowatlas-diff-', options.keepWorktrees === true);

  const shared = sharedBuild(workDir, outputDir, options);

  try {
    const sides =
      against.kind === 'pulled'
        ? { ...(await pulledSides(loaded, head, shared)), said: undefined }
        : against.kind === 'ref'
        ? { ...(await buildSides(compared, against.ref, head, services, shared)), said: undefined }
        : await environmentSides(loaded, against.environment, head, (options.service ?? []).length > 0 ? services : undefined, options, shared);
    const { head: builtHead, base: builtBase, said } = sides;
    // With --env, a service that stays as deployed is read at its pin whatever its tree holds.
    const moving = said === undefined ? null : new Set(said.moved.map((move) => move.service));
    const dirty = (await dirtyWarnings(loaded, head)).filter((warning) => moving === null || moving.has(warning.service ?? ''));
    const ignored = ignoredWarnings(loaded, builtBase, builtHead, against.kind === 'ref' ? against.ref : undefined);

    const report = compareBuilt({
      loaded: compared,
      base: builtBase,
      head: builtHead,
      baseRef: against.kind === 'ref' ? against.ref : against.kind === 'pulled' ? 'pulled' : against.environment,
      headRef: head,
      limits: { maxEntries, maxNodes, maxFlows },
      sequenceDetail,
      generatedAt: options.generatedAt ?? new Date().toISOString(),
      started,
      warnings: [...dirty, ...ignored],
      ...(against.kind === 'pulled' ? { configuredAgain: pulledConfigures(loaded.config.services.filter((service) => !isDeclared(service) && !isCheckedOut(loaded, service)).map(({ name }) => name)) } : {}),
    });
    // Listed when asked for; counted, and weighed in the verdict, in any case (R240).
    const isApiListed = options.spec === true || options.failOnApiBreak === true;
    const { contracts, rules } = report;
    const ruleSet = ruleSetOf(loaded.config);
    // Read, never written: `diff` says which pages to update, `docs --write` updates them (P120).
    const docs = withGraphs({ head: builtHead, base: builtBase }, (dbs) => staleDocsOf(loaded, head, dbs, said === undefined ? (service) => builtHead.sources[service]?.sha ?? null : undefined));

    // Read back through the schema before anything reads it from disk: a
    // document a consumer cannot parse is worse than one that was never written.
    graphDiffSchema.parse(report);

    const file = join(outputDir, DIFF_FILE);
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

    // A comment's figures, written beside the report for a workflow to read (P231).
    // Which configuration's comment: its file name and its services, so two projects in one repository
    // keep two comments, and the same project gets the same marker wherever it is checked out.
    const commentKey = `${basename(loaded.configPath)}:${loaded.config.services.map((service) => service.name).sort().join(',')}`;
    const facts = format === 'comment' ? commentFacts(report, docs, ruleSet.failOnHeuristic) : undefined;
    if (facts !== undefined) writeFileSync(join(outputDir, COMMENT_FILE), `${JSON.stringify({ marker: commentMarker(commentKey), ...facts }, null, 2)}\n`, 'utf8');

    const drawn = {
      file,
      ...markdown,
      docs,
      api: isApiListed,
      sections,
      commands: printedCommands({ ...options, ...(baseRef === undefined ? {} : { base: baseRef }), head, pin: pinsSaid(options.pin, said?.pins ?? []) }),
      ...(said === undefined ? {} : { lead: environmentLead(said, head) }),
    };
    const notes = [
      ...[otherVersionSaid(report), otherConfigurationSaid(report)].flatMap((said) => (said === undefined ? [] : [{ level: 'warning' as const, text: said }])),
      ...joinNotes(report.joins),
      ...ignored.map(({ message, hint }) => ({ level: 'note' as const, text: `${message}. ${hint}` })),
      ...(!isApiListed || report.spec?.coverage === undefined ? [] : [{ level: 'note' as const, text: report.spec.coverage.said }]),
    ];
    // The new and fixed contract findings and rule violations (P115): a new
    // one placed on the head side, a fixed one where it was on the base side.
    const text =
      format === 'sarif'
        ? deliverSarif(
            toSarif({
              command: 'diff',
              version: VERSION,
              findings: diffFindings(isApiListed ? report : { contracts, rules }, { head: lookupOf(builtHead.graph), base: lookupOf(builtBase.graph) }),
              ...(notes.length === 0 ? {} : { notes }),
              paths: sarifPathsOf({ config: loaded.configPath }, options.sarifRoot),
              maxResults: sarifBound(undefined),
              ...(sarifLevel === undefined ? {} : { minLevel: sarifLevel }),
              completeFile: file,
            }),
            options.output === undefined ? {} : { output: options.output },
            io,
          )
        : format === 'json'
          ? `${JSON.stringify(report, null, 2)}\n`
          : facts !== undefined
            ? renderDiffComment(
                commentKey,
                facts,
                // The header's room comes out of the comment's (D: one comment holds 65,536).
                renderDiffMarkdown(report, { ...drawn, maxChars: Math.max(1000, markdown.maxChars - COMMENT_HEADER_ROOM) }),
              )
            : renderDiffMarkdown(report, drawn);
    if (format !== 'sarif') io.out(text);
    io.err(`${summariseDiff(report)}\n`);
    for (const note of said?.notes ?? []) io.err(`note: ${note}\n`);
    for (const kept of [...builtHead.worktrees, ...builtBase.worktrees]) {
      io.err(`worktree kept: ${kept}\n`);
    }

    if (options.output !== undefined && format !== 'sarif') {
      const target = isAbsolute(options.output) ? options.output : resolve(options.output);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text, 'utf8');
    }

    // The head graph outlives the run's temporary directory only when asked; every reader of it is closed by now.
    if (options.headDb !== undefined) {
      const target = resolve(options.headDb);
      mkdirSync(dirname(target), { recursive: true });
      for (const suffix of ['-wal', '-shm']) rmSync(`${target}${suffix}`, { force: true });
      copyFileSync(builtHead.dbPath, target);
    }

    const breaks = contractBreaks(contracts);
    /**
     * A service neither ref could be read for, which makes the whole answer a
     * statement about less than it was asked about.
     *
     * A gate that passes here is the one failure this tool is not allowed:
     * every service assumed unchanged, a verdict of nothing broken, and a green
     * tick on a pull request that renamed a route. `--fail-on-contract-break`
     * asks whether this revision is safe to merge, and the honest answer when
     * something could not be read is no.
     */
    const unread = new Set(
      report.warnings
        .filter(saysNotCompared)
        .map((warning) => warning.service ?? '')
        .filter((name) => name !== ''),
    );
    // Said and not failed on: an upgrade makes them of code nobody touched (R256), and services built at different times do (R262).
    const apart = options.failOnContractBreak === true ? (report.spec?.uncompared ?? []).filter(({ behind }) => behind === 'apart' || behind === 'states') : [];
    for (const each of apart) io.err(`not compared: ${each.operation} ${each.field}, between ${[each.service, ...each.users].join(' and ')}: ${endOfReadingSaid(each)}\n`);
    const ruleBroken = ruleBreaks(rules, ruleSet.failOnHeuristic);
    const refusedContracts = options.failOnContractBreak === true && (breaks.length > 0 || unread.size > 0);
    const refusedRules = options.failOnRuleBreak === true && (ruleBroken.length > 0 || unread.size > 0);
    // The calls the branch breaks, counted as `check` counts them (P384).
    const brokenCalls =
      options.failOnBrokenCall === true
        ? checkReasonsOf(report, { deployed: builtBase.graph, candidate: builtHead.graph }).reasons.filter((reason) => reason.kind === 'join')
        : [];
    for (const reason of brokenCalls) io.err(`broken call: ${reason.message}\n`);
    // Said and not failed on: it rests on a guess (R254).
    if (options.failOnBrokenCall === true) for (const said of perhapsSaid(perhapsBroken(report.joins.perhaps))) io.err(`${said}\n`);
    const refusedCalls = options.failOnBrokenCall === true && (brokenCalls.length > 0 || unread.size > 0);
    // The API changes a consumer in the project feels (P390): an error from use, never one by kind alone.
    const apiBreaks = options.failOnApiBreak === true ? (report.spec?.changes ?? []).filter((change) => change.level === 'error') : [];
    for (const change of apiBreaks) io.err(`api break: ${change.operation}${change.field === null ? '' : ` ${change.field}`}: ${change.use?.verdict ?? change.message}\n`);
    const refusedApi = options.failOnApiBreak === true && (apiBreaks.length > 0 || unread.size > 0);
    const failedOn = [
      ...(refusedContracts && breaks.length > 0 ? ['contract' as const] : []),
      ...(refusedRules && ruleBroken.length > 0 ? ['rule' as const] : []),
      ...(refusedCalls && brokenCalls.length > 0 ? ['call' as const] : []),
      ...(refusedApi && apiBreaks.length > 0 ? ['api' as const] : []),
    ];
    return {
      report,
      text,
      file,
      exitCode: refusedContracts || refusedRules || refusedCalls || refusedApi ? EXIT.failed : EXIT.ok,
      ...(unread.size === 0 ? {} : { unread: [...unread] }),
      docs,
      ...(failedOn.length === 0 ? {} : { failedOn }),
      ...(said === undefined ? {} : { environment: said }),
    };
  } finally {
    if (options.keepWorktrees === true) io.err(`work kept: ${workDir}\n`);
    else remove();
  }
};

export const collect = (value: string, previous: string[]): string[] => [...previous, value];

export const registerDiff = (program: Command): void => {
  const command = program
    .command('diff')
    .description('what a branch changes, who would notice, and what it breaks')
    .argument('[base-ref]', 'the ref to compare against, e.g. main (left out with --env)')
    .argument('[head-ref]', 'the ref to compare (default: the working tree)')
    .option('--config <path>', 'configuration file (default: found from the working directory)')
    .option('--env <name>', 'compare with what this environment runs, each service at its pin, in place of a base ref')
    .option('--pulled', "compare with the team's pulled graph (flowatlas pull) in place of a base ref; nothing is built for it")
    .option('--pin <service=ref>', 'with --env: the ref a service runs, over the pins file, repeatable', collect, [])
    .option('--pins <path>', 'with --env: the pins file (default: deployed.file, or flowatlas.deployed.json beside the configuration)')
    .option('--service <name>', 'compare only this repository, repeatable (with --env: the ones that move)', collect, [])
    .option('--format <name>', `one of ${FORMATS.join(', ')}`)
    .option('--section <name>', `only this part of the Markdown: ${DIFF_SECTIONS.join(', ')} (repeatable)`, collect, [])
    .option('--output <file>', 'write what was printed to this file as well; with --format sarif, the log goes there instead of stdout')
    .option('--fail-on-contract-break', 'exit 1 when this revision introduces a contract error')
    .option('--fail-on-rule-break', 'exit 1 when this revision introduces a violation of an architecture rule at error')
    .option('--fail-on-broken-call', 'exit 1 when this revision breaks a call between the services: a join lost, or a new request to a route nothing serves')
    .option('--fail-on-api-break', 'exit 1 when an API or message change breaks a consumer in the project: it reads the field, omits one now required, or calls a route that is gone (compares the API documents, as --spec)')
    .option('--max-entries <n>', 'most ways in to list per changed node')
    .option('--max-nodes <n>', 'most changed nodes to walk backwards from')
    .option('--max-flows <n>', `most ways in to walk for their flows (default ${DEFAULT_MAX_FLOWS})`)
    .option('--max-diagrams <n>', `most changed flows to draw (default ${DIFF_MARKDOWN_DEFAULTS.maxDiagrams})`)
    .option('--context <n>', `unchanged steps kept beside a change in a flow (default ${DIFF_MARKDOWN_DEFAULTS.context})`)
    .option('--sequence-detail <level>', 'one participant per service (default) or per class')
    .option('--max-chars <n>', `about the most characters of Markdown (default ${DIFF_MARKDOWN_DEFAULTS.maxChars})`)
    .option('--no-diagrams', 'list the steps of each changed flow without its Mermaid diagram')
    .option('--spec', 'list what changed in the two sides\' OpenAPI and AsyncAPI documents, under "API changes" (compared and counted without it)')
    .option('--concurrency <n>', 'how many repositories to read at once')
    .option('--out <dir>', 'where to write diff.json (default: the configured output)')
    .option('--head-db <file>', "keep the head side's graph at this file, for docs --check --db or a query to read")
    .option('--no-cache', 'read every commit again rather than believing the cache')
    .option('--keep-worktrees', 'leave the detached checkouts on disk, for debugging');
  withSarifOptions(command, { output: false }).action(async (first: string | undefined, second: string | undefined, options: DiffOptions) => {
      // With --env the one ref given is the head: `diff --env prod drop-lookup`.
      if (options.env !== undefined && second !== undefined) {
        throw cannotRun(`--env ${options.env} and the base ref ${first ?? ''} are exclusive: the environment is the base side`, [
          `Name the head alone: flowatlas diff --env ${options.env} ${second}.`,
        ]);
      }
      const [baseRef, headRef] = options.env === undefined ? [first, second] : [undefined, first];
      const { exitCode, unread, failedOn } = await runDiff(baseRef, headRef, options);
      if (exitCode !== EXIT.ok) {
        const said = {
          contract: 'a contract error',
          rule: 'a violation of an architecture rule',
          call: 'a call between the services that lands nowhere',
          api: 'an API change a consumer in the project feels',
        } as const;
        throw new CliError(
          unread === undefined
            ? `this revision introduces ${(failedOn ?? ['contract']).map((what) => said[what]).join(' and ')}`
            : `${unread.join(', ')} could not be read at either ref, so this comparison does not cover ${unread.length === 1 ? 'it' : 'them'}`,
          EXIT.failed,
        );
      }
    });

  // `flowatlas cache` exists only to manage what `diff` writes, so the two are
  // registered together and `index.ts` grows one line rather than two.
  registerCache(program);
};
