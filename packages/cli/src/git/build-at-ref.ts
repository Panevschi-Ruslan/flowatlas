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
import { basename, dirname, join, relative, sep } from 'node:path';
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
  sourceRootsOf,
  submoduleStartsBelow,
  type FlowatlasConfig,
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
import { cannotRun } from '../exit.js';
import { whileRunning } from '../made-by-run.js';
import { oneLine, shellPath } from '../shell-path.js';
import { VERSION } from '../version.js';
import { GraphCache } from './graph-cache.js';
import { libraryNotCheckedOut, withLibraries, type MissingLibrary, type Walked } from './libraries-at-ref.js';
import { commitAtRef, extentOf, initialiseCommand } from './superproject.js';
import { isGitRepo, pruneWorktrees, real, resolveSha, withWorktree, type Checkout, type NodeModules } from './worktree.js';
import { ownBin } from '../own-path.js';
import { isElsewhere } from '../team/stand-in.js';
import { settingsOfProject } from '../build/settings/index.js';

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
   * Whether each submodule starts by itself, by service and path, as the graph
   * this side is compared with was read (R233): what a build wrote down. A
   * submodule not in it is decided by the working tree.
   */
  starts?: Readonly<Record<string, Readonly<Record<string, boolean>>>>;
}

export interface BuildAtRefResult {
  graph: ProjectGraph;
  report: LinkReport;
  /** Each repository's own graph, so the other side can reuse the ones it shares. */
  repoGraphs: Record<string, RepoGraph>;
  dbPath: string;
  sources: Record<string, DiffSource>;
  warnings: DiffWarning[];
  /** Submodules whose recorded commit could not be read (R233): the other side takes the same graph, never one of its own. */
  uncompared: string[];
  /** Whether each submodule was taken to start by itself, by service and path (R233): the other side takes the same. */
  starts?: Record<string, Record<string, boolean>>;
  /** Detached checkouts left on disk, when `--keep-worktrees` asked for them. */
  worktrees: string[];
  ms: number;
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
  await Promise.all(workers);
  return results;
};

/**
 * The configuration a single reading sees, with every path spelled out.
 *
 * A worktree is somewhere else entirely, so a configuration full of paths
 * relative to the project root would name nothing. Only the repository being
 * read is redirected; the rest keep their real paths so the service names, the
 * shared packages and the adapter settings are the project's own.
 */
const configFor = (
  loaded: LoadedConfig,
  service: ServiceConfig,
  readFrom: string,
): FlowatlasConfig => {
  const own = real(loaded.repoDir(service));
  const repoOf = (entry: ServiceConfig): string => {
    const dir = loaded.repoDir(entry);
    if (entry.name === service.name) return readFrom;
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
    `${JSON.stringify(configFor(options.loaded, service, readFrom), null, 2)}\n`,
    'utf8',
  );
  const out = join(workDir, 'out');
  // A copy of the project's configuration: what it names is still looked for from the project's own folder (R236).
  const project = ['--project-root', options.loaded.rootDir];
  await whileRunning(() => run(process.execPath, [binPath(), 'extract', readFrom, '--config', configPath, '--out', out, ...project,...(Object.keys(options.starts).length === 0 ? [] : ['--submodule-starts', JSON.stringify(options.starts)])], { maxBuffer: 64 * 1024 * 1024 }), { stop: true });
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
 */
const readSide = async (
  loaded: LoadedConfig,
  service: ServiceConfig,
  ref: string | null,
  options: BuildAtRefOptions,
): Promise<OneSide> => {
  const repoDir = loaded.repoDir(service);
  const workDir = join(options.workDir, options.side, service.name);
  const warnings: DiffWarning[] = [];

  // Decided once for both sides (R233), by the working tree, or by the build a comparison is made with: a script
  // added to a library must not take its routes from one side. One the working tree lacks, as the first side found it.
  const starts = { ...options.standIn?.starts?.[service.name], ...submoduleStartsBelow(repoDir), ...options.starts?.[service.name] };
  const decided = { starts, config: hashConfig(loaded.config), ...(service.submodules === undefined ? {} : { submodules: service.submodules }) };

  const fromTree = async (): Promise<OneSide> => ({
    service: service.name,
    graph: await readRepo({ loaded, service, readFrom: repoDir, workDir, starts }),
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

  // Not on disk at all: read, it would be an empty service, and nothing said of what it calls or serves (R236).
  if (!existsSync(repoDir)) {
    if (options.fallback === false) throw new UnreadableAtRef(service.name, ref ?? 'the working tree', 'not-a-git-repo', service.repo);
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
    return hole === undefined ? fromTree() : withoutLibrary(hole);
  }

  if (!(await isGitRepo(repoDir))) {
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
  const at = options.refFor === undefined ? commitAtRef(repoDir, ref, extentOf(loaded)) : null;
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
      hint: 'Pass --service, or use a ref that exists in every repository.',
    });
    return fromTree();
  }

  const cache = options.cacheDir === undefined ? null : new GraphCache(options.cacheDir);
  if (cache !== null && options.cache !== false) {
    const hit = cache.get(sha, service.name, service.repo, decided);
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

  const readAt = async (checkout: Checkout, whole: boolean): Promise<OneSide> => {
    if (checkout.nodeModules === 'missing') {
      warnings.push({
        reason: 'node-modules-missing',
        service: service.name,
        message: `${service.name}: no node_modules to resolve against at ${sha.slice(0, 8)}, so imported shapes may be unread`,
        hint: `Run your package manager's install in ${service.repo}.`,
      });
    } else if (checkout.nodeModules === 'linked') {
      warnings.push({
        reason: 'node-modules-linked',
        service: service.name,
        message: `${service.name}: dependencies at ${sha.slice(0, 8)} were resolved against the working tree's installed packages, not that commit's`,
        hint: 'A dependency whose types changed between the two commits will read as the newer one on both sides.',
      });
    }
    const there = { ...submoduleStartsBelow(checkout.dir), ...starts };
    const graph = await readRepo({ loaded, service, readFrom: checkout.dir, workDir, starts: there });
    // Kept under the commit alone, so only when all that commit records was there to read (R233).
    if (whole) {
      cache?.put({
        sha,
        service: service.name,
        repo: service.repo,
        ref,
        graph,
        nodeModules: checkout.nodeModules,
        ...decided,
        starts: there,
      });
    }
    return {
      service: service.name,
      graph,
      source: { sha, ref, cached: false, nodeModules: checkout.nodeModules },
      warnings,
      starts: there,
      ...(options.keepWorktrees === true ? { worktree: checkout.dir } : {}),
    };
  };

  await pruneWorktrees(repoDir);
  const keep = { keep: options.keepWorktrees === true };
  const read = await withWorktree(
    repoDir,
    sha,
    (checkout) =>
      withLibraries(
        own,
        checkout,
        apart,
        async ({ hole, whole }): Promise<{ side: OneSide } | { hole: MissingLibrary; dir: string }> => (hole === undefined ? { side: await readAt(checkout, whole) } : { hole, dir: checkout.dir }),
        { ...keep, walked },
      ),
    keep,
  );
  if ('side' in read) return read.side;

  return { ...(await withoutLibrary(read.hole)), ...(options.keepWorktrees === true ? { worktree: read.dir } : {}) };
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
  loaded: LoadedConfig,
  ref: string | null,
  options: BuildAtRefOptions,
): Promise<BuildAtRefResult> => {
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
  const sides = await inPools(readable, limit, async (service) => {
    try {
      return await (isDeclared(service) ? declaredSide : readSide)(loaded, service, refOf(service), options);
    } catch (error) {
      if (error instanceof UnreadableAtRef) throw error;
      throw cannotRun(
        `could not read ${service.name} at ${refOf(service) ?? 'the working tree'}`,
        reasonOf(error).split('\n'),
      );
    }
  });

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
  // The files at the top of each repository are read as they stand, for both
  // sides alike: a setting's value completes a join the same way on each, so a
  // comparison shows what the code changed rather than what a checkout lacks.
  const linked = linkGraphs(ordered, loaded.config, {
    ...(options.builtAt === undefined ? {} : { builtAt: options.builtAt }),
    settings: settingsOfProject(loaded),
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
    worktrees: sides.flatMap((side) => (side.worktree === undefined ? [] : [side.worktree])),
    ms: Date.now() - started,
  };
};
