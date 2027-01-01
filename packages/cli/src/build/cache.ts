import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

/**
 * Bumped like `SCHEMA_VERSION`, and for the same reason: a cache written by an
 * older shape must be ignored rather than half understood.
 *
 * 2 records the state of a repository's dependencies, which the plan now
 * compares. A cache written before this field existed says nothing about whether
 * `node_modules` was there when it was written, and every entry in it would have
 * to be re-read anyway; a version bump says so once, as `cache-invalid:version`,
 * rather than repeating it per repository.
 *
 * 3 moved every service's graph and file hashes out of its repository and under
 * the build's output, `<output>/services/<name>/` (R166). Every `graphPath` an
 * older cache records points at the old place, so the first build after the
 * upgrade reads everything once, says `cache-invalid:version` for why, and is
 * incremental again from the next.
 *
 * 4 records the declaration files out of installed packages that a reading
 * used (P36), so an edited stub re-reads. An older cache does not say which
 * they were, and saying so once beats guessing per repository.
 *
 * 5 records what stood in for a repository's missing packages (P83): the shape
 * files its globs expanded to, and what the package index answered for every
 * name the reading wanted. A version-4 entry recorded only the files a stand-in
 * was read from, so a shape file added under a glob, or a package directory
 * appearing for an import nothing answered, left its graph as it was. It does
 * not say which names were wanted, and re-reading once beats guessing.
 */
export const CACHE_VERSION = 5;

export const CACHE_FILENAME = 'cache.json';

const fileStampSchema = z.strictObject({
  hash: z.string().min(1),
  size: z.number().int().min(0),
  mtimeMs: z.number(),
  /** Repo-relative paths this file imports, so a watch never re-walks imports. */
  deps: z.array(z.string()).default([]),
});

/**
 * What was installed for a repository when it was last read.
 *
 * Its shape lives here, beside the rest of what the cache records, so that
 * nothing has to import the cache in order to describe itself to it. What it
 * means, where it is read from and what a difference in it amounts to are in
 * `dependencies.ts`, which is the one place that judges it.
 */
const dependencyStateSchema = z.strictObject({
  /** Directories of the service's extent holding an install, repository-relative. */
  installed: z.array(z.string()),
  /** Every lockfile governing the service, repository-relative, to its content hash. */
  lockfiles: z.record(z.string(), z.string()),
});

export type DependencyState = z.infer<typeof dependencyStateSchema>;

/**
 * What stood in for a repository's missing packages when it was read (P83):
 * core's `StandInsFingerprint`. Judged in `dependencies.ts`.
 */
const standInsSchema = z.strictObject({
  /** Every shape file listed for the service, relative to the configuration, to its content hash. */
  shapes: z.record(z.string(), z.string()),
  /** Every package name the reading wanted, to what the index answered: a directory, several, or nothing. */
  packages: z.record(
    z.string(),
    z
      .union([
        z.strictObject({ dir: z.string(), manifestHash: z.string() }),
        z.strictObject({ ambiguous: z.array(z.string()) }),
      ])
      .nullable(),
  ),
  /** Every pattern file listed for the service, relative to the configuration, to its content hash (P121). */
  patterns: z.record(z.string(), z.string()).optional(),
});

export type StandInsState = z.infer<typeof standInsSchema>;

/**
 * The packages a reading said are not installed, to what was there for each:
 * null where nothing was (R265). Judged in `missing-packages.ts`.
 */
const missingStateSchema = z.record(z.string(), z.string().nullable());

export type MissingState = z.infer<typeof missingStateSchema>;

const repoCacheSchema = z.strictObject({
  /** Path as written in the configuration, so a moved repository invalidates. */
  repo: z.string(),
  extractor: z.string(),
  adapters: z.array(z.string()),
  tsconfigHash: z.string(),
  packageJsonHash: z.string(),
  /** Which submodules below it were apart and which were not here (R233): neither is a file, and either changes the graph. */
  submodules: z.string().optional(),
  /**
   * Whether its dependencies were there, and which, when it was read.
   *
   * Optional because not every writer of an entry is a build: a lone `extract`
   * leaves one behind for the file hashes in it, and it never surveyed the
   * question. Absent therefore means *not recorded* rather than *nothing
   * installed*, and the plan treats it as a reading it cannot compare against
   * rather than as a reading with no dependencies — which would be a guess, and
   * the wrong one half the time.
   */
  dependencies: dependencyStateSchema.optional(),
  /** What its reading said is not installed (R265); absent where it missed nothing. */
  missing: missingStateSchema.optional(),
  /**
   * Declaration files out of installed packages the reading used, and every
   * other file it used that no listing of the service has, by path relative to
   * the repository, as they were when it was read. Judged in
   * `dependencies.ts`; absent where the writer could not say.
   */
  packages: z.record(z.string(), fileStampSchema).optional(),
  /** The declaration files of the service itself there were then, used or not (R261); absent where there was none. */
  declared: z.array(z.string()).optional(),
  /**
   * What stood in for the packages it has not installed, as it was when it was
   * read (P83). Absent where nothing can stand in for it, or where the writer
   * could not say; the plan reads the second as a reason to read again.
   */
  standIns: standInsSchema.optional(),
  /**
   * What its imports lead to in the repository, outside its own code, that the
   * graph says nothing of (R235, `outsideOf` in core): no row of the graph,
   * which `doctor` and a comparison ask for here. Absent where there is none.
   */
  outside: z.partialRecord(z.enum(['unread', 'named', 'behind', 'built', 'copied', 'missing']), z.array(z.string())).optional(),
  globalFiles: z.array(z.string()),
  files: z.record(z.string(), fileStampSchema),
  graphPath: z.string(),
  graphHash: z.string(),
  /** What read that graph, where it is not what wrote this cache (R242): a build of other services left it as it was. Null where nothing says. */
  readBy: z.string().nullable().optional(),
  /** The `readHash` of the configuration it was read under, where that is not this cache's (R261), for the same reason. Null where nothing says. */
  readUnder: z.string().nullable().optional(),
  counts: z.strictObject({
    nodes: z.number().int().min(0),
    edges: z.number().int().min(0),
    types: z.number().int().min(0),
    unresolved: z.number().int().min(0),
  }),
});

export const buildCacheSchema = z.strictObject({
  cacheVersion: z.number().int(),
  schemaVersion: z.number().int(),
  flowatlasVersion: z.string(),
  extractors: z.record(z.string(), z.string()),
  configHash: z.string(),
  /** Of what in it a reading asks (`hashReading`, R261). */
  readHash: z.string().optional(),
  /**
   * There where the build that wrote this failed and left the graph beside it as an earlier one wrote it (R261), so
   * these entries are not about that graph: the `readHash` it was built under, null where nothing says.
   */
  earlierGraph: z.strictObject({ readHash: z.string().nullable() }).optional(),
  builtAt: z.string(),
  repos: z.record(z.string(), repoCacheSchema),
});

export type FileStamp = z.infer<typeof fileStampSchema>;
export type RepoCache = z.infer<typeof repoCacheSchema>;
export type BuildCache = z.infer<typeof buildCacheSchema>;

/** Why a cache was thrown away, printed as `cache-invalid:<why>`. */
export type CacheProblem = 'version' | 'schema' | 'extractor' | 'config' | 'corrupt';

/** What the installed tool would write today; a cache that disagrees is stale. */
export interface CacheExpectations {
  schemaVersion: number;
  flowatlasVersion: string;
  extractors: Record<string, string>;
  configHash: string;
  readHash?: string;
}

export const hashText = (text: string): string =>
  `sha1:${createHash('sha1').update(text).digest('hex')}`;

/** Content hash of a file, or of emptiness when there is no file to read. */
export const hashFile = (path: string): string => {
  try {
    return hashText(readFileSync(path, 'utf8'));
  } catch {
    return hashText('');
  }
};

export { hashConfig } from '@flowatlas/core';

export const cachePathFor = (outputDir: string): string => join(outputDir, CACHE_FILENAME);

/**
 * Reads the cache, or reports why it cannot be used.
 *
 * The cache is an accelerator and never a source of truth, so every failure
 * ends in the same place: no cache, a note on stderr, and a full build.
 */
export const loadBuildCache = (
  path: string,
  expected?: CacheExpectations,
): { cache: BuildCache } | { problem: CacheProblem } | null => {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === 'ENOENT' ? null : { problem: 'corrupt' };
  }

  const parsed = buildCacheSchema.safeParse(raw);
  if (!parsed.success) return { problem: 'corrupt' };
  if (parsed.data.cacheVersion !== CACHE_VERSION) return { problem: 'version' };
  if (expected === undefined) return { cache: parsed.data };

  const problem = staleAgainst(parsed.data, expected);
  return problem === undefined ? { cache: parsed.data } : { problem };
};

/** The whole-cache invalidation rules, in the order their reasons are reported. */
const staleAgainst = (cache: BuildCache, expected: CacheExpectations): CacheProblem | undefined => {
  if (cache.schemaVersion !== expected.schemaVersion) return 'schema';
  if (cache.flowatlasVersion !== expected.flowatlasVersion) return 'extractor';
  for (const [name, version] of Object.entries(expected.extractors)) {
    if (cache.extractors[name] !== version) return 'extractor';
  }
  if (cache.configHash !== expected.configHash) return 'config';
  return undefined;
};

/**
 * A temporary beside the file, named after who is writing it.
 *
 * Kept ending in `.tmp` so a run cut short still leaves something the next one
 * recognises and clears.
 */
let written = 0;
export const temporaryFor = (path: string): string => `${path}.${process.pid}.${(written += 1)}.tmp`;

/**
 * Written through a temporary file, so a run cut short leaves the old cache.
 *
 * The temporary carries the process that wrote it, because the name used to be
 * shared: two runs over one repository each wrote `cache.json.tmp`, each renamed
 * it, and the second found the first had already taken it. That was one
 * whole-suite run in four.
 *
 * The rename replaces the old file by itself; removing it first only opened a
 * moment where a reader would find nothing there.
 */
export const saveBuildCache = (path: string, cache: BuildCache): void => {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = temporaryFor(path);
  writeFileSync(temporary, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
  renameSync(temporary, path);
};

export const emptyCache = (expected: CacheExpectations, builtAt: string): BuildCache => ({
  cacheVersion: CACHE_VERSION,
  schemaVersion: expected.schemaVersion,
  flowatlasVersion: expected.flowatlasVersion,
  extractors: { ...expected.extractors },
  configHash: expected.configHash,
  ...(expected.readHash === undefined ? {} : { readHash: expected.readHash }),
  builtAt,
  repos: {},
});

export interface DiffOptions {
  /**
   * Skip reading a file whose size and modification time are unchanged.
   *
   * Only honoured under `--watch`, where the previous stamp was taken by this
   * same process seconds ago. A cold build hashes everything, because a
   * checkout changes modification times without changing content and the other
   * way round.
   */
  trustTimestamps?: boolean;
}

/** Size and modification time of a file, without reading it. */
const statOf = (path: string): { size: number; mtimeMs: number } | undefined => {
  try {
    const stat = statSync(path);
    return { size: stat.size, mtimeMs: stat.mtimeMs };
  } catch {
    return undefined;
  }
};

/**
 * Stamps the current files of a repository, reusing hashes where allowed.
 *
 * `deps` are carried over from the previous stamp of a file that did not
 * change, because the imports of an unchanged file are unchanged too.
 */
export const stampFiles = (
  repoDir: string,
  files: readonly string[],
  previous: Record<string, FileStamp> | undefined,
  options: DiffOptions = {},
): Record<string, FileStamp> => {
  const out: Record<string, FileStamp> = {};
  for (const file of [...files].sort()) {
    const path = join(repoDir, file);
    const stat = statOf(path);
    const before = previous?.[file];
    const unchanged =
      options.trustTimestamps === true &&
      before !== undefined &&
      stat !== undefined &&
      before.size === stat.size &&
      before.mtimeMs === stat.mtimeMs;
    out[file] = unchanged
      ? { ...before }
      : {
          hash: hashFile(path),
          size: stat?.size ?? 0,
          mtimeMs: stat?.mtimeMs ?? 0,
          deps: before?.deps ?? [],
        };
  }
  return out;
};

export interface FileDiff {
  added: string[];
  changed: string[];
  removed: string[];
}

/** What changed in one repository since the cache was written. */
export const diffRepoFiles = (
  entry: Pick<RepoCache, 'files'> | undefined,
  current: Record<string, FileStamp>,
): FileDiff => {
  const before = entry?.files ?? {};
  const added: string[] = [];
  const changed: string[] = [];
  for (const [file, stamp] of Object.entries(current)) {
    const was = before[file];
    if (was === undefined) added.push(file);
    else if (was.hash !== stamp.hash) changed.push(file);
  }
  const removed = Object.keys(before).filter((file) => current[file] === undefined);
  return { added: added.sort(), changed: changed.sort(), removed: removed.sort() };
};
