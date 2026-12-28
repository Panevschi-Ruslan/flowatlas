import { FlowatlasError } from '@flowatlas/core';
import { Command } from 'commander';
import './address-schemes.js';
import './framework-starts.js';
import { forgetRepository } from './git/superproject.js';
import { registerAccept } from './commands/accept.js';
import { registerBuild } from './commands/build.js';
import { registerChannel } from './commands/channel.js';
import { registerCheck } from './commands/check.js';
import { registerConfig } from './commands/config.js';
import { registerContracts } from './commands/contracts.js';
import { registerRules } from './commands/rules.js';
import { registerCycles } from './commands/cycles.js';
import { registerDead } from './commands/dead.js';
import { registerFindings } from './commands/findings.js';
import { registerDeployed } from './commands/deployed.js';
import { registerDiff } from './commands/diff.js';
import { registerCheckChange } from './commands/check-change.js';
import { registerDocs } from './commands/docs.js';
import { registerDoctor } from './commands/doctor.js';
import { registerExplain } from './commands/explain.js';
import { registerExport } from './commands/export.js';
import { registerExtract } from './commands/extract.js';
import { registerFlow } from './commands/flow.js';
import { registerHotspots } from './commands/hotspots.js';
import { registerAgents } from './commands/agents.js';
import { registerReport } from './commands/report.js';
import { registerTeam } from './commands/team.js';
import { registerHook } from './commands/hook.js';
import { registerImpact } from './commands/impact.js';
import { registerInit } from './commands/init.js';
import { registerLink } from './commands/link.js';
import { registerMcp } from './commands/mcp.js';
import { registerObserve } from './commands/observe.js';
import { registerPath } from './commands/path.js';
import { registerShapes } from './commands/shapes.js';
import { registerPatterns } from './commands/patterns.js';
import { registerSpec } from './commands/spec.js';
import { registerStats } from './commands/stats.js';
import { registerTypes } from './commands/types.js';
import { registerVisualise } from './commands/visualise.js';
import { CliError, EXIT } from './exit.js';
import { VERSION } from './version.js';

export const createProgram = (): Command => {
  const program = new Command();
  program
    .name('flowatlas')
    .description('Cross-repository dependency and contract graph')
    .version(VERSION)
    .showHelpAfterError();
  registerInit(program);
  registerLink(program);
  registerExtract(program);
  registerBuild(program);
  registerMcp(program);
  registerHook(program);
  registerAgents(program);
  registerFlow(program);
  registerImpact(program);
  registerChannel(program);
  registerPath(program);
  registerExplain(program);
  registerReport(program);
  registerTeam(program);
  registerTypes(program);
  registerContracts(program);
  registerRules(program);
  registerStats(program);
  registerCycles(program);
  registerDead(program);
  registerFindings(program);
  registerDoctor(program);
  registerDocs(program);
  registerShapes(program);
  registerPatterns(program);
  registerConfig(program);
  registerHotspots(program);
  registerVisualise(program);
  registerDiff(program);
  registerCheckChange(program);
  registerCheck(program);
  registerSpec(program);
  registerExport(program);
  registerDeployed(program);
  registerObserve(program);
  registerAccept(program);
  return program;
};

/** Parses and runs. Reports a failure on stderr and sets the exit code. */
export const run = async (argv: string[] = process.argv): Promise<void> => {
  // Before anything asks git: a hook hands over its own repository, whatever is asked about.
  forgetRepository();
  try {
    await createProgram().parseAsync(argv);
  } catch (error) {
    if (error instanceof CliError) {
      process.stderr.write(`${error.message}\n`);
      for (const line of error.details) process.stderr.write(`${line}\n`);
      process.exitCode = error.code;
      return;
    }
    if (error instanceof FlowatlasError) {
      process.stderr.write(`${error.message}\n`);
      if (error.hint !== undefined) process.stderr.write(`${error.hint}\n`);
    } else {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    }
    process.exitCode = EXIT.cannotRun;
  }
};

export { buildProject, summariseBuild, summariseRebuild } from './commands/build.js';
export type { BuildOptions, BuildResult, BuildTiming } from './commands/build.js';
export {
  CACHE_VERSION,
  diffRepoFiles,
  hashConfig,
  hashFile,
  loadBuildCache,
  saveBuildCache,
  stampFiles,
} from './build/cache.js';
export type { BuildCache, FileStamp, RepoCache } from './build/cache.js';
export { hashGraphFile, planRebuild } from './build/incremental.js';
export type {
  IncrementalExtractor,
  PartialExtract,
  RebuildPlan,
  RepoSurvey,
  ServicePlan,
} from './build/incremental.js';
export { spliceRepoGraph } from './build/splice.js';
export { watchProject } from './build/watch.js';
export type { WatchHandle, WatchOptions } from './build/watch.js';
export { runExtract, summarise } from './commands/extract.js';
export { EXPORT_DIR, EXPORT_KINDS, EXPORT_WALK_NODES, registerExport, runExport } from './commands/export.js';
export type { ExportCommandOptions, ExportFileState, ExportKind, ExportRun } from './commands/export.js';
export { runInit, scanCandidates, scanDirectory } from './commands/init.js';
export { linkRepos, linkSuggested, unlinkRepos } from './commands/link.js';
export type { SuggestedOptions, SuggestedResult } from './commands/link.js';
export type { LinkOptions, LinkResult, UnlinkResult } from './commands/link.js';
export { installMcp, reasonCatalog, serverEntry, trafficHook, withServer, MCP_FILE, SERVER_KEY } from './commands/mcp.js';
export { runChannel } from './commands/channel.js';
export { documentsOf, parseAccessLogKeys, runListen, runObserve, runObserveDiff, readTraceFiles } from './commands/observe.js';
export { diffObserved, diffLines, DIFF_MIN_COUNT, type ObservedDiff, type ObservedDiffRow } from './observe/diff.js';
export type { ListenCliOptions, ObserveOptions, ObserveRun, TraceFileOptions, TraceFiles } from './commands/observe.js';
export {
  describeListenStats,
  LISTEN_FLUSH_MS,
  LISTEN_HOST,
  LISTEN_MAX_BODY,
  LISTEN_PORT,
  LISTEN_TRACE_WAIT_MS,
  parseInterval,
  parseSize,
  startListener,
} from './observe/listen.js';
export type { Listener, ListenOptions, ListenStats } from './observe/listen.js';
export { TraceBuffer, TRACE_BUFFER_SPANS, TRACE_BUFFER_TRACES } from './observe/trace-buffer.js';
export type { TraceBufferOptions } from './observe/trace-buffer.js';
export {
  acquireObservedLock,
  LOCK_WAIT_MS,
  OBSERVED_LOCK,
  ObservedLocked,
  saveObserved,
  withObservedLock,
} from './observe/store.js';
export type { LockOptions } from './observe/store.js';
export { indexGraph, matchSpans, edgeIdOf, OBSERVED_FORMAT_VERSION } from './observe/match.js';
export type { MatchOptions, Observed } from './observe/match.js';
export { decodeTraceRequest, ProtobufError } from './observe/otlp-protobuf.js';
export { KEPT_FIELDS, keepAllowed } from './observe/span.js';
export type { ObservedSpan, SpanKind } from './observe/span.js';
export { formatsTaking, NameNeeded, OTLP_KEEP, TRACE_READERS, TraceFileError, readerFor } from './observe/readers/index.js';
export type {
  AccessLogKeys,
  FrontEndContext,
  ReadContext,
  ReaderFlag,
  ReaderOptions,
  SkippedPart,
  TraceRead,
  TraceReader,
} from './observe/readers/index.js';
export {
  ALLOW_LISTS,
  APIGW_ACCESS_LOG_READS,
  HAR_READS,
  JAEGER_READS,
  LAMBDA_REPORT_READS,
  NESTJS_OBSERVE_READS,
  OTLP_READS,
  SFN_HISTORY_READS,
  XRAY_READS,
  ZIPKIN_READS,
} from './observe/allow-list.js';
export { runFlow, sequenceDetailOf } from './commands/flow.js';
export type { FlowOptions } from './commands/flow.js';
export { runImpact } from './commands/impact.js';
export { runPath } from './commands/path.js';
export { runReport, REPORT_FILE, REPORT_FORMATS, sectionsOf } from './commands/report.js';
export { runPublish, runPull } from './commands/team.js';
export type { PublishOptions, PullOptions, PullRun } from './commands/team.js';
export type { ReportOptions, ReportRun } from './commands/report.js';
export { overviewOf, overviewFingerprint, OVERVIEW_SECTIONS, DEFAULT_OVERVIEW_TOP } from './overview/overview.js';
export type { Overview, OverviewSection } from './overview/overview.js';
export { renderOverview } from './overview/render.js';
export {
  agentsStatus,
  installAgents,
  promptHookCommand,
  removeAgents,
  searchHookCommand,
  withPromptHook,
  withoutPromptHook,
  withSearchHook,
  withoutSearchHook,
} from './commands/agents.js';
export { CARD_NAMES_FILE, cardNamesOf, readCardNamesAt } from './agents/card-names.js';
export type { CardIndex, CardKind, CardName } from './agents/card-names.js';
export { MAX_CARD_CHARS, MAX_NAMES, MAX_WHOLE_CARD_CHARS, planCards, promptCard } from './agents/prompt-hook.js';
export type { PromptCard } from './agents/prompt-hook.js';
export type { AgentFileChange, AgentFileState, AgentsOptions, AgentsRun } from './commands/agents.js';
// What the answer budget measures as the guide's share of every turn (P373).
export { CORE_TOOLS, guideBody, guideDescription, sharedBlock } from './agents/template.js';
export type { AgentGuide } from './agents/template.js';
export { hookBlock, hookStatus, installHooks, removeHooks, withBlock, withoutBlock, HOOK_EVENTS, DEFAULT_HOOK_EVENTS } from './commands/hook.js';
export type { HookChange, HookEvent, HookOptions, HookRun } from './commands/hook.js';
export type { PathOptions, PathRun } from './commands/path.js';
export { runExplain, EXPLAIN_FORMATS } from './commands/explain.js';
export type { ExplainOptions } from './commands/explain.js';
export { runStats, collectStats, summariseStats } from './commands/stats.js';
export type { Stats } from './commands/stats.js';
export { runTypes, driftOf, globToRegExp, DRIFT_NOTE } from './commands/types.js';
export type { Drift } from './commands/types.js';
export { runContracts, registerContracts, CONTRACTS_FILE, FAIL_LEVELS } from './commands/contracts.js';
export { narrowRules, registerRules, ruleReportOf, RULES_FORMATS, rulesContextOf, runRules } from './commands/rules.js';
export type { RulesContext, RulesOptions, RulesRun } from './commands/rules.js';
export { renderRulesGithub, renderRulesJson, renderRulesList, renderRulesMarkdown, renderRulesText, rulesSummaryLine } from './render/rules.js';
export type { ContractsFormat, ContractsOptions, ContractsRun, FailLevel } from './commands/contracts.js';
export {
  byReason,
  renderContractsJson,
  renderContractsMarkdown,
  renderContractsText,
  summaryLine,
  truncationNote,
} from './render/contracts.js';
export type { ContractRenderOptions } from './render/contracts.js';
export { CliError, EXIT, cannotRun, notFound } from './exit.js';
export type { ExitCode } from './exit.js';
export { openDbFromOptions, sourceRootsFor } from './db.js';
export type { DbOptions } from './db.js';
export { DEFAULT_DEPTH, FLOW_FORMATS, FORMATS, querySettings, withQueryOptions } from './options.js';
export type { Format, QueryOptions, QuerySettings } from './options.js';
export { present, processIo } from './query/answer.js';
export type { Answer, QueryIo } from './query/answer.js';
export { collectSource, collectTypes } from './query/detail.js';
export { groupEntries, reachableSummary } from './query/callers.js';
export type { ReachableGroup } from './query/callers.js';
export { channelIdOf, resolveChannel, resolveEntry, resolveSymbol } from './query/refs.js';
export {
  CONFIDENCE_MARK,
  NODE_PREFIX,
  getRenderer,
  graphOf,
  renderJson,
  renderMermaid,
  renderSequenceDiagram,
  renderTree,
  repoPalette,
  sanitiseIds,
  truncationLine,
} from './render/index.js';
export type { DrawnSequence, DrawnStep, RenderOptions, Renderer, RepoPalette, SequenceDiagramOptions, SourceBlock } from './render/index.js';
export { sequenceDepth, stopsIn, walkSequence } from './query/sequence.js';
export type { SequenceWalk } from './query/sequence.js';
export { flowCandidates, flowChanges } from './report/flow-changes.js';
export type { FlowCandidate, FlowLimits } from './report/flow-changes.js';
export { runCycles, CYCLE_EDGES } from './commands/cycles.js';
export { runDead } from './commands/dead.js';
export { registerAccept, runAccept, targetOf } from './commands/accept.js';
export type { AcceptOptions, AcceptRun } from './commands/accept.js';
export {
  registerDoctor,
  runCantFollowCommand,
  runDoctorCommand,
  runMissingCommand,
  BASELINE_FILE,
  DOCTOR_FILE,
} from './commands/doctor.js';
export type { CantFollowRun, DoctorFormat, DoctorOptions, DoctorRun, MissingRun } from './commands/doctor.js';
export { candidatesFor, missingCandidatesFor, missingEntryOf, sayMissing, MATCHED_BY, NOTHING_MISSING } from './doctor/missing.js';
export type { CandidateOptions, MatchedBy, MissingCandidate, MissingRepoEntry } from './doctor/missing.js';
export { CANT_FOLLOW_FORMAT_VERSION, cantFollowReport, renderCantFollowJson, renderCantFollowText } from './doctor/cant-follow.js';
export type { CantFollowReport } from './doctor/cant-follow.js';
export {
  registerShapes,
  renderShapesJson,
  renderShapesText,
  runShapesSuggest,
  shapeFileName,
  shapesSuggest,
  SHAPES_SUGGEST_FORMAT_VERSION,
} from './commands/shapes.js';
export type { ShapeFileSummary, ShapesOptions, ShapesRun, ShapesSuggestReport, ShapeSuggestion, SuggestedExport } from './commands/shapes.js';
export { registerPatterns, runPatternsExplain, runPatternsSuggest, runPatternsTest } from './commands/patterns.js';
export type { PatternsExplainOptions, PatternsRun, PatternsSuggestOptions, PatternsTestOptions } from './commands/patterns.js';
export {
  failuresOf,
  readRulesText,
  renderPatternsTest,
  testPatternFiles,
  testPatternText,
  testRule,
  PATTERNS_TEST_FORMAT_VERSION,
} from './patterns/test.js';
export type { PatternsTestReport, PatternTesterRuleLike, RuleOutcome, TestOutcome } from './patterns/test.js';
export { runSample } from './patterns/sample.js';
export type { Drawn, SampleOptions, SampleRow, SampleRun } from './patterns/sample.js';
export { explainPlaces, placesNamed, renderPatternsExplain, PATTERNS_EXPLAIN_FORMAT_VERSION } from './patterns/explain.js';
export type { PatternsExplainReport } from './patterns/explain.js';
export { renderPatternsSuggest, suggestPatterns, writeStarters, PATTERNS_SUGGEST_FORMAT_VERSION } from './patterns/suggest.js';
export type { PatternsSuggestReport, SuggestedRule } from './patterns/suggest.js';
export { boundDoctorReport, missingReposOf, runDoctor, runDoctorComplete } from './doctor/run.js';
export type { DoctorInput, DoctorSettings } from './doctor/run.js';
export {
  BASELINE_FORMAT_VERSION,
  DOCTOR_FORMAT_VERSION,
  SECTIONS,
  doctorReportSchema,
  parseDoctorReport,
} from './doctor/schema.js';
export type {
  BaselineDelta,
  DesyncRow,
  DoctorReport,
  DoctorRow,
  DoctorVerdict,
  ReasonGroup,
  Section,
} from './doctor/schema.js';
export {
  acceptedBy,
  baselineSchema,
  compareBaseline,
  isActionable,
  isProblem,
  readBaseline,
  snapshotOf,
  unresolvedKey,
  writeBaseline,
} from './doctor/baseline.js';
export type { Baseline, BaselineRead, KeyCount, UnresolvedSnapshot } from './doctor/baseline.js';
export {
  FINDING_LABELS,
  HINTS,
  KNOWN_REASONS,
  SHARPENERS,
  findingLabel,
  genericHint,
  hintFor,
  isKnownReason,
} from './doctor/hints.js';
export type { HintContext, HintTemplate } from './doctor/hints.js';
export { MARKER_CODES, validateMarkers } from './doctor/markers.js';
export type { MarkerCode, MarkerIssue, MarkerOptions } from './doctor/markers.js';
export {
  placeOf,
  renderDoctorGithub,
  renderDoctorJson,
  renderDoctorText,
  summaryLine as doctorSummaryLine,
} from './doctor/render.js';
export { runConfig, SelectorError } from './commands/config.js';
export { runHotspots } from './commands/hotspots.js';
export { HOTSPOT_EDGES } from './analysis/hotspots.js';
export { runDiff, registerDiff, DIFF_FILE, DEFAULT_MAX_FLOWS } from './commands/diff.js';
export { builtSide, changeCheckerFor, changedSinceBuild, checkWorkingTree, runCheckChange, BUILT_SIDE } from './commands/check-change.js';
export { editContextFor, editHookOutput, replacementsOf, runEditHook } from './agents/edit-hook.js';
export { declarationAt, editIndexOf, writeEditIndex } from './agents/edit-index.js';
export { countIn, EDITS_FILE, EDITS_FORMAT_VERSION, fileKey } from './agents/edit-match.js';
export { DEFAULT_DOC_GLOB, DOCS_FORMATS, docFiles, docsIn, registerDocs, runDocs } from './commands/docs.js';
export type { DocResult, DocsFormat, DocsOptions, DocsProblem, DocsRun } from './commands/docs.js';
export { DOC_VIEW_RENDERERS, renderDocView } from './docs/views.js';
export type { DrawnView } from './docs/views.js';
export type { DiffFormat, DiffOptions, DiffRun, CompareInput } from './commands/diff.js';
export { compareBuilt } from './commands/diff.js';
export { runCheck, registerCheck, checkFileOf, CHECK_FORMATS } from './commands/check.js';
export { inventoryFileName, registerSpec, runSpec, runSpecDiff, SPEC_DIFF_FORMATS, SPEC_DIR } from './commands/spec.js';
export type { SpecCommandOptions, SpecDiffOptions, SpecDiffRun, SpecFile, SpecRun } from './commands/spec.js';
export { againstReport, configuredCommitted, readCommitted, runSpecAgainst, SPEC_AGAINST_FORMATS } from './commands/spec-against.js';
export type { SpecAgainstOptions, SpecAgainstRun } from './commands/spec-against.js';
export {
  AGAINST_NOT_COMPARED_SAID,
  renderSpecAgainstMarkdown,
  renderSpecAgainstText,
  specAgainstLines,
  renderInventoryJson,
  renderInventoryMarkdown,
  renderSpecDiffMarkdown,
  renderSpecDiffText,
  renderSpecFile,
  SPEC_FORMATS,
  specDiffLines,
  specFileName,
  summariseSpecDiff,
} from './report/spec.js';
export type { SpecFormat } from './report/spec.js';
export { specBetween, specsOfGraph } from './report/spec-delta.js';
export type { CheckCommandOptions, CheckFormat, CheckRun, CheckSection } from './commands/check.js';
export { runDeployedSet, runDeployedShow, deployedShownOf, renderDeployedText, ageOf, registerDeployed } from './commands/deployed.js';
export type { DeployedOptions, DeployedShown, PinShown } from './commands/deployed.js';
export { checkReasonsOf } from './report/check-verdict.js';
export type { CheckGraph, CheckReasons } from './report/check-verdict.js';
export { environmentLead, renderCheckMarkdown, renderCheckText, summariseCheck, CHECK_MAX_ROWS } from './report/check-render.js';
export type { EnvironmentSaid } from './git/environment.js';
export { runCache, registerCache, CACHE_ACTIONS } from './commands/cache.js';
export type { CacheAction, CacheOptions, CacheRun } from './commands/cache.js';
export { buildAtRef, UnreadableAtRef } from './git/build-at-ref.js';
export type { BuildAtRefOptions, BuildAtRefResult } from './git/build-at-ref.js';
export { GraphCache } from './git/graph-cache.js';
export type { CacheEntry, CacheMeta, CacheRow } from './git/graph-cache.js';
export { isDirty, isGitRepo, pruneWorktrees, resolveSha, withWorktree } from './git/worktree.js';
export type { Checkout, NodeModules } from './git/worktree.js';
export { classifyContracts, contractBreaks } from './report/contract-delta.js';
export { DIFF_MARKDOWN_DEFAULTS, renderDiffMarkdown, summariseDiff } from './report/diff-markdown.js';
export type { DiffMarkdownOptions } from './report/diff-markdown.js';
export { staleDocLines, staleDocsOf } from './report/stale-docs.js';
export type { StaleDoc, StaleDocs } from './report/stale-docs.js';
export { runVisualise } from './commands/visualise.js';
export type { VisualiseOptions, VisualiseResult } from './commands/visualise.js';
export { packGraph } from './visualise/pack.js';
export type { PackedGraph, PackInput } from './visualise/pack.js';
export { buildGraph, loadGraph, methodsByOwner } from './analysis/graph.js';
export type { AnalysisEdge, AnalysisGraph, AnalysisNode } from './analysis/graph.js';
export { tarjanScc } from './analysis/scc.js';
export type { Cycle, CycleHop, SccOptions } from './analysis/scc.js';
export { inDegree } from './analysis/degree.js';
export type { DegreeOptions, DegreeRow } from './analysis/degree.js';
export {
  EXTERNALLY_TRIGGERED,
  deadChannels,
  deadEntries,
  deadFields,
  deadProviders,
  unresolvedInjectCount,
} from './analysis/dead.js';
export type { DeadChannel, DeadEntry, DeadField, DeadProvider, DeadOptions } from './analysis/dead.js';
export { CONFIG_EDGES, configAlongFlow, configEverywhere } from './analysis/config-keys.js';
export type { ConfigKeyRow, ConfigRead, ConfigResultBody } from './analysis/config-keys.js';
export {
  ANALYTICS_FORMAT_VERSION,
  configResultSchema,
  cyclesResultSchema,
  deadResultSchema,
  hotspotsResultSchema,
} from './analysis/shapes.js';
export type { ConfigResult, CyclesResult, DeadResult, HotspotsResult } from './analysis/shapes.js';
export { explainSelection, resolveSelector, selectionHint } from './query/selector.js';
export type { Selection } from './query/selector.js';
export { moreRows, renderTable, section } from './format/table.js';
export type { Column } from './format/table.js';

export { VERSION } from './version.js';
export {
  toSarif,
  renderSarif,
  sarifCounts,
  sarifLevelOf,
  fingerprintOf,
  contractFindings,
  cycleFindings,
  deadFindings,
  diffFindings,
  doctorFindings,
  ruleFindings,
  specFindings,
  sarifPathsOf,
  SARIF_LEVELS,
  SARIF_COMMANDS,
  FINGERPRINT_VERSION,
  DEFAULT_SARIF_RESULTS,
  SARIF_RESULT_LIMIT,
} from './sarif/index.js';
export type { SarifFinding, SarifInput, SarifLevel, SarifLog, SarifPaths, SarifPlace, SarifRuleInfo } from './sarif/index.js';
