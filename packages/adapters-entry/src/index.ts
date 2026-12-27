import type { AdapterRegistry, EntryAdapter } from '@flowatlas/core';
import { configuredProceduresAdapter } from './configured-procedures.js';
import { configuredRoutesAdapter } from './configured-routes.js';
import { deployedFunctionsAdapter } from './deployed-functions.js';
import { entryRegistriesAdapter } from './entry-registries.js';
import {
  expressRoutesAdapter,
  fastifyRoutesAdapter,
  honoRoutesAdapter,
  koaRoutesAdapter,
} from './call-routes.js';
import { nestjsHttpAdapter } from './nestjs-http.js';
import { medusaRoutesAdapter } from './medusa-routes.js';
import { remixRoutesAdapter, sveltekitRoutesAdapter } from './described-fs-routes.js';
import { nitroRoutesAdapter } from './nuxt-routes.js';
import { graphqlResolversAdapter } from './graphql-resolvers.js';
import { reactRouterRoutesAdapter } from './route-config.js';
import { nextjsRoutesAdapter } from './nextjs-routes.js';
import { orpcProceduresAdapter, trpcProceduresAdapter } from './procedure-routers.js';
import { nestjsMicroserviceAdapter } from './nestjs-microservice.js';
import { nestjsScheduleAdapter } from './nestjs-schedule.js';
import { nestjsTelegrafAdapter } from './nestjs-telegraf/index.js';
import { telegrafCallsAdapter } from './telegraf-calls.js';
import { tanstackStartAdapter } from './server-functions.js';
import { mcpServerAdapter } from './mcp-servers.js';
import { strapiServerAdapter } from './strapi-server.js';
import { gatsbyFunctionsAdapter } from './gatsby-functions.js';
import { grpcServerAdapter } from './grpc-services.js';

export const PACKAGE_NAME = '@flowatlas/adapters-entry';

/**
 * Every entry-point adapter this package provides.
 *
 * Order is registration order, which is also the order detection reports them
 * in. A later phase adds more to this list; nothing else has to change.
 */
export const entryAdapters: readonly EntryAdapter[] = [
  nestjsHttpAdapter,
  nextjsRoutesAdapter,
  medusaRoutesAdapter,
  sveltekitRoutesAdapter,
  remixRoutesAdapter,
  nitroRoutesAdapter,
  graphqlResolversAdapter,
  reactRouterRoutesAdapter,
  honoRoutesAdapter,
  expressRoutesAdapter,
  fastifyRoutesAdapter,
  koaRoutesAdapter,
  nestjsMicroserviceAdapter,
  nestjsScheduleAdapter,
  nestjsTelegrafAdapter,
  telegrafCallsAdapter,
  trpcProceduresAdapter,
  orpcProceduresAdapter,
  tanstackStartAdapter,
  mcpServerAdapter,
  grpcServerAdapter,
  strapiServerAdapter,
  gatsbyFunctionsAdapter,
  entryRegistriesAdapter,
  configuredRoutesAdapter,
  configuredProceduresAdapter,
  deployedFunctionsAdapter,
];

export const registerEntryAdapters = (registry: AdapterRegistry): AdapterRegistry =>
  registry.registerAll('entry', entryAdapters);

export { CONFIGURED_ROUTES, configuredRoutesAdapter } from './configured-routes.js';
export {
  DEPLOYED_FUNCTIONS,
  DEPLOYMENT_READERS,
  LAMBDA_PACKAGES,
  deployedFunctionsAdapter,
  deploymentReadersFor,
} from './deployed-functions.js';
export { deployedSourceDirectories } from './deployed-sources.js';
export {
  CONFIGURED_PROCEDURES,
  configuredProceduresAdapter,
} from './configured-procedures.js';
export type { ProcedureDialect, ProcedureMount } from './procedure-dialects.js';
export { ORPC, PROCEDURE_DIALECTS, TRPC, procedureDialectOf } from './procedure-dialects.js';
export type { DeclaredError, ProcedureRoute, ProcedureRoutersOptions } from './procedure-routers.js';
export { orpcProceduresAdapter, procedureRoutersAdapter, trpcProceduresAdapter } from './procedure-routers.js';
export type {
  ProcedureCaller,
  ProcedureClient,
  ProcedureLink,
  ProcedureOperation,
} from './procedure-clients.js';
export { ORPC_CLIENT, PROCEDURE_CLIENTS, TRPC_CLIENT } from './procedure-clients.js';
export type { LinkAddress, ProcedureCallHolder, ProcedureCallReading, ReadProcedureCall } from './procedure-calls.js';
export { readProcedureCalls } from './procedure-calls.js';
export {
  callRoutesAdapter,
  expressRoutesAdapter,
  fastifyRoutesAdapter,
  koaRoutesAdapter,
} from './call-routes.js';
export type { CallRoutesOptions } from './call-routes.js';
export type {
  AppType,
  MiddlewareShape,
  MountShape,
  RouteDialect,
  RouteObjectShape,
} from './route-dialects.js';
export { dialectOf, EXPRESS, FASTIFY, HONO, KOA, ROUTE_DIALECTS } from './route-dialects.js';
export type { ActionBuilder } from './action-builders.js';
export { ACTION_BUILDERS, NEXT_SAFE_ACTION, ZSA } from './action-builders.js';
export { tanstackStartAdapter } from './server-functions.js';
export { mcpServerAdapter } from './mcp-servers.js';
export { grpcServerAdapter, grpcTransportOptions } from './grpc-services.js';
export type { GrpcTransportOptions } from './grpc-services.js';
export { readGrpcCalls } from './grpc-calls.js';
export type { GrpcCallReading } from './grpc-calls.js';
export { contractsOf } from './grpc-contracts.js';
export type { Contract, Contracts, ContractService } from './grpc-contracts.js';
export { APP_PAGES, APP_ROUTER, PAGES_API, PAGES_SCREENS } from './nextjs-paths.js';
export {
  fsAddressSpace,
  fsApplicationMap,
  pathPatternTest,
  readVerbFile,
  routePathOfFile,
  verbReading,
} from './fs-routes.js';
export type {
  FsAddress,
  FsAddressSpace,
  FsRouter,
  FsRouteVerb,
  SegmentConvention,
  VerbReading,
} from './fs-routes.js';
export { MEDUSA_API } from './medusa-routes.js';
export { GRAPHQL_SERVER_PACKAGES, graphqlResolversAdapter } from './graphql-resolvers.js';
export { NITRO_API, NITRO_REQUEST, NITRO_ROUTES, nitroAddressOf, nitroRoutesAdapter, nuxtPagesOf, NUXT_PAGES, SVELTEKIT_PAGES, sveltekitPagesOf } from './nuxt-routes.js';
export {
  keptByLayer,
  NUXT_PRODUCTION,
  nuxtApplicationOf,
  nuxtConventions,
  nuxtLayerOf,
  nuxtLayerDirsOf,
  nuxtLayersOf,
  nuxtLayoutOf,
  sveltekitConventions,
  sveltekitRoutesOf,
  SVELTEKIT_ROUTES_DIR,
  withinLayer,
  type NuxtApplication,
  type NuxtDirs,
  type NuxtEnvironment,
  type NuxtLayer,
  type NuxtLayers,
  type NuxtLayout,
} from './framework-conventions.js';
export {
  kebabCase,
  NUXT_BUILT_IN_COMPONENTS,
  nuxtComponentNameOf,
  nuxtNameFromPath,
  nuxtNamesOf,
  pascalCase,
  splitByCase,
  type NuxtComponent,
  type NuxtComponentMode,
  type NuxtNames,
  type NuxtPlugin,
  type NuxtRouteMiddleware,
} from './nuxt-names.js';
export {
  NUXT_KNOWN_MODULES,
  NUXT_MODULE_COMPONENTS,
  nuxtModulesOf,
  type InstalledModule,
  type NuxtModule,
  type ModulePlugin,
  type NuxtModuleAdditions,
  type NuxtModules,
} from './nuxt-modules.js';
export type { LayerClaim } from './framework-conventions.js';
export { VITE_CONFIGS, viteConventions } from './vite-conventions.js';
export {
  fsRoutesAdapter,
  REMIX_ROUTES,
  remixRoutesAdapter,
  SVELTEKIT_ROUTES,
  sveltekitRoutesAdapter,
} from './described-fs-routes.js';
export type { FsEntries, FsRouteExports, FsRoutesDescription } from './described-fs-routes.js';
export { configuredRoutes, reactRouterRoutesAdapter } from './route-config.js';
export type { ConfiguredRoute } from './route-config.js';
export {
  entryRegistriesAdapter,
  honoRoutesAdapter,
  medusaRoutesAdapter,
  nestjsHttpAdapter,
  nestjsMicroserviceAdapter,
  nestjsScheduleAdapter,
  nestjsTelegrafAdapter,
  nextjsRoutesAdapter,
  telegrafCallsAdapter,
};
export {
  BOT_DECORATORS,
  BOT_KINDS,
  deriveKey,
  entryMeta,
  isTelegrafDecorator,
  readBotClass,
  resolveTriggerArg,
  stepTrigger,
  TELEGRAF_MODULE,
  telegrafDecoratorName,
  wizardChain,
} from './nestjs-telegraf/index.js';
export type {
  BotClass,
  BotDecorator,
  BotEntryMeta,
  BotTrigger,
  CallbackData,
  ChainLink,
  StepSite,
  TriggerArg,
  WizardChain,
} from './nestjs-telegraf/index.js';
export {
  builtExportFunction,
  builtExportFunctions,
  enclosingClass,
  enclosingHandler,
  handlerInside,
  handlerOfFunction,
  handlerReturned,
  joinPath,
  repoClasses,
  repoFunctionOf,
  repoSources,
  unwrapValue,
} from './shared.js';
export {
  bunEnvFiles,
  envFilePort,
  FASTIFY_CLI_ENV,
  fastifyCliListens,
  filledFromEnv,
  frameworkListens,
  loadedEnvFiles,
  NITRO_ENV,
  REMIX_ENV,
  scriptCommands,
  scriptPorts,
  strapiListens,
} from './listen-ports.js';
export { strapiServerAdapter } from './strapi-server.js';
export { GATSBY_FUNCTIONS, gatsbyFunctionsAdapter } from './gatsby-functions.js';
export type { EnvLoading, ScriptCommand } from './listen-ports.js';
export { factoryPorts, settingsReading } from './listen-settings.js';
export { keyLine, nextProxies, nitroProxies, proxyConfigFile, proxyTableRules, rewriteOfFunction } from './proxy-config.js';
export {
  NEXT_SERVER_EXECUTORS,
  targetPorts,
  targetProxyConfigs,
  VITE_SERVER_EXECUTORS,
  WEBPACK_SERVER_EXECUTORS,
  workspaceTargets,
} from './workspace-targets.js';
export type { WorkspaceTarget } from './workspace-targets.js';
export { botButtonsPass, CALLBACK_BUTTONS_META, extractBotButtons, type CallbackButton } from './bot-buttons.js';
export { isSplitTableCall, listenedUpdate, tableRouteEntries, tableRoutesIn, type TableRoute, type TableRoutes } from './bot-table-routes.js';
export { REQUEST_CLIENTS, requestFactsPass } from './request-clients.js';
