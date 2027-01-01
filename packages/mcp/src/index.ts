/**
 * The map, offered to an agent.
 *
 * Everything before this built a graph nobody read. These tools are how a
 * session in one repository answers a question about another one without
 * opening it.
 */
export { createFlowatlasServer, startStdioServer, SERVER_NAME, INSTRUCTIONS, INSTRUCTIONS_MAX, resourcesOffered } from './server.js';
export type { ServerOptions } from './server.js';
export { compactAnswer, compactOutputSchema, FULL_ANSWER_TOOLS } from './compact.js';
export { routeAloud, settledAnswer, SETTLING_TOOLS } from './settled.js';
export { cappedAnswer, MAX_ANSWER_CHARS } from './capped.js';
export { canAnswer, isToolName, NEEDS, TOOL_NAMES, TOOL_NEEDS } from './tool-needs.js';
export { ALWAYS_LOAD_KEY, CORE_TOOLS, isCoreTool, UPFRONT_DESCRIPTION_MAX, UPFRONT_LISTING_MAX } from './upfront.js';
export type { Need, NeedSource, ToolFacts, ToolName } from './tool-needs.js';
export { LISTING_POLL_MS, listingSettingsOf, ToolListing } from './tool-listing.js';
export type { ListingOptions, ListingSettings } from './tool-listing.js';
export { DbHandle, PULLED_DIR } from './query/db.js';
export { ruleBreaksAt, rulesReportOf, violatedHops } from './tools/rules.js';
export type { DbHandleOptions, SourceRoots } from './query/db.js';
export { resolveEntryRef, resolveSymbol, isResolved } from './query/entry-ref.js';
export type { EntryRef, Resolved } from './query/entry-ref.js';
export {
  buildFlowTree,
  DEFAULT_FLOW_DEPTH,
  defaultFlowDepth,
  walkBack,
  flatten,
  FORWARD_EDGES,
  REVERSE_EDGES,
  CROSSING_EDGES,
  PLUMBING_FAN_IN,
  MAX_CROSSINGS_LEFT,
  DEFAULT_WALK_NODES,
} from './query/flow.js';
export type { CrossingLeft, FlowOptions, FlowResult } from './query/flow.js';
export { DEFAULT_PATH_NODES, findPath } from './query/path.js';
export { askedAs, behindLines, checkoutLines, freshnessBeside, pulledLine, staleFor, UNREAD_RECHECK_MS, unreadBeside, unreadFor, unreadLines, withStale } from './query/fresh.js';
export type { Asked, StaleRef, UnreadRef } from './query/fresh.js';
export {
  DEFAULT_QUESTIONS_BYTES,
  QUESTIONS_FILE,
  loggedCall,
  questionLogSettings,
  questionOf,
  questionsByGap,
  questionsPathFor,
  readQuestions,
  recordQuestion,
} from './query/questions.js';
export type { QuestionEntry, QuestionLogSettings } from './query/questions.js';
export type { PathOptions, PathResult, ReversePath } from './query/path.js';
export { apartSaid } from './query/apart.js';
export { projectDetail, projectEdge, truncate, clampDetail, CLAMP_NOTE, MAX_DETAIL } from './query/detail.js';
export type { Truncated } from './query/detail.js';
export { truncationMessage } from './query/types.js';
export type {
  CommonInput,
  CompactNode,
  FlowEdge,
  FlowNode,
  GuardRef,
  ToolResult,
  Truncation,
  Cut,
  WalkLimit,
} from './query/types.js';
export type {
  ContractChecker,
  ContractFinding,
  PatternTester,
  PatternTesterAnswer,
  PatternTesterInput,
  PatternTesterRule,
  ToolContext,
  TrafficChecker,
  TrafficCompared,
} from './tools/common.js';
export type { ContractStatus } from './tools/contract.js';
// Read-side helpers the terminal needs for the same two levels the tools serve:
// what a type refers to (L2) and where a declaration ends (L3).
export { expandType } from './tools/types.js';
export { declarationStart, endOfDeclaration } from './tools/source.js';
// What each end of a crossing reads and sends (P368), for the usage verdicts `diff --spec` gives (P390).
export { consumerReading, isWrapping, readingOf, readsField, shapeFields, topField, unwrapped } from './query/fields.js';
export type { FieldSite, Reading } from './query/fields.js';
// What each client reads of a route's answer (P391), for the same verdicts on a response field (P393).
export { answerReadingOf } from './query/answer-fields.js';
// The chain an answer hands on (P63) and the same chain as Markdown (P67): pure,
// so a page can render the words the describe_for_prompt tool answers with.
export { hintsFor, nextFor, withNext, MAX_NEXT } from './query/next.js';
export type { Identified } from './query/next.js';
export { summariseProject, START_LIMITS } from './query/start.js';
export type { GapReason, ServiceCount, StartCounts, StartInput, StartLimits, StartSummary } from './query/start.js';
export { describeForPrompt, PROMPT_LIMITS } from './prompt/describe.js';
export type { PromptGap, PromptLimits, PromptStep, PromptSubject } from './prompt/describe.js';
export {
  fileIdOf,
  findingGapOf,
  gatherCheckSubject,
  gatherClassSubject,
  gatherFileSubject,
  gatherPromptSubject,
  gatherScopedSubject,
  gatherServiceSubject,
  promptFailuresSeen,
  PROMPT_SCOPES,
  rowsOfGap,
  scopesFor,
  serviceInputOf,
} from './prompt/gather.js';
export type { PromptScopeName, ScopeContext, ServiceCrossing, ServiceInput } from './prompt/gather.js';
export { checkSubjectAt, describeAnswer, promptScopeContext } from './tools/prompt.js';
export type { DescribeInput } from './tools/prompt.js';
export { loadContractBreaks } from './query/contracts.js';
export { deadOptionsOf, deadRows, DEAD_KINDS } from './tools/dead.js';
export type { DeadKind } from './tools/dead.js';
export { countedNotListed, countedOf, findingsOf, FINDINGS_TOP, rankedFindingsOf } from './tools/findings.js';
export type { CountedFindings } from './tools/findings.js';
export { usesOfType, TYPE_USE_GROUPS } from './tools/type-usage.js';
export { specOfNode, specsFor } from './tools/spec.js';
export type { Carries, EdgeUse, EntryUse, TypeUses } from './tools/type-usage.js';
export { CONTRACT_STATUS_RANK, crossingsBetween, crossingStatusOf } from './tools/contract.js';
export { runSearch, SEARCH_KINDS } from './tools/search.js';
export type { GapHit, SearchKind, TypeHit } from './tools/search.js';
export {
  CHECK_CHANGE_SECONDS,
  CHECK_CHANGE_SECONDS_MAX,
  checkChangeAnswer,
  diffState,
  movedSinceCompared,
  readDiff,
  serviceInId,
  sideLabel,
  summariseChanges,
  verdictOf,
  VERDICTS,
} from './tools/changes.js';
export type {
  ChangeCheck,
  ChangeChecker,
  ChangeCheckInput,
  ChangedEntry,
  NewFinding,
  NewGap,
  RetestEntry,
  SideSaid,
  VanishedTarget,
  Verdict,
  VerdictOptions,
  VerdictWord,
  WhatChanged,
} from './tools/changes.js';
export { beforeRename, prReview, traceRoute, MAX_CROSSING_CHECKS, PROMPT_NAMES } from './prompts.js';
export type { PromptName } from './prompts.js';
export {
  reasonCatalogOf,
  serviceSummaryOf,
  OVERVIEW_URI,
  REASONS_URI,
  SERVICES_URI,
  SERVICE_TEMPLATE,
  SERVICE_TOP_FINDINGS,
} from './resources.js';
export type { OverviewWriter, ReasonEntry, ReasonHint } from './resources.js';
export { startSummaryOf } from './tools/start.js';
export {
  blindSpotsAsRows,
  blindSpotsBeside,
  failuresSeen,
  figuresOf,
  loadObserved,
  loadObservedCounts,
  markObserved,
  nodeAmbiguous,
  nodeRow,
  nodeSeen,
  joinIdOf,
} from './query/observed.js';
export { failuresSeenRef, markFailsSeen } from './query/fails.js';
export type { FailRef, FailuresSeenRef } from './query/fails.js';
export type { ObservedCounts, TreeDirection } from './query/observed.js';
export { cantFollowFor } from './tools/cant-follow.js';
export type { CantFollowAnswer, CantFollowPlace } from './tools/cant-follow.js';
export {
  checkDocBlock,
  DOC_WALK,
  docsAbout,
  docsNow,
  docsPathFor,
  docSubjectOf,
  loadDocsIndex,
  recordedOf,
  resolveDocTarget,
  SEQUENCE_WALK_DETAIL,
  sitesFrom,
  staleDocsCount,
  stopsIn,
  withDocs,
  resolveMention,
  MAX_MENTIONS,
} from './query/docs.js';
export type { DocAsk, DocCheck, DocRef, DocSubject, DocTarget } from './query/docs.js';
export { inPartLines, reachedIn } from './query/in-part.js';
export { impactOf, throughByConsumer } from './tools/reach.js';
export type { ImpactInput, ImpactOf, ThroughChannel, ThroughConsumer } from './tools/reach.js';
export { viaSaid } from './query/ways-in.js';
export type { Reach, Walked, WalkedFrom, WayInFound } from './query/ways-in.js';
// The names an edit in one file can break in another repository, for the edit hook (P387).
export { crossingNamesOf } from './query/crossing-names.js';
export type { CrossingKind, CrossingName, CrossingRole } from './query/crossing-names.js';
