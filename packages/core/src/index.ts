/**
 * Technology-agnostic core of flowatlas.
 *
 * Nothing here knows the name of a single framework, ORM, message broker or UI
 * library. Everything specific lives behind the adapter interfaces and reaches
 * the core only through the registry.
 */

export { hashConfig, hashReading } from './config-hash.js';
export { EDGE_END_MISSING_REASON, GraphBuilder } from './builder.js';
export type { GraphBuilderOptions, GraphCounts } from './builder.js';

export {
  AdapterNotFoundError,
  ConfigInvalidError,
  ConfigNotFoundError,
  DanglingEdgeError,
  DuplicateTypeError,
  FlowatlasError,
  InvalidChannelNameError,
  InvalidIdError,
  SchemaVersionMismatchError,
} from './errors.js';

export {
  DATA_REACH,
  HTTP_METHODS,
  holeIn,
  PARAM_PLACEHOLDER,
  REACHES_META,
  REACHED_AS_META,
  RESULT_OF_META,
  STARTS_META,
  NAVIGATES_META,
  isNavigationEdge,
  isRunsBeforeEdge,
  RUNS_BEFORE_META,
  STEP_OF_META,
  STEPS_META,
  isChannelId,
  isDeployedEntryKind,
  makeDeployedReference,
  isEntryId,
  isHttpMethod,
  isTypeId,
  makeChannelId,
  makeInProcessChannelId,
  channelNameOf,
  inProcessOwnerOf,
  inProcessInstanceOf,
  BUS_INSTANCE_UNREAD_META,
  DECORATED_VIA_META,
  ON_EVERY_INSTANCE_META,
  BUS_INSTANCES_META,
  inProcessServiceOf,
  CHOSEN_ON_META,
  IN_PROCESS_CHANNEL_META,
  makeConfigKeyId,
  entryReferenceOf,
  makeEntryId,
  makeEntryReference,
  makeExternalApiId,
  makeLeafId,
  makeRepoId,
  makeTableId,
  makeHttpEntryKey,
  makeFunctionUrlEntryKey,
  makeApiRouteEntryKey,
  makeInvokeEntryKey,
  makeTaskEntryKey,
  makeStateId,
  makeSymbolId,
  makeUnnamedInvokeKey,
  generatedName,
  isGeneratedName,
  exportKey,
  stackOutputKey,
  parameterKey,
  alternativeAddress,
  alternativeOf,
  ownedGeneratedName,
  importedName,
  isImportedName,
  makeUnnamedWorkflowKey,
  makeTypeId,
  makeWorkflowEntryKey,
  isBelowDir,
  nameMadeUpFile,
  normalizeFilePath,
  normalizePath,
  pathKey,
  toPosixPath,
  SITE_LEAF_TYPES,
  UNREAD_SPAN,
  wasRead,
} from './ids.js';
export type { ChosenOn, DeployedEntryKind, HttpMethod, ReachedAs, SiteLeafType } from './ids.js';
export { whenFree } from './when-free.js';
export {
  CONTROLLER_ORDER_META,
  ROUTE_ORDER_META,
  shadowsByPath,
} from './route-order.js';
export type { OrderedRoute, RouteOrder } from './route-order.js';

export { ENTRY_KINDS, NODE_TYPES, isEntryKind } from './model/nodes.js';
export { IMPLEMENTED_BY_META, SENDS_META, wayInBodyRead } from './model/way-in.js';
export type { EntryKind, GraphNode, NodeType } from './model/nodes.js';

export {
  CONFIDENCE_LEVELS,
  CONFIDENCE_RANK,
  DECLARED_CONFIDENCE,
  EDGE_TYPES,
  strongerConfidence,
} from './model/edges.js';
export type { Confidence, EdgeType, GraphEdge } from './model/edges.js';

export { SIGNATURE_META, TYPE_KINDS } from './model/types.js';
export type {
  Signature,
  SignatureParam,
  TypeEntry,
  TypeField,
  TypeKind,
  TypeRegistry,
} from './model/types.js';

export {
  countsOf,
  DEFAULT_DETAIL,
  DEFAULT_MAX_NODES,
  DETAIL_LEVELS,
  sitesIn,
  tally,
  wasMissed,
  type PlaceCount,
  type RowCounts,
} from './model/graph.js';
export {
  DEPLOYMENT_UNREAD_REASONS,
  findingsWithoutRisk,
  GAP_FINDINGS,
  gapFindingOf,
  isRowKind,
  kindOfRow,
  PRECISION_NAMES,
  reasonsWithoutKind,
  RISK_NAMES,
  RISKS,
  riskOf,
  ROUTES_UNREAD_REASONS,
  ROW_KIND_NAMES,
  ROW_KINDS,
  rowClassOf,
  rowKindOf,
  rowRiskOf,
  type GapFinding,
  type KindedRow,
  type Precision,
  type Risk,
  type RowKind,
  type StoredKindRow,
} from './model/row-kind.js';
export { DEPLOYMENT_SETTING_FINDINGS, DEPLOYMENT_SETTING_NOTES } from './model/deployment-settings.js';
export type {
  DetailLevel,
  ProjectGraph,
  RepoGraph,
  ServiceSummary,
  Unresolved,
  UnresolvedLevel,
} from './model/graph.js';

export { SCHEMA_VERSION, schemaMismatchSaid } from './schema/version.js';
export {
  assertSchemaVersion,
  graphEdgeSchema,
  graphNodeSchema,
  parseProjectGraph,
  parseRepoGraph,
  projectGraphSchema,
  repoGraphSchema,
  serviceSummarySchema,
  typeEntrySchema,
  typeFieldSchema,
  typeRegistrySchema,
  unresolvedSchema,
} from './schema/zod.js';

export {
  CONFIG_FILENAME,
  DEFAULT_OUTPUT,
  DEFAULT_TYPE_MAX_DEPTH,
  adapterForceSchema,
  localBaseClassNames,
  localBaseTableProperty,
  customBrokerSchema,
  customProducerSchema,
  customSubscriberSchema,
  customConsumerSchema,
  dbTableAccessSchema,
  httpClientSchema,
  entryHttpAppTypesSchema,
  entryHttpMiddlewareSchema,
  entryHttpMountSchema,
  entryHttpRouteObjectSchema,
  entryHttpSchema,
  entryProcedureMountSchema,
  entryProcedureSchema,
  entryRegistrySchema,
  findConfig,
  searchConfig,
  flowatlasConfigSchema,
  infraModuleSchema,
  loadConfig,
  mcpSettingsSchema,
  remoteSettingsSchema,
  logSettingsSchema,
  builtInShapesFor,
  packageSourcesFor,
  parseConfig,
  shapesFor,
  patternFilesFor,
  serviceConfigSchema,
  serviceNamesOf,
  starterSchema,
} from './config.js';
export {
  DEFAULT_RULE_VIA,
  forbidRuleSchema,
  onlyRuleSchema,
  reachableRuleSchema,
  RULE_EDGE_KINDS,
  RULE_NAME,
  RULE_OPS,
  RULE_REACHES,
  RULE_SEVERITIES,
  RULE_SHAPES,
  ruleSchema,
  ruleSetOf,
  rulesSettingsSchema,
  SELECTOR_KEYS,
  selectorSchema,
  shapeOfRule,
  tagsRuleSchema,
} from './rule-config.js';
export type {
  RuleConfig,
  RuleEdgeKind,
  RuleReach,
  RuleSelector,
  RuleSet,
  RuleSeverity,
  RuleShape,
  RulesSettings,
  SelectorKey,
} from './rule-config.js';
export type {
  LocalBaseClass,
  CustomBrokerConfig,
  CustomConsumerConfig,
  CustomProducerConfig,
  CustomSubscriberConfig,
  DbTableAccess,
  HttpClientConfig,
  EntryHttpConfig,
  EntryHttpDescription,
  EntryProcedureConfig,
  EntryProcedureDescription,
  EntryRegistryConfig,
  ConfigSearch,
  FlowatlasConfig,
  McpSettings,
  InfraModuleConfig,
  InfraModuleDescription,
  LoadConfigOptions,
  StarterConfig,
  LoadedConfig,
  PackageSourcesSetting,
  ServiceCatalog,
  ServiceConfig,
} from './config.js';
export type {
  DefinitionPosition,
  DeployedDefinition,
  DeclaredStream,
  DeployedDelivery,
  DeployedFunction,
  DeployedGrant,
  DeployedHandler,
  DeployedKind,
  DeployedQueue,
  DeployedRoute,
  DeployedSeconds,
  DeployedWorkflow,
  DeployedSetting,
  MappingBatch,
  DeliveryKind,
  DeliverySource,
  DeliveryTarget,
  Deployment,
  DeploymentReader,
  DeploymentReadOptions,
  MessagePattern,
  MessageTarget,
  PublishedRoot,
  DeployedExport,
  DeployedImport,
  RouteTarget,
  ValueFilter,
} from './adapters/deployment.js';
export {
  ADDRESS_SEPARATOR,
  AWAITING_META,
  CHANNEL_DECLARED_META,
  WHERE_DECLARED_META,
  CHANNEL_FORWARD_META,
  CHANNEL_PATTERN_META,
  ENVIRONMENT_META,
  EXPORTS_META,
  GRANTABLE_META,
  GRANTS_META,
  IMPORTS_META,
  forwardedName,
  matchChannelPattern,
  nameInForms,
  nameWithin,
} from './channel-pattern.js';
export type {
  AwaitedAddress,
  AwaitedPart,
  ChannelForward,
  ChannelPattern,
  EnvironmentValue,
  ExportedValue,
  GrantableAddress,
  GrantablePart,
  GrantValue,
  ImportedValue,
  PatternMatch,
} from './channel-pattern.js';
export {
  CONSUMED_QUEUE_META,
  EXCHANGE_FACTS_META,
  EXCHANGE_UNDECLARED_BESIDE_META,
  EXCHANGE_UNDECLARED_MARKS_META,
  guessMarksOf,
  metaOfMarks,
  EXCHANGE_UNDECLARED_META,
  exchangeFactsOf,
  undeclaredBindingsOf,
} from './exchange-bindings.js';
export type {
  DeclaredExchange,
  ExchangeFacts,
  ExchangeRouteOf,
  GuessMark,
  KeySpelling,
  RecordedExchangeBinding,
  RecordedQueueBinding,
  UndeclaredBinding,
} from './exchange-bindings.js';
export {
  FANOUT_VIA,
  isMaybeMatch,
  isPatternVia,
  isSelected,
  isSubscriptionPattern,
  matchSubscription,
  nameReadNowhere,
  PATTERN_MAY_BE_FED_META,
  PATTERN_MAY_BE_FED_SCOPE_UNREAD_META,
  PATTERN_SELECTS_META,
  PATTERN_VIA,
  patternLimit,
  patternProblem,
  patternText,
  PUBLISHED_PATTERN_META,
  scopeSaid,
  SUBSCRIBED_PATTERN_META,
  TOKEN_NAME_META,
  UNREAD_PART,
} from './subscription-pattern.js';
export type {
  GlobPattern,
  MatchHow,
  PatternScope,
  RegexPattern,
  SegmentsPattern,
  SubscriptionMatch,
  SubscriptionPattern,
} from './subscription-pattern.js';
export {
  addressWithoutCredentials,
  codeWithoutCredentials,
  graphWithoutCredentials,
  idWithoutCredentials,
  quotedCode,
  rememberServerSchemes,
  valueWithoutCredentials,
  withoutCredentials,
  writtenWithoutCredentials,
} from './address-credentials.js';
export { namesKey } from './held-keys.js';
export {
  addressOnly,
  hostOf,
  innerServiceName,
  interpolationValue,
  isInnerHost,
  keptValue,
  localHostsOf,
  looksSecret,
  NO_SETTINGS,
  portOf,
} from './setting-files.js';
export type { ContainerRun, HostAlias, ImageUnread, IngressRoute, PortValue, PublishedPort, RepoSettings, RoutedName, RoutedPort, SecretSource, ServiceBinding, SettingNames, SettingValue } from './setting-files.js';
export { GUESSED_META, isTaken, RECORDED_META, strongestTaken, TAKEN_BY_META, TAKES_META } from './takes.js';
export type { Takes, Taken, TakenInstead } from './takes.js';
export { OPERATION_VERBS, operationsOf } from './declared-operations.js';
export type { DeclaredOperation } from './declared-operations.js';
export {
  documentOf,
  DocumentSyntaxError,
  fromValue,
  readDocument,
  readJson,
  readYaml,
  shifted,
} from './positioned-document.js';
export type { DefinitionFormat, PathStep, PositionedDocument } from './positioned-document.js';
export { grpcCallKind, grpcEntryKey, parseProto, sameMethodName } from './protobuf.js';
export type { GrpcCallKind, ProtoEnum, ProtoField, ProtoFile, ProtoMessage, ProtoMethod, ProtoService } from './protobuf.js';
export { GRPC_PACKAGE_CONTRACTS, protoJsonName, protoTypes } from './protobuf-types.js';
export type { GrpcPackageContract, ProtoFieldNames, ProtoSource, ProtoTypes } from './protobuf-types.js';
export { readExpressionDocument, UnreadMember } from './positioned-expression.js';

export {
  applicationOfFile,
  applicationsIn,
  applicationsServing,
  recordApplications,
  ROOT_APPLICATION,
} from './adapters/applications.js';
export type { ApplicationKeys, ApplicationMap } from './adapters/applications.js';
export {
  LISTEN_META,
  isEnvironmentName,
  listenAt,
  listenCallsIn,
  listeningOf,
  listensIn,
  literalPort,
  placedPort,
  portIn,
  portUnreadRow,
  portWritten,
} from './listen-port.js';
export type { ListenAt, ListenPort, PortReading, PortUnread, WrittenPort } from './listen-port.js';
export { forwardedBy, IN_PROCESS_META, NO_PROXY, ORIGINLESS_META, OWN_ORIGIN_META, PROXY_META, SAME_CALL_META, proxiesOf, proxyPatternRule, proxyPrefixOf, proxyRule, proxySettingOf, proxySettingRule, proxyTargetOf, proxyUnreadRow } from './proxy-rule.js';
export type { ProxyReading, ProxyRewrite, ProxyRule, ProxySetting } from './proxy-rule.js';
export { LOG_LEVELS, createLogger, silentLogger } from './adapters/context.js';
export type { ExtractContext, LogLevel, Logger } from './adapters/context.js';
export {
  allDependencies,
  hasAnyDependency,
  hasDependency,
  manifestsWithin,
  packageOfSpecifier,
  readPackageJson,
  readResolvedPackageJson,
  suppliedWith,
} from './adapters/manifest.js';
export type { PackageJson } from './adapters/manifest.js';
export { devOnlyDependencies, sourceImportersOf, withoutDevDependencies } from './dev-dependencies.js';

export { addEntryWrapping, addWrappingEdges, WRAPPING_LAYERS, WRAPPING_SCOPES } from './adapters/wrapping.js';
export type {
  AppliedWrapping,
  EntryWrapping,
  WrappingLayer,
  WrappingScope,
} from './adapters/wrapping.js';

export { isFunctionHandler, isInlineHandler } from './adapters/entry.js';
export type {
  EntryAdapter,
  EntryHandler,
  EntryNode,
  FunctionHandler,
  InlineHandler,
  MethodHandler,
} from './adapters/entry.js';
export { classifyDbCall, isUniversalMethod, operationOf } from './adapters/db.js';
export { isValuePosition, SQL_VALUE_HOLE, sqlIsBatch, sqlIsConditional, sqlOperation, sqlQueries, sqlTables, type SqlQuery } from './sql.js';
export type {
  DataNameHints,
  DbAdapter,
  DbCallInput,
  DbClassification,
  DbDescriptor,
  DbFilterAt,
  DbOp,
  DbSource,
  TableOverride,
} from './adapters/db.js';
export {
  boundDeclaration,
  declaredParameterType,
  entityNameOf,
  narrowUnionByLiteral,
  originOfType,
  originOfValue,
  packageNameOf,
  packageOfPath,
  resolveTypeOrigin,
  stripWrapperSuffix,
  unwrapDelivery,
  writtenKeysOf,
  writtenObjectLiteral,
} from './origin.js';
export type { BodyRead, Origin, ResolveOriginOptions, TypeOrigin } from './origin.js';
export type { AddressPart, BrokerAdapter, CallPattern, ChannelKind, StartedEntry } from './adapters/broker.js';
export {
  EVERY_ELEMENT,
  EVERY_KEY,
  constructedNames,
  fieldWrittenOutside,
  fieldWritesOutside,
  listOfElement,
  locatedExpressions,
  locatedSlots,
  locatorApplies,
  locatorIsCondition,
  mapValuesOf,
  originsOf,
  walkPath,
} from './adapters/locator.js';
export type {
  Bindings,
  IsOperation,
  LocatedSlot,
  LocatorContext,
  LocatorSite,
  NameLocator,
  OutsideWrite,
  ValueOrigin,
} from './adapters/locator.js';
export type { FrontendAdapter, FrontendExtractOptions } from './adapters/frontend.js';

export { ADAPTER_SLOTS, AdapterRegistry, adapterForceOf, noAdapters } from './adapters/registry.js';
export type { AdapterForce, AdapterSlot, DetectedAdapters, SlotAdapters } from './adapters/registry.js';

export {
  className,
  externalFilePath,
  fileOf,
  isExternalFile,
  lineOf,
  packageOfFile,
  siteOf,
} from './nodes.js';

export {
  DECLARED_IN,
  DECLARED_LINE,
  declaredAt,
  exportSiteIn,
  reachHere,
  reachMeta,
  reachOf,
  reachedAt,
  sameLocation,
} from './location.js';
export type { Location, Reach } from './location.js';

export {
  forgetWorkspaces,
  isServiceSource,
  serviceExtent,
  serviceSourceDirs,
  workspaceGlobs,
  workspacePackages,
  workspaceRootOf,
  workspaceRootsAbove,
  widenServiceExtent,
  scanCeilingOf,
  boundWalksAt,
  boundWalksBelow,
  installCeilingOf,
  readingCeilingOf,
} from './workspace.js';
export { addScanRoot, checkoutTopOf, forgetCheckouts, isNoRepositoryDir, mayClimbTo, pathsOf, scanRootOf, sharedTopOf, upwardCeilingOf } from './upward-walk.js';
export {
  ownEntriesOf,
  absentSubmodulesBelow,
  deploymentEntriesOf,
  giveStarts,
  GITMODULES,
  inSubmoduleService,
  isAbsent,
  isPutApart,
  putApartInstead,
  isApartSubmodule,
  isSubmoduleDir,
  parseGitmodules,
  refusedSubmodulesOf,
  rememberServices,
  submodulesApartBelow,
  submodulesFoundApart,
  submodulesSetApartBelow,
  submoduleStartsBelow,
  submodulePath,
  submoduleRefusal,
  submodulesOf,
  superprojectOf,
  takeAsParts,
  uninitialisedIn,
  withServices,
  type AbsentSubmodule,
  type RefusedSubmodule,
  type Submodule,
  type SubmoduleRole,
} from './submodules.js';
export { hasStartingEntry, hasStartScript, importableByName, rememberStartCommands, rememberStarts, type StartingCommands } from './starts.js';
export { oneLine, shellPath } from './shell-path.js';
export { boundedInstalls } from './bounded-installs.js';
export { boundedConfigHost, installsHiddenAbove } from './installs-above.js';
export { extendedPackageConfig, tsconfigReachOf, type TsconfigReach } from './tsconfig-reach.js';
export type { PathExists } from './upward-walk.js';
export type { ExtentPackage, WorkspacePackage } from './workspace.js';
export { leaveOutBuilds } from './installs-above.js';
export { OUTSIDE_META, outsideFilesRead, outsideOf, outsideRows, sharingLine } from './outside-files.js';
export type { OutsideRead } from './outside-files.js';
export { localPackagesFor, type LocalPackagesRequest } from './local-packages.js';

export { applicationLibraryDirs, readServiceManifest, whyNoWorkspaceApplication, workspaceApplicationOf } from './workspace-application.js';
export type { WorkspaceApplication } from './workspace-application.js';

export {
  countSources,
  createProject,
  findTsconfig,
  forgetPackageAliases,
  inSubmoduleBelow,
  installedFiles,
  listDeclarations,
  listLanguageSources,
  listRepoSources,
  reportSkippedTestDirectories,
  reportSubmodules,
  reportTsconfigReach,
  reportUnreadableSources,
  SKIPPED_TEST_DIRECTORY_REASON,
  SUBMODULE_ABSENT_REASON,
  TSCONFIG_EXTENDS_ABOVE_REASON,
  TSCONFIG_NOT_READ_ABOVE_REASON,
  TSCONFIG_READ_ABOVE_REASON,
  skippedTestDirectories,
  skippedTestDirectoryRows,
  nestedServiceDirs,
  nestedServicesOf,
  sourceRootsOf,
  openReachedSubmoduleFiles,
  submoduleFilesRead,
  SOURCE_EXTENSIONS,
  TSCONFIG_CANDIDATES,
  UNREADABLE_FILE_REASON,
  packageSpecifierParts,
  workspaceMemberEntries,
} from './project.js';
export type {
  CreateProjectOptions,
  LanguageSources,
  RepoStats,
  SourceCounts,
  SourceRootOptions,
  UnreadableSourceContext,
} from './project.js';

export {
  declarationShapesOf,
  installDeclarationShapes,
  isDeclarationShape,
  readShapeFile,
  RESOLUTION_ORDER,
  resolutionOrder,
  shapeFileOf,
  shapeFilesOf,
} from './declaration-shapes.js';
export type { DeclarationShape, ResolutionSource, ShapeFileReading } from './declaration-shapes.js';
export { forgetPackageIndexes, NEVER_A_SOURCE, packageIndexOf, rangeIncludes, serviceDirOf } from './package-index.js';
export type { PackageIndex, PackageIndexInput, PackageSource, PackageSourceOrigin } from './package-index.js';
export { otherServiceDirs, withoutOtherServicesWaysIn } from './other-services.js';
export type { OtherServicesOptions } from './other-services.js';
export { placeSharedWaysIn, SHARED_WAYS_IN_UNPLACED } from './shared-ways-in.js';
export type { SharedWayInJudge, SharedWayInPlacement } from './shared-ways-in.js';
export {
  closeStandIns,
  hashShapeFile,
  isWithinDir,
  markStandInEdges,
  mountedFileSystem,
  mountOfPath,
  mountsOf,
  mountTableOf,
  packageCoverage,
  readStandInsOfBuild,
  reportStandIns,
  STAND_INS_FILENAME,
  STAND_INS_FORMAT_VERSION,
  standInFiles,
  standInOfFile,
  standInsFingerprint,
  standInsFingerprintOf,
  standInsFingerprintOfBuild,
  standInsFor,
  standInsOfBuild,
  standInWants,
  realPathOf,
  virtualRootOf,
  withdrawPackageSourceRows,
} from './stand-ins.js';
export { WORK_COUNTS } from './work-counts.js';
export {
  collectPackageUses,
  exportKindOf,
  packageOfImport,
  starterShape,
} from './package-uses.js';
export type { MemberUse, ModuleUses, UsedExport } from './package-uses.js';
export type {
  Mount,
  MountTable,
  PackageAnswer,
  PackageCover,
  PackageIndexRecord,
  StandInContext,
  StandInOfFile,
  StandInRequest,
  StandInsFingerprint,
  StandInsFingerprintInput,
  StandInsForOptions,
  StandInsOfBuild,
  StandInsRead,
} from './stand-ins.js';
export { RXJS_DECLARATION_SHAPE, RXJS_SHAPE } from './rxjs-shape.js';

export { isDeclarationName, isTestDirectory, isTestFile, isTestName } from './test-files.js';

export { docsAbove, jsDocCallsIn, jsDocCallsMarkers, namesGivenTo, takesNames, type JsDocCall } from './markers.js';
export type { MarkerNames, RecordedMarker, RefusedArg } from './markers.js';

export { definePass } from './passes.js';
export type { ExtractorPass } from './passes.js';

export { buildClassIndex, ClassIndex } from './class-index.js';
export { classHeldAs } from './class-held-as.js';
export {
  factoryMembers,
  functionAt,
  inlineFunction,
  memberFunction,
  moduleFunctions,
  namedByProperty,
  namedFunction,
  objectMemberFunction,
  onlyHandsBackMembers,
  placedFunction,
  placeOf,
  propertyNamedFunction,
} from './functions.js';
export {
  CARRIES_ON_META,
  ELEMENT,
  ENVELOPE_META,
  envelopePath,
  messageTypeAt,
  READS_META,
} from './envelope.js';
export type { Envelope } from './envelope.js';
export {
  callsHelper,
  namesHelper,
  CLAIMED_META,
  extendReading,
  FAILURES_META,
  pathParamsOf,
  readRequest,
  REQUEST_PARTS,
  REQUEST_READ_META,
  requestReadingSchema,
  routeOf,
  routeShapeEdge,
  STATUS_UNKNOWN_META,
} from './request.js';
export type { FoundType, RequestPart, RequestReading, RequestReadingDescription, RouteShape } from './request.js';
export { suppliedTypes } from './supplied.js';
export type { SuppliedTypes } from './supplied.js';
export type { NamedFunction } from './functions.js';
export type { BuildClassIndexOptions, IndexedClass } from './class-index.js';

export {
  declarationOf,
  evaluateExpression,
  isRunTimeValue,
  literalUnionOf,
  resolvedValue,
  stableKey,
  unresolvedValue,
} from './static-value.js';
export type { StaticValue } from './static-value.js';

export { resolveStaticString, settingKeyIn, takenMember, type TakenMember } from './static-string.js';
export {
  environmentReadOf,
  settingsKeyOf,
  settingsKeyReadOf,
  type EnvironmentRead,
  type SettingsKey,
  type SettingsKeyRead,
} from './settings-environment.js';
export type {
  SettingBehind,
  StaticString,
  StaticStringOptions,
  StaticStringVia,
} from './static-string.js';

export {
  decoratorArgs,
  decoratorExportedName,
  decoratorModule,
  decoratorName,
  findDecorators,
  firstStringArg,
  getDecorator,
  hasDecorator,
  listedAt,
  stringListArg,
} from './decorators.js';
export type { DecoratorMatch } from './decorators.js';

export { resolveConstructorInjection, resolveFieldInjection } from './di/constructor.js';
export { resolveClassOfExpression, resolveClassOfType } from './di/class-ref.js';
export { providerIndex, sameToken } from './di/providers.js';
export { calledFunction, classOfListing, injectedInto, injectorMakes, providerListingsOf } from './di/injected.js';
export type { ProviderIndex, WrittenProvider } from './di/providers.js';
export type { ClassRef } from './di/class-ref.js';
export {
  bodyOf,
  enclosingMethod,
  findMethod,
  forEachCall,
  functionOf,
  methodBodies,
  methodNamedOn,
  methodsOfClass,
  parametersOf,
  resolveReceiver,
} from './di/member-call.js';
export type { ClassMethod, ReceiverInfo } from './di/member-call.js';
export { classMembersOf } from './di/class-members.js';
export type { ClassMembers } from './di/class-members.js';
export { DiMap } from './di/types.js';
export type {
  DiEntry,
  DiResolution,
  DiResolverOptions,
  DiTarget,
  DiUnresolved,
  DiVia,
  TokenProviderKind,
} from './di/types.js';

export { isLibFile, TypeCollector } from './types/collector.js';
export type { TypeCollectorOptions } from './types/collector.js';
export { hasBrandName } from './types/intersection-parts.js';
export { functionLikeOf, recordSignatures, recordStatedSignatures } from './types/signatures.js';
export { FIELDS_READ_META, FIELDS_UNREAD_META, readFields, walkFields } from './field-reads.js';
export type { FieldEscape, FieldRead, FieldReadOptions, FieldStart, FieldsRead, FieldSureness, FieldUnread, FieldWalk, HolderState, ResponseState, ValueState } from './field-reads.js';
export { absenceExit } from './presence-guards.js';
export type { AbsenceExit } from './presence-guards.js';
export { ANSWER_READ_META, ANSWER_UNREAD_META, ANSWER_WRAPS_META, answerFieldsRead, answerWrapsOf, type AnswerWrap } from './answer-reads.js';
export { switchedOver, switchOf } from './switch-cases.js';
export type { SwitchDefault, SwitchedOver } from './switch-cases.js';
export type { AnswerComes, AnswerReadOptions, AnswerStart, AnswerMemberUse } from './answer-reads.js';
export type { FunctionLike, RecordedSignature, StatedPart, StatedSignature, StatedType } from './types/signatures.js';
export { BEHIND_META, behindOf, declaredTypesIn, IN_PLACE, inPlaceName } from './types/behind.js';
export { INDEX_META, KNOWN_HASH_META, KNOWN_META, shapeHashOf, USES_META, wholeEntry, writtenAt, type Known, type Use, type Written } from './types/known.js';
export { BUILD_AGAIN_META, calledIn, DECLARED_META, declaredOf, isOneFile, isSameDeclaration, PLAIN_META, plainOf, reachIn, READ_FROM_META, READINGS_META, readingFor, readingsOf, soleReading, UNSEEN_META, withoutDeclared } from './types/declared.js';
export { DECLARED_FILES_META, ELSEWHERE, type FileState } from './types/declared-files.js';
export type { Declared, FileStates, OtherReading, PlainReading } from './types/declared.js';
export { mergeFieldMeta } from './types/field-meta.js';
export type { FieldDeclaration, FieldMetaReader, FieldMetaResult, UnreadAnnotation } from './types/field-meta.js';
export { DEFAULT_HASH_DEPTH, normalizeStructure, structuralHash, LEADS_TO_UNREAD_META, UNREAD_PARTS_META, unreadPartsOf } from './types/structural-hash.js';
export type { StructuralHashOptions } from './types/structural-hash.js';
export { MOST_INSTALLED_FIELDS, unreadPackagesOf } from './types/installed-fields.js';
export {
  PRIMITIVES,
  TypeRefParseError,
  formatTypeRef,
  idsOfTypeRef,
  isPrimitiveName,
  knownPartOf,
  EMPTY_OBJECT_REF,
  isEmptyObject,
  parseTypeRef,
  typeIdPattern,
} from './types/type-ref.js';
export type { PrimitiveName, TypeRef, TypeRefAst, TypeRefField } from './types/type-ref.js';

export {
  argumentAlong,
  addressAt,
  callSitesOf,
  choosesASegment,
  constantMethodResult,
  constantPropertyValue,
  deref,
  dispatchOf,
  finiteLookups,
  MOST_CHOICES,
  foldedChoices,
  literalChoices,
  branchChoices,
  forwardedFrom,
  forwardNoWorse,
  isQueryTail,
  continuesHost,
  endsAtHost,
  handedByEachCall,
  isReadable,
  optionVerbAlong,
  optionVerbOf,
  memberBehind,
  parameterBehind,
  readsParameterOf,
  remembersParametersOf,
  returnedExpression,
  returnedBy,
  destructuredFrom,
  restLacks,
  componentHeldBy,
  componentWrittenIn,
  elementsOfTag,
  untypedHoldsInstanceOf,
  rootSettingAddress,
  splitAtParameter,
  valueAfterHost,
  valueAtPort,
  atPortPlace,
  numberAfterHost,
  portWithoutColonRow,
  gluedHostUnmeant,
  writtenNumber,
  writtenSpan,
  type NumberAfterHost,
  type SpanReader,
  verbAlong,
  verbParameterOf,
  verbsAtCallers,
  verbSpelledBy,
  writtenBodyOutward,
} from './trace.js';
export type {
  CallFrame,
  Dispatch,
  FiniteLookup,
  Forwarded,
  ForwardedCall,
  Forwarder,
  Forwarding,
  ForwardReader,
  OptionVerb,
  ParameterMember,
  RootSettingOptions,
  SettingAddress,
  SplitAddress,
  VerbAtCaller,
  VerbsAtCallers,
} from './trace.js';

export {
  isPlatformProvided,
  isPlatformRequest,
  PLATFORM_FETCH,
  requestBodyOf,
  requestVerbOf,
} from './platform-fetch.js';
export type { OptionsRequestShape } from './platform-fetch.js';
export {
  ANY_TRANSPORT,
  bridgedBy,
  isNoMessage,
  isOfUnknown,
  isOnUnknown,
  MessageCalls,
  messageCallKey,
  callKeyWithoutMark,
  messageEndByCommand,
  messageEndOf,
  nameMark,
  valuesMarkOf,
  type MessageBridge,
  type MessageCallAt,
  type MessageCallNoted,
  type MessageCallsUnread,
  type MessageEnd,
  type TextHanded,
} from './message-calls.js';
export { edgeAfter, NOT_REACHED_META, notReachedOf, PERHAPS_REACHED_META, PERHAPS_REACHED_SAID, perhapsReachedOf, reachesEnd, visitKeyOf } from './channel-ends.js';
export { isSomewhere, underBase } from './under-base.js';
export { maskedCall } from './masked-call.js';
export {
  markApart,
  quotedAddress,
  quotedWithoutValues,
  quoteInId,
  quoteOfFirstLine,
  quoteOfReceiver,
  quoteOf,
  quoteOfCallee,
  quoteOfQuery,
  quoteOfRequest,
  quoteOnOneLine,
  shortened,
  withoutMarks,
} from './quoted-values.js';
export { AS_CODE, AS_PROSE, keptBefore, keptValuesBefore, pairedWithToday, saidBefore, shownWithoutValues, VALUES_LEFT_OUT, type SaysOfValues } from './values-kept-before.js';
export { markTakesUnread,TAKES_UNREAD_META, takesUnread } from './takes-unread.js';
export {
  BASE_PATH_DROPPED_META,
  BASE_UNREAD_META,
  ROW_REQUEST_META,
  basePathDroppedOf,
  joinedByRule,
  keptOfBase,
  pathUnderUnread,
  withoutDotSegments,
} from './url-join.js';
export type { BasePathDropped, JoinedAddress } from './url-join.js';
export { nameOfBase, urlMadeOf } from './url-made.js';
export type { UrlMade } from './url-made.js';
export {
  addressSidesOf,
  addressTestOf,
  asksAbsolute,
  conditionsAround,
  guardsAround,
  joinedTests,
  literalAddress,
  notTest,
  prefixOfRewrite,
  prefixSidesOfRewrite,
  rewriteTestOf,
} from './address-rewrite.js';
export type { AddressSide, AddressTest, Guard, PrefixSide } from './address-rewrite.js';
export type { ReadAddress } from './under-base.js';
export { SERVICES_DIRECTORY, serviceDirectoryName, serviceOutputDir } from './service-output.js';
export { callIndexOf, callShapeOf, callsOnLine, siteNodeAt } from './call-shape.js';
export { BOUNDED_BY, boundedLoopOf, isMigrationFile } from './bounded-loop.js';
export { loopOver, loopVariableOf, recordEntriesOf } from './loop-elements.js';
export { addScreenEntry, isScreenEntry, SCREENS_META } from './screens.js';
export type { ScreenEntry } from './screens.js';
export type { RecordEntries, LoopElement, LoopReading, TakenElement } from './loop-elements.js';
export { rankByReach, sharedWaysOf, waysInOf } from './model/row-reach.js';
export type { BoundedBy, BoundedLoop, BoundedLoopOptions, MigrationMarks } from './bounded-loop.js';
export { lineAndColumnAt, startLineOf } from './line-numbers.js';
export type { CallIndex, CallShape, ConcurrentShape, LoopShape } from './call-shape.js';
export {
  ACCEPTED_FILE,
  ACCEPTED_FORMAT_VERSION,
  acceptedFor,
  acceptedKeyOf,
  acceptedPathFor,
  compileAccepted,
  compileRoutePattern,
  covers,
  describeAccepted,
  describeAcceptedProblem,
  gapIdOf,
  isFileGlob,
  isGapId,
  isRule,
  loadAccepted,
  matchesRoutePattern,
  parseGapId,
  readAccepted,
  routeOfSymbol,
  routePatternOf,
  saveAccepted,
  splitAccepted,
  withAccepted,
  withoutAccepted,
} from './accepted.js';
export {
  ACCESS_META,
  ACCESS_WHERE,
  accessOf,
  AUTH_CHECK_WORDS,
  OPT_OUT_WORDS,
  PUBLIC_WORDS,
  soundsLikeAuthCheck,
  soundsLikeOptOut,
  soundsPublic,
} from './access.js';
export type { AccessGuard, AccessOptOut, AccessReason, AccessUnread, AccessWhere, RouteAccess } from './access.js';
export { doubtsOf, guardDoubts, guardNamed, isProbableGuard, NO_REASON, PROBABLE, reasonSaid, unreadSaid } from './guard-doubts.js';
export type { GuardDoubts, ProbableGuard, UnreadFront } from './guard-doubts.js';
export type {
  AcceptedFile,
  AcceptedGap,
  AcceptedProblem,
  AcceptedProblemKind,
  AcceptedRead,
  AcceptedRules,
  AcceptedSplit,
  GapLike,
  RoutePattern,
} from './accepted.js';
export {
  AMBIGUOUS_CANDIDATES,
  cutWindow,
  describeObservedProblem,
  durationLabel,
  HOUR_MS,
  hourOf,
  isJoinEdge,
  JOIN_EDGE_TYPES,
  joinIdOf,
  joinOfId,
  mergeBuckets,
  mergeObserved,
  mergeSamples,
  OBSERVED_DROPPED,
  OBSERVED_FILE,
  OBSERVED_FORMAT_VERSION,
  OBSERVED_KEPT,
  OBSERVED_READ_VERSIONS,
  observedFromParts,
  observedOf,
  observedOver,
  observedPathFor,
  parseDuration,
  readObserved,
  rollUp,
  SAMPLES_PER_ENTRY,
  SPANS_PER_SAMPLE,
  upgradeObserved,
} from './observed.js';
export type {
  AmbiguousKind,
  AmbiguousSpan,
  EntrySamples,
  HitSeen,
  JoinAgg,
  MeasuredAt,
  MergeOptions,
  Observed,
  ObservedBodies,
  ObservedBucket,
  ObservedFigures,
  ObservedParts,
  ObservedPrivacy,
  ObservedProblem,
  ObservedProblemKind,
  ObservedRead,
  ObservedRollUp,
  ObservedSample,
  ObservedSource,
  ObservedWindow,
  ReadWindow,
  Seen,
  TraceTree,
  UnmatchedAgg,
  UnmatchedKind,
  UnmatchedSpan,
} from './observed.js';
export {
  isValueKey,
  mergeEntryShapes,
  mergeShapeRecords,
  mergeShapes,
  SHAPE_BODY_BYTES,
  SHAPE_DEPTH,
  SHAPE_KEYS,
  SHAPE_OBJECTS,
  SHAPE_TYPES,
  shapeAt,
  shapeOf,
  toTypeEntry,
  TRAFFIC_TYPE_PREFIX,
  trafficTypeOf,
} from './observed-shape.js';
export type { EntryShapes, FieldShape, JsonType, Shape, ShapeType, TrafficType } from './observed-shape.js';
export {
  addSpan,
  BUCKET_RATIO,
  bucketOf,
  bucketUpper,
  emptyAgg,
  isError,
  mergeAgg,
  MIN_MS,
  quantile,
  summarise,
} from './observed-stats.js';
export type { Agg, Histogram, SpanFigures, Summary } from './observed-stats.js';
export {
  compareEntryFailures,
  compareSeenFailures,
  comparisonSays,
  FAILURE_FROM,
  FAILURE_MIN_HITS,
  failureContextOf,
  seenOfGroup,
} from './observed-failures.js';
export type {
  CompareOptions,
  DeclaredNeverSeen,
  DeclaredSeen,
  FailureComparison,
  FailureContext,
  GroupStatuses,
  StatusMix,
  UndeclaredFailure,
} from './observed-failures.js';
export { compileGlob, expandGlob, isGlob, NEVER_WALKED } from './glob.js';
export type { Glob } from './glob.js';
export {
  compareChoices,
  compareFailures,
  FAILS_META,
  FAILURE_SOURCES,
  failsWithAny,
  failuresOf,
  groupFailures,
  settleFailures,
} from './failures.js';
export type { Failure, FailureChoice, FailureGroup, FailureSource } from './failures.js';
export { hasSiteOrder, loopOfEdge, runsBeside, runsOnFailure, siteOrderOf } from './edge-sites.js';
export {
  askNextOf,
  compareFailChoices,
  groupFails,
  PROMPT_FAIL_SOURCES,
  PROMPT_LIMITS,
  PROMPT_MAX_NEXT,
  PROMPT_REMEDY_REASONS,
  PROMPT_WALK,
  promptFit,
  promptHintsFor,
  promptMsSay,
  promptNextFor,
  promptRateSay,
  promptRemediesOf,
  promptRemedyLines,
  renderPrompt,
} from './prompt-text.js';
export { REMEDIES, remediesOf, remedyLinesOf } from './remedies.js';
export { DEFAULT_PATH_CAP, DEFAULT_PATH_DEPTH, PATH_DEPTHS, shortestWays } from './shortest-ways.js';
export type { ShortestWays, ShortestWaysOptions, WayRow, WayStep } from './shortest-ways.js';
export type {
  PromptAccess,
  PromptCheckPlace,
  PromptCount,
  PromptCrossing,
  PromptFailChoice,
  PromptFailGroup,
  PromptFailure,
  PromptFailuresSeen,
  PromptCounted,
  PromptGap,
  PromptRuleBreak,
  PromptSpec,
  PromptLimits,
  PromptLog,
  PromptMarks,
  PromptMember,
  PromptOverview,
  PromptRemedy,
  PromptScope,
  PromptStep,
  PromptSubject,
} from './prompt-text.js';

export {
  BLIND_SPOT_NAMES,
  blindSpotMessage,
  blindSpotNext,
  blindSpotPlaces,
  blindSpotRows,
  blindSpotsOf,
  SEEN_NOT_IN_CODE,
} from './blind-spots.js';
export type { BlindSpot, BlindSpotName, BlindSpotOptions } from './blind-spots.js';
export {
  CAUSE_META,
  CAUSE_SAMPLES,
  CAUSES_META,
  CauseTally,
  PACKAGE_META,
  causeLabel,
  causeMeta,
  causeOfRow,
  causePartsOf,
  recordsFollowCause,
  groupCantFollow,
  hintForCause,
  HINTS_DIFFER,
  HINTS_DIFFER_UNLISTED,
  isKnownCause,
  knownCauses,
  placeIdOf,
} from './cant-follow.js';
export type {
  CantFollow,
  CantFollowByPackage,
  CantFollowCause,
  CantFollowOptions,
  CantFollowPackage,
  CantFollowRow,
  CantFollowSample,
  CausePart,
  CauseSample,
  DifferingValue,
} from './cant-follow.js';
export {
  causeOfParameterType,
  causeOfTypeNode,
  causeOfUnresolvedType,
  whyNoClass,
  whyUntyped,
} from './follow-cause.js';
export type { FollowCause } from './follow-cause.js';
export { isDispatchedTableMember, tableDispatchOf, tableDispatchOfName, tableKeyOf, tableMemberOf, tableTargetOf, tableUnreadHint } from './handler-tables.js';
export type { TableDispatch, TableRow, TableSelection, TableTarget } from './handler-tables.js';
export { FRAMEWORK_CALLS_META, frameworkCallOf, frameworkCallSaid } from './framework-calls.js';
export type { FrameworkCall, FrameworkCallTime } from './framework-calls.js';
export { branchTestsOf, takenAlong, testsAVerb } from './parameter-branches.js';
export type { BranchTest, Taken as BranchTaken } from './parameter-branches.js';
export { importOf, statedOrigin } from './stated-origin.js';
export type { HandedBy, StatedOrigin } from './stated-origin.js';
export { conditionsHold } from './adapters/conditions.js';
export type { DescriptionCondition } from './adapters/conditions.js';
export { describedRequestsAt, httpVerbOf } from './adapters/http-clients.js';
export type { DescribedEvidence, DescribedRequest } from './adapters/http-clients.js';
export { describedCallKey, withdrawDescribedCalls } from './described-calls.js';
export {
  PATTERN_CAUSES,
  PATTERN_KINDS,
  patternRuleSchema,
  patternsFor,
  readPatternFile,
  readPatternText,
} from './patterns/schema.js';
export type {
  PatternExpectation,
  PatternFileReading,
  PatternKind,
  PatternRule,
  PatternTest,
  RuleReading,
} from './patterns/schema.js';
export { isParsed, parsePattern } from './patterns/parse.js';
export type { ParsedPattern, PatternCall, PatternEntry, PatternNode, PatternSyntaxError } from './patterns/parse.js';
export { compilePattern, describedByOf, isCompiled, opOfName, ruleIdOf } from './patterns/compile.js';
export type { CompiledDescriptor, CompiledRule, CompileResult, HolePlaces, PatternRefusal } from './patterns/compile.js';
export { readPatterns, reportPatterns, withCompiledRules } from './patterns/apply.js';
export type { PatternReading, PlacedRule, RefusedRule } from './patterns/apply.js';
export { precedenceOf, precedenceRows } from './patterns/precedence.js';
export type { Precedence } from './patterns/precedence.js';
export { unmatchedPatternRows } from './patterns/unmatched.js';
export type { ServiceNodes } from './patterns/unmatched.js';
export { matchPatternAt } from './patterns/match.js';
export type { MatchOptions, MatchStep, PatternFit } from './patterns/match.js';
export { guessPatternKind } from './patterns/starter.js';
export {
  DEPLOYED_FILE,
  DEPLOYED_FORMAT_VERSION,
  DeployedInvalidError,
  PIN_SOURCES,
  deployedPathOf,
  deployedSchema,
  emptyDeployed,
  loadDeployed,
  parseDeployed,
  parsePinFlags,
  pinEnvName,
  pinsFor,
  pinsFromEnv,
  withPin,
  writeDeployed,
} from './deployed.js';
export type { Deployed, Pin, PinSource } from './deployed.js';
export {
  checkoutLine,
  checkoutsMoved,
  citedFiles,
  contentHash,
  dirStamps,
  FRESHNESS_FILE,
  FRESHNESS_FORMAT_VERSION,
  freshnessPathFor,
  freshnessSchema,
  headOf,
  MAX_CITED_FILES,
  MAX_UNREAD_DIRS,
  readFreshness,
  staleOf,
  unreadByService,
  unreadIn,
  unreadLine,
} from './freshness.js';
export { absentLine, bringingAll } from './freshness.js';
export type { Checkout, CheckoutMoved, CitedFile, FileSelection, Freshness, FreshnessService, Stale, Unread, UnreadService } from './freshness.js';
export { agoOf, behindLine, checkoutsBehind, UPSTREAM_ENV, upstreamOf } from './upstream.js';
export type { CheckoutBehind, GitRunner, Upstream } from './upstream.js';
export { AGENT_HABITS, AGENT_QUESTIONS, AGENT_RULES, AGENT_TERMINAL_HABITS, AGENT_TERMINAL_RULES, agentQuestionsLine, DEAD_IS_ONE_CALL, REQUESTS_ARE_ONE_CALL, TEXT_IS_A_GREP } from './agent-guide.js';
export { REVIEW_LIMITS, REVIEW_PURPOSE, REVIEW_STEPS, REVIEW_TERMINAL_CALLS, REVIEW_TOOL_CALLS, REVIEW_TOOLS } from './agent-guide.js';
export type { AgentQuestion, ReviewCalls, ReviewStep } from './agent-guide.js';
export { attachNotes, DEFAULT_NOTE_TAGS, leadingNotes, MAX_NOTE_CHARS, MAX_NOTES, NOTES_META, projectText } from './notes.js';
export type { SourceText } from './notes.js';
export { addEmbeddedScripts, blankOutside } from './embedded.js';
export type { EmbeddedFile, EmbeddedFormat, EmbeddedScripts } from './embedded.js';
export {
  ALIASES_FROM_CONFIG_REASON,
  ALIASES_FROM_CONVENTION_REASON,
  IMPLICIT_IMPORT_AMBIGUOUS_REASON,
  IMPLICIT_IMPORT_OVERRIDDEN_REASON,
  IMPLICIT_IMPORTS_REASON,
  addImplicitImports,
  conventionExtentOf,
  conventionFiles,
  conventionsFor,
  frameworkModuleOf,
  implicitNamesUsed,
  implicitSourcesOf,
  reportConventions,
  scriptFilesIn,
} from './conventions.js';
export type {
  ConventionsOf,
  FrameworkModule,
  ImplicitImports,
  ImplicitImportSource,
  ProjectConventions,
} from './conventions.js';
export { ConfigPath, NotLiteral, configValueAt, exportedNamesOf, parseSyntax, readConfigLiteral, resolveFrom } from './config-literal.js';
export { inRepo, repoRelativeOf, sourceFileIn } from './repo-paths.js';
export { builtQueryInAddress, builtQueryOf, PLATFORM_HEADERS, PLATFORM_QUERY, writtenHeaderNames, writtenKey, type BuiltQuery, type QueryBuilder } from './built-query.js';
export { defaultHeadersWritten, headersAHookAdds, joinHookHeaders, NO_HOOK_HEADERS, type HookHanded, type HookHeaders } from './hook-headers.js';
export { responseHeadersRead, type AnswerHanded, type ResponseHeadersRead } from './response-headers.js';
export type { ConfigLiteral, ExportedNames } from './config-literal.js';
export { atChosenHost, matchServedAt, SERVED_AT_META, servedAtOf, type ServedAt, type ServedMatch } from './served-at.js';
export {
  delegateOf,
  EVENT_SOURCE,
  HANDS_ON_META,
  recordSubjectSubscribers,
  SUBSCRIPTIONS_META,
  subscriptionsOf,
  UNREACHED_META,
  type StreamSubscription,
  type SubjectSubscribers,
  isEventSourceConstruction,
  isWrittenFunction,
  recordStreamConsumer,
  STREAM_EVENTS_META,
  STREAM_EVENTS_UNREAD_META,
  RELAYS_UNREAD_META,
  FORWARDS_UNREAD_META,
  STREAM_KIND,
  streamConsumerId,
  streamHandlerUnreadRow,
  streamHoldingOf,
  type StreamConsumer,
  type StreamHolding,
  type StreamListener,
} from './event-stream.js';
export { classNeverMade, subjectRelayOf, subjectsPushedBy, type SubjectRelay, type SubjectSubscription } from './stream-subjects.js';
export {
  DISCRIMINATOR_FIELDS,
  DISCRIMINATOR_META,
  EVERY_CHANNEL_META,
  isDiscriminatorField,
  isMessageTypeNode,
  makeMessageTypeId,
  MESSAGE_TYPE_KIND,
  MESSAGE_TYPE_UNREAD_META,
  MESSAGE_TYPES_META,
  messageTypesOf,
  SELECTED_BY_META,
  SELECTION_UNREAD_META,
  selectionsOf,
  SELECTS_META,
  SELECTS_REST_META,
  restSelectionsOf,
  SELECTS_OTHERS_META,
  SELECTION_DIFFERS_META,
  READS_NOTHING_META,
  type DiscriminatorField,
  type RestSelection,
  type Selection,
  type SelectionVia,
} from './message-types.js';
export {
  objectBindingsOf,
  parseJsonc,
  readWorkerConfig,
  readWorkerDocument,
  readWorkerToml,
  WORKER_CONFIG_FILES,
  type ObjectBinding,
  type WorkerConfig,
} from './worker-config.js';
export { markUnreferenced, namesWritten, noteMarkup, publishesEntry, UNREFERENCED_META } from './unreferenced.js';
export {
  MOST_OPEN,
  MOST_WRITTEN,
  NAME_WRITTEN_META,
  nameWrittenOf,
  testMayTake,
  typeNamesIn,
  type NameSite,
  type NameSiteKind,
  type NamesInFile,
  type NameTest,
  type NameTestShape,
  type NameWritten,
  type OpenPlace,
  type WrittenPlace,
} from './type-names-written.js';
export {
  CREDENTIALS_META,
  HEADERS_META,
  readRequestFacts,
  requestFactsPassOf,
  SENDS_JSON_META,
  STATUS_CHECKS_META,
  statusChecksOf,
  statusComparisonsIn,
  type CredentialsSaid,
  type EveryRequestSettings,
  type InstanceMade,
  type RequestClient,
  type RequestFactsHost,
  type StatusCheck,
} from './request-facts.js';

export { readToml, TomlUnreadable } from './toml.js';
