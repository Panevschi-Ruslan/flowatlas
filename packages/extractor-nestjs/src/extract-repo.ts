import { join } from 'node:path';
import {
  AdapterRegistry,
  LISTEN_META,
  listeningOf,
  OWN_ORIGIN_META,
  PROXY_META,
  proxiesOf,
  builtInShapesFor,
  countSources,
  conventionsFor,
  createProject,
  localPackagesFor,
  nestedServicesOf,
  reportConventions,
  declarationShapesOf,
  GraphBuilder,
  normalizeFilePath,
  parseConfig,
  readResolvedPackageJson,
  closeStandIns,
  withoutOtherServicesWaysIn,
  placeSharedWaysIn,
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
  type ExtractContext,
  type FlowatlasConfig,
  type Logger,
  type PackageJson,
  type RepoGraph,
  type ServiceConfig,
  projectText,
} from '@flowatlas/core';
import type { Project } from 'ts-morph';
import { addressingFindings, findBootstrapFile, readBootstrap } from './bootstrap.js';
import { createNestContext, type NestStats } from './context.js';
import { buildClassIndex } from './index-classes.js';
import { applicationsPass } from './passes/applications.js';
import { callShapePass } from './passes/call-shape.js';
import { callsPass } from './passes/calls.js';
import { diPass } from './passes/di.js';
import { entriesPass } from './passes/entries.js';
import { failuresPass } from './failures/pass.js';
import { fieldReadsPass } from './passes/field-reads.js';
import { heldCallsPass } from './passes/held-calls.js';
import { logsPass } from './passes/logs.js';
import { modulesPass } from './passes/modules.js';
import { providersPass } from './passes/providers.js';
import { typesPass } from './passes/types-pass.js';
import type { NestExtractorPass } from './passes/types.js';
import { NEST_SHAPES } from './shapes/index.js';
import { wrappingCollectPass, wrappingEdgesPass } from './passes/wrapping.js';
import { oneSidePerRequest } from './request-sides.js';
import { readSharedPlacement } from './placement.js';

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
  /** Adapters to use. Without one, no entry points are found. */
  registry?: AdapterRegistry;
  tsconfig?: string;
  /**
   * Directories the repository's deployment packages functions from, relative
   * to the root: source roots beside the ones its tsconfig names (R170).
   */
  deployed?: readonly string[];
  /**
   * A project already parsed, reused instead of parsing the repository again.
   *
   * What a watch keeps warm between rebuilds: parsing is the expensive part and
   * the files that did not change do not need it done twice.
   */
  project?: Project;
  bootstrap?: string;
  logger?: Logger;
  /** Fixed timestamp, for reproducible output. */
  generatedAt?: string;
  /** Extra steps, run after the built-in ones. */
  extraPasses?: readonly NestExtractorPass[];
  /** Skip type collection entirely, leaving the registry empty. */
  noTypes?: boolean;
  /** How deep anonymous shapes are written out, overriding the configuration. */
  typesDepth?: number;
}

/**
 * The built-in steps, in the order they run.
 *
 * The order is not arbitrary: roles are settled before any node is created,
 * injection is resolved before calls are followed, and the wrapping chain is
 * drawn last because matching middleware to routes needs the routes. Which
 * applications exist is settled between the modules and the entries, because it
 * is read out of the modules and it decides what an address is an address of.
 */
export const BUILT_IN_PASSES: readonly NestExtractorPass[] = [
  modulesPass,
  applicationsPass,
  wrappingCollectPass,
  providersPass,
  entriesPass,
  diPass,
  callsPass,
  wrappingEdgesPass,
];

/**
 * The steps that run after every other one, the caller's extra steps included.
 *
 * What they read is what the others made: calls into a function are drawn once
 * every reader that can make that function a node has had its turn (R156), and
 * what a function takes is written on every edge into it once the last of
 * those edges is drawn.
 */
export const CLOSING_PASSES: readonly NestExtractorPass[] = [heldCallsPass, callShapePass, typesPass, logsPass, failuresPass, fieldReadsPass];

/** Parses a repository, honouring the tsconfig the caller or the service names. */
export const createRepoProject = (options: ExtractRepoOptions): Project => {
  const tsconfig = options.tsconfig ?? options.service?.tsconfig;
  const readTestDirectories = options.service?.readTestDirectories;
  const standIns = standInsFor({
    config: options.config,
    service: options.service,
    configDir: options.configDir,
    ...(options.standInsOfBuild === undefined ? {} : { given: options.standInsOfBuild }),
  });
  // What the frameworks detected here would have written for the compiler
  // (P240), asked of the registry before the project is opened.
  const conventions = conventionsFor(options.registry, options.rootDir, options.config);
  // The services configured inside this one are read as themselves (R205).
  const excluded = nestedServicesOf(options.rootDir, options.config, options.configDir);
  return createProject({
    rootDir: options.rootDir,
    ...(conventions.length === 0 ? {} : { conventions }),
    // Read only where the package itself does not resolve, and not at all where
    // the configuration says so (`builtInShapes: false`).
    ...(builtInShapesFor(options.config, options.service) ? { shapes: NEST_SHAPES } : {}),
    ...(tsconfig === undefined ? {} : { tsconfig }),
    ...(readTestDirectories === undefined ? {} : { readTestDirectories }),
    ...(options.deployed === undefined ? {} : { deployed: options.deployed }),
    ...(excluded === undefined ? {} : { excluded }),
    ...(standIns === undefined ? {} : { standIns }),
    sharedPackages: options.config?.sharedPackages ?? [],
    ...localPackagesFor({ rootDir: options.rootDir, config: options.config, configDir: options.configDir, service: options.service }),
  });
};

/**
 * The counts of two halves of one reading, as one record.
 *
 * Every key either half filled is kept; where both filled one it is either the
 * same number by construction — both count the source files of the same
 * project — or the tally of calls into installed packages, which is summed
 * because each half skipped its own. Nothing is read out of the shape beyond
 * that tally, so a half that grows a counter needs no change here.
 */
const foldStats = (existing: unknown, mine: NestStats): Record<string, unknown> => {
  if (typeof existing !== 'object' || existing === null) return { ...mine };
  const prior = existing as Record<string, unknown>;
  const skippedExternalCalls = { ...((prior['skippedExternalCalls'] ?? {}) as Record<string, number>) };
  for (const [pkg, count] of Object.entries(mine.skippedExternalCalls)) {
    skippedExternalCalls[pkg] = (Object.hasOwn(skippedExternalCalls, pkg) ? (skippedExternalCalls[pkg] ?? 0) : 0) + count;
  }
  // Calls an edge explained are each half's own too, and summed (P88).
  const explained =
    (typeof prior['receiversExplainedByEdge'] === 'number' ? prior['receiversExplainedByEdge'] : 0) +
    (mine.receiversExplainedByEdge ?? 0);
  // Noted on the builder both halves write to, so what is left at the end is that of both (R254).
  const { messageCallsUnread: _before, messageTransports: _transports, messageBridges: _bridges, ...counted } = prior;
  // Loops set aside are each half's own too, summed by why (P89).
  const loopsBounded: Record<string, number> = { ...((prior['loopsBounded'] ?? {}) as Record<string, number>) };
  for (const [by, count] of Object.entries(mine.loopsBounded ?? {})) {
    loopsBounded[by] = (Object.hasOwn(loopsBounded, by) ? (loopsBounded[by] ?? 0) : 0) + count;
  }
  return {
    ...mine,
    ...counted,
    skippedExternalCalls,
    ...(explained === 0 ? {} : { receiversExplainedByEdge: explained }),
    ...(Object.keys(loopsBounded).length === 0 ? {} : { loopsBounded }),
  };
};

const defaultService = (repo: string, rootDir: string): ServiceConfig => ({
  name: repo,
  repo: rootDir,
  type: 'nestjs',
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

  const project = options.project ?? createRepoProject(options);
  const shaped = declarationShapesOf(project);
  if (shaped.length > 0) logger.debug(`built-in shapes stand in for ${shaped.join(', ')}`);
  // The manifest that answers what this repository can import, which on a
  // package inside a workspace is not the leaf manifest alone. Everything below
  // gates on it, so widening it here is what lets an adapter stay a statement
  // about one package name.
  const pkg: PackageJson = readResolvedPackageJson(rootDir) ?? {};

  const registry = options.registry ?? new AdapterRegistry();
  // Detection is handed the configuration as well as the manifest. A manifest
  // answers for an adapter that stands for a package, and cannot answer for one
  // that runs descriptions the project wrote: those are in the configuration,
  // which this function read a few lines above and which used to stop here.
  // Without it such an adapter recognises nothing and has to be named under
  // `adapters.force.entry` to run at all.
  const adapters = registry.detect(
    pkg,
    config.adapters.auto ? config.adapters.force : {},
    config,
    rootDir,
  );

  const classes = buildClassIndex({ project, repo, repoDir: rootDir });

  const bootstrapPath = findBootstrapFile(rootDir, options.bootstrap ?? service.bootstrap);
  const bootstrap = readBootstrap({
    project,
    rootDir,
    ...(bootstrapPath === undefined ? {} : { absolutePath: bootstrapPath }),
    ...(bootstrapPath === undefined
      ? {}
      : { relativePath: normalizeFilePath(bootstrapPath, rootDir) }),
  });

  const builder = new GraphBuilder({
    repo,
    ...(options.generatedAt === undefined ? {} : { generatedAt: options.generatedAt }),
    // The tagged comments above declarations (P234), from the files this reading parsed.
    notesFrom: {
      text: projectText(project, rootDir),
      ...(options.config?.docs?.commentTags === undefined ? {} : { tags: options.config.docs.commentTags }),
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
    meta: {
      ...(bootstrap.globalPrefix === undefined ? {} : { globalPrefix: bootstrap.globalPrefix }),
      // Handed to the entry adapters as data rather than as a type they would
      // have to import from this package, which is what keeps an adapter for one
      // framework free of every other reader.
      ...(bootstrap.versioning === undefined ? {} : { versioning: bootstrap.versioning }),
      // The part in front of every address, where it is read from settings, and
      // what the committed environment files say of them (R144).
      ...(bootstrap.mount === undefined ? {} : { mount: bootstrap.mount }),
      // `applications` is added to this record by the pass of that name, which
      // cannot answer until the modules have been read. Everything else here is
      // known before any pass runs.
    },
  };

  // Before the passes, because these rows are about lines that decide every
  // address in the service, and a reader who sees four hundred short paths
  // deserves to meet the reason at the top of the list rather than to work it
  // out (R89).
  for (const row of addressingFindings(bootstrap)) builder.addUnresolved(row);

  // Before any pass runs, because a file the parser could not read is a hole in
  // everything that follows and the rest of this function has no way of
  // noticing it: a source with a syntax error is still a source file the
  // project opened, and simply holds nothing any walk can find. Written here
  // rather than after the halves have run so that it is recorded even if a pass
  // throws on the wreckage. The counts taken here answer the same question and
  // go on the repository node, so the rows and the figure beside them cannot
  // disagree about how many files were read.
  reportUnreadableSources(base);
  reportSkippedTestDirectories(base);
  reportTsconfigReach(base);
  reportSubmodules(base, nestedServicesOf(options.rootDir, options.config, options.configDir));
  reportStandIns(base);
  reportPatterns(base, patterns);
  const sources = countSources(project);

  // The other half of the same directory. A repository built on a file-system
  // router is a browser and a server at once: its route handlers sit beside the
  // screens that call them, and both are in the project because the project
  // opens every kind of TypeScript source. Every frontend adapter the registry
  // detected is asked to read what it knows, through the same context and into
  // the same builder, so the two halves are one reading of one repository
  // rather than two graphs to reconcile afterwards.
  //
  // For a repository that is only a server the loop is empty, because no
  // frontend adapter detects it. That is the whole of the condition, and it is
  // why this reader still names no framework: which halves run is the
  // registry's answer, not this file's.
  //
  // The browser half goes first because it is the half that can say what a
  // function is *for*. A screen is a function like any other to the walk below,
  // and the builder keeps what the first writer said a node was; read the other
  // way round, every component would be recorded as a plain function and the
  // screens — the thing a front-end reading exists to reach — would be gone
  // while the node count stayed the same. Nothing is lost by this order: the
  // server half's own counts are folded into the repository node that the
  // browser half wrote, rather than replacing it.
  for (const adapter of adapters.frontend) {
    logger.debug(`frontend ${adapter.name}`);
    adapter.extract(base, {
      ...(options.noTypes === undefined ? {} : { noTypes: options.noTypes }),
      ...(options.typesDepth === undefined ? {} : { typesDepth: options.typesDepth }),
    });
  }
  // After the browser half, which makes up its component files and the imports
  // a framework adds to them (P240), so the rows count those as well.
  reportConventions(base);

  const ctx = createNestContext({
    base,
    classes,
    bootstrap,
    sources,
    ...(options.typesDepth === undefined ? {} : { maxDepth: options.typesDepth }),
  });

  const passes = [...BUILT_IN_PASSES, ...(options.extraPasses ?? []), ...CLOSING_PASSES].filter(
    (pass) => options.noTypes !== true || pass.name !== 'types',
  );
  for (const pass of passes) {
    logger.debug(`pass ${pass.name}`);
    pass.run(ctx);
  }

  // Hashes reach through references, so nothing can be written until every type
  // that any pass collected is known.
  if (options.noTypes !== true) ctx.types.finalize();

  // One repository is one repository node, whether this reading is the whole of
  // it or the server half of a directory a frontend adapter has already read.
  // `addNode` keeps what the first writer put there, so the counts and the
  // adapter names are written back as the union of both halves: what either
  // half filled is kept, and the two tallies of calls into installed packages
  // are summed. Those tallies are the only place a half says what it chose not
  // to follow, so dropping one would be dropping a reason.
  const repoId = `repo:${repo}`;
  // Read before writing: after the write the stored counts are this half's own
  // when no other half ran, and folding those into themselves would count every
  // skipped call twice.
  const priorStats = builder.getNode(repoId)?.meta?.['stats'];
  Object.assign(ctx.stats, builder.messageCalls.stats(builder.nodes, builder.edges));
  // Where the service's server listens, as the adapters that start it say
  // (P250): what a request to this machine's port is joined by.
  const listen = listeningOf(base);
  // What its server forwards to another server, and the rules not read (P257).
  const proxy = proxiesOf(base);
  for (const row of proxy.rows) builder.addUnresolved(row);
  const node = builder.addNode({
    id: repoId,
    type: 'repo',
    label: repo,
    repo,
    meta: {
      stats: ctx.stats,
      ...(bootstrap.file === undefined ? {} : { bootstrap: bootstrap.file }),
      ...(bootstrap.globalPrefix === undefined ? {} : { globalPrefix: bootstrap.globalPrefix }),
      // What a browser on another origin is allowed (P388).
      ...(bootstrap.cors === undefined ? {} : { cors: bootstrap.cors }),
      adapters: {
        entry: adapters.entry.map((adapter) => adapter.name),
      },
      ...(listen.length === 0 ? {} : { [LISTEN_META]: listen }),
      ...(proxy.rules.length === 0 ? {} : { [PROXY_META]: proxy.rules }),
      ...(proxy.ownOrigin === true ? { [OWN_ORIGIN_META]: true } : {}),
    },
  });
  node.meta = {
    ...node.meta,
    stats: foldStats(priorStats, ctx.stats),
    adapters: {
      ...(node.meta?.['adapters'] as Record<string, unknown> | undefined),
      entry: adapters.entry.map((adapter) => adapter.name),
    },
  };

  // Last, once every edge is drawn: one whose receiver a stand-in typed is a guess (P78).
  closeStandIns(base);

  // What is written in another configured service's package is that service's
  // way in, read there; the rest of the package is still this service's to
  // read, for its types and for the code it calls (P282).
  // Where both halves read a request, it is drawn on the side it runs on (P283).
  const built = adapters.frontend.length === 0 ? builder.build() : oneSidePerRequest(builder.build(), rootDir);
  const own = withoutOtherServicesWaysIn(built, {
    rootDir,
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.configDir === undefined ? {} : { configDir: options.configDir }),
    ...(options.service === undefined ? {} : { service: options.service }),
  });
  // A way in written in a library this service shares with others is this
  // service's only where one of its applications registers it (R190).
  return placeSharedWaysIn(own, readSharedPlacement({ project, rootDir }), 'nestjs');
};

export const defaultOutputPath = (rootDir: string, output = '.flowatlas'): string =>
  join(rootDir, output, 'graph.json');
