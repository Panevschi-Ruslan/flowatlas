/**
 * The project graph as it was at a commit.
 *
 * The same reading `flowatlas build` does — the same `flowatlas extract` in a
 * process of its own, the same linker — pointed at a detached worktree instead
 * of the working tree, and told to put its output somewhere temporary so
 * nothing is written into anybody's repository.
 */
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, dirname, join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  isAbsent,
  isBelowDir,
  isPutApart,
  isWithinDir,
  listRepoSources,
  parseRepoGraph,
  putApartInstead,
  readFreshness,
  sourceRootsOf,
  submoduleStartsBelow,
  uninitialisedIn,
  type FlowatlasConfig,
  type Freshness,
  type LoadedConfig,
  type ProjectGraph,
  type RepoGraph,
  type ServiceConfig,
} from '@flowatlas/core';
import {
  linkGraphs,
  writeGraphDb,
  type DiffSource,
  type DiffWarning,
  type LinkReport,
} from '@flowatlas/linker';
import { hashConfig } from '../build/cache.js';
import { documentFileOf, isDeclared, readDeclaredService } from '../build/declared.js';
import { deploymentFiles } from '../build/deployment-files.js';
import { EXTRACTORS, sourceRootOptionsOf } from '../build/extractor.js';
import { lookUpMissing, missingPackagesOf } from '../build/missing-packages.js';
import { cannotRun } from '../exit.js';
import { whileRunning } from '../made-by-run.js';
import { oneLine, shellPath } from '../shell-path.js';
import { VERSION } from '../version.js';
import { changedSince, folderAt, ignoredOf, isLeftOut, type ComparedProject, type Place } from './folder-at-ref.js';
import { GraphCache } from './graph-cache.js';
import { libraryNotCheckedOut, type MissingLibrary, type Walked } from './libraries-at-ref.js';
import { readBy } from './read-by.js';
import { commitAtRef, extentOf, initialiseCommand } from './superproject.js';
import { Trees, type Tree } from './trees.js';
import { isGitRepo, real, resolveSha, type NodeModules } from './worktree.js';
import { ownBin } from '../own-path.js';
import { readRepoOf } from '../partial-read.js';
import { isCheckedOut, isElsewhere, wasTakenOut } from '../team/stand-in.js';
import { settingsOfProject } from '../build/settings/index.js';
import { pythonListening, withListening } from '../build/settings/python-serve.js';

const run = promisify(execFile);

/** What to do about a submodule at a path that is not read; the command depends on what is wrong, so none is given. */
export const MOVE_SUBMODULE = 'Move the submodule to a path inside the repository, with no backslash and no symbolic link in it.';

const binPath = (): string => ownBin(import.meta.url);

export interface BuildAtRefOptions {
  /** Repositories to read at this ref. Every other one comes from `inherit`. */
  services?: readonly string[];
  /** Graphs for the repositories this side does not read itself. */
  inherit?: Readonly<Record<string, RepoGraph>>;
  /** How those inherited repositories were read, so both sides say the same. */
  inheritSources?: Readonly<Record<string, DiffSource>>;
  /** Leave the detached worktrees on disk, for somebody debugging a reading. */
  keepWorktrees?: boolean;
  /** Where worktree output, temporary configurations and the database go. */
  workDir: string;
  /** Which side this is, so two of them do not share a directory. */
  side: 'base' | 'head';
  /** False to read every commit again rather than believing the cache. */
  cache?: boolean;
  concurrency?: number;
  /** Fixed timestamp, so two runs over one input produce one document. */
  builtAt?: string;
  /** Where `<output>/cache/<sha>/` lives. Absent means do not cache at all. */
  cacheDir?: string;
  /**
   * A ref per repository, in place of the one `ref` every repository is read
   * at (P117): `null` reads that repository's working tree. `check` reads each
   * service at the ref an environment runs; the cache is the same as `diff`'s,
   * so a tag read once is read once. Each is a ref of the service's own
   * repository, a submodule's too: a pin names what that service runs (R233).
   */
  refFor?: (service: string) => string | null;
  /**
   * False to refuse, rather than read the working tree, a repository whose
   * ref does not resolve or that is not a repository root (P117, I3). `diff`
   * reads it as it stands and says it was assumed unchanged; an answer about
   * a deployment cannot assume anything about what is deployed.
   */
  fallback?: boolean;
  /**
   * The other side of the comparison, already read (R233): what a service the
   * superproject records at a commit this checkout lacks is taken as on this
   * side, so nothing in it is said to have changed. Without it, the first side
   * reads the working tree and names the service in `uncompared`.
   */
  standIn?: Pick<BuildAtRefResult, 'repoGraphs' | 'sources' | 'starts'>;
  /**
   * The ref of the other side (R235): a folder that is not on disk and is there
   * was removed by the change, and one that is in neither was never a service.
   */
  against?: string;
  /**
   * Whether each submodule starts by itself, by service and path, as the graph
   * this side is compared with was read (R233): what a build wrote down. A
   * submodule not in it is decided by the working tree.
   */
  starts?: Readonly<Record<string, Readonly<Record<string, boolean>>>>;
  /**
   * The declarations of local packages the build this side is compared with
   * took types from, by service, from the top of its repository (R235): a build
   * that came since is left out, as it was then.
   */
  builds?: Readonly<Record<string, readonly string[]>>;
}

export interface BuildAtRefResult {
  graph: ProjectGraph;
  report: LinkReport;
  /** Each repository's own graph, so the other side can reuse the ones it shares. */
  repoGraphs: Record<string, RepoGraph>;
  dbPath: string;
  sources: Record<string, DiffSource>;
  /** What each service was read from, on a side that was built from files and not read at a commit (R254). */
  builtFrom?: Freshness['services'];
  warnings: DiffWarning[];
  /** Submodules whose recorded commit could not be read (R233): the other side takes the same graph, never one of its own. */
  uncompared: string[];
  /** Whether each submodule was taken to start by itself, by service and path (R233): the other side takes the same. */
  starts?: Record<string, Record<string, boolean>>;
  /** Detached checkouts left on disk, when `--keep-worktrees` asked for them. */
  worktrees: string[];
  ms: number;
  /** Set where this side was not read by this run and another version of flowatlas built it (R242). */
  otherVersion?: string | null;
}

/** Runs a handful of readings at a time, keeping the pool full. */
const inPools = async <T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(limit, 1), Math.max(items.length, 1)) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await work(item);
    }
  });
  // The others finish what they have begun, and take nothing new: a tree is still being read by them (R235).
  const ended = await Promise.allSettled(workers.map((worker) => worker.catch((error: unknown) => {
    next = items.length;
    throw error;
  })));
  for (const each of ended) if (each.status === 'rejected') throw each.reason;
  return results;
};

/** A repository in a tree of it at a commit (R235): where each of its services is there, and which tree. */
interface InTree {
  top: string;
  dir: string;
  places: ReadonlyMap<string, Place>;
}

/** A path of the checkout as the tree has it, or as it is where it is not in that repository or the tree has nothing there. */
const inTree = (path: string, tree: InTree): string => {
  const own = real(path);
  const there = join(tree.dir, relative(tree.top, own));
  return isWithinDir(own, tree.top) && existsSync(there) ? there : path;
};

/** The folder of the project's configuration, as a reading in `tree` takes it: what it names is of the same commit, the workspace around it too. */
const projectRootIn = (loaded: LoadedConfig, tree: InTree | undefined): string => (tree === undefined ? loaded.rootDir : inTree(loaded.rootDir, tree));

/**
 * The configuration a single reading sees, with every path spelled out.
 *
 * A worktree is somewhere else entirely, so a configuration full of paths
 * relative to the project root would name nothing. Only the repository being
 * read is redirected; the rest keep their real paths so the service names, the
 * shared packages and the adapter settings are the project's own. The other
 * services of a monorepo are where the tree has them (R235): what one of them
 * gives this one is of the same commit.
 */
const configFor = (
  loaded: LoadedConfig,
  service: ServiceConfig,
  readFrom: string,
  tree?: InTree,
): FlowatlasConfig => {
  const own = real(loaded.repoDir(service));
  const repoOf = (entry: ServiceConfig): string => {
    const dir = loaded.repoDir(entry);
    if (entry.name === service.name) return readFrom;
    const place = tree?.places.get(entry.name);
    if (tree !== undefined && place !== undefined) return join(tree.dir, place.kind === 'there' ? place.folder : relative(tree.top, real(dir)));
    // A service kept inside this one is left out of it in the tree being read too (R233).
    const there = isBelowDir(real(dir), own) ? join(readFrom, relative(own, real(dir))) : dir;
    return existsSync(there) ? there : dir;
  };
  return {
    ...loaded.config,
    services: loaded.config.services.map((entry) => {
      if (!isDeclared(entry)) return { ...entry, repo: repoOf(entry) };
      // As a person writes one: with the folder and the older key that loading fills in, the copy would be refused, and
      // every service read with no configuration at all (R236).
      const { repo: _repo, openapi: _openapi, ...declared } = entry;
      return declared as ServiceConfig;
    }),
  };
};

/**
 * Whether a library is part of what a service's walks read, asked of its
 * working tree: one with files here when one of them is among those a build
 * lists. What one with none holds nobody can see, so it is part of the service
 * unless the configuration puts it apart (R233). One at a path that is not read
 * (`refused`) is asked of the service's source folders.
 */
export const walkedLibraries = (loaded: LoadedConfig, service: ServiceConfig): Walked => {
  const repoDir = loaded.repoDir(service);
  let listed: { files: readonly string[]; roots: readonly string[] } | undefined;
  const list = (): { files: readonly string[]; roots: readonly string[] } => {
    const roots = sourceRootOptionsOf(service, repoDir, loaded.config, loaded.rootDir);
    const files = [...listRepoSources(repoDir, service.readTestDirectories, roots), ...deploymentFiles(repoDir, { config: loaded.config, service })];
    return { files, roots: sourceRootsOf(repoDir, roots) };
  };
  return (path, refused = false) => {
    const dir = join(repoDir, path);
    if (!refused && isPutApart(dir)) return false;
    if (!refused && isAbsent(dir)) return true;
    if (refused && existsSync(dir) && !existsSync(join(dir, '.git'))) return false;
    listed ??= list();
    if (existsSync(dir)) return listed.files.some((file) => file.startsWith(`${path}/`));
    return listed.roots.some((root) => isWithinDir(dir, join(repoDir, root)));
  };
};

interface ReadOptions {
  loaded: LoadedConfig;
  service: ServiceConfig;
  readFrom: string;
  workDir: string;
  /** Whether each submodule starts by itself, as both sides take it. */
  starts: Readonly<Record<string, boolean>>;
  /** The tree it is read in, when that holds more than this service (R235). */
  tree?: InTree;
  /** What is on disk and is read as if it were not: a build the other side has not got (R235). */
  without?: readonly string[];
}

/**
 * One repository, read in a process of its own, writing nowhere near itself.
 *
 * `--out` is what makes the second half true: `flowatlas extract` would otherwise
 * put its graph in `<repo>/.flowatlas`, which for a working-tree read means
 * writing into somebody's repository to answer a question about it.
 */
const readRepo = async (options: ReadOptions): Promise<RepoGraph> => {
  const { service, readFrom, workDir } = options;
  mkdirSync(workDir, { recursive: true });
  const configPath = join(workDir, 'flowatlas.config.json');
  writeFileSync(
    configPath,
    `${JSON.stringify(configFor(options.loaded, service, readFrom, options.tree), null, 2)}\n`,
    'utf8',
  );
  const out = join(workDir, 'out');
  // A copy of the project's configuration: what it names is still looked for from the project's own folder (R236).
  const project = ['--project-root', projectRootIn(options.loaded, options.tree), '--compared', JSON.stringify(options.without ?? [])];
  await whileRunning(() => run(process.execPath, [binPath(), 'extract', readFrom, '--config', configPath, '--service', service.name, '--out', out, ...project, ...(Object.keys(options.starts).length === 0 ? [] : ['--submodule-starts', JSON.stringify(options.starts)])], { maxBuffer: 64 * 1024 * 1024 }), { stop: true });
  return parseRepoGraph(JSON.parse(readFileSync(join(out, 'graph.json'), 'utf8')));
};

/**
 * Why a repository could not be read, in words rather than in a command line.
 *
 * The same reasoning as the build's: a child that fails rejects with the
 * command that was run, and what went wrong is on its stderr.
 */
const reasonOf = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  const { stderr } = error as { stderr?: unknown };
  const said = typeof stderr === 'string' ? stderr.trim() : '';
  if (said === '') return message;
  return said.split('\n').filter((line) => line.trim() !== '').slice(-4).join('\n');
};

/**
 * A repository that cannot be read at the ref it was asked for, when the
 * caller said not to fall back to its working tree (`fallback: false`).
 */
export class UnreadableAtRef extends Error {
  readonly hint: string | undefined;

  constructor(
    readonly service: string,
    readonly ref: string,
    readonly reason: 'ref-not-found' | 'not-a-git-repo',
    readonly repo: string,
    /** Said in place of the ref, when it resolves and what it needs is not here (R233). */
    said?: { message: string; hint: string },
  ) {
    super(
      said !== undefined
        ? said.message
        : reason === 'ref-not-found'
        ? `${service}: ref ${ref} not found in ${repo}`
        : `${service}: ${repo} is not a git repository root, so it cannot be read at ${ref}`,
    );
    this.name = 'UnreadableAtRef';
    this.hint = said?.hint;
  }
}

interface OneSide {
  service: string;
  /** Neither is there for a service the project does not have at the ref (R233). */
  graph?: RepoGraph;
  source?: DiffSource;
  warnings: DiffWarning[];
  uncompared?: true;
  starts?: Record<string, boolean>;
  /** Where the detached checkout was left, when `--keep-worktrees` asked. */
  worktree?: string;
}

const tree = (nodeModules: NodeModules = 'present'): DiffSource => ({
  sha: null,
  ref: null,
  cached: false,
  nodeModules,
});

/** How the base side is named in the answer when it is the graph already built. */
export const BUILT_SIDE = 'built graph';

/**
 * The services whose graph is not as old as the code in it (R262): only one
 * read of a working tree is, now or in the last build. The others are of a
 * commit, or were pulled.
 */
const undatedIn = (loaded: LoadedConfig, sources: Readonly<Record<string, DiffSource>>): string[] => {
  const ofRef = Object.entries(sources).filter(([, { ref }]) => ref !== null);
  if (ofRef.length === 0) return [];
  const pulled = readFreshness(join(loaded.outputDir, 'graph.db'))?.pulled ?? {};
  return ofRef.filter(([service, { ref }]) => ref !== BUILT_SIDE || pulled[service] !== undefined).map(([service]) => service);
};

/** Whether a commit has the folder as files of its own, and not as a submodule. */
const wasFolder = ({ top, folder }: { top: string; folder: string }, ref: string | undefined): boolean =>
  ['HEAD', ...(ref === undefined || ref.startsWith('-') ? [] : [ref])].some((each) => folderAt(top, each, folder).kind === 'there');

/** What brings a ref into a repository that has not got it, as one command. */
const fetchCommand = (dir: string, ref: string): string => {
  const at = `git -C ${shellPath(dir)} fetch`;
  // Counted back from another commit: a history cut short ends before it.
  if (/[~^]/.test(ref)) return `${at} --unshallow`;
  return `${at} origin ${shellPath(ref.replace(/^(?:refs\/remotes\/)?origin\//, ''))}`;
};

/**
 * One repository on one side: from the cache, from a worktree, or from the tree.
 *
 * A ref that does not exist in this repository — a release branch cut in one
 * service and not another — is not a failure. The repository is read as it
 * stands and the report says the service was assumed unchanged, which is a
 * claim a reviewer can check rather than a silence they cannot.
 *
 * For a service that is a submodule the ref is the superproject's, and the
 * commit the one it records, unless the whole project is in that submodule
 * (R233, `superproject.ts`). The libraries the service keeps as submodules are
 * put in the tree with it (`libraries-at-ref.ts`); one it reads that cannot be
 * is a service that cannot be compared.
 *
 * For a service that is a folder of a larger repository the ref is that
 * repository's, and the folder is read in a tree every service of it shares
 * (R235, `trees.ts`). Not there at the ref, it is a service that is new or was
 * removed, which is a change and not something that could not be read. An
 * environment pins repositories (`refFor`), so there a folder is still refused.
 */
const readSide = async (
  loaded: ComparedProject,
  service: ServiceConfig,
  ref: string | null,
  options: BuildAtRefOptions,
  trees: Trees,
): Promise<OneSide> => {
  const repoDir = loaded.repoDir(service);
  const workDir = join(options.workDir, options.side, service.name);
  const warnings: DiffWarning[] = [];
  const around = options.refFor === undefined ? trees.around(service) : undefined;
  const part = around !== undefined && around.folder !== '' ? around : undefined;
  const shared = around !== undefined && trees.isMonorepo(around.top) ? around : undefined;

  /** A side the service is not on, said as what the change did to it. */
  const notThere = (message: string): OneSide => {
    warnings.push({ reason: 'service-absent', service: service.name, message: `${service.name}: ${message}`, hint: `Everything in it reads as ${options.side === 'base' ? 'added' : 'removed'}.` });
    return { service: service.name, warnings };
  };
  if (ref === null && loaded.dropped?.has(service.name) === true) return notThere(`the configuration no longer has it, so it is a service that was removed`);
  if (ref === null && part !== undefined && uninitialisedIn(repoDir) === undefined && !isCheckedOut(loaded, service) && wasTakenOut(repoDir, options.against === undefined ? [] : [options.against]) && wasFolder(part, options.against)) {
    return notThere(`${service.repo} is gone from the working tree, so it is a service that was removed`);
  }

  // Decided once for both sides (R233), by the working tree, or by the build a comparison is made with: a script
  // added to a library must not take its routes from one side. One the working tree lacks, as the first side found it.
  const starts = { ...options.standIn?.starts?.[service.name], ...submoduleStartsBelow(repoDir), ...options.starts?.[service.name] };
  const laidOver = ref === null || shared === undefined ? undefined : trees.laidOverHash(shared.top);
  const decided = {
    starts,
    config: `${hashConfig(loaded.config)}${laidOver === undefined ? '' : `+${laidOver}`}`,
    ...(service.submodules === undefined ? {} : { submodules: service.submodules }),
  };

  // A build git ignores is on disk and in no commit, and one the built graph was not read from came since (R235): the
  // source is read in its place, as on the other side, so that what differs is the change and not what was run.
  const builds = options.builds?.[service.name];
  const withoutBuilds = (): string[] => {
    if (part === undefined || (builds === undefined && ref === null && options.against === undefined)) return [];
    const taken = (builds ?? []).map((file) => join(part.top, file));
    return trees.onlyHere(part).filter((path) => !taken.some((file) => isWithinDir(file, path)));
  };
  const fromTree = async (): Promise<OneSide> => ({
    service: service.name,
    graph: await readRepo({ loaded, service, readFrom: repoDir, workDir, starts, without: withoutBuilds() }),
    source: tree(),
    warnings,
    starts,
  });

  /** One graph on both sides, and why: the side already read, or the working tree for the first one (R233). */
  const notCompared = async (message: string, hint: string, reason: 'ref-not-found' | 'not-a-git-repo' = 'ref-not-found'): Promise<OneSide> => {
    warnings.push({ reason, service: service.name, message, hint });
    const graph = options.standIn?.repoGraphs[service.name];
    const read = graph === undefined ? await fromTree() : { service: service.name, graph, source: options.standIn?.sources[service.name] ?? tree(), warnings };
    return { ...read, uncompared: true };
  };
  const fromHere = (dir: string): string => relative(real(loaded.rootDir), dir).split(sep).join('/') || '.';

  // Asked before anything of git, which would answer for the superproject, and on either side: an empty
  // folder read as the service would have everything in it added or removed (R233).
  const initialise = initialiseCommand(repoDir, real(loaded.rootDir));
  if (initialise !== undefined) {
    const message = `${service.name}: ${service.repo} is a git submodule with no checkout`;
    const hint = `Check it out first: ${initialise}`;
    if (options.fallback === false) throw new UnreadableAtRef(service.name, ref ?? 'the working tree', 'not-a-git-repo', service.repo, { message: `${message}, so it cannot be read`, hint });
    return notCompared(`${message}, so it was not compared and is assumed unchanged`, hint, 'not-a-git-repo');
  }

  // Not on disk at all: read, it would be an empty service, and nothing said of what it calls or serves (R236). At a ref
  // it is not the disk that is asked, but the repository around it.
  if (!existsSync(repoDir) && (ref === null || part === undefined)) {
    if (options.fallback === false) throw new UnreadableAtRef(service.name, ref ?? 'the working tree', 'not-a-git-repo', service.repo);
    if (part !== undefined && isLeftOut(part.top, part.folder)) {
      return notCompared(
        `${service.name}: a sparse checkout leaves ${service.repo} out, so it was not compared: a break in it is not seen`,
        `Take it in: git -C ${shellPath(fromHere(part.top))} sparse-checkout add ${shellPath(part.folder)}`,
        'not-a-git-repo',
      );
    }
    return notCompared(
      `${service.name}: ${service.repo} is not on disk and no graph of the team's stands for it, so it was not compared: a break in it is not seen`,
      'Check it out, or take it from the team\'s graph: flowatlas pull, then flowatlas build --on-pulled.',
      'not-a-git-repo',
    );
  }

  // There, and with no file of the service in it: an empty folder read as the service would call and serve nothing, on
  // either side. Where a change took its files, that is what the working tree is, and it is read as it stands (R236).
  if (ref === null && isElsewhere(loaded, service)) {
    if (options.fallback === false) throw new UnreadableAtRef(service.name, 'the working tree', 'not-a-git-repo', service.repo);
    return notCompared(
      `${service.name}: ${service.repo} holds no source of the service and no graph of the team's stands for it, so it was not compared: a break in it is not seen`,
      'Check it out, or take it from the team\'s graph: flowatlas pull, then flowatlas build --on-pulled.',
      'not-a-git-repo',
    );
  }

  const own = real(repoDir);
  // Another service's directory is read as that service, unless this one is inside it (a submodule's own library).
  const apart = loaded.config.services.map((each) => real(loaded.repoDir(each))).filter((dir) => !isWithinDir(own, dir));
  const walked = walkedLibraries(loaded, service);
  const withoutLibrary = async (hole: MissingLibrary): Promise<OneSide> => {
    const refused = hole.why === 'refused';
    const why = hole.why === 'commit-missing' ? 'a commit that is not in this checkout' : 'and it is not checked out';
    const message = refused
      ? `${service.name}: it reads ${oneLine(hole.path)}, and flowatlas does not read a submodule there: ${hole.because}`
      : `${service.name}: it reads ${oneLine(hole.path)}, a submodule${hole.sha === undefined ? '' : ` recorded at ${hole.sha.slice(0, 8)}`} for ${ref ?? 'the working tree'}, ${why}`;
    // The command ends the line, so it can be pasted to its end.
    const instead = hole.why === 'not-checked-out' && hole.beside !== true ? putApartInstead(hole.path) : undefined;
    const bring = `${hole.why === 'commit-missing' ? 'fetch it' : 'check it out'} first: ${hole.fetch?.(fromHere(hole.dir)) ?? ''}`;
    const nowhere = 'The .gitmodules there gives no address to clone it from.';
    const sentence = (said: string): string => `${said.charAt(0).toUpperCase()}${said.slice(1)}`;
    const hint = refused
      ? MOVE_SUBMODULE
      : hole.fetch === undefined
        ? `${nowhere}${instead === undefined ? '' : ` ${sentence(instead)}.`}`
        : sentence(instead === undefined ? bring : `${instead}; otherwise ${bring}`);
    if (options.fallback === false) throw new UnreadableAtRef(service.name, ref ?? 'the working tree', 'ref-not-found', service.repo, { message, hint });
    return notCompared(`${message}, so it was not compared and is assumed unchanged`, hint);
  };

  if (ref === null) {
    const hole = libraryNotCheckedOut(own, apart, walked);
    if (hole !== undefined) return withoutLibrary(hole);
    const gone = part === undefined || builds === undefined ? [] : ignoredOf(part.top, builds).filter((file) => !existsSync(dirname(join(part.top, file))));
    if (part === undefined || gone.length === 0) return fromTree();
    const folders = [...new Set(gone.map((file) => dirname(file)))].sort();
    return notCompared(
      `${service.name}: the built graph has types from a build in ${folders.map(oneLine).join(', ')}, which is gone, so it was not compared and is assumed unchanged`,
      'Build that package again, or run flowatlas build, then ask again.',
      'not-a-git-repo',
    );
  }

  if (part === undefined && !(await isGitRepo(repoDir))) {
    if (options.fallback === false) throw new UnreadableAtRef(service.name, ref, 'not-a-git-repo', service.repo);
    warnings.push({
      reason: 'not-a-git-repo',
      service: service.name,
      message: `${service.name}: ${service.repo} is not a git repository, so it was read as it stands and assumed unchanged`,
      hint: 'Point the service at a repository root, or narrow the run with --service.',
    });
    return fromTree();
  }

  // `refFor` names a ref per repository, and that is the repository's own.
  const at = options.refFor === undefined ? commitAtRef(part?.top ?? repoDir, ref, extentOf(loaded)) : null;
  if (at?.kind === 'absent') {
    warnings.push({
      reason: 'service-absent',
      service: service.name,
      message: `${service.name}: the superproject has no ${oneLine(at.path)} at ${ref}, so the service is on the other side only`,
      hint: 'Everything in it reads as added or removed, as the superproject added or removed it.',
    });
    return { service: service.name, warnings };
  }
  if (at?.kind === 'missing') {
    return notCompared(
      `${service.name}: the superproject records ${oneLine(at.path)} at ${at.sha.slice(0, 8)} for ${ref}, a commit that is not in this checkout, so it was not compared and is assumed unchanged`,
      `Fetch it first: git -C ${shellPath(fromHere(at.repo))} fetch origin ${at.sha}`,
    );
  }
  if (at?.kind === 'not-a-submodule') {
    return notCompared(
      `${service.name}: ${oneLine(at.path)} is not a submodule at ${ref} but files of the superproject, so it was not compared and is assumed unchanged`,
      'Compare with a ref from after it became a submodule.',
    );
  }
  if (at?.kind === 'own-ref') {
    warnings.push({
      reason: 'own-ref-used',
      service: service.name,
      message: `${service.name}: the superproject has no ref ${ref}, so it was read at its own ${ref} (${at.sha.slice(0, 8)})`,
      hint: 'Name a ref of the superproject to read every submodule at the commit it records.',
    });
  }

  const sha = at === null ? await resolveSha(repoDir, ref) : at.kind === 'no-such-ref' ? null : at.sha;
  if (sha === null) {
    if (options.fallback === false) throw new UnreadableAtRef(service.name, ref, 'ref-not-found', service.repo);
    warnings.push({
      reason: 'ref-not-found',
      service: service.name,
      message: `${service.name}: ref ${ref} not found${at?.kind === 'no-such-ref' && at.submodule ? ' in the superproject or the submodule' : ''}, so it was read as it stands and assumed unchanged`,
      // The action's own refs are not fetched by anybody: it says itself why one is not there (R234).
      hint: shared === undefined || ref.startsWith('refs/flowatlas/') ? 'Pass --service, or use a ref that exists in every repository.' : `Fetch it first: ${fetchCommand(fromHere(shared.top), ref)}`,
    });
    return existsSync(repoDir) ? fromTree() : { service: service.name, warnings };
  }

  // Where the service was in the commit: today's folder, or the one it was moved from (R235).
  const place = shared === undefined ? undefined : trees.placesAt(shared.top, sha).get(service.name);
  const folder = place?.kind === 'there' ? place.folder : '';
  if (place?.kind === 'absent') {
    return notThere(
      loaded.dropped?.has(service.name) === true
        ? `the configuration at ${ref} does not have it, so the service is on the other side only`
        : `${service.repo} is not in the repository at ${ref}, so it is a service that ${options.side === 'base' ? 'is new since then' : 'was removed'}`,
    );
  }
  if (place?.kind === 'ignored') {
    return notCompared(
      `${service.name}: git ignores ${service.repo} and has no file of it, so nothing says what it was at ${ref}; it was not compared and is assumed unchanged`,
      `Point the service at a repository root, or keep the folder in git: git -C ${shellPath(fromHere(part?.top ?? repoDir))} add --force -- ${shellPath(part?.folder ?? '.')}`,
      'not-a-git-repo',
    );
  }
  if (place?.kind === 'submodule') {
    return notCompared(
      `${service.name}: ${oneLine(place.path)} was a submodule at ${ref} and is files of the repository now, so it was not compared and is assumed unchanged`,
      'Compare with a ref from after it became files of the repository.',
    );
  }
  if (place?.kind === 'outside') {
    return notCompared(
      `${service.name}: ${oneLine(place.path)} was a link out of the repository at ${ref}, so it was not compared and is assumed unchanged`,
      'Compare with a ref where it is a folder of the repository.',
    );
  }
  if (place?.was !== undefined) {
    warnings.push({
      reason: 'service-moved',
      service: service.name,
      message: `${service.name}: ${service.repo} was ${oneLine(place.was)} at ${ref}, and was read there`,
      hint: 'It is one service that was moved: what is added or removed in it is the change.',
    });
  }

  const cache = options.cacheDir === undefined ? null : new GraphCache(options.cacheDir);
  if (cache !== null && options.cache !== false) {
    const hit = cache.get(sha, service.name, service.repo, decided, folder, (names) => lookUpMissing(repoDir, names));
    if (hit !== null) {
      return {
        service: service.name,
        graph: hit.graph,
        source: { sha, ref, cached: true, nodeModules: hit.meta.nodeModules },
        warnings,
        starts: { ...hit.meta.starts, ...starts },
      };
    }
  }

  const readAt = async (tree: Tree): Promise<OneSide> => {
    const readFrom = join(tree.dir, folder);
    const nodeModules = tree.installs.at(folder);
    if (readRepoOf(service.name, repoDir, service.type).needsNoInstall === true) {
      // Its reader resolves nothing against installed packages, so there is nothing to say of them (P437).
    } else if (nodeModules === 'missing') {
      warnings.push({
        reason: 'node-modules-missing',
        service: service.name,
        message: `${service.name}: no node_modules to resolve against at ${sha.slice(0, 8)}, so imported shapes may be unread`,
        hint: `Run your package manager's install in ${service.repo}.`,
      });
    } else if (nodeModules === 'linked') {
      warnings.push({
        reason: 'node-modules-linked',
        service: service.name,
        message: `${service.name}: dependencies at ${sha.slice(0, 8)} were resolved against the working tree's installed packages, not that commit's`,
        hint: 'A dependency whose types changed between the two commits will read as the newer one on both sides.',
      });
    }
    const there = { ...submoduleStartsBelow(readFrom), ...starts };
    const inside = shared === undefined ? {} : { tree: { top: shared.top, dir: tree.dir, places: trees.placesAt(shared.top, sha) } };
    const readSince = Date.now();
    const graph = await readRepo({ loaded, service, readFrom, workDir, starts: there, ...inside });
    // Kept under the commit alone, so only when all that commit records was there to read (R233).
    if (tree.libraries.whole) {
      cache?.put({
        sha,
        service: service.name,
        repo: service.repo,
        ref,
        graph,
        nodeModules,
        missing: lookUpMissing(repoDir, missingPackagesOf(graph), readSince),
        folder,
        ...decided,
        starts: there,
      });
    }
    return {
      service: service.name,
      graph,
      source: { sha, ref, cached: false, nodeModules },
      warnings,
      starts: there,
      ...(options.keepWorktrees === true ? { worktree: tree.dir } : {}),
    };
  };

  const opened = await trees.open(around?.top ?? own, sha);
  // A library is asked about by its path in the repository, and the service's walks know it by the one from their folder.
  const reads: Walked = (path, refused) => {
    if (folder === '') return walked(path, refused);
    const from = posix.relative(folder, path);
    if (!from.startsWith('../')) return walked(from, refused);
    // Beside the service: only one with files here can be seen to be read; any other is a hole where something names it.
    const dir = join(repoDir, from);
    return refused !== true && existsSync(dir) && !isAbsent(dir) && walked(from);
  };
  const hole = opened.libraries.holeFor(reads, shared === undefined ? undefined : () => readBy(opened.dir, folder, (service.readTestDirectories ?? []).length > 0));
  if (hole === undefined) return readAt(opened);

  const isBeside = folder !== '' && posix.relative(folder, hole.path).startsWith('../');
  const said = isBeside ? { ...hole, beside: true as const } : folder === '' ? hole : { ...hole, path: posix.relative(folder, hole.path) };
  return { ...(await withoutLibrary(said)), ...(options.keepWorktrees === true ? { worktree: opened.dir } : {}) };
};

/** What may be read for a setting's value: any file but code, a page or a picture. An Angular environment file is code that is one. */
const NO_SETTING = /\.(?:[cm]?tsx?|vue|svelte|astro|css|scss|sass|less|html|mdx?|svg|png|jpe?g|gif|ico|webp|woff2?|snap|sql|graphql|gql|prisma|proto)$/i;
const maySet = (file: string): boolean => !NO_SETTING.test(file) || /(?:^|\/)environments\//.test(file);

/** What the files at the top of the repositories say: a setting's value, and where a service is started listening (P439). */
interface SettingsAtRef {
  settings: ReturnType<typeof settingsOfProject>;
  listening: ReturnType<typeof pythonListening>;
}

const settingsIn = (loaded: LoadedConfig): SettingsAtRef => ({ settings: settingsOfProject(loaded), listening: pythonListening(loaded) });

/**
 * The files at the top of each repository, for a setting's value (P77).
 *
 * For a repository of its own they are read as they stand, on both sides
 * alike: a value completes a join the same way on each, so a comparison shows
 * what the code changed rather than what a checkout lacks. The compose file or
 * the chart of a monorepo is part of the change itself (R235): where one of
 * those files differs from the commit, that commit's are read. What such a file
 * says of where a service listens is of the same commit.
 */
const settingsAt = async (loaded: ComparedProject, ref: string | null, options: BuildAtRefOptions, trees: Trees): Promise<SettingsAtRef> => {
  if (ref === null || options.refFor !== undefined || loaded.config.settingFiles.read === false) return settingsIn(loaded);
  const read: InTree[] = [];
  const tops = new Set(loaded.config.services.flatMap((service) => (isDeclared(service) ? [] : (trees.around(service)?.top ?? []))));
  for (const top of tops) {
    if (!trees.isMonorepo(top)) continue;
    const at = commitAtRef(top, ref, extentOf(loaded));
    if ((at.kind !== 'commit' && at.kind !== 'own-ref') || !changedSince(loaded, top, at.sha).some(maySet)) continue;
    read.push({ top, dir: (await trees.open(top, at.sha)).dir, places: trees.placesAt(top, at.sha) });
  }
  if (read.length === 0) return settingsIn(loaded);
  const around = read.find(({ top }) => isWithinDir(real(loaded.rootDir), top));
  return settingsIn({
    ...loaded,
    rootDir: projectRootIn(loaded, around),
    repoDir: (named) => {
      const name = typeof named === 'string' ? named : named.name;
      for (const { dir, places } of read) {
        const place = places.get(name);
        if (place !== undefined) return place.kind === 'there' ? join(dir, place.folder) : join(dir, '.git', 'not-there');
      }
      return loaded.repoDir(named);
    },
  });
};

/** A file as a ref of the repository around it has it, or undefined where the ref has none, or nothing can say. */
export const textAtRef = (path: string, ref: string): string | undefined => {
  try {
    if (ref.startsWith('-')) return undefined;
    return execFileSync('git', ['cat-file', 'blob', `${ref}:./${basename(path)}`], { cwd: dirname(path), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return undefined;
  }
};

/**
 * A service that is read from a document (P232), on one side (R236): left out,
 * a side has none of its routes and nothing can be seen to call them. At a ref
 * the document is the one that ref has; where the ref has none it is taken as
 * it stands, and said not to be compared.
 */
const declaredSide = async (loaded: LoadedConfig, service: ServiceConfig, ref: string | null, options: BuildAtRefOptions): Promise<OneSide> => {
  const file = documentFileOf(service, loaded.rootDir);
  const there = ref === null || options.refFor !== undefined ? undefined : textAtRef(file, ref);
  const warnings: DiffWarning[] =
    ref === null || options.refFor !== undefined || there !== undefined
      ? []
      : // On both sides as it stands, so what calls it is judged; only a change of the document itself is not seen.
        [{ reason: 'service-absent', service: service.name, message: `${service.name}: its document is not in git at ${ref}, so it is as it stands on both sides, and a change of the document is not seen`, hint: 'Compare with a ref that has the document.' }];
  const { graph } = await readDeclaredService({
    service,
    rootDir: loaded.rootDir,
    ...(options.builtAt === undefined ? {} : { builtAt: options.builtAt }),
    ...(there === undefined ? {} : { read: (path: string): string => (path === file ? there : (textAtRef(path, ref as string) ?? readFileSync(path, 'utf8'))) }),
  });
  return { service: service.name, graph, source: tree(), warnings };
};

/**
 * The whole project graph at one ref.
 *
 * `services` names what this side reads for itself; anything else is taken from
 * `inherit`, which is how `--service` compares one repository against itself
 * while every other one stays identical on both sides.
 */
export const buildAtRef = async (
  loaded: ComparedProject,
  ref: string | null,
  options: BuildAtRefOptions,
): Promise<BuildAtRefResult> => {
  // An environment pins repositories, each read by itself.
  const trees = new Trees(loaded, { keep: options.keepWorktrees === true, alone: options.refFor !== undefined });
  try {
    return await builtFrom(trees, loaded, ref, options);
  } finally {
    await trees.close();
  }
};

const builtFrom = async (trees: Trees, loaded: ComparedProject, ref: string | null, options: BuildAtRefOptions): Promise<BuildAtRefResult> => {
  const started = Date.now();
  const wanted =
    options.services === undefined
      ? loaded.config.services
      : loaded.config.services.filter((service) => options.services?.includes(service.name));
  // One read from a document is on every side: asked for, or not handed over by the other one (R236).
  const readable = loaded.config.services.filter((service) =>
    isDeclared(service) ? wanted.includes(service) || options.inherit?.[service.name] === undefined : wanted.includes(service) && EXTRACTORS.has(service.type),
  );

  const limit = options.concurrency ?? Math.max(cpus().length - 1, 1);
  const refOf = (service: ServiceConfig): string | null => (options.refFor === undefined ? ref : options.refFor(service.name));
  const topOf = (service: ServiceConfig): string => trees.around(service)?.top ?? real(loaded.repoDir(service));
  const inTrees = readable.filter((service) => !isDeclared(service) && refOf(service) !== null);
  for (const service of inTrees) trees.expect(topOf(service));
  // The settings of a monorepo are read once its services are, in the same tree.
  const forSettings = ref === null || options.refFor !== undefined ? [] : [...new Set(inTrees.map(topOf))].filter((top) => trees.isMonorepo(top));
  for (const top of forSettings) trees.expect(top);
  const sides = await inPools(readable, limit, async (service) => {
    try {
      return await (isDeclared(service) ? declaredSide(loaded, service, refOf(service), options) : readSide(loaded, service, refOf(service), options, trees));
    } catch (error) {
      if (error instanceof UnreadableAtRef) throw error;
      throw cannotRun(
        `could not read ${service.name} at ${refOf(service) ?? 'the working tree'}`,
        reasonOf(error).split('\n'),
      );
    } finally {
      if (inTrees.includes(service)) await trees.done(topOf(service));
    }
  });
  const { settings, listening } = await settingsAt(loaded, ref, options, trees);
  for (const top of forSettings) await trees.done(top);

  const repoGraphs: Record<string, RepoGraph> = { ...options.inherit };
  const sources: Record<string, DiffSource> = {};
  const warnings: DiffWarning[] = [];
  for (const service of loaded.config.services) {
    const inherited = options.inherit?.[service.name];
    if (inherited !== undefined) {
      repoGraphs[service.name] = inherited;
      sources[service.name] = options.inheritSources?.[service.name] ?? tree();
    }
  }
  for (const side of sides) {
    if (side.graph !== undefined && side.source !== undefined) {
      repoGraphs[side.service] = side.graph;
      sources[side.service] = side.source;
    } else {
      // Not in the project at this ref (R233): the other side's graph, inherited above, is not its either.
      delete repoGraphs[side.service];
      delete sources[side.service];
    }
    warnings.push(...side.warnings);
  }

  const ordered = loaded.config.services.flatMap((service) =>
    repoGraphs[service.name] === undefined ? [] : [repoGraphs[service.name] as RepoGraph],
  );
  // Read by nothing here, as in a build: what it publishes and takes is not known (R254). One that is not in the project at this ref does neither.
  const asked = new Set(sides.map((side) => side.service));
  const unread = loaded.config.services.filter(({ name }) => repoGraphs[name] === undefined && !asked.has(name));
  const linked = linkGraphs(withListening(ordered, listening), loaded.config, {
    ...(options.builtAt === undefined ? {} : { builtAt: options.builtAt }),
    settings,
    services: unread.map(({ name, repo, type }) => ({ name, repo, type, extractor: null, skipped: 'no-extractor', nodes: 0, edges: 0, types: 0, unresolved: 0, durationMs: 0 })),
    undated: undatedIn(loaded, sources),
  });

  const dbPath = join(options.workDir, `${options.side}.db`);
  mkdirSync(dirname(dbPath), { recursive: true });
  writeGraphDb(linked.project, linked.report, dbPath, { flowatlasVersion: VERSION });

  return {
    graph: linked.project,
    report: linked.report,
    repoGraphs,
    dbPath,
    sources,
    warnings,
    starts: Object.fromEntries(sides.map((side) => [side.service, side.starts ?? {}])),
    uncompared: sides.flatMap((side) => (side.uncompared === true ? [side.service] : [])),
    worktrees: [...new Set(sides.flatMap((side) => (side.worktree === undefined ? [] : [side.worktree])))],
    ms: Date.now() - started,
  };
};
