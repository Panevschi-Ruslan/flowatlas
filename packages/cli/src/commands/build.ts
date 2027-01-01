import { execFile, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  DEFAULT_OUTPUT,
  dirStamps,
  FlowatlasError,
  findConfig,
  isDeclarationName,
  listDeclarations,
  loadConfig,
  allDependencies,
  declaredTypesIn,
  parseRepoGraph,
  readPackageJson,
  readResolvedPackageJson,
  readServiceManifest,
  SERVICES_DIRECTORY,
  serviceDirectoryName,
  serviceOutputDir,
  serviceSourceDirs,
  countsOf,
  SCHEMA_VERSION,
  forgetPackageAliases,
  forgetPackageIndexes,
  forgetWorkspaces,
  boundWalksAt,
  absentSubmodulesBelow,
  SUBMODULE_ABSENT_REASON,
  hashReading,
  hashShapeFile,
  readFreshness,
  STAND_INS_FILENAME,
  standInsFingerprintOfBuild,
  unmatchedPatternRows,
  standInsOfBuild,
  type FlowatlasConfig,
  type Freshness,
  checkoutTopOf,
  isWithinDir,
  submodulesOf,
  writtenWithoutCredentials,
  type LoadedConfig,
  type PackageJson,
  type RepoGraph,
  type ServiceConfig,
  type Unresolved,
} from '@flowatlas/core';
import { findTsconfig, listRepoSources } from '@flowatlas/extractor-nestjs';
import {
  BASE_URL_AT_UNMATCHED,
  linkGraphs,
  missedOf,
  writeGraphDb,
  type LinkResult,
  type TypeNameSources,
  type ServicePackages,
  type ServiceReport,
} from '@flowatlas/linker';
import { Option, type Command } from 'commander';
import { partialReadNotice, readRepoOf } from '../partial-read.js';
import {
  CACHE_FILENAME,
  cachePathFor,
  diffRepoFiles,
  emptyCache,
  hashConfig,
  hashFile,
  hashText,
  loadBuildCache,
  saveBuildCache,
  stampFiles,
  temporaryFor,
  type BuildCache,
  type CacheExpectations,
  type CacheProblem,
  type FileStamp,
  type MissingState,
  type RepoCache,
  type StandInsState,
} from '../build/cache.js';
import { documentFileOf, isDeclared, readDeclaredService } from '../build/declared.js';
import { isInstalled, stampPackageFiles, surveyDependencies } from '../build/dependencies.js';
import { readFailure } from '../build/failure.js';
import { isInstalledSince, lookUpMissing, missingPackagesOf } from '../build/missing-packages.js';
import { heapArgs, heapForReaders } from '../build/heap.js';
import { cleanLeftovers, notCleanedLine, type NotCleaned } from '../build/leftovers.js';
import {
  adapterNames,
  createRegistry,
  declinedNote,
  EXTRACTORS,
  isFrontend,
  sourceRootOptionsOf,
} from '../build/extractor.js';
import { pythonEnvironmentFiles, pythonManifestsAmong } from '@flowatlas/extractor-python/sources';
import { PYTHON_EXTRACTOR } from '../readers.js';
import { pythonReaderNote } from '../python-projects.js';
import { noReaderNote } from '../stacks.js';
import { deploymentFiles } from '../build/deployment-files.js';
import { devOnlyTransportLine, devOnlyTransportsOf, type DevOnlyTransport } from '../build/dev-evidence.js';
import { handedBackLines, handedBackOf, type HandedBackReceivers } from '../build/handed-back.js';
import { settingNamesOfProject, settingsOfProject } from '../build/settings/index.js';
import { withPythonListening } from '../build/settings/python-serve.js';
import {
  hashGraphFile,
  planRebuild,
  type RebuildPlan,
  type RepoSurvey,
  type ServicePlan,
} from '../build/incremental.js';
import { isIncremental, type ServiceSession } from '../build/session.js';
import { fileSelectionOf } from '../build/selection.js';
import { spliceRepoGraph } from '../build/splice.js';
import { isUntouchedSince } from '../build/untouched.js';
import { EXIT } from '../exit.js';
import { writeFreshness } from '../build/freshness.js';
import { readHashOfGraph } from '../report/other-configuration.js';
import { namesOf, writeNames } from '../agents/names.js';
import { cardNamesOf, writeCardNames } from '../agents/card-names.js';
import { writeEditIndexOrSay } from '../agents/edit-index.js';
import { EDITS_FILE } from '../agents/edit-match.js';
import { PULLED_DIR, pulledServiceGraphPath } from '../team/bundle.js';
import { isElsewhere, PULLED_COPY, pulledCopyPath, pulledRecordsOf, readPulledGraph, type PulledRecord } from '../team/stand-in.js';
import { acquireBuildLock, BuildBusyError, claimAgain, leaveQueue, queueAgain, rotateBuildLog, type LockHolder } from '../build/lock.js';
import { waysInByService, waysInTotal } from '../doctor/ways-in.js';
import { BUILD_STAMP, VERSION } from '../version.js';
import { ownBin } from '../own-path.js';
import { withoutRepository } from '../git/superproject.js';

const run = promisify(execFile);

const binPath = (): string => ownBin(import.meta.url);

/**
 * What is named as having read a declared service.
 *
 * Not `null`, which is this build's word for "no reader applies to this", and
 * not the name of a framework, because none was involved. A document was read,
 * completely, and saying so is what keeps a declared service out of the list of
 * repositories the tool could not handle.
 *
 * Named after the format, because which document was believed is the fact a
 * reader of the report is owed and `document` alone would not say it. The suffix
 * is what the summary below recognises, so a kind added to the reader lookup
 * needs nothing here.
 */
const DECLARED_SUFFIX = '-document';

const declaredExtractor = (kind: string): string => `${kind}${DECLARED_SUFFIX}`;

/** True for a service that was read out of a document, whatever format it was. */
const wasDeclared = (extractor: string | null): boolean =>
  extractor !== null && extractor.endsWith(DECLARED_SUFFIX);

/**
 * Where one service's own graph lives: under the build's output, never in the
 * service's repository.
 *
 * Its file hashes are beside it, as `cache.json`, written by the same process.
 * Both used to be written to `<repo>/.flowatlas/`, which is a write into a
 * repository the build was only asked to read, and a file two projects naming
 * the same repository would share (R166).
 */
export const serviceGraphPath = (outputDir: string, service: string): string =>
  join(serviceOutputDir(outputDir, service), 'graph.json');

export interface BuildOptions {
  config?: string;
  out?: string;
  concurrency?: string | number;
  json?: boolean;
  /** Leave the browsers out of this build, when only the servers changed. */
  skipFrontend?: boolean;
  print?: (message: string) => void;
  /** Fixed timestamp, for reproducible output. */
  builtAt?: string;
  /** Commander sets this to false for `--no-cache`. */
  cache?: boolean;
  /** Names given to `--service`; every other repository comes from the cache. */
  service?: string[];
  timing?: boolean;
  /**
   * Heap limit for each repository read, in megabytes.
   *
   * Given to `--heap`, and it wins over anything this build would have worked out
   * for itself. A repository is read in a process of its own and the whole of it
   * is held in memory while it is read; the largest repository this tool is
   * measured against needs three times the limit the runtime picks by default.
   */
  heap?: string | number;
  /** Repositories already parsed, when a watch is driving the build. */
  sessions?: ReadonlyMap<string, ServiceSession>;
  /**
   * How long to wait for a build that holds the lock, in seconds (`--wait`,
   * P230); 0, the default, says it is running and stops.
   */
  wait?: string | number;
  /**
   * Set on the build `--background` starts, with the pid of the process that
   * queued it: once this build holds the lock it leaves the queue, so a change
   * from then on earns one more pass.
   */
  queuedBy?: number;
  /**
   * Read only the services checked out here, and take every other one's own
   * graph from the team's, pulled with `flowatlas pull` (P236): your branch of
   * one repository against everyone's main.
   */
  onPulled?: boolean;
}

/** How long each phase of one build took, in milliseconds. */
export interface BuildTiming {
  hash: number;
  extract: number;
  link: number;
  write: number;
  total: number;
  /** `<service>:<file>` for every file re-read, so a slow rebuild names itself. */
  files: string[];
}

export interface BuildResult extends LinkResult {
  /** A lock a build that is gone left behind, taken over by this one (P230). */
  tookOverLock?: LockHolder;
  outputDir: string;
  graphPath: string;
  dbPath: string;
  reportPath: string;
  cachePath: string;
  /** True when at least one repository could not be read. */
  failed: boolean;
  /**
   * False when the failure left the last good graph where it was.
   *
   * A caller that prints `graphPath` has to know whether it is printing this
   * build's answer or the previous one's, and so does anything that reads the
   * file afterwards.
   */
  wrote: boolean;
  /** Services that were read and put nothing in the graph, with why. */
  readNothing: readonly ReadNothing[];
  /** Adapters each service has only through a workspace member it reaches. */
  armsLength: readonly ArmsLength[];
  /** Transports each service has, or not, only through a package declared for its build (R205). */
  devOnly?: readonly DevOnlyTransport[];
  /** Paths `services[].submodules` names where the service has no submodule (R233). */
  unknownSubmodules?: ReadonlyArray<{ service: string; path: string }>;
  /** Services whose receivers were read on values a client handed back, or by a declared class, the package not installed (R206, R210). */
  handedBack?: readonly HandedBackReceivers[];
  /**
   * `.flowatlas` directories an earlier version of this command left inside the
   * repositories it read, absolute. Named, never removed (R166).
   */
  leftovers: readonly string[];
  /** Files an earlier version left in the output directory that may hold a secret and could not be cleaned (R249). */
  notCleaned?: readonly NotCleaned[];
  /**
   * Why the edit hook's index (`edits.json`, P387) could not be written, when
   * it could not (P396): said on the build's summary and recorded in the
   * index, where `doctor` reads it, instead of a hook left silent with no word.
   */
  editIndexError?: string;
  plan: RebuildPlan;
  /**
   * Where each service's repository is, absolute.
   *
   * Carried because the summary has one question that only a path can answer -
   * has anybody installed this repository (R129) - and because the alternative
   * was to re-derive it from the output directory, which is a guess at an inverse
   * the configuration never promised.
   */
  repoDirs: Readonly<Record<string, string>>;
  timing: BuildTiming;
  /** Why the cache was thrown away, when it was. */
  cacheProblem?: CacheProblem;
}

/**
 * Runs a handful of jobs at a time, keeping the pool full.
 *
 * A pool that fails stops before it returns. `Promise.all` settles on the first
 * rejection and leaves every sibling running, so the caller got its failure
 * while the jobs it had started carried on and wrote their results into the
 * repositories, minutes of process lifetime after the call that started them
 * had already failed. In a command that exits immediately nobody sees it; a
 * watch, the server and any embedder call this repeatedly in one process, and
 * there the next build races a writer it cannot see.
 *
 * So the first failure aborts the signal every job was handed, no further item
 * is taken, and the pool returns only once every worker it started has stopped.
 * What it throws is that first failure and not what a sibling said on its way
 * down: the first one is the answer to the question the caller asked, and the
 * rest are answers to the abort.
 */
export const inPools = async <T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, signal: AbortSignal) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  const stop = new AbortController();
  // Boxed rather than held bare, so that a job rejecting with `undefined` is
  // still a job that failed.
  let failure: { error: unknown } | undefined;
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, async () => {
    while (failure === undefined) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) return;
      try {
        results[index] = await work(item, stop.signal);
      } catch (error) {
        if (failure === undefined) {
          failure = { error };
          stop.abort();
        }
        return;
      }
    }
  });
  // No worker rejects any more, so this waits for all of them rather than for
  // the first bad news.
  await Promise.all(workers);
  if (failure !== undefined) throw failure.error;
  return results;
};

/** What only the extraction knows about a repository's files. */
type FileFacts = Pick<RepoCache, 'files' | 'globalFiles' | 'packages' | 'outside'> & {
  /**
   * The package names the reading wanted something to stand in for (P83),
   * which the build answers from its own index for the next cache. Absent
   * where the reading did not say.
   */
  wants?: readonly string[];
};

interface Extracted {
  service: ServiceConfig;
  graph?: RepoGraph;
  report: ServiceReport;
  /** Taken from the team's pulled graph rather than read (P236): never cached as read here. */
  pulled?: true;
  /** File hashes, imports and global files, for the next build to compare against. */
  facts?: FileFacts;
}

/**
 * Something the build was told to reuse is not there.
 *
 * Its own code because it is the one failure a caller can fix by running the
 * build differently, which is why it leaves exit code 1 rather than 2.
 */
export class BuildInputError extends FlowatlasError {
  constructor(message: string, hint?: string) {
    super('build-input', message, hint);
  }
}

/**
 * A configuration with no service in it (R182).
 *
 * Built anyway, it printed the ordinary summary with every count 0 and
 * exited 0, which reads as a build that worked over a project with nothing in
 * it - the one thing it never is. So it is one line, with the step that fills
 * the configuration, and the exit code of a question that could not be asked.
 */
export class NothingToBuildError extends FlowatlasError {
  constructor(configPath: string) {
    super(
      'nothing-to-build',
      `Nothing to build: ${configPath} lists no services. Run \`flowatlas init --dir <the folder holding the repositories, or the repository>\` to find them, or \`flowatlas link <repo...>\` to name them.`,
    );
  }
}

const isBlankFile = (path: string): boolean => {
  try {
    return statSync(path).isFile() && readFileSync(path, 'utf8').trim() === '';
  } catch {
    return false;
  }
};

/**
 * The configuration a build reads, found from `from` the way every command
 * finds it, refused when it lists no service: an empty file is that too, not
 * a file that is not JSON.
 */
export const loadBuildConfig = (from: string): LoadedConfig => {
  const at = resolve(from);
  const path = isDirectory(at) ? findConfig(at) : at;
  if (path !== undefined && isBlankFile(path)) throw new NothingToBuildError(path);
  const loaded = loadConfig(at);
  if (loaded.config.services.length === 0) throw new NothingToBuildError(loaded.configPath);
  return loaded;
};

/**
 * The line a build starts with when it reads a configuration from a folder
 * above the one it was asked in (R182): which file, so a build of another
 * project's configuration is never silent. Nothing when the configuration was
 * named, or is in that folder.
 */
export const configUsedLine = (config: string | undefined, cwd: string): string | undefined => {
  const start = resolve(cwd, config ?? '.');
  if (config !== undefined && !isDirectory(start)) return undefined;
  const found = findConfig(start);
  if (found === undefined || dirname(found) === start) return undefined;
  return `configuration: ${found} (found above ${start})`;
};

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * What the installed tool would write today.
 *
 * The `@flowatlas/*` packages are released together, so one version answers for
 * all of them; a cache written by a different one is not partly trusted,
 * because an extractor changing what it finds does not need a schema bump.
 *
 * `BUILD_STAMP` rather than `VERSION`, so that a rebuild of the tool itself also
 * counts as a different one. Within a release the version never moves, and a
 * cache written before a change to what the tool reads would otherwise be
 * served back afterwards, unchanged and wrong.
 */
const cacheExpectations = (config: FlowatlasConfig): CacheExpectations => {
  const extractors: Record<string, string> = {};
  for (const service of config.services) {
    const name = EXTRACTORS.get(service.type);
    if (name !== undefined) extractors[name] = BUILD_STAMP;
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    flowatlasVersion: BUILD_STAMP,
    extractors,
    configHash: hashConfig(config),
    readHash: hashReading(config),
  };
};

interface SurveyOptions {
  service: ServiceConfig;
  repoDir: string;
  /** Where this service's graph is kept, under the build's output. */
  graphPath: string;
  /** What to take as the hash of that graph; worked out from the file when absent. */
  graphHash?: string | null;
  config: FlowatlasConfig;
  /** The configuration's folder, which every service's `repo` is resolved against. */
  configDir: string;
  previous?: RepoCache;
  session?: ServiceSession;
  trustTimestamps?: boolean;
  /** What would stand in for it now, for the names its last reading wanted (P83). */
  standIns?: StandInsState;
}

/** The files a type's name is looked for in: code and templates, not the deployment files a survey also stamps. */
const NAME_FILES = /\.(m|c)?(t|j)sx?$|\.(vue|svelte|html|py)$/;

/**
 * The code the build read, for where each message type's name is written
 * (P404): each surveyed service's source files, read when the linker asks.
 */
export const typeNameSourcesOf = (surveys: readonly RepoSurvey[], repoDirOf: (service: string) => string | undefined): TypeNameSources => ({
  services: surveys.flatMap((survey) => {
    const dir = repoDirOf(survey.service);
    if (dir === undefined) return [];
    return [
      {
        service: survey.service,
        files: Object.keys(survey.files).filter((file) => NAME_FILES.test(file) && !isDeclarationName(file)),
        read: (file: string): string | undefined => {
          try {
            return readFileSync(join(dir, file), 'utf8');
          } catch {
            return undefined;
          }
        },
      },
    ];
  }),
});

/** What the configuration says of submodules that are not there: a path mistyped decides nothing, and that is said (R233). */
const unknownSubmodulesOf = (loaded: LoadedConfig): Array<{ service: string; path: string }> =>
  loaded.config.services.flatMap((service) => {
    const named = Object.keys(service.submodules ?? {});
    if (named.length === 0) return [];
    const top = checkoutTopOf(loaded.repoDir(service));
    const known = new Set(top === undefined ? [] : submodulesOf(top).map(({ dir }) => dir));
    return named.filter((path) => !known.has(resolve(loaded.repoDir(service), path))).map((path) => ({ service: service.name, path }));
  });

/** The files a service's own language declares its dependencies in, for one whose manifest is not a `package.json` (P435). */
const manifestsOf = (extractor: string | null, repoDir: string): readonly string[] => {
  if (extractor !== PYTHON_EXTRACTOR || !existsSync(repoDir)) return [];
  return pythonManifestsAmong(readdirSync(repoDir));
};

/** What a service's dependencies are now, asked one way: a build and a look at what changed since it have to agree. */
const dependenciesNow = (service: ServiceConfig, repoDir: string): RepoSurvey['dependencies'] =>
  surveyDependencies(repoDir, manifestsOf(EXTRACTORS.get(service.type) ?? null, repoDir));

/** The packages the last reading said are not installed, as they are now (R265). */
const missingNow = (repoDir: string, previous: RepoCache | undefined): Pick<RepoSurvey, 'missing'> =>
  previous?.missing === undefined ? {} : { missing: lookUpMissing(repoDir, Object.keys(previous.missing)) };

/** Everything planning needs to know about one repository, read from disk. */
const surveyService = (options: SurveyOptions): RepoSurvey => {
  const { service, repoDir, config, configDir, previous, session, graphPath } = options;
  const extractor = EXTRACTORS.get(service.type) ?? null;
  const tsconfig = findTsconfig(repoDir, service.tsconfig);
  // Listed from disk even when the repository is already open: a file created
  // since it was opened is exactly the change the survey must not miss.
  // The roots first: they say which submodules are parts of the service, which every other walk asks (R233).
  const roots = sourceRootOptionsOf(service, repoDir, config, configDir);
  const deployed = extractor === null ? [] : deploymentFiles(repoDir, { config, service });
  const sources = listRepoSources(repoDir, service.readTestDirectories, roots);
  // The reader names the environment files among what it read, where there is code to read (P436).
  const given = extractor === PYTHON_EXTRACTOR && sources.length > 0 ? pythonEnvironmentFiles(repoDir) : [];
  const files = [...sources, ...given, ...deployed];
  const declared = extractor === null ? [] : listDeclarations(repoDir, service.readTestDirectories, roots);
  // How the files were chosen and where they are, for an answer to say a file
  // was added since (P413): the directories' times taken now, before anything
  // is read, so a file added during the build is one it did not read.
  const select = fileSelectionOf(service, repoDir, config, configDir, roots);
  const { apart } = select;
  const absent = absentSubmodulesBelow(repoDir);
  const submodules = apart === undefined && absent.length === 0 ? undefined : JSON.stringify([apart ?? [], absent.map(({ path }) => path)]);

  return {
    service: service.name,
    repo: service.repo,
    extractor,
    incremental: isIncremental(service.type),
    adapters:
      extractor === null
        ? []
        : adapterNames(createRegistry(), readResolvedPackageJson(repoDir) ?? {}, config, repoDir, service.type),
    tsconfigHash: tsconfig === undefined ? hashText('') : hashFile(tsconfig),
    packageJsonHash: hashFile(join(repoDir, 'package.json')),
    ...(submodules === undefined ? {} : { submodules }),
    ...(absent.length === 0 ? {} : { absent: Object.fromEntries(absent.map(({ path, bring }) => [path, bring ?? ''])) }),
    dependencies: dependenciesNow(service, repoDir),
    ...missingNow(repoDir, previous),
    packages: stampPackageFiles(repoDir, Object.keys(previous?.packages ?? {}), previous?.packages),
    ...(declared.length === 0 ? {} : { declared }),
    ...(options.standIns === undefined ? {} : { standIns: options.standIns }),
    globalFiles: [...(session?.globalFiles() ?? []), ...deployed],
    files: stampFiles(repoDir, files, previous?.files, {
      ...(options.trustTimestamps === undefined ? {} : { trustTimestamps: options.trustTimestamps }),
    }),
    dirs: dirStamps(repoDir, files),
    select,
    graphPath,
    graphHash: options.graphHash !== undefined ? options.graphHash : existsSync(graphPath) ? hashGraphFile(graphPath) : null,
  };
};

/** How the last build compares with what the disk holds now (R236). */
export interface SinceBuild {
  /**
   * Why no service's graph can be taken as what a build would write now: another configuration or version, no record of
   * the build, or a failed build since, which left the graph as it was (R261).
   */
  problem?: CacheProblem | 'none' | 'failed';
  /** The services a build would read again, each with the reason it would give. */
  moved: Map<string, string>;
  /**
   * Those of them a package came in for (R265): whether that is all there is, no file of it being another, and the
   * hash of each file the build read, in its folder and outside it, but for what is installed.
   */
  installed: Map<string, { isAlone: boolean; files: Record<string, string> }>;
  /** The files a build would read now, by service, by paths relative to it. */
  files: Map<string, string[]>;
  /** The declaration files each service had when it was built, read or not (R261). */
  declared: Map<string, readonly string[]>;
  /**
   * What each service was read from beside its files, and what of all it was read from is another now, both by absolute
   * path; and what its reading reached and left unread (R235).
   */
  reached: Map<string, { beside: string[]; moved: string[]; outside: NonNullable<RepoCache['outside']> }>;
  /** When the build looked. */
  builtAt?: string;
  /** The settings the repositories' files give are not the ones the build linked with. */
  inputsMoved: boolean;
  /** The declared services whose document is not the one the build read. */
  documentsMoved: Set<string>;
}

/**
 * Which services a build would read again now, by the build's own plan (R236):
 * a comparison that takes a service from the last build may do so only where
 * a build would. Files whose size and time are as they were are not read, and
 * the graphs are not hashed, since the comparison reads them as they are.
 */
export const sinceBuild = (loaded: LoadedConfig): SinceBuild => {
  const { config, rootDir, outputDir } = loaded;
  const path = cachePathFor(outputDir);
  const against = loadBuildCache(path, cacheExpectations(config));
  const refused = against !== null && 'problem' in against ? against.problem : undefined;
  // Another version or configuration: each service is still asked whether its own files are the ones that were read.
  const read = refused === undefined ? against : loadBuildCache(path);
  const cache = read !== null && 'cache' in read ? read.cache : null;
  const problem = cache?.earlierGraph !== undefined ? 'failed' : against === null ? 'none' : refused;
  const standIns = standInsOfBuild(config, rootDir);
  const linked = readFreshness(join(outputDir, 'graph.db'))?.inputs;
  const tops = new Map<string, boolean>();
  const isUntouched = (top: string): boolean => {
    const known = tops.get(top) ?? (linked?.surveyedAt !== undefined && isUntouchedSince(top, linked.surveyedAt, [outputDir]));
    tops.set(top, known);
    return known;
  };
  const surveys = config.services
    .filter((service) => !isDeclared(service) && EXTRACTORS.has(service.type) && existsSync(loaded.repoDir(service)))
    .map((service): RepoSurvey => {
      const previous = cache?.repos[service.name];
      const repoDir = loaded.repoDir(service);
      const graphPath = serviceGraphPath(outputDir, service.name);
      const now = standInsFingerprintOfBuild({ given: standIns, config, service, wants: Object.keys(previous?.standIns?.packages ?? {}) });
      const graphHash = existsSync(graphPath) ? (previous?.graphHash ?? '') : null;
      // The survey walks the directory for every reader; what it would find is known without it (R236) where a file
      // the build read is another now, and where nothing in the checkout was written since that build looked.
      if (problem === undefined && previous !== undefined) {
        const files = stampFiles(repoDir, Object.keys(previous.files).filter((file) => existsSync(resolve(repoDir, file))), previous.files, { trustTimestamps: true });
        const { added, changed, removed } = diffRepoFiles(previous, files);
        const isMoved = added.length + changed.length + removed.length > 0;
        const top = checkoutTopOf(repoDir);
        const isWhole = top !== undefined && Object.keys(files).every((file) => isWithinDir(resolve(repoDir, file), top));
        if ((isMoved && Object.keys(files).length > 0) || (!isMoved && isWhole && isUntouched(top))) {
          const { standIns: _before, ...found } = previous;
          return {
            ...found,
            service: service.name,
            repo: service.repo,
            incremental: isIncremental(service.type),
            dependencies: dependenciesNow(service, repoDir),
            ...missingNow(repoDir, previous),
            packages: stampPackageFiles(repoDir, Object.keys(previous.packages ?? {}), previous.packages),
            ...(now === undefined ? {} : { standIns: now }),
            files,
            graphPath,
            graphHash,
          };
        }
      }
      return surveyService({
        service,
        repoDir,
        graphPath,
        graphHash,
        config,
        configDir: rootDir,
        ...(now === undefined ? {} : { standIns: now }),
        ...(previous === undefined ? {} : { previous }),
        trustTimestamps: true,
      });
    });
  const plan = planRebuild(surveys, { cache });
  const installed: SinceBuild['installed'] = new Map();
  for (const survey of surveys) {
    const before = cache?.repos[survey.service];
    if (before === undefined || plan[survey.service]?.mode === 'skip' || !isInstalledSince(before, survey)) continue;
    // The plan asked again as if nothing had been installed: what an install wrote into a lockfile goes with it.
    const { missing: _now, ...rest } = survey;
    const asBefore = { ...rest, dependencies: before.dependencies ?? survey.dependencies, ...(before.missing === undefined ? {} : { missing: before.missing }) };
    installed.set(survey.service, {
      isAlone: planRebuild([asBefore], { cache })[survey.service]?.mode === 'skip',
      files: Object.fromEntries(Object.entries({ ...before.packages, ...before.files }).flatMap(([file, { hash }]) => (isInstalled(file) ? [] : [[file, hash]]))),
    });
  }
  const inputs = linkInputsOf(loaded);
  return {
    ...(problem === undefined ? {} : { problem }),
    moved: new Map(Object.entries(plan).flatMap(([name, { mode, reason }]) => (mode === 'skip' ? [] : [[name, reason] as const]))),
    installed,
    files: new Map(surveys.map(({ service, files }) => [service, Object.keys(files)])),
    declared: new Map(Object.entries(cache?.repos ?? {}).map(([name, { declared }]) => [name, declared ?? []])),
    reached: new Map(
      surveys.flatMap((survey) => {
        const before = cache?.repos[survey.service];
        if (before === undefined) return [];
        const now = { ...survey.packages, ...survey.files };
        const moved = Object.entries({ ...before.packages, ...before.files }).filter(([file, { hash }]) => now[file]?.hash !== hash);
        const [beside, movedNow] = [Object.keys(before.packages ?? {}), moved.map(([file]) => file)].map((files) => files.map((file) => resolve(loaded.repoDir(survey.service), file))) as [string[], string[]];
        return [[survey.service, { beside, moved: movedNow, outside: before.outside ?? {} }] as const];
      }),
    ),
    ...(cache === null ? {} : { builtAt: cache.builtAt }),
    inputsMoved: linked?.settings !== inputs.settings,
    documentsMoved: new Set(Object.entries(inputs.documents).flatMap(([name, hash]) => (linked?.documents[name] === hash ? [] : [name]))),
  };
};

/**
 * Hashes of what a link reads beside the services' graphs: the settings the
 * repositories' files give, and the documents declared services are read from.
 */
export const linkInputsOf = (loaded: LoadedConfig, settings = settingsOfProject(loaded)): Pick<NonNullable<Freshness['inputs']>, 'settings' | 'documents'> => ({
  settings: hashText(JSON.stringify(settings)),
  documents: Object.fromEntries(loaded.config.services.filter(isDeclared).map((service) => [service.name, hashFile(documentFileOf(service, loaded.rootDir))])),
});

/** The same as a comparison made now would have them, or undefined where the configuration cannot be read (R241). */
export const linkInputsNow = (configPath: string | undefined): ReturnType<typeof linkInputsOf> | undefined => {
  try {
    return configPath === undefined ? undefined : linkInputsOf(loadConfig(configPath));
  } catch {
    return undefined;
  }
};

const emptyReport = (service: ServiceConfig, extractor: string | null): ServiceReport => ({
  name: service.name,
  repo: service.repo,
  type: service.type,
  extractor,
  nodes: 0,
  edges: 0,
  types: 0,
  unresolved: 0,
  durationMs: 0,
});

/**
 * What one repository came to, as the summary and the cache both count it.
 *
 * `unresolved` counts the rows that say something was not read: `missed`, by
 * the one counter (P81). Rows at level `nothing` are left out - they stand for
 * places where no edge exists to draw, so a repository full of them is not a
 * repository read badly - and so are notes and findings, which say how a join
 * was made and what the code does.
 */
const repoCountsOf = (graph: RepoGraph): RepoCache['counts'] => ({
  nodes: graph.nodes.length,
  edges: graph.edges.length,
  types: declaredTypesIn(graph.types).length,
  unresolved: countsOf(graph.unresolved).missed,
});

const reportOf = (
  service: ServiceConfig,
  extractor: string | null,
  graph: RepoGraph,
  durationMs: number,
): ServiceReport => ({
  ...emptyReport(service, extractor),
  ...repoCountsOf(graph),
  durationMs,
});

/**
 * What a service's manifest says it is built from, for the map's packages
 * layer: read from the manifest alone, so a package nobody installed is named
 * the same as one that is. A service with no manifest has nothing to say.
 */
export const packagesOf = (manifest: PackageJson | undefined): ServicePackages | undefined => {
  if (manifest === undefined) return undefined;
  const names = (...lists: Array<Record<string, string> | undefined>): string[] =>
    [...new Set(lists.flatMap((list) => (list === undefined ? [] : Object.keys(list))))].sort();
  const runtime = names(manifest.dependencies, manifest.peerDependencies, manifest.optionalDependencies);
  const needed = new Set(runtime);
  const dev = names(manifest.devDependencies).filter((name) => !needed.has(name));
  return {
    ...(typeof manifest.name === 'string' && manifest.name !== '' ? { name: manifest.name } : {}),
    runtime,
    dev,
  };
};

/** A service that was read and whose repository is not in the graph. */
export interface ReadNothing {
  service: string;
  /** The reader that was used, which is what makes this different to no reader. */
  extractor: string;
  /** The file a row about it points at: its manifest, or the document it declared. */
  file: string;
  /** Why, when it can be said from the manifest. */
  note?: string;
}

/**
 * Repositories that were read and contributed no node.
 *
 * Not the same thing as a repository with no reader, which the summary has named
 * for some time, and not the same thing as a failure either: nothing went wrong,
 * a reader ran to completion, and the part of the project it was pointed at is
 * absent from the answer. That is the silent zero — `build` printed `0 nodes`,
 * `doctor` read the empty graph and exited 0, and the sentence that explained it
 * was written to a log at `-v` and dropped (R106).
 */
const readNothing = (
  config: FlowatlasConfig,
  repoDirOf: (service: ServiceConfig) => string,
  extracted: readonly Extracted[],
): ReadNothing[] =>
  extracted.flatMap((item) => {
    const { graph, report } = item;
    if (graph === undefined || graph.nodes.length > 0 || report.extractor === null) return [];
    const declared = isDeclared(item.service);
    const python = report.extractor === PYTHON_EXTRACTOR;
    // The note is about a package.json, which a service in another language has no reason to hold.
    const note = declared || python
      ? undefined
      : declinedNote(item.service.type, readServiceManifest(repoDirOf(item.service)) ?? {}, config, repoDirOf(item.service));
    return [
      {
        service: item.service.name,
        extractor: report.extractor,
        // A document's own path, where there is one: a declared service has no
        // manifest, and pointing at one that is not there would send a reader
        // looking for a file rather than at the file that came up empty.
        file: declared ? report.repo : python ? (manifestsOf(report.extractor, repoDirOf(item.service))[0] ?? 'pyproject.toml') : 'package.json',
        ...(note === undefined ? {} : { note }),
      },
    ];
  });

/**
 * The row that says a service is missing from the graph, in the graph.
 *
 * Put into the repository's own rows before the graphs are joined rather than
 * onto the project afterwards, so that it travels the way every other row does:
 * it is sorted with them, counted with them, written into the database with them
 * and grouped by `doctor` with them. Appending it to a joined graph would have
 * produced a row in the wrong order and a total that disagreed with the list it
 * was a total of.
 */
const readNothingRow = (found: ReadNothing): Unresolved => ({
  file: found.file,
  line: 1,
  reason: 'service-read-nothing',
  service: found.service,
  message:
    `${found.service} was read by ${found.extractor} and contributed no node to the graph` +
    (found.note === undefined ? '' : `: ${found.note}`),
  hint:
    'Nothing downstream of this service is in the graph, so every question asked about it will' +
    ' answer nothing rather than answer wrongly. Check its type in flowatlas.config.json against' +
    ' what its manifest declares, or write an adapter for the framework it is built on.',
  symbol: found.service,
});

/** One adapter a service has only because a member it depends on declares it. */
export interface ArmsLength {
  service: string;
  adapter: string;
  /** The members whose manifest alone switches it on; empty when none does alone. */
  through: readonly string[];
}

/**
 * Frameworks a service was found to use at arm's length (R123).
 *
 * Detection reads the manifests of the workspace members a service reaches,
 * because their sources are read as part of it; that is what turns tRPC on for
 * an application whose procedures live in a package it depends on. It also
 * turns React on for a NestJS API whose libraries render e-mail with it, and
 * Nest's bootstrap check on a Next.js application whose shared types import
 * `@nestjs/common`. All three are the same rule, and the rule cannot tell a
 * framework a service is built on from one a library it uses is built on. So
 * the difference is said rather than decided: the adapters that switch on only
 * sideways, and the members that switch each one on, so a reader who sees a
 * server with components in it knows where to look.
 */
const armsLengthOf = (
  config: FlowatlasConfig,
  repoDirOf: (service: ServiceConfig) => string,
  extracted: readonly Extracted[],
): ArmsLength[] => {
  const registry = createRegistry();
  return extracted.flatMap((item) => {
    if (item.report.extractor === null || isDeclared(item.service)) return [];
    const repoDir = repoDirOf(item.service);
    const narrow = readResolvedPackageJson(repoDir, { sideways: false });
    if (narrow === undefined) return [];
    const along = new Set(adapterNames(registry, narrow, config, repoDir));
    const found = adapterNames(registry, readResolvedPackageJson(repoDir) ?? {}, config, repoDir).filter(
      (adapter) => !along.has(adapter),
    );
    if (found.length === 0) return [];
    const members = serviceSourceDirs(repoDir)
      .slice(1)
      .map((dir) => readPackageJson(dir))
      .filter((pkg): pkg is PackageJson => pkg !== undefined);
    return found.map((adapter) => ({
      service: item.service.name,
      adapter,
      through: members
        .filter((member) =>
          adapterNames(
            registry,
            { ...narrow, dependencies: { ...allDependencies(member), ...allDependencies(narrow) } },
            config,
          ).includes(adapter),
        )
        .map((member) => member.name ?? '(unnamed)'),
    }));
  });
};

const readGraph = async (path: string): Promise<RepoGraph> =>
  parseRepoGraph(JSON.parse(await readFile(path, 'utf8')));

/**
 * Puts a graph through the schema, the way one read back from disk arrives.
 *
 * A graph built in this process carries its keys in the order the passes
 * happened to fill them; one that has been through `graph.json` carries them in
 * the order the schema declares. Both describe the same graph, but only one of
 * them is what `project-graph.json` must contain, and it has to be the same one
 * whether the repository was read in a child process or in this one.
 */
const normalise = (graph: RepoGraph): RepoGraph =>
  parseRepoGraph(JSON.parse(JSON.stringify(graph)));

/**
 * Reads one repository, in a process of its own.
 *
 * A whole type-checked program is held in memory while a repository is read, so
 * five of them in one process is five programs in one heap. Separate processes
 * also mean a repository that cannot be read fails alone. A watch pays that
 * price once and then keeps the program, which is what `sessions` is for.
 */
const extractApart = async (
  service: string,
  repoDir: string,
  out: string,
  configPath: string,
  heapMb: number | undefined,
  standIns: string | undefined,
  signal?: AbortSignal,
): Promise<RepoGraph> => {
  // `out` is this service's own directory under the build's output, so the
  // process writes nothing into the repository it reads, and processes reading
  // different services at once never write into the same directory.
  // A separate process is also a process that can be stopped. When the build
  // around it has already failed, the child is killed rather than left to write
  // a graph for an answer nobody will receive. It writes by renaming a
  // temporary into place, so it is either killed before that or has finished;
  // there is no half-written graph to find.
  // The heap limit goes on the runtime's own command line rather than into its
  // environment, so that it is visible in the process list beside the read it
  // belongs to and nothing a child of this one starts inherits it by accident.
  // The stand-ins the build worked out once (P82) go by file: the index and
  // the shape files' text are too long for a command line, and an environment
  // variable would reach everything the child starts.
  const argv = [
    ...heapArgs(heapMb),
    binPath(),
    'extract',
    repoDir,
    '--config',
    configPath,
    // Two services may share one directory (P437), so the name says which is read.
    '--service',
    service,
    '--out',
    out,
    ...(standIns === undefined ? [] : ['--stand-ins', standIns]),
  ];
  await run(process.execPath, argv, {
    maxBuffer: 64 * 1024 * 1024,
    ...(signal === undefined ? {} : { signal }),
  });
  return readGraph(join(out, 'graph.json'));
};

/** What an entry knows about a repository's files, carried to the next cache. */
const factsOf = (entry: RepoCache): FileFacts => ({
  files: entry.files,
  globalFiles: entry.globalFiles,
  ...(entry.packages === undefined ? {} : { packages: entry.packages }),
  ...(entry.outside === undefined ? {} : { outside: entry.outside }),
  ...(entry.standIns === undefined ? {} : { wants: Object.keys(entry.standIns.packages) }),
});

/** The single entry a lone `flowatlas extract` leaves behind for the build. */
const readRepoFacts = (path: string, name: string): FileFacts | undefined => {
  const loaded = loadBuildCache(path);
  if (loaded === null || 'problem' in loaded) return undefined;
  const entry = loaded.cache.repos[name] ?? Object.values(loaded.cache.repos)[0];
  return entry === undefined ? undefined : factsOf(entry);
};

interface ExtractOneOptions {
  service: ServiceConfig;
  repoDir: string;
  /** This service's directory under the build's output: its graph and its file hashes. */
  serviceDir: string;
  configPath: string;
  plan: ServicePlan;
  session?: ServiceSession;
  previous?: RepoCache;
  /** What the survey found on disk, before anything was read. */
  stamps?: Record<string, FileStamp>;
  /** Leave the browsers out, when only the servers changed. */
  skipFrontend?: boolean;
  /** Directory the configuration file is in, for a document's path. */
  rootDir: string;
  /** Fixed timestamp, for reproducible output. */
  builtAt?: string;
  /** Heap limit for the process this read happens in, when one is being asked for. */
  heapMb?: number | undefined;
  /** The build's stand-ins file (P82), handed to a read in a process of its own. */
  standIns?: string;
  /** Aborted when the build this read belongs to has already failed. */
  signal?: AbortSignal;
}

/**
 * A service read from its document rather than from its source.
 *
 * Reported as a service that was read, because it was — one file, completely,
 * every time. What it is not is a service that was *checked*: the graph says so
 * on every node and edge it contributes, and how much the document's word is
 * currently worth is a question about today, which `doctor` asks when it runs
 * rather than the build recording an answer that starts going stale at once.
 *
 * A failure here is a failure of the build rather than a repository that could
 * not be opened. A repository that fails to parse leaves the rest of the
 * project readable and is worth reporting as such; a document that cannot be
 * read leaves a service with no routes at all, which is indistinguishable from
 * a service that has none.
 */
const extractDeclared = async (options: ExtractOneOptions): Promise<Extracted> => {
  const { service } = options;
  const base = emptyReport(service, declaredExtractor((service.document as { kind: string }).kind));
  const started = Date.now();
  try {
    const { graph, documentPath } = await readDeclaredService({
      service,
      rootDir: options.rootDir,
      ...(options.builtAt === undefined ? {} : { builtAt: options.builtAt }),
    });
    // Beside the other services' own: a comparison with this build links it again (R236).
    await writeJson(join(options.serviceDir, 'graph.json'), graph);
    return {
      service,
      graph,
      report: {
        ...base,
        ...repoCountsOf(graph),
        repo: documentPath,
        durationMs: Date.now() - started,
      },
    };
  } catch (error) {
    return {
      service,
      report: {
        ...base,
        skipped: 'extract-failed',
        error: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - started,
      },
    };
  }
};

/** Reads one repository, or reuses what the last build left of it. */
const extractOne = async (options: ExtractOneOptions): Promise<Extracted> => {
  const { service, repoDir, serviceDir, plan, session, previous } = options;
  const graphPath = join(serviceDir, 'graph.json');

  // A service the configuration described rather than pointed at. There is no
  // repository to survey, nothing to cache against and no extractor to choose:
  // one file is read and it produces the same graph a repository would have.
  if (isDeclared(service)) return await extractDeclared(options);

  const extractor = EXTRACTORS.get(service.type) ?? null;
  const base = emptyReport(service, extractor);

  // Asked to leave the browsers out. It reads like a service with no extractor,
  // since that is what it is for this run, but it says which is which so a
  // report is never mistaken for a missing reader.
  if (options.skipFrontend === true && isFrontend(service.type)) {
    return {
      service,
      report: { ...base, skipped: 'no-extractor', error: 'left out by --skip-frontend' },
    };
  }

  // A repository with no reader contributes nothing, and the graph is smaller
  // than the project by exactly that much. Naming the framework turns a line
  // nobody can act on into one that says what would have to exist.
  if (extractor === null) {
    // What the repository itself declares first, and only then what the
    // workspace around it declares. A package that gives its own framework away
    // is that framework; one whose manifest is a name and a version is still
    // worth naming from the workspace it belongs to, which is the only place a
    // member of a monorepo says anything at all.
    const note =
      noReaderNote(readServiceManifest(repoDir)) ?? noReaderNote(readResolvedPackageJson(repoDir)) ?? pythonReaderNote(repoDir);
    return {
      service,
      report: { ...base, skipped: 'no-extractor', ...(note === undefined ? {} : { error: note }) },
    };
  }

  if (plan.mode === 'skip') {
    const graph = await readGraph(graphPath).catch(() => {
      throw new BuildInputError(
        `missing graph for ${service.name} (${graphPath})`,
        'Run flowatlas build without --service first.',
      );
    });
    return {
      service,
      graph,
      report: { ...base, ...repoCountsOf(graph) },
      ...(previous === undefined
        ? {}
        : { facts: factsOf(previous) }),
    };
  }

  const started = Date.now();
  try {
    const graph =
      session === undefined
        ? await extractApart(service.name, repoDir, serviceDir, options.configPath, options.heapMb, options.standIns, options.signal)
        : normalise(await extractWarm(session, plan, graphPath));
    // An open repository is read in this process and cannot be interrupted
    // part-way, so a warm read finishes even when the build around it has
    // already failed. What it must not do then is write: a graph left behind by
    // a build that never returned is exactly what the next build trips over.
    if (session !== undefined && options.signal?.aborted !== true) {
      await writeJson(graphPath, graph);
    }
    const facts =
      session === undefined
        ? readRepoFacts(join(serviceDir, CACHE_FILENAME), service.name)
        : factsFromSession(session, graph, options.stamps ?? {}, previous);
    return {
      service,
      graph,
      report: reportOf(service, extractor, graph, Date.now() - started),
      ...(facts === undefined ? {} : { facts }),
    };
  } catch (error) {
    if (error instanceof BuildInputError) throw error;
    // What the failure was, in this tool's words, rather than the tail of
    // whatever the dead process happened to print last.
    const failure = readFailure(error, {
      repo: service.repo,
      // A warm read happens in this process, which was never given a limit of
      // its own; saying one would name a number that had nothing to do with it.
      ...(session === undefined ? { heapMb: options.heapMb } : {}),
    });
    return {
      service,
      report: {
        ...base,
        skipped: 'extract-failed',
        error: failure.error,
        durationMs: Date.now() - started,
      },
    };
  }
};

/**
 * Reads a repository that is already open.
 *
 * A partial read hands the extractor the files that changed. What comes back
 * may be the whole repository, when the extractor re-derived it from what it
 * had parsed, or the fragment those files own, which is spliced onto the graph
 * the last build left.
 */
const extractWarm = async (
  session: ServiceSession,
  plan: ServicePlan,
  graphPath: string,
): Promise<RepoGraph> => {
  if (plan.mode === 'full') return session.extractFull();
  try {
    const { graph, covers } = await session.extractFiles(plan.files ?? []);
    if (covers === 'repository') return graph;
    const previous = await readGraph(graphPath);
    return spliceRepoGraph(previous, [...covers], graph);
  } catch {
    // Reading part of a repository is an optimisation, so a part that will not
    // fit back together costs time rather than correctness. A full read that
    // fails too is a real failure and is reported as one.
    return session.extractFull();
  }
};

/**
 * The files an open repository holds, with what each of them imports.
 *
 * Stamped by the survey, which ran before the repository was read, rather than
 * again once it had been. A save that lands while a repository is being read is
 * not in the graph the read produced, so a stamp taken afterwards records it as
 * read and the next rebuild answers `0 files changed`: the save is lost, with
 * the watch quiet and sure it is up to date. One save in five did that, of
 * those that landed inside a rebuild. Stamping beforehand can only cost a file
 * being read a second time, which is the harmless direction to be wrong in.
 *
 * A file the survey did not see — one the open program holds and the source
 * listing does not — is stamped here, because there is nothing earlier to use.
 */
const factsFromSession = (
  session: ServiceSession,
  graph: RepoGraph,
  stamps: Record<string, FileStamp>,
  previous?: RepoCache,
): FileFacts => {
  const outside = session.outside(graph);
  const imports = session.imports();
  const deployed = deploymentFiles(session.repoDir, session.reading);
  const held = [...new Set([...session.files(), ...deployed])].sort();
  const unseen = held.filter((file) => stamps[file] === undefined);
  const late = unseen.length === 0 ? {} : stampFiles(session.repoDir, unseen, previous?.files, {});
  const files: Record<string, FileStamp> = {};
  for (const file of held) {
    const stamp = stamps[file] ?? late[file];
    if (stamp !== undefined) files[file] = { ...stamp, deps: imports[file] ?? [] };
  }
  return {
    files,
    globalFiles: [...session.globalFiles(), ...deployed],
    packages: stampPackageFiles(session.repoDir, session.packages(), previous?.packages),
    ...(outside === undefined ? {} : { outside }),
    wants: session.standInWants(),
  };
};

/** A file of the output, without the password of any address in it, whatever made what is written (R247). */
const writeJson = async (path: string, value: unknown): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  const temporary = temporaryFor(path);
  await writeFile(temporary, `${JSON.stringify(writtenWithoutCredentials(value), null, 2)}\n`, 'utf8');
  await rename(temporary, path);
};

/** Long enough that nothing still being written could look this old. */
const ABANDONED_MS = 10 * 60 * 1000;

/**
 * A run cut short leaves half-written files behind; the next one clears them.
 *
 * Only the ones nothing could still be writing. Clearing every temporary in
 * sight used to delete a file another run was about to rename into place, which
 * turned two builds over one repository into one failure.
 */
const clearTemporaries = (outputDir: string): void => {
  let entries: string[];
  try {
    entries = readdirSync(outputDir);
  } catch {
    return;
  }
  const now = Date.now();
  for (const entry of entries) {
    if (!entry.endsWith('.tmp') && !entry.endsWith('.building')) continue;
    const path = join(outputDir, entry);
    try {
      if (now - statSync(path).mtimeMs < ABANDONED_MS) continue;
    } catch {
      continue;
    }
    rmSync(path, { force: true, recursive: true });
  }
};

/** Every service directory under an output directory, configured or not. */
const serviceDirsIn = (outputDir: string): string[] => {
  const root = join(outputDir, SERVICES_DIRECTORY);
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(root, entry.name));
  } catch {
    return [];
  }
};

/** What a build writes into a service's directory, and nothing else. */
const isServiceFile = (name: string): boolean =>
  name === 'graph.json' || name === PULLED_COPY || name === CACHE_FILENAME || name.endsWith('.tmp');

/**
 * Removes the directory of a service the configuration no longer names.
 *
 * Renaming a service, or taking one out, would otherwise leave its graph under
 * `services/` for good, where nothing reads it. Only a directory holding nothing
 * but what a build writes there is removed: anything else in it was put there by
 * somebody, and is theirs.
 */
const pruneServiceDirs = (outputDir: string, services: readonly ServiceConfig[]): void => {
  const named = new Set(services.map((service) => serviceDirectoryName(service.name)));
  for (const dir of serviceDirsIn(outputDir)) {
    const name = dir.slice(dir.lastIndexOf(sep) + 1);
    if (named.has(name)) continue;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    if (!entries.every(isServiceFile)) continue;
    rmSync(dir, { recursive: true, force: true });
  }
};

/** A path as the file system knows it, so a symlink in one spelling is not missed. */
const realPath = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** True when `inner` is `outer` or anywhere beneath it. */
const within = (outer: string, inner: string): boolean => {
  const rest = relative(outer, inner);
  return rest === '' || (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest));
};

/**
 * `.flowatlas` directories an earlier version of `build` left in the repositories.
 *
 * Up to R166 a build wrote each service's graph, and for most services its file
 * hashes, into `<repo>/.flowatlas/`. Nothing reads them any more, and the build
 * says so once rather than deleting them: they are inside somebody's repository,
 * which is the place this change stopped writing to, and removing things there
 * is a bigger step than writing them was.
 *
 * Three cases are not named. A directory that is this build's own output, or
 * holds it, because deleting it would delete the build — a configuration kept at
 * the root of the one repository it reads is the common one. And a directory
 * holding a `project-graph.json`, which is some project's output rather than one
 * service's leftovers: another configuration may build from that repository.
 */
export const leftoverRepoOutputs = (repoDirs: readonly string[], outputDir: string): string[] => {
  const output = realPath(outputDir);
  const found = new Set<string>();
  for (const repoDir of repoDirs) {
    const dir = join(repoDir, DEFAULT_OUTPUT);
    if (!existsSync(dir)) continue;
    const real = realPath(dir);
    if (within(real, output)) continue;
    if (!isFile(join(dir, 'graph.json')) && !isFile(join(dir, CACHE_FILENAME))) continue;
    if (isFile(join(dir, 'project-graph.json'))) continue;
    found.add(dir);
  }
  return [...found].sort();
};

/** The line that says the edit hook's index could not be written, and why (P396). */
export const editIndexLine = (error: string | undefined): string | undefined =>
  error === undefined ? undefined : `the edit hook's index (${EDITS_FILE}) was not written, so the hook says nothing after an edit: ${error}`;

/** The one line that names what an earlier version left behind, when it left anything. */
export const leftoversLine = (leftovers: readonly string[]): string | undefined =>
  leftovers.length === 0
    ? undefined
    : `left in the repositories by an earlier version of build, which wrote each service's graph there;` +
      ` nothing reads ${leftovers.length === 1 ? 'it' : 'them'} now and ${leftovers.length === 1 ? 'it is' : 'they are'} safe to delete: ${leftovers.join(', ')}`;

/**
 * Reads every repository and joins them.
 *
 * The joined graph is the canonical artefact; the database beside it is a
 * projection of the same thing, rebuilt each time so the two cannot drift. What
 * is read is decided first, from file hashes recorded last time: a repository
 * nothing touched is not read at all, and linking runs in full regardless,
 * because linking is cheap and a partial link would be a second way for the
 * graph to be wrong.
 */
/** `--wait`, in seconds, as a number of milliseconds. */
const waitMsOf = (wait: string | number | undefined): number => {
  if (wait === undefined) return 0;
  const seconds = Number(wait);
  if (!Number.isFinite(seconds) || seconds < 0) throw new BuildInputError(`--wait must be a number of seconds, not ${JSON.stringify(wait)}`);
  return Math.round(seconds * 1000);
};

/**
 * Reads every repository and joins them, holding the build lock of the output
 * directory while it does (P230): two builds never write one database at once.
 */
export const buildProject = async (options: BuildOptions = {}): Promise<BuildResult> => {
  const waitMs = waitMsOf(options.wait);
  const loaded = loadBuildConfig(options.config ?? process.cwd());
  const outputDir = options.out === undefined ? loaded.outputDir : resolve(options.out);
  await mkdir(outputDir, { recursive: true });
  const lock = await acquireBuildLock(outputDir, waitMs);
  if (options.queuedBy !== undefined) leaveQueue(outputDir, process.pid);
  try {
    const result = await buildHoldingLock(options);
    return lock.tookOver === undefined ? result : { ...result, tookOverLock: lock.tookOver };
  } finally {
    lock.release();
  }
};

const buildHoldingLock = async (options: BuildOptions): Promise<BuildResult> => {
  const startedAt = Date.now();
  const loaded = loadConfig(options.config ?? process.cwd());

  const known = new Set(loaded.config.services.map((service) => service.name));
  const unknown = (options.service ?? []).filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new BuildInputError(
      `no service named ${unknown.map((name) => JSON.stringify(name)).join(', ')}`,
      `Known services: ${[...known].sort().join(', ')}.`,
    );
  }

  const outputDir = options.out === undefined ? loaded.outputDir : resolve(options.out);
  await mkdir(outputDir, { recursive: true });
  clearTemporaries(outputDir);
  for (const dir of serviceDirsIn(outputDir)) clearTemporaries(dir);
  const serviceDirOf = (service: ServiceConfig): string => serviceOutputDir(outputDir, service.name);

  // What stands in for a missing package is worked out again on every build
  // (P83), from the disk as it is now: a watch is one long process, and the
  // index, the aliases and the workspace members (P206) one build remembered
  // would otherwise answer the next.
  forgetPackageIndexes();
  forgetPackageAliases();
  forgetWorkspaces();
  // A walk up in a directory of no checkout stops at what this build was
  // asked to read (P340): the configuration's directory and every service's.
  boundWalksAt([loaded.rootDir, ...loaded.config.services.map((service) => loaded.repoDir(service))]);
  const standIns = standInsOfBuild(loaded.config, loaded.rootDir);
  const shapeHashes = new Map<string, string>();
  const hashOf = (file: string): string => {
    let hash = shapeHashes.get(file);
    if (hash === undefined) {
      hash = hashShapeFile(file);
      shapeHashes.set(file, hash);
    }
    return hash;
  };
  const standInsOf = (service: ServiceConfig, wants: readonly string[]): StandInsState | undefined =>
    standInsFingerprintOfBuild({ given: standIns, config: loaded.config, service, wants, hashOf });
  // An open repository parses again from what it was opened with, so a full
  // read of it stands in what this build found rather than what the watch did.
  for (const session of options.sessions?.values() ?? []) session.useStandIns(standIns);

  const expected = cacheExpectations(loaded.config);
  const cachePath = cachePathFor(outputDir);
  const noCache = options.cache === false;
  const found = noCache ? null : loadBuildCache(cachePath, expected);
  const cacheProblem = found !== null && 'problem' in found ? found.problem : undefined;
  const cache = found !== null && 'cache' in found ? found.cache : null;

  // A declared service has no source to survey: there are no files to hash, no
  // tsconfig to find and nothing for an incremental plan to decide. It is read
  // in full on every build, which for one document costs nothing.
  // The services the team's graph stands in for (P236): not checked out here, and in the bundle.
  const pulledFor = new Map<string, string>();
  if (options.onPulled === true) {
    for (const service of loaded.config.services) {
      const path = pulledServiceGraphPath(outputDir, service.name);
      if (isDeclared(service) || !existsSync(path)) continue;
      // A directory with nothing of the service in it is no checkout either, unless a change took its files (R236).
      if (!existsSync(loaded.repoDir(service)) || isElsewhere(loaded, service)) pulledFor.set(service.name, path);
    }
    if (pulledFor.size === 0 && !existsSync(join(outputDir, PULLED_DIR))) {
      throw new BuildInputError('--on-pulled, and nothing is pulled', 'Run flowatlas pull first.');
    }
  }
  const readable = loaded.config.services.filter((service) => !isDeclared(service) && !pulledFor.has(service.name));
  const surveyedAt = Date.now();
  const surveys = readable.map((service) => {
    const previous = cache?.repos[service.name];
    const session = options.sessions?.get(service.name);
    const now = standInsOf(service, Object.keys(previous?.standIns?.packages ?? {}));
    return surveyService({
      service,
      repoDir: loaded.repoDir(service),
      graphPath: serviceGraphPath(outputDir, service.name),
      config: loaded.config,
      configDir: loaded.rootDir,
      ...(now === undefined ? {} : { standIns: now }),
      ...(previous === undefined ? {} : { previous }),
      ...(session === undefined ? {} : { session }),
      ...(options.sessions === undefined ? {} : { trustTimestamps: true }),
    });
  });
  const asked = options.service === undefined || options.service.length === 0 ? undefined : options.service;
  const plan = planRebuild(surveys, {
    cache,
    noCache,
    ownReadingsOnly: true,
    ...(asked === undefined ? {} : { services: asked }),
  });
  const hashed = Date.now();

  const limit =
    options.concurrency === undefined
      ? Math.max(cpus().length - 1, 1)
      : Math.max(Number(options.concurrency), 1);

  /**
   * How much heap each reader gets.
   *
   * Worked out once, from how many readers will actually run rather than from
   * `--concurrency`: the pool takes the smaller of the limit and the number of
   * repositories, and dividing a machine by eleven when one repository is being
   * read is how a build that would have finished runs out of memory instead.
   */
  const heapMb = heapForReaders(
    Math.min(limit, Math.max(loaded.config.services.length, 1)),
    options.heap === undefined ? undefined : Math.max(Number(options.heap), 1),
  );

  // Worked out once for every reader this build starts (P82): the package
  // index and every listed shape file, beside the graphs in the output. Only
  // when a repository is read in a process of its own; an open repository was
  // handed them when it was opened.
  const readApart = readable.some(
    (service) =>
      plan[service.name]?.mode !== 'skip' &&
      options.sessions?.get(service.name) === undefined &&
      EXTRACTORS.get(service.type) !== undefined,
  );
  const standInsPath = readApart ? join(outputDir, STAND_INS_FILENAME) : undefined;
  if (standInsPath !== undefined) await writeJson(standInsPath, standIns);

  const extracted = await inPools(loaded.config.services, limit, async (service, signal) => {
    const pulledPath = pulledFor.get(service.name);
    if (pulledPath !== undefined) {
      const graph = parseRepoGraph(readPulledGraph(pulledPath));
      return { service, graph, report: { ...emptyReport(service, EXTRACTORS.get(service.type) ?? null), ...repoCountsOf(graph) }, pulled: true } satisfies Extracted;
    }
    const previous = cache?.repos[service.name];
    const session = options.sessions?.get(service.name);
    const surveyed = surveys.find((entry) => entry.service === service.name);
    return extractOne({
      service,
      repoDir: loaded.repoDir(service),
      serviceDir: serviceDirOf(service),
      configPath: loaded.configPath,
      rootDir: loaded.rootDir,
      ...(options.builtAt === undefined ? {} : { builtAt: options.builtAt }),
      heapMb,
      ...(standInsPath === undefined ? {} : { standIns: standInsPath }),
      plan: plan[service.name] ?? { mode: 'full', reason: 'not planned' },
      ...(options.skipFrontend === undefined ? {} : { skipFrontend: options.skipFrontend }),
      ...(session === undefined ? {} : { session }),
      ...(previous === undefined ? {} : { previous }),
      ...(surveyed === undefined ? {} : { stamps: surveyed.files }),
      signal,
    });
  });
  const extractedAt = Date.now();

  const silent = readNothing(loaded.config, (service) => loaded.repoDir(service), extracted);
  const armsLength = armsLengthOf(loaded.config, (service) => loaded.repoDir(service), extracted);
  const devOnly = devOnlyTransportsOf(
    loaded.config,
    (service) => loaded.repoDir(service),
    extracted.filter((item) => item.report.extractor !== null && !isDeclared(item.service)).map((item) => item.service),
  );
  const rowFor = new Map(silent.map((found) => [found.service, [readNothingRow(found)]]));
  // Rules of the project's patterns nothing matched (P121), said once every
  // service a rule applies to has been read: a project-wide judgement, so it
  // is derived here rather than by any one reader.
  const unmatched = unmatchedPatternRows(
    loaded.config,
    loaded.rootDir,
    extracted.flatMap((item) =>
      item.graph === undefined
        ? []
        : [{ service: item.service.name, repoDir: loaded.repoDir(item.service), nodes: item.graph.nodes, unresolved: item.graph.unresolved }],
    ),
  );
  for (const [service, rows] of unmatched) rowFor.set(service, [...(rowFor.get(service) ?? []), ...rows]);
  const graphs = extracted.flatMap((item) => {
    if (item.graph === undefined) return [];
    const rows = rowFor.get(item.service.name);
    // A copy rather than the graph itself, because the same object is what the
    // cache counts and what was already written to the service's own
    // graph.json, and neither of those should gain a row that this build
    // derived from the project rather than read from the repository.
    if (rows === undefined) return [item.graph];
    return [{ ...item.graph, unresolved: [...item.graph.unresolved, ...rows] }];
  });
  const settings = settingsOfProject(loaded);
  const result = linkGraphs(withPythonListening(graphs, loaded), loaded.config, {
    ...(options.builtAt === undefined ? {} : { builtAt: options.builtAt }),
    settings,
    undated: extracted.filter(({ pulled }) => pulled === true).map(({ service }) => service.name),
    // Where each message type's name is written, in the files each survey listed (P404).
    sources: typeNameSourcesOf(surveys, (name) => {
      const service = loaded.config.services.find((each) => each.name === name);
      return service === undefined ? undefined : loaded.repoDir(service);
    }),
    services: extracted.map((item) => {
      const packages = packagesOf(readServiceManifest(loaded.repoDir(item.service)));
      return packages === undefined ? item.report : { ...item.report, packages };
    }),
  });
  const linkedAt = Date.now();

  const graphPath = join(outputDir, 'project-graph.json');
  const dbPath = join(outputDir, 'graph.db');
  const reportPath = join(outputDir, 'link-report.json');

  /**
   * A build that failed does not leave a graph that reads as successful.
   *
   * A repository that could not be read contributes nothing, so the graph this
   * build holds is the project minus that repository — and written over the last
   * good one it is indistinguishable from a project that really is that small.
   * That is how a crash in one dependency's type declarations came to be reported
   * as `unresolved: total=0 … none`, exit 0: the build failed, overwrote a good
   * graph with an empty one, and `doctor` gave the empty one a clean bill of
   * health (R85).
   *
   * So a failed build leaves what is there alone. It is older than this build and
   * it is true, which is the right way round; the failure is on stderr and in the
   * exit code, where a caller has to deal with it rather than read past it. When
   * there is nothing to keep, the partial answer is written after all — with the
   * failure recorded against the service in the report beside it, which is what
   * `doctor` reads to refuse it.
   */
  const keeping = failed(extracted) && existsSync(graphPath) && existsSync(dbPath);
  if (!keeping) {
    await writeJson(graphPath, result.project);
    await writeJson(reportPath, result.report);
    writeGraphDb(result.project, result.report, dbPath, { flowatlasVersion: VERSION, ...settingNamesOfProject(loaded) });
  }

  // Before the cache, which hashes the graph of every service as it lies there: a reused one cleaned
  // after that would look changed outside the build (R249).
  const written = extracted.flatMap(({ service, graph, pulled }) =>
    graph === undefined || plan[service.name]?.mode === 'skip' ? [] : [pulled === true ? pulledCopyPath(outputDir, service.name) : serviceGraphPath(outputDir, service.name)]);
  const notCleaned = keeping ? [] : cleanLeftovers(outputDir, written);
  // Written even when it was ignored: `--no-cache` means read everything now,
  // not stay slow next time.
  const keptOf = keptBy(cachePath, expected, surveys, plan, asked);
  // A service that was not read again missed what it missed before; one that was is asked by its own rows (R265).
  const missingOf = (service: ServiceConfig, graph: RepoGraph): MissingState | undefined =>
    plan[service.name]?.mode === 'skip'
      ? surveys.find((survey) => survey.service === service.name)?.missing
      : lookUpMissing(loaded.repoDir(service), missingPackagesOf(graph), surveyedAt);
  const next = nextCache(expected, result.project.builtAt, surveys, extracted, standInsOf, keptOf, missingOf);
  // A graph kept from an earlier build is not what this cache says was read, nor under which configuration (R261).
  const earlierGraph = keeping ? { readHash: readHashOfGraph(outputDir, readFreshness(dbPath)?.builtAt, loaded.config) } : undefined;
  saveBuildCache(cachePath, earlierGraph === undefined ? next : { ...next, earlierGraph });
  // What this graph was read from, for an answer to say when the code moved
  // since (P230); about the graph that is there, so not written over a kept one.
  if (!keeping) {
    // A build of named services looked at the others and left them as they were, so it dates none.
    const dated = asked === undefined ? { surveyedAt } : {};
    // Nor does it move where their files are to what is there now: one added since they were read is still unread (R261).
    const before = asked === undefined ? undefined : readFreshness(dbPath)?.services;
    const foundOf = (name: string): Pick<RepoSurvey, 'dirs' | 'select' | 'absent'> | undefined =>
      (keptOf(name)?.entry === undefined ? undefined : before?.[name]) ?? surveys.find((survey) => survey.service === name);
    writeFreshness(outputDir, result.project.builtAt, next, (name) => loaded.repoDir(name), foundOf, await keepPulled(outputDir, loaded.config, extracted), { ...linkInputsOf(loaded, settings), ...dated });
  }
  // The pages that describe or mention a node (P120, P234), read again against the graph just
  // written, so the tools name them without a separate run. Read-only: nothing in a page changes.
  if (!keeping && loaded.config.docs !== undefined) {
    try {
      const { runDocs } = await import('./docs.js');
      runDocs([], { config: loaded.configPath, cwd: loaded.rootDir }, { out: () => {}, err: () => {} });
    } catch {
      // A page that cannot be read is `flowatlas docs`'s to say; a build is not stopped by one.
    }
  }

  // The names a search hook can say something about (P227), from the graph just written.
  let editIndexError: string | undefined;
  if (!keeping) {
    const serviceDirs = Object.fromEntries(loaded.config.services.map((service) => [service.name, loaded.repoDir(service)]));
    writeNames(outputDir, namesOf(result.project, serviceDirs));
    // And the names a prompt card can answer for (P386).
    writeCardNames(outputDir, cardNamesOf(result.project, serviceDirs));
    // And what an edit in each file can break elsewhere, for the edit hook (P387). The hook is a help and the build
    // stands without it, but a failure says itself (P396): on the summary, and in the index doctor reads.
    editIndexError = writeEditIndexOrSay(outputDir, serviceDirs, result.project.builtAt);
  }
  pruneServiceDirs(outputDir, loaded.config.services);
  const leftovers = leftoverRepoOutputs(
    readable.map((service) => loaded.repoDir(service)),
    outputDir,
  );
  const done = Date.now();

  return {
    ...result,
    outputDir,
    graphPath,
    dbPath,
    reportPath,
    cachePath,
    failed: failed(extracted),
    wrote: !keeping,
    readNothing: silent,
    armsLength,
    devOnly,
    unknownSubmodules: unknownSubmodulesOf(loaded),
    handedBack: handedBackOf(extracted),
    leftovers,
    ...(notCleaned.length === 0 ? {} : { notCleaned }),
    ...(editIndexError === undefined ? {} : { editIndexError }),
    plan,
    repoDirs: Object.fromEntries(
      loaded.config.services.map((service) => [service.name, loaded.repoDir(service)]),
    ),
    timing: {
      hash: hashed - startedAt,
      extract: extractedAt - hashed,
      link: linkedAt - extractedAt,
      write: done - linkedAt,
      total: done - startedAt,
      files: filesRead(plan),
    },
    ...(cacheProblem === undefined ? {} : { cacheProblem }),
  };
};

/** Whether any repository could not be read at all. */
const failed = (extracted: readonly Extracted[]): boolean =>
  extracted.some((item) => item.report.skipped === 'extract-failed');

const filesRead = (plan: RebuildPlan): string[] =>
  Object.entries(plan)
    .flatMap(([name, entry]) => (entry.files ?? []).map((file) => `${name}:${file}`))
    .sort();

/**
 * Keeps the graph of each service that was taken from the team's, as this
 * build linked it (R236): a pull puts another in its place, and a comparison
 * with this build has to hold the one that is in it. Says where each came from.
 */
const keepPulled = async (outputDir: string, config: FlowatlasConfig, extracted: readonly Extracted[]): Promise<Record<string, PulledRecord>> => {
  const kept: Record<string, PulledRecord> = {};
  const recordOf = pulledRecordsOf(outputDir, config);
  for (const { service, graph, pulled } of extracted) {
    const record = pulled === true ? recordOf(service.name) : undefined;
    if (record === undefined) continue;
    await writeJson(pulledCopyPath(outputDir, service.name), graph);
    kept[service.name] = record;
  }
  return kept;
};

/** How the graph of a service was read that this build took as it was. */
interface Kept {
  /** What read it, where that is not this build of flowatlas (R242); null where nothing says. */
  readBy?: string | null;
  /** What the configuration it was read under hashes to, where that is another (R261); null where nothing says. */
  readUnder?: string | null;
  /** What it was read from, for one this build was not asked to look at. */
  entry?: RepoCache;
}

/**
 * How each service this build took as it was had been read, by what the cache
 * beside it says of the graph that is there; undefined for one it read. What a
 * service not asked for is now, its settings and packages with it, is not what
 * its graph was read from: written down as that, the next build would pass
 * over what changed (R261).
 */
const keptBy = (cachePath: string, expected: CacheExpectations, surveys: readonly RepoSurvey[], plan: RebuildPlan, asked: readonly string[] | undefined): ((service: string) => Kept | undefined) => {
  const loaded = loadBuildCache(cachePath);
  const before = loaded !== null && 'cache' in loaded ? loaded.cache : undefined;
  return (name) => {
    if (plan[name]?.mode !== 'skip') return undefined;
    const entry = before?.repos[name];
    if (before === undefined || entry === undefined || entry.graphHash !== surveys.find(({ service }) => service === name)?.graphHash) return { readBy: null, readUnder: null };
    const readBy = entry.readBy === undefined ? before.flowatlasVersion : entry.readBy;
    // A cache from before that hash still says whether it is of the same configuration.
    const whole = before.readHash ?? (before.configHash === expected.configHash ? expected.readHash : null);
    const readUnder = entry.readUnder === undefined ? whole : entry.readUnder;
    return {
      ...(readBy === BUILD_STAMP ? {} : { readBy }),
      ...(readUnder === undefined || readUnder === expected.readHash ? {} : { readUnder }),
      ...(asked === undefined || asked.includes(name) ? {} : { entry }),
    };
  };
};

/** What the next build will compare against, one entry per repository read. */
const nextCache = (
  expected: CacheExpectations,
  builtAt: string,
  surveys: readonly RepoSurvey[],
  extracted: readonly Extracted[],
  standInsOf: (service: ServiceConfig, wants: readonly string[]) => StandInsState | undefined,
  keptOf: (service: string) => Kept | undefined,
  missingOf: (service: ServiceConfig, graph: RepoGraph) => MissingState | undefined,
): BuildCache => {
  const cache = emptyCache(expected, builtAt);
  for (const item of extracted) {
    const survey = surveys.find((entry) => entry.service === item.service.name);
    if (item.pulled === true || survey === undefined || survey.extractor === null || item.graph === undefined) continue;
    const { readBy, readUnder, entry } = keptOf(item.service.name) ?? {};
    const carried = entry ?? item.facts;
    const readFrom = entry ?? survey;
    // What stood in, for the names this reading wanted (P83): answered from
    // the index the build handed it, with the shape files as the survey hashed
    // them before anything was read (one hash per file a build). A reading
    // that did not say what it wanted records nothing, and the next build
    // reads it again.
    const wants = item.facts?.wants;
    const standIns = entry !== undefined ? entry.standIns : survey.standIns === undefined || wants === undefined ? undefined : standInsOf(item.service, wants);
    const missing = entry === undefined ? missingOf(item.service, item.graph) : entry.missing;
    cache.repos[item.service.name] = {
      repo: readFrom.repo,
      extractor: readFrom.extractor ?? survey.extractor,
      adapters: readFrom.adapters,
      tsconfigHash: readFrom.tsconfigHash,
      packageJsonHash: readFrom.packageJsonHash,
      ...(readFrom.submodules === undefined ? {} : { submodules: readFrom.submodules }),
      ...(readFrom.dependencies === undefined ? {} : { dependencies: readFrom.dependencies }),
      ...(missing === undefined || Object.keys(missing).length === 0 ? {} : { missing }),
      ...(readFrom.declared === undefined ? {} : { declared: readFrom.declared }),
      globalFiles: carried?.globalFiles ?? survey.globalFiles,
      files: carried?.files ?? survey.files,
      packages: carried?.packages ?? survey.packages,
      ...(carried?.outside === undefined ? {} : { outside: carried.outside }),
      ...(standIns === undefined ? {} : { standIns }),
      graphPath: survey.graphPath,
      graphHash: hashGraphFile(survey.graphPath),
      ...(readBy === undefined ? {} : { readBy }),
      ...(readUnder === undefined ? {} : { readUnder }),
      counts: repoCountsOf(item.graph),
    };
  }
  return cache;
};

/**
 * What the unresolved rows came to, in one line.
 *
 * Every figure is `countsOf`'s (P81), and no two of them are added together.
 * Missed rows and the places they cover differ wherever a reason was folded,
 * and both are worth saying: one is how long the list is, the other is what it
 * covers. Notes say how a join or a reading was made and findings say
 * something about the code; neither is something the reader missed, so each
 * has its own figure and is said even at zero, so the line reads the same on
 * every build. A place where nothing joins is neither - a template binding
 * that assigns to a field has no other end, in this project or any other - so
 * it is said last, in its own clause, and only when there is one.
 */
export const unresolvedLine = (rows: ReadonlyArray<Pick<Unresolved, 'reason' | 'level' | 'sites' | 'meta'>>): string => {
  const { missed, sites, notes, findings, nothing } = countsOf(rows);
  return (
    `missed: ${missed}` +
    (sites === missed ? '' : ` over ${sites} sites`) +
    ` · notes: ${notes} · findings: ${findings}` +
    (nothing === 0 ? '' : ` · ${nothing} site${nothing === 1 ? '' : 's'} with nothing to join`)
  );
};

/** What the build found, in the order someone reading it would want. */
/** The line a build says when it took over a lock a build that is gone left behind (P230). */
export const tookOverLine = (result: Pick<BuildResult, 'tookOverLock'>): string | undefined =>
  result.tookOverLock === undefined
    ? undefined
    : `took over the build lock left by pid ${result.tookOverLock.pid} (since ${result.tookOverLock.startedAt}), which is not running`;

/** The summary's channels line: how many joined, of them how many only by a pattern (P407), and the one-sided. */
export const channelsLine = (channels: Pick<LinkResult['report']['channels'], 'total' | 'linked' | 'byPattern' | 'noConsumers' | 'noProducers'>): string =>
  `channels: ${channels.total} total, ${channels.linked} joined${channels.byPattern === undefined ? '' : ` (${channels.byPattern} by pattern)`}, ` +
  `${channels.noConsumers.length} with no handler, ${channels.noProducers.length} with no publisher`;

export const summariseBuild = (result: BuildResult): string[] => {
  const { report } = result;
  const lines: string[] = [];
  if (result.cacheProblem !== undefined) lines.push(`cache-invalid:${result.cacheProblem}`);
  lines.push(
    `built ${report.totals.nodes} nodes, ${report.totals.edges} edges from ${report.services.length} service(s)`,
  );
  for (const service of report.services) {
    const entry = result.plan[service.name];
    const status =
      service.skipped !== undefined
        ? `skipped (${service.skipped}${service.error === undefined ? '' : `: ${service.error}`})`
        : entry?.mode === 'skip'
          ? `cached (${entry.reason})`
          : `${service.nodes} nodes, ${service.unresolved} unresolved, ${service.durationMs}ms`;
    lines.push(`  ${service.name.padEnd(14)} ${status}`);
  }
  /**
   * Repositories whose imports the checker could not resolve.
   *
   * Reading a repository whose dependencies are not installed succeeds: the
   * files parse, the classes are found, and everything their types were going
   * to say is missing. One fixture lost 37% of its edges that way and the
   * summary still read like a clean build, which is the likeliest mistake
   * anyone makes on a first run and the one this said nothing about.
   */
  const unread = new Map<string, number>();
  for (const row of result.project.unresolved) {
    if (row.reason !== 'type-unresolved') continue;
    const where = row.service ?? '';
    unread.set(where, (unread.get(where) ?? 0) + (row.sites ?? 1));
  }
  /**
   * The one sentence, once (R129).
   *
   * The line below names the repositories and counts their sites, which is the
   * residue R122 made worth naming. What it used to do as well was give advice -
   * "install the dependencies of those repositories" - to every reader, including
   * the one whose dependencies *are* installed and whose types are unresolved
   * because something generates them. The advice now lives in the notice, which
   * is `undefined` unless some repository here has no `node_modules` at all, so a
   * reader is only told to install what has not been installed.
   *
   * A row with no service on it is left out rather than guessed at: there is
   * nowhere on disk to ask about, and the whole point of the notice is that the
   * state was established.
   */
  const partial = partialReadNotice(
    [...unread.keys()]
      .filter((name) => result.repoDirs[name] !== undefined)
      .map((name) => readRepoOf(name, result.repoDirs[name] ?? '', result.report.services.find((service) => service.name === name)?.type)),
    [...unread.values()].reduce((total, sites) => total + sites, 0),
  );
  if (unread.size > 0) {
    const named = [...unread.entries()].map(([name, count]) => `${name} (${count})`).join(', ');
    lines.push(
      `imports the checker could not resolve: ${named}` +
        (partial === undefined ? ' — check their tsconfig paths;' : ';') +
        ' what a missing type was going to say is missing from this graph',
    );
  }

  const { httpOut, ui, channels, routes } = report;
  lines.push(
    `calls out: ${httpOut.total} total, ${httpOut.linked} linked, ${httpOut.byMarker} by annotation, ` +
      `${httpOut.noRoute} no route, ${httpOut.unknownEnv} unknown setting, ${httpOut.ambiguous} ambiguous, ` +
      `${httpOut.external} third party, ${httpOut.dynamic} dynamic`,
  );
  const reasons = Object.entries(ui.byReason)
    .map(([reason, count]) => `${reason} ${count}`)
    .join(', ');
  lines.push(
    `ui calls: ${ui.total} total, ${ui.resolved} joined to a route, ${ui.unresolved} not` +
      (reasons === '' ? '' : ` (${reasons})`),
  );
  lines.push(channelsLine(channels));
  lines.push(
    `routes: ${routes.total} total, ${routes.called} reached, ${routes.uncalled.length} never called` +
      (routes.duplicated.length === 0 ? '' : `, ${routes.duplicated.length} claimed by two handlers`),
  );
  /**
   * Ways in found, against ways in whose body was read.
   *
   * Two numbers, and only the second is coverage. The line above counts
   * addresses: a route is there, it has a verb and a path, and something placed
   * it — which is a fact about the file system and says nothing about whether
   * anything behind the route was read. Where a handler is assembled by a helper
   * the first number is the whole surface and the second is a fraction of it: one
   * repository reported seventeen of seventeen where two of nine reached a body
   * that calls anything, and there was no line anywhere that could have said so
   * (R94). What counts as read is decided once, in `doctor/ways-in.ts`, because
   * `doctor` decides on the same figure.
   */
  const handled = new Set(
    result.project.edges.filter((edge) => edge.type === 'handles').map((edge) => edge.from),
  );
  const ways = waysInTotal(
    waysInByService(
      result.project.nodes.filter((node) => node.type === 'entry'),
      (id) => handled.has(id),
    ),
  );
  if (ways.found > 0) {
    lines.push(
      `ways in: ${ways.found} found, ${ways.read} with a handler that was read, ${ways.found - ways.read} without` +
        ' — only the second number is coverage of what happens after the request arrives',
    );
  }
  /**
   * Services that were read and are not in the graph.
   *
   * Said in the summary with the reason, because the alternative is what this
   * used to print: a line of zeroes among the services, indistinguishable from a
   * repository that really has no routes in it (R106).
   */
  for (const found of result.readNothing) {
    lines.push(
      `${found.service} contributed no node: read by ${found.extractor}` +
        (found.note === undefined ? '' : `, and ${found.note}`),
    );
  }
  /**
   * Frameworks found only through a member a service depends on (R123).
   *
   * One line per service, named with the members that switched each one on,
   * because what an adapter finds there is found in a library's sources rather
   * than the service's own, and that may or may not be what the service is.
   */
  const bySideways = new Map<string, string[]>();
  for (const found of result.armsLength) {
    const via = found.through.length === 0 ? '' : ` (through ${found.through.join(', ')})`;
    bySideways.set(found.service, [...(bySideways.get(found.service) ?? []), `${found.adapter}${via}`]);
  }
  for (const [service, adapters] of bySideways) {
    lines.push(`${service} found at arm's length: ${adapters.join('; ')}`);
  }
  // A transport switched on, or not, by a package declared only for the build (R205).
  for (const found of result.devOnly ?? []) lines.push(devOnlyTransportLine(found));
  // Receivers read by the package a client of it handed them back from, not
  // installed (R206), or by the class their declaration names (R210).
  for (const found of result.handedBack ?? []) lines.push(...handedBackLines(found));
  if (!result.wrote) {
    lines.push(
      `a repository could not be read, so ${result.graphPath} was left as the last build wrote it` +
        ' — nothing in it describes this build',
    );
  }
  lines.push(`types: ${report.types.total} (${report.types.sharedPackage} from shared packages)`);
  /**
   * The ends of this project nobody here can read.
   *
   * Said out loud in the build's own summary, every time, because a declared
   * service is the one part of the graph that was believed rather than checked
   * and the number of them is the size of what a reader is taking on trust.
   */
  const declared = report.services.filter((service) => wasDeclared(service.extractor));
  if (declared.length > 0) {
    lines.push(
      `declared from a document: ${declared.map((service) => `${service.name} (${service.repo})`).join(', ')}` +
        ' — nothing here checked any of it against the service it describes',
    );
  }
  // A part of a service in a submodule nobody checked out (R233): said by name and
  // not only counted, since every other line reads as if the service were whole.
  for (const row of result.project.unresolved) {
    if (row.reason === SUBMODULE_ABSENT_REASON) lines.push(`${row.service ?? row.symbol}: ${row.message}. ${row.hint ?? ''}`.trimEnd());
  }
  for (const { service, path } of result.unknownSubmodules ?? []) {
    lines.push(`${service}: "submodules" in its entry names ${path}, which is no git submodule below it, so nothing is decided by it`);
  }
  for (const row of result.project.unresolved) if (row.reason === BASE_URL_AT_UNMATCHED) lines.push(`${row.service ?? ''}: ${row.message ?? ''}`);
  // Before the count, which stays the line the eye lands on: this is about the
  // disk rather than the graph, and it is said on every build until somebody
  // deletes what it names.
  const leftovers = leftoversLine(result.leftovers);
  if (leftovers !== undefined) lines.push(leftovers);
  const notCleaned = notCleanedLine(result.notCleaned);
  if (notCleaned !== undefined) lines.push(notCleaned);
  const editIndex = editIndexLine(result.editIndexError);
  if (editIndex !== undefined) lines.push(editIndex);
  // Rows and places differ wherever a reason was folded, and both are worth
  // saying: one is how long the list is, the other is what it covers.
  lines.push(unresolvedLine(result.project.unresolved));
  // Beside that count, last, and never per row: it is the one thing a thousand
  // rows already imply, and it is the line the eye lands on when a build ends.
  if (partial !== undefined) lines.push(partial);
  return lines;
};

/**
 * One line saying what was read and what was not.
 *
 * `previous` is the missed count of the last rebuild in this session, so a
 * watch says which edit started leaving things unresolved rather than only how
 * many there are.
 */
export const summariseRebuild = (result: BuildResult, previous?: number): string => {
  const read: string[] = [];
  const cached: string[] = [];
  for (const [name, entry] of Object.entries(result.plan).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (entry.mode === 'skip') cached.push(name);
    else if (entry.mode === 'full') read.push(`${name}: full (${entry.reason})`);
    else read.push(`${name}: ${entry.files?.length ?? 0} files`);
  }
  if (read.length === 0) read.push('nothing changed');
  else if (cached.length > 0) read.push(cached.length === 1 ? `${cached[0]}: cached` : 'others: cached');
  const total = missedOf(result.report.totals);
  const delta = previous === undefined || previous === total ? '' : ` (${signed(total - previous)})`;
  return `rebuilt in ${result.timing.total}ms (${read.join(', ')}) missed: ${total}${delta}`;
};

const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

export const registerBuild = (program: Command): void => {
  program
    .command('build')
    .description('read every repository in the configuration and join them into one graph')
    .argument('[dir]', 'directory to find the configuration in (default: the working directory)')
    .option('--config <path>', 'configuration file (default: found from the working directory)')
    .option('--out <dir>', 'output directory (default: the configured one)')
    .option('--concurrency <n>', 'how many repositories to read at once')
    .option('--service <name>', 'read only this repository, repeatable', collect, [])
    .option('--no-cache', 'ignore the recorded file hashes and read everything')
    .option('--watch', 'keep reading, rebuilding after every change')
    .option('--timing', 'print how long each phase took, as JSON')
    .option('--heap <megabytes>', 'heap limit for each repository read (default: a share of the machine)')
    .option('--skip-frontend', 'leave out the services a frontend extractor reads')
    .option('--json', 'print the report as JSON')
    .option('--wait <seconds>', 'wait this long for a build that is running, then stop (default: stop at once)')
    .option('--background', 'build in a process of its own and return at once; the log is <output>/build.log')
    .option('--on-pulled', "read the repositories checked out here, and take the others from the team's pulled graph")
    .addOption(new Option('--queued-by <pid>', 'set on the build --background starts').hideHelp().argParser(Number))
    .action(async (dir: string | undefined, options: BuildOptions & { watch?: boolean; background?: boolean }) => {
      const settings: BuildOptions = {
        ...options,
        ...(options.config === undefined && dir !== undefined ? { config: dir } : {}),
      };
      const used = configUsedLine(settings.config, process.cwd());
      if (used !== undefined) process.stderr.write(`${used}\n`);
      if (options.background === true) {
        startInBackground(settings);
        return;
      }
      if (options.watch === true) {
        const { watchProject } = await import('../build/watch.js');
        const handle = await watchProject(settings);
        await new Promise<void>((resolve) => process.once('SIGINT', () => resolve()));
        process.stderr.write('\n');
        await handle.close();
        return;
      }
      let result: BuildResult;
      try {
        result = await buildProject(settings);
      } catch (error) {
        // Another build holds the lock: the question could not be asked now (P230).
        if (error instanceof BuildBusyError) {
          process.stderr.write(`${error.message}; wait for it, or run again with --wait <seconds>\n`);
          process.exitCode = EXIT.cannotRun;
          return;
        }
        if (!(error instanceof BuildInputError)) throw error;
        process.stderr.write(`${error.message}\n`);
        if (error.hint !== undefined) process.stderr.write(`${error.hint}\n`);
        process.exitCode = EXIT.failed;
        return;
      }
      const tookOver = tookOverLine(result);
      if (tookOver !== undefined) process.stderr.write(`${tookOver}\n`);
      if (options.json === true) {
        process.stdout.write(`${JSON.stringify(buildJson(result), null, 2)}\n`);
      } else {
        process.stderr.write(`${summariseBuild(result).join('\n')}\n`);
        process.stdout.write(`${result.graphPath}\n`);
      }
      if (options.timing === true) {
        process.stderr.write(`${JSON.stringify(result.timing)}\n`);
      }
      // A repository that could not be read is a check that could not be run,
      // which is the one thing exit 2 means everywhere in this command line.
      if (result.failed) process.exitCode = EXIT.cannotRun;
    });
};

const collect = (value: string, previous: string[]): string[] => [...previous, value];

/** How long a background build waits for one that is running: long enough for any build this tool has been measured on. */
const BACKGROUND_WAIT_SECONDS = 1800;

/**
 * `build --background` (P230): queues one build in a process of its own and
 * returns at once, which is what a git hook needs - a checkout must never wait
 * for a build. The build waits for the lock when one is running, and when one
 * is already waiting this request is that one's too, so ten hooks during one
 * build earn one more pass, not ten (D4). What it says goes to
 * `<output>/build.log`.
 */
/**
 * The arguments the build `--background` starts is given: every choice of
 * what to read and how that the request made, then the wait and the queue.
 */
export const backgroundArgs = (settings: BuildOptions, configPath: string, outputDir: string, queuedBy: number): string[] => [
  'build',
  '--config',
  configPath,
  ...(settings.out === undefined ? [] : ['--out', outputDir]),
  ...(settings.service ?? []).flatMap((name) => ['--service', name]),
  ...(settings.concurrency === undefined ? [] : ['--concurrency', String(settings.concurrency)]),
  ...(settings.heap === undefined ? [] : ['--heap', String(settings.heap)]),
  ...(settings.skipFrontend === true ? ['--skip-frontend'] : []),
  ...(settings.cache === false ? ['--no-cache'] : []),
  ...(settings.onPulled === true ? ['--on-pulled'] : []),
  '--wait',
  String(BACKGROUND_WAIT_SECONDS),
  '--queued-by',
  String(queuedBy),
];

const startInBackground = (settings: BuildOptions): void => {
  const loaded = loadBuildConfig(settings.config ?? process.cwd());
  const outputDir = settings.out === undefined ? loaded.outputDir : resolve(settings.out);
  try {
    mkdirSync(outputDir, { recursive: true });
  } catch (cause) {
    process.stderr.write(`cannot write ${outputDir}: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    process.exitCode = EXIT.cannotRun;
    return;
  }
  if (!queueAgain(outputDir, process.pid)) {
    process.stderr.write('a build is already waiting to run, and it will read this change too\n');
    return;
  }
  const log = rotateBuildLog(outputDir);
  const fd = openSync(log, 'a');
  const args = [binPath(), ...backgroundArgs(settings, loaded.configPath, outputDir, process.pid)];
  // Started by a hook, it is handed the hook's repository in `GIT_DIR` (as
  // `git submodule update` does), and every service would be asked of that one (R233).
  const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', fd, fd], windowsHide: true, env: withoutRepository(process.env) });
  closeSync(fd);
  if (child.pid !== undefined) claimAgain(outputDir, process.pid, child.pid);
  child.unref();
  process.stderr.write(`building in the background (pid ${child.pid ?? '?'}); it says what it found in ${log}\n`);
};

/**
 * What `--json` prints: the link report, and the notes the summary would have
 * said beside it.
 *
 * `notes` is the shape a query's answer already gives what it says beside the
 * rows, and it is left out when there is nothing to say, so the output of a
 * build with nothing to note is the report and only the report — what this
 * printed before there were notes. The report written to `link-report.json` is
 * untouched: a note is about this run and this disk, not about the graph.
 */
export const buildJson = (result: BuildResult): LinkResult['report'] & { notes?: string[] } => {
  const notes = [leftoversLine(result.leftovers), notCleanedLine(result.notCleaned), editIndexLine(result.editIndexError)].filter((note): note is string => note !== undefined);
  return notes.length === 0 ? result.report : { ...result.report, notes };
};
