/**
 * Whether the graph is older than the code it describes (P230).
 *
 * The server reopens a database a build replaced, and `build --watch` keeps
 * one current while it runs; neither says anything when the graph is behind.
 * An assistant edits a method and asks `impact` on it, and the answer is from
 * before the edit; a person checks out another branch and asks `flow`, and the
 * answer describes the one they left. Nothing in either answer looks wrong.
 *
 * So a build writes, beside the database, what it read: each service's
 * checkout (the commit and branch its directory was on, and whether its files
 * differed from that commit) and every file's size, modification time and
 * hash. An answer is checked against the files it cites, not against the
 * commit: a commit changes no file on disk, and the edit before it already
 * did. A file whose time moved and whose size did not is hashed before it is
 * called changed, so a `touch` is not a change.
 *
 * Kept out of the graph on purpose, like the build cache: a commit and a clock
 * inside the hashed graph would move every snapshot on every commit (R82).
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { listRepoSources, SCRIPT_EXTENSIONS, SOURCE_EXTENSIONS, type SourceRootOptions } from './project.js';
import { shellPath } from './shell-path.js';
import { noAddressFor } from './submodules.js';
import { isNoRepositoryDir } from './upward-walk.js';

/** The file beside `graph.db`. */
export const FRESHNESS_FILE = 'freshness.json';

/**
 * 2 since P413: each service also says which directories held the files it
 * read, with their times, and how its files were chosen. A file of version 1
 * still reads, with neither, and so never says a file is unread.
 */
export const FRESHNESS_FORMAT_VERSION = 2;

/** Most files of one answer checked: an answer is bounded, and so is the check. */
export const MAX_CITED_FILES = 200;

/** A file as it was read: size, modification time, content hash. */
const stampSchema = z.tuple([z.number().int().min(0), z.number(), z.string()]);

const checkoutSchema = z.object({
  /** HEAD's commit, or null outside a checkout. */
  commit: z.string().nullable(),
  /** The branch HEAD was on, or null when detached or outside a checkout. */
  branch: z.string().nullable(),
  /** Whether a tracked file under the service's directory differed from HEAD when it was read. */
  dirty: z.boolean(),
});

/**
 * How the build chose a service's files (P413): what it hands
 * `listRepoSources`, written down so the same choice can be made again later
 * without the configuration or the reader that decided it.
 */
const selectionSchema = z.object({
  tsconfig: z.string().optional(),
  deployed: z.array(z.string()).optional(),
  fallback: z.enum(['src', 'repository']).optional(),
  companions: z.array(z.string()).optional(),
  readTestDirectories: z.array(z.string()).optional(),
  /** The services nested inside it, left out of its reading (R205). */
  excluded: z.array(z.string()).optional(),
  /** The submodules below it the build found to be no part of it; absent where it has none (R233). */
  apart: z.array(z.string()).optional(),
  /** Whether each submodule below it was found to start by itself, by path (R233): what a comparison with this build decides by. */
  starts: z.record(z.string(), z.boolean()).optional(),
  /** What a reader of another language lists by (P435). */
  extensions: z.array(z.string()).optional(),
  skipDirectories: z.array(z.string()).optional(),
  testFiles: z.array(z.string()).optional(),
});

/**
 * The flowatlas that read a service, where it is not the one that wrote this file (R242): a build of some services
 * takes the others as they were read before, and a pulled graph is as it came. Null where nothing says which.
 */
const readBySchema = z.string().nullable().optional();

/** What the configuration it was read under hashes to (`hashReading`), where it is not the one this graph was built under (R261), for the same reasons. Null where nothing says. */
const readUnderSchema = z.string().nullable().optional();

const serviceSchema = checkoutSchema.extend({
  /** The service's directory, absolute. */
  dir: z.string(),
  /** Repository-relative POSIX path to how it was read. */
  files: z.record(z.string(), stampSchema),
  /**
   * Every directory holding a file it read, and each above it up to the
   * service's own (`.`), with its modification time as the survey found it
   * (P413). Absent in version 1.
   */
  dirs: z.record(z.string(), z.number()).optional(),
  /** How its files were chosen (P413). Absent in version 1. */
  select: selectionSchema.optional(),
  /** The submodules that are part of it and were not checked out, by path, each with the command that brings it, run in `dir` (R233). */
  absent: z.record(z.string(), z.string()).optional(),
  readBy: readBySchema,
  readUnder: readUnderSchema,
});

export const freshnessSchema = z.object({
  freshnessFormatVersion: z.union([z.literal(1), z.literal(FRESHNESS_FORMAT_VERSION)]),
  builtAt: z.string(),
  services: z.record(z.string(), serviceSchema),
  /**
   * The services taken from the team's pulled graph, not read here (P236, R236):
   * the commit CI read each at, when it built the graph, and when it was pulled.
   * Absent where there is none.
   */
  pulled: z.record(z.string(), z.object({ commit: z.string().nullable(), builtAt: z.string(), pulledAt: z.string(), readBy: readBySchema, readUnder: readUnderSchema })).optional(),
  /** What the link read beside the services' graphs (R236): one hash of the settings files give, and one of each declared document, by service; and when the build began to look at the repositories, where it looked at all of them. */
  inputs: z.object({ settings: z.string(), documents: z.record(z.string(), z.string()), surveyedAt: z.number().optional() }).optional(),
});

export type Checkout = z.infer<typeof checkoutSchema>;
export type FileSelection = z.infer<typeof selectionSchema>;
export type FreshnessService = z.infer<typeof serviceSchema>;
export type Freshness = z.infer<typeof freshnessSchema>;

/** The freshness file beside a database. */
export const freshnessPathFor = (dbPath: string): string => join(dirname(dbPath), FRESHNESS_FILE);

/** The freshness a build wrote beside a database, or undefined when there is none or it cannot be read. */
export const readFreshness = (dbPath: string): Freshness | undefined => {
  try {
    const parsed = freshnessSchema.safeParse(JSON.parse(readFileSync(freshnessPathFor(dbPath), 'utf8')));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

/** The hash the build cache gives a file's text (`hashText` in the command line's cache). */
export const contentHash = (text: string): string => `sha1:${createHash('sha1').update(text).digest('hex')}`;

const hashOfFile = (path: string): string => {
  try {
    return contentHash(readFileSync(path, 'utf8'));
  } catch {
    return contentHash('');
  }
};

/** One file an answer names: the service it is in and its repository-relative path. */
export interface CitedFile {
  service: string;
  file: string;
}

/** `src/orders.ts:12` or `src/orders.ts` → the path. */
const fileOfLoc = (loc: string): string => loc.replace(/:\d+(?::\d+)?$/, '');

/**
 * `orders#src/orders.service.ts:OrdersService.create`,
 * `db_query:orders#src/orders.service.ts:41:23` → the service and the file. An
 * id with no `#`, or nothing that looks like a path after it, names no file.
 */
const fileOfId = (id: string): CitedFile | undefined => {
  const match = /^(?:[a-z_]+:)?([^#:\s]+)#([^:#\s]+\.[A-Za-z0-9]+)(?::|$)/.exec(id);
  return match === null ? undefined : { service: match[1] as string, file: match[2] as string };
};

/**
 * The files an answer cites, at most `limit`: every row that says its service
 * and `loc`, and every id that names a file. Read off the answer as it goes
 * out, so every tool and command is checked the same way without each one
 * remembering to.
 */
export const citedFiles = (answer: unknown, limit = MAX_CITED_FILES): CitedFile[] => {
  const found = new Map<string, CitedFile>();
  const add = (cited: CitedFile | undefined): void => {
    if (cited === undefined || found.size >= limit) return;
    found.set(`${cited.service}\n${cited.file}`, cited);
  };
  const visit = (value: unknown, depth: number): void => {
    if (found.size >= limit || depth > 64) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (typeof record['service'] === 'string' && typeof record['loc'] === 'string') {
      add({ service: record['service'], file: fileOfLoc(record['loc']) });
    }
    if (typeof record['id'] === 'string') add(fileOfId(record['id']));
    for (const [key, item] of Object.entries(record)) if (key !== 'loc') visit(item, depth + 1);
  };
  visit(answer, 0);
  return [...found.values()];
};

/** What `stale` says on an answer: how many of the files it cites changed since the build, the first of them. */
export interface Stale {
  files: number;
  of: number;
  first: string;
  since: string;
}

/**
 * How many of `cited` changed since the build, against the stamps the build
 * wrote; undefined when none did, or when nothing can say (no freshness file,
 * no cited file it knows). A file the build read and that is gone counts as
 * changed. A file the build has no stamp for is not counted: nothing says what
 * it was.
 */
export const staleOf = (freshness: Freshness | undefined, cited: readonly CitedFile[]): Stale | undefined => {
  if (freshness === undefined || cited.length === 0) return undefined;
  let of = 0;
  const changed: string[] = [];
  for (const { service, file } of cited) {
    const known = freshness.services[service];
    const stamp = known?.files[file];
    // A service not checked out here (a pulled graph, P236) is not stale: nothing here says what it is now.
    if (known === undefined || stamp === undefined || !existsSync(known.dir)) continue;
    of += 1;
    const path = isAbsolute(file) ? file : resolve(known.dir, file);
    const [size, mtimeMs, hash] = stamp;
    let now: { size: number; mtimeMs: number } | undefined;
    try {
      const stat = statSync(path);
      now = { size: stat.size, mtimeMs: stat.mtimeMs };
    } catch {
      now = undefined;
    }
    const moved =
      now === undefined || now.size !== size || (now.mtimeMs !== mtimeMs && hashOfFile(path) !== hash);
    if (moved) changed.push(`${service}/${file}`);
  }
  if (changed.length === 0) return undefined;
  return { files: changed.length, of, first: changed.sort()[0] as string, since: freshness.builtAt };
};

/** Where a directory's checkout keeps its refs: its git directory and the common one. */
export interface GitDirs {
  gitDir: string;
  commonDir: string;
}

/** The checkout a directory is in: its `.git` directory, or the one a worktree's `.git` file names. */
export const gitDirsOf = (dir: string): GitDirs | undefined => {
  let at = resolve(dir);
  for (;;) {
    // The home directory and the file system's root are no repository's (P334).
    if (isNoRepositoryDir(at)) return undefined;
    const dot = join(at, '.git');
    if (existsSync(dot)) {
      let gitDir = dot;
      try {
        if (!statSync(dot).isDirectory()) {
          const named = /^gitdir:\s*(.+)\s*$/m.exec(readFileSync(dot, 'utf8'))?.[1];
          if (named === undefined) return undefined;
          gitDir = resolve(at, named.trim());
        }
      } catch {
        return undefined;
      }
      let commonDir = gitDir;
      try {
        commonDir = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim());
      } catch {
        // No `commondir`: the git directory is its own.
      }
      return { gitDir, commonDir };
    }
    const up = dirname(at);
    if (up === at) return undefined;
    at = up;
  }
};

/** A ref's commit, from its loose file or from `packed-refs`. */
const refCommit = (dirs: GitDirs, ref: string): string | null => {
  for (const base of [dirs.gitDir, dirs.commonDir]) {
    try {
      const sha = readFileSync(join(base, ref), 'utf8').trim();
      if (/^[0-9a-f]{40,64}$/.test(sha)) return sha;
    } catch {
      // Not loose here; try the next place.
    }
  }
  try {
    for (const line of readFileSync(join(dirs.commonDir, 'packed-refs'), 'utf8').split('\n')) {
      const [sha, name] = line.trim().split(' ');
      if (name === ref && sha !== undefined && /^[0-9a-f]{40,64}$/.test(sha)) return sha;
    }
  } catch {
    // No packed refs.
  }
  return null;
};

/**
 * The commit and branch a directory's checkout is on, read off its files
 * rather than by starting git: HEAD, the ref it names (loose or packed), a
 * worktree's own HEAD. Null where it is not a checkout or the files do not
 * say. Cheap enough to ask on every poll.
 */
export const headOf = (dir: string): { commit: string | null; branch: string | null } => {
  const dirs = gitDirsOf(dir);
  if (dirs === undefined) return { commit: null, branch: null };
  let head: string;
  try {
    head = readFileSync(join(dirs.gitDir, 'HEAD'), 'utf8').trim();
  } catch {
    return { commit: null, branch: null };
  }
  const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
  if (ref === undefined) return { commit: /^[0-9a-f]{40,64}$/.test(head) ? head : null, branch: null };
  return { commit: refCommit(dirs, ref), branch: ref.replace(/^refs\/heads\//, '') };
};

/** One service whose checkout is not where the build found it. */
export interface CheckoutMoved {
  service: string;
  built: { commit: string | null; branch: string | null };
  now: { commit: string | null; branch: string | null };
}

const short = (side: { commit: string | null; branch: string | null }): string =>
  `${side.branch ?? 'detached'}@${side.commit === null ? 'unknown' : side.commit.slice(0, 7)}`;

/** `web: built on main@4f1c2a9, now feature-x@91be03d`. */
export const checkoutLine = (moved: CheckoutMoved): string => `${moved.service}: built on ${short(moved.built)}, now ${short(moved.now)}`;

/**
 * The services whose checkout moved since the build: another commit or
 * another branch. A service outside a checkout never moved, as far as anything
 * here can say. `head` is asked once per service directory.
 */
export const checkoutsMoved = (
  freshness: Freshness | undefined,
  head: (dir: string) => { commit: string | null; branch: string | null } = headOf,
): CheckoutMoved[] => {
  if (freshness === undefined) return [];
  const asked = new Map<string, { commit: string | null; branch: string | null }>();
  const moved: CheckoutMoved[] = [];
  for (const [service, built] of Object.entries(freshness.services).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (built.commit === null) continue;
    let now = asked.get(built.dir);
    if (now === undefined) {
      now = head(built.dir);
      asked.set(built.dir, now);
    }
    // Not a checkout here, as a pulled graph's other services are (P236): nothing to compare.
    if (now.commit === null && !existsSync(built.dir)) continue;
    if (now.commit !== built.commit || now.branch !== built.branch) {
      moved.push({ service, built: { commit: built.commit, branch: built.branch }, now });
    }
  }
  return moved;
};

/** Most directories one look for unread files lists (P413): those past it are counted, not listed. */
export const MAX_UNREAD_DIRS = 200;

/** A directory's modification time now, or undefined when it is gone or cannot be read. */
const mtimeOf = (path: string): number | undefined => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
};

/**
 * The directories holding `files` (repository-relative, POSIX) and each above
 * them up to `dir` itself (`.`), with their modification times now (P413). A
 * file of a workspace package beside the service (`../shared/src/x.ts`) gives
 * its own directories up to that package's, never the parent they share.
 */
export const dirStamps = (dir: string, files: readonly string[]): Record<string, number> => {
  const wanted = new Set<string>();
  for (const file of files) {
    if (isAbsolute(file)) continue;
    const parts = file.split('/');
    parts.pop();
    for (;;) {
      if (parts.length > 0 && parts.every((part) => part === '..' || part === '.')) break;
      const rel = parts.length === 0 ? '.' : parts.join('/');
      if (wanted.has(rel)) break;
      wanted.add(rel);
      if (parts.length === 0) break;
      parts.pop();
    }
  }
  const dirs: Record<string, number> = {};
  for (const rel of [...wanted].sort()) {
    const mtimeMs = mtimeOf(resolve(dir, rel));
    if (mtimeMs !== undefined) dirs[rel] = mtimeMs;
  }
  return dirs;
};

/** One service holding source files the build would read and did not: added since it ran, or in a submodule that was not here. */
export interface UnreadService {
  service: string;
  /** Repository-relative, sorted; none where only a submodule was missing. */
  files: string[];
  /** The submodules that are part of it and were not checked out when it was built (R233). */
  absent?: string[];
  /** The commands that bring them, as one line; none where nothing says where they come from. */
  bring?: string;
  /** What to do about those no command brings, in the words of the build's own row. */
  unnamed?: string;
  /** Directories past {@link MAX_UNREAD_DIRS} that were not listed. */
  dirsLeft: number;
}

/** What `unread` says on an answer: how many files the graph never read, the first of them, since when. */
export interface Unread {
  files: number;
  first: string;
  since: string;
  /** Present when some directories were not listed ({@link MAX_UNREAD_DIRS}): `files` is then at least that many. */
  dirsLeft?: number;
  /** Submodules that are part of a service and were not checked out when it was built, as `service/path` (R233). */
  absent?: string[];
  /** The commands that bring every one of them, as one line, wherever it is run. */
  bring?: string;
  /** What to do about those no command brings, in the words of the build's own row. */
  unnamed?: string;
}

/** What may be a source file by its name alone; the build's own listing decides. */
const mayBeSource = (name: string, { extensions, companions }: FileSelection): boolean =>
  [...(extensions ?? [...SOURCE_EXTENSIONS, ...SCRIPT_EXTENSIONS]), ...(companions ?? [])].some((extension) => name.endsWith(extension));

/** A walk is never sent into these: an install and the hidden directories are no service's own code. */
const neverListed = (name: string, { skipDirectories }: FileSelection): boolean =>
  name === 'node_modules' || name.startsWith('.') || skipDirectories?.includes(name) === true;

/** The build's listing for one service, kept while the same directories have the same new files. */
const listed = new Map<string, { key: string; files: ReadonlySet<string> }>();

type ListSources = (rootDir: string, readTestDirectories?: readonly string[], roots?: SourceRootOptions) => string[];

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The source files each service holds that the build would read and that it
 * has no stamp for (P413): files added since the build, which no answer cites
 * because the graph never saw them.
 *
 * Asked of directory times, never of a walk (D1): a directory whose time is
 * the one the build recorded gained no entry. Only a directory whose time
 * moved is listed, with any directory under it the build recorded none of
 * whose time is past every one it recorded (made, or given an entry, since),
 * up to {@link MAX_UNREAD_DIRS}. A name there with no stamp that may
 * be a source is then put to the build's own listing (`listRepoSources`, with
 * the selection the build recorded), once while the same names are new, so a
 * README, a test or a declaration file is never unread (D2).
 *
 * And the submodules of each that the build found not checked out (R233),
 * whose files it never saw either: read off what it wrote down.
 *
 * A directory or file the build read and that is gone is P230's: `stale`. A
 * version 1 file, or a service not checked out here, says nothing.
 */
export const unreadByService = (freshness: Freshness | undefined, list: ListSources = listRepoSources): UnreadService[] => {
  if (freshness === undefined) return [];
  const added = addedByService(freshness, list);
  const found: UnreadService[] = [...added];
  for (const [service, known] of Object.entries(freshness.services)) {
    const absent = Object.keys(known.absent ?? {}).sort(byName);
    if (absent.length === 0 || !existsSync(known.dir)) continue;
    const commands = absent.flatMap((path) => known.absent?.[path] || []);
    const unnamed = absent.filter((path) => !known.absent?.[path]).map((path) => `${service}/${path}: ${noAddressFor(path)}`);
    const missing = { absent, ...(commands.length === 0 ? {} : { bring: [`cd ${shellPath(known.dir)}`, ...commands].join(' && ') }), ...(unnamed.length === 0 ? {} : { unnamed: unnamed.join(' ') }) };
    const at = found.findIndex((item) => item.service === service);
    if (at === -1) found.push({ service, files: [], dirsLeft: 0, ...missing });
    else found[at] = { ...(found[at] as UnreadService), ...missing };
  }
  return found.sort((a, b) => byName(a.service, b.service));
};

const addedByService = (freshness: Freshness, list: ListSources): UnreadService[] => {
  const found: UnreadService[] = [];
  for (const [service, known] of Object.entries(freshness.services).sort(([a], [b]) => byName(a, b))) {
    const recorded = known.dirs;
    const select = known.select;
    if (recorded === undefined || select === undefined || !existsSync(known.dir)) continue;
    const moved: Array<[string, number]> = [];
    for (const [rel, mtimeMs] of Object.entries(recorded)) {
      const now = mtimeOf(resolve(known.dir, rel));
      if (now !== undefined && now !== mtimeMs) moved.push([rel, now]);
    }
    if (moved.length === 0) continue;
    // A directory made since the survey has a time past every one it recorded (one clock: the file system's).
    const newest = Math.max(...Object.values(recorded));
    const candidates: string[] = [];
    const queue = moved.map(([rel]) => rel).sort(byName);
    let visited = 0;
    let dirsLeft = 0;
    while (queue.length > 0) {
      const rel = queue.shift() as string;
      if (visited >= MAX_UNREAD_DIRS) {
        dirsLeft += 1;
        continue;
      }
      visited += 1;
      let entries;
      try {
        entries = readdirSync(resolve(known.dir, rel), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries.sort((a, b) => byName(a.name, b.name))) {
        const path = rel === '.' ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) {
          // A directory the build recorded is asked by its own time. One it did not holds nothing it read, and is
          // looked in only when its time is past every time the survey saw: new, or given an entry since.
          if (recorded[path] !== undefined || neverListed(entry.name, select)) continue;
          if ((mtimeOf(resolve(known.dir, path)) ?? 0) > newest) queue.push(path);
          continue;
        }
        if (known.files[path] === undefined && mayBeSource(entry.name, select)) candidates.push(path);
      }
    }
    if (candidates.length === 0) continue;
    const key = JSON.stringify([freshness.builtAt, select, moved, candidates]);
    let chosen = listed.get(known.dir);
    if (chosen === undefined || chosen.key !== key) {
      const { readTestDirectories, starts: _starts, ...roots } = select;
      let all: string[];
      try {
        all = list(known.dir, readTestDirectories, roots);
      } catch {
        all = [];
      }
      chosen = { key, files: new Set(all) };
      listed.set(known.dir, chosen);
    }
    const files = chosen.files;
    const unread = candidates.filter((file) => files.has(file)).sort(byName);
    if (unread.length > 0) found.push({ service, files: unread, dirsLeft });
  }
  return found;
};

/**
 * `unread` over the services asked (every one when `services` is undefined),
 * or undefined when none holds a file the graph never read.
 */
export const unreadIn = (
  freshness: Freshness | undefined,
  found: readonly UnreadService[],
  services?: ReadonlySet<string>,
): Unread | undefined => {
  if (freshness === undefined) return undefined;
  const kept = found.filter((item) => services === undefined || services.has(item.service));
  const files = kept.reduce((sum, item) => sum + item.files.length, 0);
  const absent = kept.flatMap((item) => (item.absent ?? []).map((path) => `${item.service}/${path}`));
  if (files === 0 && absent.length === 0) return undefined;
  const first = kept.flatMap((item) => (item.files[0] === undefined ? [] : [`${item.service}/${item.files[0]}`])).sort(byName)[0] ?? (absent[0] as string);
  const dirsLeft = kept.reduce((sum, item) => sum + item.dirsLeft, 0);
  const bring = kept.flatMap((item) => item.bring ?? []).join(' && ');
  const unnamed = kept.flatMap((item) => item.unnamed ?? []).join(' ');
  return { files, first, since: freshness.builtAt, ...(dirsLeft === 0 ? {} : { dirsLeft }), ...(absent.length === 0 ? {} : { absent, ...(bring === '' ? {} : { bring }), ...(unnamed === '' ? {} : { unnamed }) }) };
};

/** `site: a part of it was not here when the graph was built: layers/base, a git submodule not checked out`. */
export const absentLine = (service: string, paths: readonly string[]): string =>
  `${service}: a part of it was not here when the graph was built: ${paths.join(', ')}, ${paths.length === 1 ? 'a git submodule' : 'git submodules'} not checked out`;

/** How what was not here comes into the graph: the commands, then a build; and in words, for what no command brings. */
export const bringingAll = ({ bring, unnamed }: Pick<Unread, 'bring' | 'unnamed'>): string | undefined => {
  if (unnamed === undefined) return bring === undefined ? undefined : `${bring}, then run flowatlas build`;
  return bring === undefined ? `${unnamed} Then run flowatlas build.` : `${bring}, then run flowatlas build. ${unnamed}`;
};

/** `payments: 2 source files added since the build are not in the graph (src/refund.client.ts and 1 more)`. */
export const unreadLine = (item: UnreadService): string => {
  const count = item.files.length;
  const how = bringingAll(item);
  const missing = item.absent === undefined ? undefined : `${absentLine(item.service, item.absent)}${how === undefined ? '' : `: ${how}`}`;
  if (missing !== undefined) return count === 0 ? missing : `${unreadLine({ service: item.service, files: item.files, dirsLeft: item.dirsLeft })}; ${missing}`;
  const more = count > 1 ? ` and ${count - 1} more` : '';
  const left = item.dirsLeft > 0 ? `; ${item.dirsLeft} directories not looked in` : '';
  return `${item.service}: ${count} source file${count === 1 ? '' : 's'} added since the build ${count === 1 ? 'is' : 'are'} not in the graph (${item.files[0] as string}${more}${left})`;
};
