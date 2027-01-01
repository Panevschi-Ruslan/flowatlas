import type { Project } from 'ts-morph';
import { join } from 'node:path';
import {
  markUnreferenced,
  AdapterRegistry,
  builtInShapesFor,
  countSources,
  createProject,
  localPackagesFor,
  nestedServicesOf,
  GraphBuilder,
  LISTEN_META,
  listeningOf,
  OWN_ORIGIN_META,
  PROXY_META,
  proxiesOf,
  parseConfig,
  readResolvedPackageJson,
  recordApplications,
  closeStandIns,
  withoutOtherServicesWaysIn,
  reportSkippedTestDirectories,
  reportSubmodules,
  reportTsconfigReach,
  reportPatterns,
  readPatterns,
  reportStandIns,
  reportUnreadableSources,
  silentLogger,
  standInsFor,
  type StandInsOfBuild,
  suppliedWith,
  type ExtractContext,
  type FlowatlasConfig,
  type FrontendExtractOptions,
  type Logger,
  type PackageJson,
  type RepoGraph,
  type SourceRootOptions,
  type ServiceConfig,
  projectText,
  adapterForceOf,
} from '@flowatlas/core';
import { createAngularContext } from './context.js';
import { declaresAngular } from './framework.js';
import { buildAngularClassIndex } from './index-classes.js';
import { messageTypesPass } from '@flowatlas/adapters-broker';
import { requestFactsPass } from '@flowatlas/adapters-entry';
import { callsPass } from './passes/calls.js';
import { classesPass } from './passes/classes.js';
import { graphqlPass } from './passes/graphql.js';
import { proceduresPass } from './passes/procedures.js';
import { httpPass } from './passes/http.js';
import { markersPass } from './passes/markers.js';
import { modulesPass } from './passes/modules.js';
import { signaturesPass } from './passes/signatures.js';
import { socketsPass } from './passes/sockets.js';
import { ssePass } from './passes/sse.js';
import { templatesPass } from './passes/templates.js';
import { navigationsPass } from './passes/navigations.js';
import { guardsPass } from './passes/guards.js';
import { screensPass } from './passes/screens.js';
import type { AngularExtractorPass } from './passes/types.js';
import { ANGULAR_SHAPES } from './shapes/index.js';

export interface ExtractRepoOptions {
  /** Absolute path to the repository root. */
  rootDir: string;
  /** Service name, which every id in the graph is prefixed with. */
  repo: string;
  service?: ServiceConfig;
  config?: FlowatlasConfig;
  /**
   * The directory of the configuration the service is read under, which the
   * stand-ins of P78 resolve against: the shape files it lists and the
   * repositories whose source may stand in for a package. Without it neither
   * is read.
   */
  configDir?: string;
  /**
   * The stand-ins the build worked out once for every repository (P82), read
   * instead of indexing the package sources and parsing the shape files again.
   * Without it, or when it does not answer for this service, they are worked
   * out here.
   */
  standInsOfBuild?: StandInsOfBuild;
  /** Adapters to use. Without a frontend adapter nothing is read. */
  registry?: AdapterRegistry;
  tsconfig?: string;
  logger?: Logger;
  /** Fixed timestamp, for reproducible output. */
  generatedAt?: string;
  /** Skip type collection entirely, leaving the registry empty. */
  noTypes?: boolean;
  /** How deep anonymous shapes are written out, overriding the configuration. */
  typesDepth?: number;
  /**
   * The repository already parsed by {@link openProject}, when the caller opened
   * it to ask what the reading used as well as what it read.
   */
  project?: Project;
}

/**
 * What this reader reads beside its sources: a template in a file of its own,
 * read from disk by the templates pass. Exported so the build's file listing
 * stamps it, and an edited template is a change (R166).
 */
export const ANGULAR_SOURCE_ROOTS: Readonly<Pick<SourceRootOptions, 'companions'>> = Object.freeze({
  companions: ['.html'],
});

/** Parses a repository the way this reader needs it. */
export const openProject = (options: ExtractRepoOptions): Project => {
  const service = options.service ?? defaultService(options.repo, options.rootDir);
  const tsconfig = options.tsconfig ?? service.tsconfig;
  const standIns = standInsFor({
    config: options.config,
    service,
    configDir: options.configDir,
    ...(options.standInsOfBuild === undefined ? {} : { given: options.standInsOfBuild }),
  });
  // The services configured inside this one are read as themselves (R205).
  const excluded = nestedServicesOf(options.rootDir, options.config, options.configDir);
  return createProject({
    rootDir: options.rootDir,
    ...(excluded === undefined ? {} : { excluded }),
    // Read only where the package itself does not resolve, and not at all where
    // the configuration says so (`builtInShapes: false`).
    ...(builtInShapesFor(options.config, service) ? { shapes: ANGULAR_SHAPES } : {}),
    ...(tsconfig === undefined ? {} : { tsconfig }),
    ...(service.readTestDirectories === undefined
      ? {}
      : { readTestDirectories: service.readTestDirectories }),
    ...(standIns === undefined ? {} : { standIns }),
    sharedPackages: options.config?.sharedPackages ?? [],
    ...localPackagesFor({ rootDir: options.rootDir, config: options.config, configDir: options.configDir, service }),
  });
};

/**
 * The built-in steps, in the order they run.
 *
 * The order is not arbitrary: modules settle which components are standalone and
 * where the routes lead, injection is resolved before a template handler on an
 * injected service can be followed, and the annotations run last so that a
 * request already read from the source wins over one merely asserted.
 *
 * `sse` and `sockets` sit next to each other on purpose: they read the two ways
 * a browser is handed something it did not ask for one message at a time, and
 * they answer the question of what that is differently — a stream is a request
 * to an address, a socket is one end of a named channel (R08).
 *
 * What a method takes is written after all of them, once every edge into it is
 * drawn.
 */
export const BUILT_IN_PASSES: readonly AngularExtractorPass[] = [
  modulesPass,
  classesPass,
  templatesPass,
  // After the routes are read and the classes indexed: a navigation lands on a routed screen (P276).
  navigationsPass,
  // After the navigations, so a guard that navigates is the node they drew (P291).
  guardsPass,
  // After the guards, so the screen's entry lists what they drew (P363).
  screensPass,
  callsPass,
  httpPass,
  // After the requests, so a request that sends an operation is one node (P232).
  graphqlPass,
  // Requests for procedures, read by the reader the other halves share (P247).
  proceduresPass,
  ssePass,
  socketsPass,
  markersPass,
  // After every reader that draws a consumer: the types of message each chooses on (P358).
  messageTypesPass,
  // After every reader that draws a request: the statuses it branches on, its credentials and headers (P388).
  requestFactsPass,
  signaturesPass,
];

/**
 * Reads one repository into the shared builder.
 *
 * This is what the frontend adapter does when the registry picks it, so the
 * whole extractor is reachable through the context alone and nothing here needs
 * a privileged path into the tool.
 */
export const extractAngular = (
  base: ExtractContext,
  options: FrontendExtractOptions = {},
): void => {
  // Which files are Angular's to read. Detection said the framework is
  // somewhere in what this service can import, which switches the reader on and
  // says nothing about which files are written for it: a server one of whose
  // members installs Angular runs Angular in that member alone. So a file is
  // read only when the framework is supplied to the package holding it - by the
  // service, to everything it reaches; by a member that installs it, to itself;
  // or, for a peer, by a dependent that is supplied. The rule and its argument
  // are `suppliedWith` in the core, asked with this adapter's own description
  // of the framework, exactly as the sibling reader asks it (R145, R159).
  //
  // Everything the passes read comes through the class index, and the route
  // configurations through the same predicate on the context, so a file left
  // out here is left out of the whole reading and not of one pass.
  const reads = suppliedWith(base.repoDir, declaresAngular);
  const classes = buildAngularClassIndex({
    project: base.project,
    repo: base.repo,
    repoDir: base.repoDir,
    reads,
  });
  const ctx = createAngularContext({
    base,
    classes,
    reads,
    sources: countSources(base.project),
    ...(options.typesDepth === undefined ? {} : { maxDepth: options.typesDepth }),
  });

  // Which applications this service holds, asked of the entry adapters before
  // any pass runs, exactly as the sibling reader asks (R132).
  recordApplications(base);

  for (const pass of BUILT_IN_PASSES) {
    if (options.noTypes === true && pass.name === 'types') continue;
    base.logger.debug(`pass ${pass.name}`);
    pass.run(ctx);
  }

  // Hashes reach through references, so nothing can be written until every type
  // that any pass collected is known.
  if (options.noTypes !== true) ctx.types.finalize();

  // The methods and components whose name the repository writes nowhere else (P370).
  markUnreferenced(base.builder, base.project, base.repoDir, base.pkg as Readonly<Record<string, unknown>>);

  // Where the application's dev server listens (P254).
  const listen = listeningOf(base);
  // What its dev server forwards to another server, and the rules not read (P257).
  const proxy = proxiesOf(base);
  for (const row of proxy.rows) base.builder.addUnresolved(row);
  Object.assign(ctx.stats, base.builder.messageCalls.stats(base.builder.nodes, base.builder.edges));
  base.builder.addNode({
    id: `repo:${base.repo}`,
    type: 'repo',
    label: base.repo,
    repo: base.repo,
    meta: {
      stats: ctx.stats,
      adapters: { frontend: base.adapters.frontend.map((adapter) => adapter.name) },
      ...(listen.length === 0 ? {} : { [LISTEN_META]: listen }),
      ...(proxy.rules.length === 0 ? {} : { [PROXY_META]: proxy.rules }),
      ...(proxy.ownOrigin === true ? { [OWN_ORIGIN_META]: true } : {}),
    },
  });
};

const defaultService = (repo: string, rootDir: string): ServiceConfig => ({
  name: repo,
  repo: rootDir,
  type: 'angular',
});

/**
 * Builds the graph of one repository.
 *
 * Reads and computes only; writing the result is the caller's job, which keeps
 * this usable from a watch loop and from tests without touching the disk.
 */
export const extractRepo = async (options: ExtractRepoOptions): Promise<RepoGraph> => {
  const { rootDir, repo } = options;
  const logger = options.logger ?? silentLogger;
  const service = options.service ?? defaultService(repo, rootDir);
  // The project's own extraction patterns, compiled into the descriptions
  // every reader below already reads (P121).
  const patterns = readPatterns({ config: options.config ?? parseConfig({}), service, configDir: options.configDir });
  const config = patterns.config;

  const project = options.project ?? openProject(options);
  // The manifest that answers what this repository can import, which on a
  // package inside a workspace is not the leaf manifest alone. Everything below
  // gates on it, so widening it here is what lets an adapter stay a statement
  // about one package name.
  const pkg: PackageJson = readResolvedPackageJson(rootDir) ?? {};

  const registry = options.registry ?? new AdapterRegistry();
  const adapters = registry.detect(pkg, adapterForceOf(config.adapters));

  const builder = new GraphBuilder({
    repo,
    ...(options.generatedAt === undefined ? {} : { generatedAt: options.generatedAt }),
    // The tagged comments above declarations (P234), from the files this reading parsed.
    notesFrom: {
      text: projectText(project, rootDir),
      ...(config?.docs?.commentTags === undefined ? {} : { tags: config.docs.commentTags }),
    },
  });

  const base: ExtractContext = {
    repo,
    repoDir: rootDir,
    service,
    config,
    pkg,
    project,
    checker: project.getTypeChecker(),
    builder,
    adapters,
    logger,
    // Where an adapter leaves what the rest of the reading needs from it. Empty
    // here because nothing is known before the adapters are asked; the
    // applications go in before the passes run.
    meta: {},
  };

  // Before any adapter runs, because a file the parser could not read is a hole
  // in everything that follows and nothing downstream can notice it: a source
  // with a syntax error is still a source file the project opened, and simply
  // holds nothing any pass can find. The wording lives in the core, so this
  // reader and its siblings say the same thing about the same event, and so
  // does the count of them the repository node carries.
  reportUnreadableSources(base);
  reportSkippedTestDirectories(base);
  reportTsconfigReach(base);
  reportSubmodules(base, nestedServicesOf(options.rootDir, options.config, options.configDir));
  reportStandIns(base);
  reportPatterns(base, patterns);

  // Every adapter goes through the registry, this one included: a repository no
  // frontend adapter recognises is read by none of them.
  if (adapters.frontend.length === 0) {
    logger.warn(`no frontend adapter recognises ${rootDir}; nothing was read`);
  }
  for (const adapter of adapters.frontend) {
    adapter.extract(base, {
      ...(options.noTypes === undefined ? {} : { noTypes: options.noTypes }),
      ...(options.typesDepth === undefined ? {} : { typesDepth: options.typesDepth }),
    });
  }

  closeStandIns(base);
  // What is written in another configured service's package is that service's
  // way in, read there (P282).
  return withoutOtherServicesWaysIn(builder.build(), {
    rootDir,
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.configDir === undefined ? {} : { configDir: options.configDir }),
    ...(options.service === undefined ? {} : { service: options.service }),
  });
};

export const defaultOutputPath = (rootDir: string, output = '.flowatlas'): string =>
  join(rootDir, output, 'graph.json');
