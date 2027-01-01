import { mkdir, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import {
  AdapterRegistry,
  boundWalksAt,
  CONFIG_FILENAME,
  createLogger,
  declaredTypesIn,
  DEFAULT_OUTPUT,
  findConfig,
  giveStarts,
  leaveOutBuilds,
  listRepoSources,
  loadConfig,
  OUTSIDE_META,
  otherServiceDirs,
  outsideOf,
  parseConfig,
  readPackageJson,
  readResolvedPackageJson,
  readStandInsOfBuild,
  standInsFingerprintOf,
  standInsFingerprintOfBuild,
  standInsOfBuild as workOutStandIns,
  patternFilesFor,
  SCHEMA_VERSION,
  countsOf,
  writtenWithoutCredentials,
  type FlowatlasConfig,
  type OutsideRead,
  type PackageJson,
  type Logger,
  type RepoGraph,
  type ServiceConfig,
  type StandInsOfBuild,
} from '@flowatlas/core';
import { deployedSourceDirectories } from '@flowatlas/adapters-entry';
import { extractRepo as extractAngularRepo, openProject as openAngularProject } from '@flowatlas/extractor-angular';
import { extractRepo as extractReactRepo, openProject as openReactProject } from '@flowatlas/extractor-react';
import {
  extractRepo,
  findTsconfig,
  globalFiles,
  importsOf,
  openRepo,
  packageFiles,
  repoFiles,
  type ExtractRepoOptions,
} from '@flowatlas/extractor-nestjs';
import { Option, type Command } from 'commander';
import type { Project } from 'ts-morph';
import { CliError, EXIT } from '../exit.js';
import { realPath, samePlace } from '../git/worktree.js';
import { partialReadNotice } from '../partial-read.js';
import {
  emptyCache,
  hashConfig,
  hashFile,
  hashText,
  saveBuildCache,
  temporaryFor,
  stampFiles,
  type BuildCache,
  type StandInsState,
} from '../build/cache.js';
import { hashGraphFile } from '../build/incremental.js';
import { adapterNames, createRegistry, EXTRA_PASSES, readerRootsOf, sourceRootOptionsOf } from '../build/extractor.js';
import { deploymentFiles } from '../build/deployment-files.js';
import { stampPackageFiles } from '../build/dependencies.js';
import { ANGULAR_EXTRACTOR, NESTJS_EXTRACTOR, PYTHON_EXTRACTOR, READERS, REACT_EXTRACTOR, readerOf } from '../readers.js';

/**
 * The browser readers, by the name of the half each one reads.
 *
 * A table rather than a pair of branches, so that the next browser reader is a
 * row. The key is both a configured `type` and the name of the frontend adapter
 * that recognises the same repository — they are one word because they are one
 * fact — so this table answers whether a configuration named a browser and
 * whether detection found one, without either question being asked twice.
 *
 * It is a function per type, so it cannot be derived from `readers.ts`; what it
 * can be is held to it, and `stacks.test.ts` asserts that the types read by a
 * browser reader there are exactly the rows here. A reader this tool ships with
 * no row, or a row whose reader it does not ship, fails there (R118).
 *
 * Everything not named here is read by the server reader, which is the default
 * for the same reason it always was: a repository nobody described is far
 * likelier to be a service, and the server reader is also the one that reads a
 * repository which is both halves.
 */
export interface BrowserReader {
  /** The extractor the build cache records the reading under. */
  readonly extractor: string;
  /** Parses the repository, so the cache can ask what the reading used. */
  readonly open: (options: ExtractRepoOptions) => Project;
  readonly read: (options: ExtractRepoOptions) => Promise<RepoGraph>;
}

const BROWSER_OF_READER: ReadonlyMap<string, BrowserReader> = new Map([
  [ANGULAR_EXTRACTOR, { extractor: ANGULAR_EXTRACTOR, open: openAngularProject, read: extractAngularRepo }],
  [REACT_EXTRACTOR, { extractor: REACT_EXTRACTOR, open: openReactProject, read: extractReactRepo }],
]);

/**
 * The browser reader of each type, from the readers' own rows: a type the
 * browser reader reads (`vue`, `svelte`, P233) is read by it here too, and
 * never handed to the server reader for want of a line in a second table.
 */
export const BROWSER_READERS: ReadonlyMap<string, BrowserReader> = new Map(
  READERS.flatMap(([type, , reader]) => {
    const browser = BROWSER_OF_READER.get(reader);
    return browser === undefined ? [] : [[type, browser] as const];
  }),
);

/**
 * The browser reader for a repository nothing in a configuration described.
 *
 * One rule, asked of the adapters and of nothing else: a repository that
 * declares a way in is read by the server reader even when a frontend adapter
 * also recognises it, because that reader can answer for both halves — it opens
 * every kind of TypeScript source and hands the browser half back to the
 * frontend adapters — while a browser reader can answer only for one.
 *
 * It is the same rule `stacks.ts` applies to the word `init` and `link` write,
 * stated in the currency this side has: there is no `type` here to look up, so
 * the question "is there a server in this directory" is put to the entry
 * adapters, which is who it has always belonged to. No framework is named: a
 * repository built on a file-system router lands on the server reader because
 * its entry adapter recognised it, and a browser with no server in it lands on a
 * browser reader because nothing did.
 *
 * Every frontend adapter is asked in turn rather than one being tried first,
 * because a reader that is privileged over another is an ordering decision, and
 * an ordering decision is what this file stopped making.
 */
const detectBrowserReader = (
  registry: AdapterRegistry,
  pkg: PackageJson,
  rootDir: string,
): BrowserReader | undefined => {
  // The directory as well as the manifest, because a way in declared in the
  // files that describe a deployment is evidence of a server that no manifest
  // carries - and a repository of nothing but those files has no manifest.
  const detected = registry.detect(pkg, {}, undefined, rootDir);
  if (detected.entry.length > 0) return undefined;
  for (const adapter of detected.frontend) {
    const reader = BROWSER_READERS.get(adapter.name);
    if (reader !== undefined) return reader;
  }
  return undefined;
};
import { BUILD_STAMP } from '../version.js';

export interface ExtractOptions {
  out?: string;
  /** Commander sets this to false for --no-types. */
  types?: boolean;
  typesDepth?: string | number;
  config?: string;
  /** Which service of the configuration is read, where its directory alone does not say (P437). */
  service?: string;
  tsconfig?: string;
  bootstrap?: string;
  json?: boolean;
  verbose?: boolean;
  /** Commander sets this to false for `--no-cache`. */
  cache?: boolean;
  /**
   * The stand-ins file the build that started this reading wrote (P82). An
   * internal flag, hidden from `--help`: a reading started by hand works them
   * out itself.
   */
  standIns?: string;
  /** Whether each submodule below it starts by itself, by path, as JSON: what a comparison decided for both its sides (R233). */
  submoduleStarts?: string;
  /**
   * The folder the project's configuration is in, when `config` is a copy
   * written elsewhere (R236): what paths in it are relative to, and how far up
   * a reading looks, as in a build.
   */
  projectRoot?: string;
  /**
   * Given where the graph is compared with another reading (R235): it says as
   * well what the reading reached and left unread, and what is named here, as
   * JSON, is read as if it were not there: a build git has none of.
   */
  compared?: string;
}

/**
 * The build's stand-ins, when it handed a file over and the file is one this
 * reader reads. Anything else is said once, at debug level, and the reading
 * works them out itself: a stale or foreign file is never trusted.
 */
const standInsGiven = (path: string | undefined, logger: Logger): StandInsOfBuild | undefined => {
  if (path === undefined) return undefined;
  const read = readStandInsOfBuild(path);
  if ('given' in read) return read.given;
  logger.debug(`stand-ins: ${read.problem}; working them out in this reading instead`);
  return undefined;
};

/** Name a repository is known by: the configured service if there is one. */
/** Rows of a repository's graph that say something was not read: gaps, by the one counter (P81). */
const missed = (graph: RepoGraph): number => countsOf(graph.unresolved).missed;

const resolveService = (
  rootDir: string,
  configPath: string | undefined,
  name?: string,
): { repo: string; service?: ServiceConfig; config?: FlowatlasConfig; configDir?: string } => {
  if (configPath !== undefined) {
    try {
      const loaded = loadConfig(configPath, { checkRepos: false });
      // By its name where one is given: two services may share one directory (P437).
      const named = name === undefined ? undefined : loaded.config.services.find((service) => service.name === name);
      if (named !== undefined) return { repo: named.name, service: named, config: loaded.config, configDir: loaded.rootDir };
      for (const service of loaded.config.services) {
        const candidate = isAbsolute(service.repo)
          ? service.repo
          : resolve(loaded.rootDir, service.repo);
        if (candidate === rootDir) {
          return { repo: service.name, service, config: loaded.config, configDir: loaded.rootDir };
        }
      }
      const pkgName = readPackageJson(rootDir)?.name;
      return { repo: nameFrom(pkgName, rootDir), config: loaded.config, configDir: loaded.rootDir };
    } catch {
      // A configuration that cannot be read is not a reason to refuse to
      // extract a single repository; fall through to naming it ourselves.
    }
  }
  return { repo: nameFrom(readPackageJson(rootDir)?.name, rootDir) };
};

const nameFrom = (packageName: string | undefined, rootDir: string): string => {
  const declared = typeof packageName === 'string' ? packageName.trim() : '';
  const withoutScope = declared.startsWith('@') ? (declared.split('/')[1] ?? '') : declared;
  return withoutScope !== '' ? withoutScope : basename(rootDir);
};

const countBy = <T>(items: readonly T[], key: (item: T) => string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const item of items) {
    const k = key(item);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
};

const asLines = (title: string, counts: Record<string, number>): string[] => {
  const entries = Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length === 0) return [`${title}: none`];
  return [`${title}: ${entries.map(([name, n]) => `${name} ${n}`).join(', ')}`];
};

/** Sites in one repository's graph whose type the checker could not resolve. */
const unresolvedTypes = (graph: RepoGraph): number =>
  graph.unresolved
    .filter((row) => row.reason === 'type-unresolved')
    .reduce((total, row) => total + (row.sites ?? 1), 0);

/**
 * What was found, so a run is readable without opening the file.
 *
 * `rootDir` is optional and is only ever used to answer one question: has
 * anybody installed this repository's dependencies. Without it the summary is
 * what it always was; with it, a read that was partial says so once, in a
 * sentence, beside the count of rows that imply it (R129).
 */
export const summarise = (graph: RepoGraph, outPath: string, rootDir?: string): string[] => {
  const count = (type: string): number => graph.nodes.filter((node) => node.type === type).length;
  const partial =
    rootDir === undefined
      ? undefined
      : partialReadNotice([{ name: graph.repo, dir: rootDir }], unresolvedTypes(graph));
  return [
  `repo ${graph.repo}`,
  ...asLines('nodes', countBy(graph.nodes, (node) => node.type)),
  ...asLines(
    'entries',
    countBy(
      graph.nodes.filter((node) => node.type === 'entry'),
      (node) => node.kind ?? 'unknown',
    ),
  ),
  ...asLines('edges', countBy(graph.edges, (edge) => edge.type)),
  `leaves: db=${count('db_query')} cache=${count('cache_op')} http=${count('http_out')} config=${count('config_key')} tables=${count('table')}`,
  `brokers: channels=${count('channel')} producers=${count('producer')} consumers=${count('consumer')} markers=${graph.edges.filter((edge) => edge.confidence === 'marker').length}`,
  `types: ${declaredTypesIn(graph.types).length} (external ${Object.values(graph.types).filter((entry) => entry.kind === 'external').length})`,
  // The rows that say something was not read, which is what `build` counts and
  // what the cache compares against. A place where nothing joins is neither.
  `unresolved: ${missed(graph)}${missed(graph) > 0 ? ` (see ${outPath}#unresolved)` : ''}`,
  // Beside that count and never per row, because it is what the rows already
  // imply and nobody reads a thousand of them to infer it. Last, so it is the
  // line the eye lands on when the command finishes.
  ...(partial === undefined ? [] : [partial]),
  ];
};

export const runExtract = async (
  repoPath: string,
  options: ExtractOptions = {},
): Promise<{ graph: RepoGraph; outPath: string; needsNoInstall?: true }> => {
  const rootDir = resolve(repoPath);
  // A repository that carries its own configuration is described by it. Only
  // when it does not do we fall back to the one covering the whole project.
  const ownConfig = join(rootDir, CONFIG_FILENAME);
  const configPath =
    options.config ?? (existsSync(ownConfig) ? ownConfig : findConfig(process.cwd()));
  const { repo, service, config, configDir: besideConfig } = resolveService(rootDir, configPath, options.service);
  const configDir = besideConfig === undefined ? undefined : (options.projectRoot ?? besideConfig);
  if (options.service !== undefined && service?.name !== options.service) {
    throw new CliError(`no service named ${JSON.stringify(options.service)} in ${configPath ?? 'a configuration: none was found'}`, EXIT.cannotRun, [
      'Name one as services[] of flowatlas.config.json does, or leave --service out to take the one whose repo is this directory.',
    ]);
  }
  // Its folder is written from where the configuration is, wherever the project's own root is said to be.
  if (options.service !== undefined && service?.repo !== undefined && besideConfig !== undefined) {
    const own = resolve(besideConfig, service.repo);
    if (!samePlace(realPath(own), realPath(rootDir))) {
      throw new CliError(`${rootDir} is not the directory of ${JSON.stringify(options.service)}, which is ${own}`, EXIT.cannotRun, [
        `Run flowatlas extract ${own} --service ${options.service}, or leave --service out.`,
      ]);
    }
  }
  // A walk up in a directory of no checkout stops at what this reading was
  // asked to read (P340): the repository, and where a configuration names it
  // as a service, the configuration's directory and every service's, as the
  // build bounds them.
  const configured =
    service === undefined || config === undefined || configDir === undefined
      ? []
      : [configDir, ...config.services.map((each) => (isAbsolute(each.repo) ? each.repo : resolve(configDir, each.repo)))];
  boundWalksAt([...configured, rootDir]);
  if (options.submoduleStarts !== undefined) giveStarts(rootDir, JSON.parse(options.submoduleStarts) as Record<string, boolean>);
  leaveOutBuilds(options.compared === undefined ? [] : (JSON.parse(options.compared) as string[]));

  const registry = createRegistry();
  const logger = createLogger(options.verbose === true ? 'debug' : 'warn');
  const standInsOfBuild = standInsGiven(options.standIns, logger);
  const extractOptions: ExtractRepoOptions = {
    rootDir,
    repo,
    ...(service === undefined ? {} : { service }),
    ...(config === undefined ? {} : { config }),
    ...(configDir === undefined ? {} : { configDir }),
    ...(standInsOfBuild === undefined ? {} : { standInsOfBuild }),
    registry,
    extraPasses: EXTRA_PASSES,
    ...(options.tsconfig === undefined ? {} : { tsconfig: options.tsconfig }),
    ...(options.types === false ? { noTypes: true } : {}),
    ...(options.typesDepth === undefined ? {} : { typesDepth: Number(options.typesDepth) }),
    logger,
  };

  // A service in another language opens no TypeScript project, and its reader
  // and the parser in it are loaded only for such a service (P435).
  if (service !== undefined && config !== undefined && configDir !== undefined && readerOf(service.type) === PYTHON_EXTRACTOR) {
    const { extractPythonRepo } = await import('@flowatlas/extractor-python');
    const reading = extractPythonRepo({
      rootDir,
      service: repo,
      roots: sourceRootOptionsOf(service, rootDir, config, configDir),
      ...(service.readTestDirectories === undefined ? {} : { readTestDirectories: service.readTestDirectories }),
      ...(config.docs?.commentTags === undefined ? {} : { noteTags: config.docs.commentTags }),
    });
    const standIns = standInsFingerprintOfBuild({
      given: standInsOfBuild ?? workOutStandIns(config, configDir),
      config,
      service,
      wants: [],
    });
    const used = { files: reading.files, imports: {}, globalFiles: [], packageFiles: [], ...(standIns === undefined ? {} : { standIns }) };
    const written = await writeReading(options, { graph: reading.graph, used: () => used, repo, rootDir, registry, extractor: PYTHON_EXTRACTOR, service, config });
    return { ...written, needsNoInstall: true };
  }

  // The configured type says which extractor reads a repository. Without a
  // configuration there is only the manifest, and a frontend adapter that
  // recognises it is as good an answer as the server-side default. The manifest
  // asked here is the resolved one, because this is detection: the same question
  // the adapters are about to be asked, and it must not be answered twice with
  // two different answers.
  const readBrowser =
    service === undefined
      ? detectBrowserReader(registry, readResolvedPackageJson(rootDir) ?? {}, rootDir)
      : BROWSER_READERS.get(service.type);

  // The repository is opened here rather than inside the extractor, so the
  // parsed project can also answer what the build cache needs to know: which
  // files there are, what each imports, which of them are global, and which
  // installed files the reading used. A browser reader parses it its own way and
  // is handed what it parsed. The directories a server's deployment packages
  // functions from are roots of its code as much as `src` is, and the build's
  // listing is told the same (R170).
  const warm = openRepo(
    readBrowser === undefined
      ? { ...extractOptions, deployed: deployedSourceDirectories(rootDir, config ?? parseConfig({}), service) }
      : { ...extractOptions, project: readBrowser.open(extractOptions) },
  );
  const graph =
    readBrowser === undefined
      ? await extractRepo({ ...extractOptions, project: warm.project })
      : await readBrowser.read({ ...extractOptions, project: warm.project });
  const outside = outsideOf(warm.project, rootDir, graph.types, otherServiceDirs(extractOptions));
  const node = options.compared === undefined || outside === undefined ? undefined : graph.nodes.find(({ id }) => id === `repo:${graph.repo}`);
  if (node !== undefined) node.meta = { ...node.meta, [OUTSIDE_META]: outside };

  const about = { graph, ...(outside === undefined ? {} : { outside }), repo, rootDir, registry, extractor: readBrowser?.extractor ?? NESTJS_EXTRACTOR, ...(configDir === undefined ? {} : { configDir }), ...(service === undefined ? {} : { service }), ...(config === undefined ? {} : { config }), ...(options.tsconfig === undefined ? {} : { tsconfig: options.tsconfig }) };
  return writeReading(options, { ...about, used: () => usedByProject(warm, about) });
};

/** Writes the graph of a reading, and what the reading used where a cache is kept. */
const writeReading = async (options: ExtractOptions, reading: Omit<RepoCacheOptions, 'outPath'>): Promise<{ graph: RepoGraph; outPath: string }> => {
  const { graph, rootDir, config } = reading;
  const outDir = options.out ?? config?.output ?? DEFAULT_OUTPUT;
  const outPath = isAbsolute(outDir)
    ? join(outDir, 'graph.json')
    : join(rootDir, outDir, 'graph.json');
  // Written through a temporary file and renamed, so a reader watching this
  // path never sees half a graph. The temporary is named after the process
  // writing it, so two runs on one repository do not take each other's.
  await mkdir(dirname(outPath), { recursive: true });
  const temporary = temporaryFor(outPath);
  await writeFile(temporary, `${JSON.stringify(writtenWithoutCredentials(graph), null, 2)}\n`, 'utf8');
  await rename(temporary, outPath);

  if (options.cache !== false) {
    saveBuildCache(join(dirname(outPath), 'cache.json'), repoCacheOf({ ...reading, outPath }));
  }

  return { graph, outPath };
};

/** What a reading used, as the cache records it: of a parsed project, or of the files a reader opened itself. */
interface UsedByReading {
  readonly files: readonly string[];
  /** What each file imports, for the files whose reader knows. */
  readonly imports: Readonly<Record<string, string[]>>;
  readonly globalFiles: readonly string[];
  readonly packageFiles: readonly string[];
  readonly standIns?: StandInsState;
}

interface RepoCacheOptions extends ReadingAbout {
  /** Asked where a cache is written and not before: a project answers it by walking its files. */
  used: () => UsedByReading;
  outPath: string;
}

interface ReadingAbout {
  graph: RepoGraph;
  /** What it reached and left unread (R235). */
  outside?: OutsideRead;
  repo: string;
  rootDir: string;
  registry: ReturnType<typeof createRegistry>;
  extractor: string;
  /** The configuration's directory, which the stand-ins recorded are relative to (P83). */
  configDir?: string;
  service?: ServiceConfig;
  config?: FlowatlasConfig;
  tsconfig?: string;
}

/**
 * What this repository looked like, for the next build to compare against.
 *
 * The same shape a whole-project build writes, with one entry, so that a
 * repository read on its own and a repository read as part of a project leave
 * the build with the same thing to compare against.
 */
const repoCacheOf = (options: RepoCacheOptions): BuildCache => {
  const { graph, outPath, repo, rootDir, registry, extractor } = options;
  const config = options.config ?? parseConfig({});
  const cache = emptyCache(
    {
      schemaVersion: SCHEMA_VERSION,
      flowatlasVersion: BUILD_STAMP,
      extractors: { [extractor]: BUILD_STAMP },
      configHash: hashConfig(config),
    },
    graph.generatedAt,
  );

  const used = options.used();
  const deployed = deploymentFiles(rootDir, { config, ...(options.service === undefined ? {} : { service: options.service }) });
  const files = stampFiles(rootDir, [...used.files, ...deployed], undefined, {});
  for (const [file, stamp] of Object.entries(files)) stamp.deps = used.imports[file] ?? [];

  const tsconfig = findTsconfig(rootDir, options.tsconfig ?? options.service?.tsconfig);
  cache.repos[repo] = {
    repo: options.service?.repo ?? rootDir,
    extractor,
    adapters: adapterNames(registry, readResolvedPackageJson(rootDir) ?? {}, config, rootDir, options.service?.type),
    tsconfigHash: tsconfig === undefined ? hashText('') : hashFile(tsconfig),
    packageJsonHash: hashFile(join(rootDir, 'package.json')),
    globalFiles: [...used.globalFiles, ...deployed],
    files,
    packages: stampPackageFiles(rootDir, used.packageFiles, undefined),
    ...(options.outside === undefined ? {} : { outside: options.outside }),
    // What stood in and for which names (P83): the build that started this
    // reading asks the names of it and answers them from its own index.
    ...(used.standIns === undefined ? {} : { standIns: used.standIns }),
    graphPath: outPath,
    graphHash: hashGraphFile(outPath),
    counts: {
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      types: declaredTypesIn(graph.types).length,
      unresolved: missed(graph),
    },
  };
  return cache;
};

/**
 * The files of the repository the cache records, as the build's survey lists them.
 *
 * A browser reader's are the survey's own listing, asked with the same roots, so
 * the two are one list and the files a reader reads beside its sources — an
 * Angular template — are stamped as well: the parsed project never holds those,
 * and a cache built from it answered "0 files changed" to an edited template
 * (R166). A server's are the parsed project's, as the warm build records them.
 */
const filesOfReading = (warm: ReturnType<typeof openRepo>, options: ReadingAbout, config: FlowatlasConfig): string[] => {
  const { rootDir, extractor, service } = options;
  if (extractor === NESTJS_EXTRACTOR) return repoFiles(warm);
  const roots = {
    ...(service === undefined ? readerRootsOf(extractor) : sourceRootOptionsOf(service, rootDir, config, options.configDir)),
    ...(options.tsconfig === undefined ? {} : { tsconfig: options.tsconfig }),
  };
  return listRepoSources(rootDir, service?.readTestDirectories, roots);
};

/** What a parsed project answers of the cache's questions. */
const usedByProject = (warm: ReturnType<typeof openRepo>, about: ReadingAbout): UsedByReading => {
  const config = about.config ?? parseConfig({});
  const standIns =
    about.configDir === undefined
      ? undefined
      : standInsFingerprintOf(warm.project, about.configDir, patternFilesFor(config, about.service, about.configDir));
  return {
    files: filesOfReading(warm, about, config),
    imports: importsOf(warm),
    globalFiles: globalFiles(warm),
    packageFiles: packageFiles(warm),
    ...(standIns === undefined ? {} : { standIns }),
  };
};

export const registerExtract = (program: Command): void => {
  program
    .command('extract')
    .argument('<repo>', 'path to the repository to analyse')
    .description('build the graph of one repository')
    .option('--out <dir>', `output directory (default: ${DEFAULT_OUTPUT})`)
    .option('--config <file>', 'configuration file to take the service name from')
    .option('--service <name>', 'which service of the configuration to read, where two share the directory')
    .option('--tsconfig <file>', 'tsconfig to use instead of the one found')
    .option('--bootstrap <file>', 'application entry file, when it is not src/main.ts')
    .option('--no-types', 'skip type collection, leaving the registry empty')
    .option('--no-cache', 'do not record file hashes beside the graph')
    .option('--types-depth <n>', 'how deep anonymous shapes are written out')
    .option('--json', 'print the summary as JSON')
    .option('-v, --verbose', 'log each pass')
    // What `build` hands each reading it starts (P82); not for typing by hand.
    .addOption(new Option('--stand-ins <file>', 'stand-ins worked out by the build').hideHelp())
    // What a comparison hands the reading of each side (R233).
    .addOption(new Option('--submodule-starts <json>', 'which submodules start by themselves').hideHelp())
    .addOption(new Option('--project-root <dir>', 'the folder of the configuration this one is a copy of').hideHelp())
    .addOption(new Option('--compared <json>', 'read for a comparison, without these builds').hideHelp())
    .action(async (repoPath: string, options: ExtractOptions) => {
      const { graph, outPath, needsNoInstall } = await runExtract(repoPath, options);
      if (options.json === true) {
        process.stdout.write(`${JSON.stringify({ out: outPath, ...counts(graph) }, null, 2)}\n`);
        return;
      }
      process.stderr.write(`${summarise(graph, outPath, needsNoInstall === true ? undefined : resolve(repoPath)).join('\n')}\n`);
      process.stdout.write(`${outPath}\n`);
    });
};

const counts = (graph: RepoGraph) => ({
  nodes: graph.nodes.length,
  edges: graph.edges.length,
  types: declaredTypesIn(graph.types).length,
  unresolved: missed(graph),
});
