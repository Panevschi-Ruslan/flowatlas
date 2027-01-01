import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isBelowDir, isWithinDir } from './ids.js';
import { shellPath } from './shell-path.js';
import { certainlyStarts } from './starts.js';
import { checkoutTopOf, isNoRepositoryDir } from './upward-walk.js';

/**
 * The repositories a superproject keeps inside itself (R233).
 *
 * A checkout with a `.gitmodules` file is one repository and a folder of
 * repositories at once: each path the file names is a checkout of its own,
 * with its own manifest and history. Some are applications beside the one at
 * the root; others are parts of it - a library, a layer of its framework, its deployment.
 * Which directories are submodules is asked here, of the file itself, and three
 * things follow: `init` proposes the applications ({@link submodulesOf}), no
 * walk of a service's code enters one ({@link isApartSubmodule},
 * {@link submodulesApartBelow}, {@link ownEntriesOf}), and one whose files are
 * not here is said ({@link absentSubmodulesBelow}).
 * Any other submodule is walked as the plain folder it is laid out as, so what
 * a service keeps in one - code nothing imports, a route found by its file's
 * name, a deployment, a schema - is not lost for how git stores it.
 *
 * A walk stops at an application; an import does not. A service that imports
 * from one still resolves the import, as it resolves one into an installed
 * package, and the file it lands in is read as code the service reaches.
 */

/** The file at a superproject's top that names its submodules. */
export const GITMODULES = '.gitmodules';

/** One value of git's configuration text, read to the end of its line: quotes, escapes, comments and continued lines. */
const valueFrom = (text: string, start: number): { value: string | undefined; end: number } => {
  let value = '';
  // How much of the value stays: blanks outside quotes at its end do not.
  let kept = 0;
  let quoted = false;
  let at = start;
  for (; at < text.length && text[at] !== '\n'; at += 1) {
    const char = text[at] as string;
    if (char === '\\') {
      const next = text[at + 1];
      at += 1;
      if (next === undefined) return { value: undefined, end: at };
      // A backslash at the end of a line continues the value on the next.
      if (next === '\n') continue;
      const escaped = ({ n: '\n', t: '\t', b: '\b', '"': '"', '\\': '\\' } as Record<string, string>)[next];
      if (escaped === undefined) return { value: undefined, end: text.indexOf('\n', at) === -1 ? text.length : text.indexOf('\n', at) };
      value += escaped;
      kept = value.length;
    } else if (char === '"') {
      quoted = !quoted;
      kept = value.length;
    } else if (!quoted && (char === '#' || char === ';')) {
      const line = text.indexOf('\n', at);
      at = line === -1 ? text.length : line;
      break;
    } else {
      value += char;
      if (quoted || !/\s/.test(char)) kept = value.length;
    }
  }
  // A quote never closed is no value git reads.
  return { value: quoted ? undefined : value.slice(0, kept), end: at };
};

/** `[submodule "services/orders"]`, or any other section's header. */
const SECTION = /^\[\s*([\w.-]+)(?:\s+"((?:[^"\\\n]|\\.)*)")?\s*\]/;

/** A key and the start of its value. */
const KEY = /^([A-Za-z][\w-]*)[ \t]*=[ \t]*/;

/**
 * A submodule's path as the file may write it, POSIX and relative to the
 * superproject; nothing for one that leaves the directory, names the directory
 * itself, or enters git's own. Nothing either for one with a backslash: git
 * writes `/` on every system, so it is part of a name where names can hold one
 * and a way to climb out on Windows, and read as either it is wrong on the other.
 */
const safePath = (written: string): string | undefined => {
  if (/^(?:\/|[A-Za-z]:)|[\\\0]/.test(written)) return undefined;
  const segments = written.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.length === 0 || segments.some((segment) => segment === '..' || segment.toLowerCase() === '.git')) return undefined;
  return segments.join('/');
};

/**
 * The paths of submodules a `.gitmodules` file writes, as it writes them.
 *
 * Read as the configuration text git reads, by hand and without starting git:
 * one key of one kind of section is all that is wanted. What does not parse is
 * passed over a line at a time, so one bad entry costs that entry.
 */
const writtenPaths = (source: string): string[] => {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // By section, because a key written twice is the last one written.
  const paths = new Map<string, string | undefined>();
  let section: string | undefined;
  let at = 0;
  while (at < text.length) {
    if (/\s/.test(text[at] as string)) {
      at += 1;
      continue;
    }
    const line = text.indexOf('\n', at) === -1 ? text.length : text.indexOf('\n', at);
    const rest = text.slice(at, line);
    const header = SECTION.exec(rest);
    if (header !== null) {
      section = header[1]?.toLowerCase() === 'submodule' && header[2] !== undefined ? header[2] : undefined;
      at += header[0].length;
      continue;
    }
    const key = KEY.exec(rest);
    if (key === null) {
      // A header that does not parse ends the section before it.
      if (rest.startsWith('[')) section = undefined;
      at = line;
      continue;
    }
    const { value, end } = valueFrom(text, at + key[0].length);
    if (section !== undefined && key[1]?.toLowerCase() === 'path') paths.set(section, value);
    at = end;
  }
  return [...paths.values()].filter((path): path is string => path !== undefined);
};

/**
 * The submodule paths a `.gitmodules` file names, sorted, each once. A path that
 * would leave the superproject is no submodule git would make, and is dropped.
 */
export const parseGitmodules = (source: string): string[] =>
  [...new Set(writtenPaths(source).map(safePath).filter((path): path is string => path !== undefined))].sort();

const gitmodulesAt = (dir: string): string => {
  try {
    return readFileSync(join(dir, GITMODULES), 'utf8');
  } catch {
    return '';
  }
};

/** The submodule paths the `.gitmodules` at the top of a directory names; none where there is no such file. */
const pathsNamedAt = (dir: string): string[] => parseGitmodules(gitmodulesAt(dir));

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    // Not there: a submodule never checked out, which nothing will read.
    return false;
  }
};

/**
 * Whether a link stands at the path or on the way to it. Git keeps no submodule
 * through one, wherever it leads: out, to another, or back to the superproject.
 */
const throughLink = (dir: string, path: string): boolean => {
  const segments = path.split('/');
  return segments.some((_, at) => isLink(join(dir, ...segments.slice(0, at + 1))));
};

/**
 * The path a `.gitmodules` in `dir` writes, POSIX and relative to it, when it
 * is one git could keep a submodule at: inside the directory, not git's own,
 * and through no link. For a caller about to open or make what is there.
 */
export const submodulePath = (dir: string, written: string): string | undefined => {
  const path = safePath(written);
  return path === undefined || throughLink(dir, path) ? undefined : path;
};

/** Why `submodulePath` takes a path for none, to be said of it; undefined for one it takes. */
export const submoduleRefusal = (dir: string, written: string): string | undefined => {
  if (submodulePath(dir, written) !== undefined) return undefined;
  if (written.includes('\\')) return 'its path holds a backslash';
  if (safePath(written) !== undefined) return 'its path goes through a symbolic link';
  const segments = written.split('/').map((segment) => segment.toLowerCase());
  return segments.includes('.git') ? 'its path is inside .git' : 'its path is not one inside the repository';
};

/**
 * A directory as the file system knows it, so that one reached by two spellings
 * is known for one; one that is not there by the nearest directory that is.
 */
const realDir = (dir: string): string => {
  try {
    return realpathSync.native(dir);
  } catch {
    const above = dirname(dir);
    return above === dir ? dir : join(realDir(above), basename(dir));
  }
};

const isEmpty = (dir: string): boolean => {
  try {
    return readdirSync(dir).length === 0;
  } catch {
    return true;
  }
};

/** A repository a superproject keeps at a path of its own. */
export interface Submodule {
  /** Its path below the directory asked about, POSIX. */
  readonly path: string;
  /** Absolute path of it. */
  readonly dir: string;
  /** The superproject naming it: the directory asked about, or the submodule it is nested in. */
  readonly superproject: string;
  /** Whether its files are there. One never initialised is an empty directory, or none. */
  readonly checkedOut: boolean;
}

/** How many superprojects deep a nested submodule is looked for. */
const MOST_NESTED = 8;

/**
 * Every submodule of the superproject at `dir`, at any depth, by path: the ones
 * its `.gitmodules` names, and the ones a checked-out submodule names in turn.
 */
export const submodulesOf = (dir: string): Submodule[] => {
  const top = resolve(dir);
  const found: Submodule[] = [];
  const seen = new Set([realDir(top)]);
  const visit = (superproject: string, depth: number): void => {
    for (const path of pathsNamedAt(superproject)) {
      const own = join(superproject, ...path.split('/'));
      if (throughLink(superproject, path) || seen.has(realDir(own))) continue;
      seen.add(realDir(own));
      const checkedOut = !isEmpty(own);
      found.push({ path: relative(top, own).split(sep).join('/'), dir: own, superproject, checkedOut });
      if (checkedOut && depth < MOST_NESTED) visit(own, depth + 1);
    }
  };
  visit(top, 1);
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
};

/** An entry of a `.gitmodules` that is read as no submodule, for a caller that must not pass it over in silence. */
export interface RefusedSubmodule {
  /** Its path as the file writes it. */
  readonly path: string;
  /** Absolute path of the repository whose file it is. */
  readonly superproject: string;
  readonly why: string;
}

/** What `submodulesOf` leaves out because of its path, at any depth it reads. */
export const refusedSubmodulesOf = (dir: string): RefusedSubmodule[] =>
  [resolve(dir), ...submodulesOf(dir).filter(({ checkedOut }) => checkedOut).map((submodule) => submodule.dir)].flatMap((superproject) =>
    [...new Set(writtenPaths(gitmodulesAt(superproject)))].sort().flatMap((path) => {
      const why = submoduleRefusal(superproject, path);
      return why === undefined ? [] : [{ path, superproject, why }];
    }),
  );

/**
 * Whether a path the file names is a checkout: it holds `.git`. A stale entry
 * whose directory was since committed as ordinary files is the superproject's
 * own code, and is walked as it always was.
 */
const isCheckout = (dir: string): boolean => existsSync(join(dir, '.git'));

/**
 * The superproject a checkout is a submodule of: the one around it, when that
 * one's `.gitmodules` names it. Nothing for a clone kept inside another
 * checkout that does not name it, a worktree, or a repository of its own.
 */
export const superprojectOf = (checkout: string): string | undefined => {
  const own = resolve(checkout);
  const around = checkoutTopOf(dirname(own));
  if (around === undefined || !isBelowDir(own, around)) return undefined;
  return pathsNamedAt(around).includes(relative(around, own).split(sep).join('/')) ? around : undefined;
};

/**
 * The superproject of a submodule that is not checked out, when that is what a
 * directory is: empty, and named by the `.gitmodules` around it. Git asked in
 * one answers for the superproject, so whoever asks must know first.
 */
export const uninitialisedIn = (dir: string): string | undefined => (existsSync(dir) && isEmpty(dir) ? superprojectOf(dir) : undefined);

/** Whether a directory is a submodule's checkout. One look at the disk for a directory that is no checkout at all. */
export const isSubmoduleDir = (dir: string): boolean => isCheckout(dir) && superprojectOf(dir) !== undefined;

/** What a person says of a submodule below a service (`services[].submodules`): it is read as part of the service, or it is apart. */
export type SubmoduleRole = 'part' | 'apart';

/** The directories of the services each loaded configuration names, by the configuration. */
const servicesByConfig = new Map<string, readonly string[]>();

/** What each loaded configuration says of submodules, by the submodule's directory. */
const rolesByConfig = new Map<string, ReadonlyMap<string, SubmoduleRole>>();

/**
 * Remembers where a configuration's services are, for {@link isApartSubmodule}.
 * Said by whatever loads one, as the bound of every walk is (`boundWalksAt`):
 * a reader is handed one directory, and which of the submodules in it are
 * services is not on the disk to be found. Nor is what the person decided of
 * one, given as `roles` by directory. Loaded again, it replaces itself.
 */
export const rememberServices = (configPath: string, dirs: readonly string[], roles: ReadonlyArray<readonly [dir: string, role: SubmoduleRole]> = []): void => {
  servicesByConfig.set(resolve(configPath), dirs.map(realDir));
  rolesByConfig.set(resolve(configPath), new Map(roles.map(([dir, role]) => [realDir(dir), role])));
  forgetSubmodules();
};

/** The key of the directories {@link withServices} was given, which no configuration's path is. */
const PROPOSED = '(proposed)';

/** Runs `ask` with these directories taken for services as well: what `init` is about to propose. */
export const withServices = <T>(dirs: readonly string[], ask: () => T): T => {
  const before = servicesByConfig.get(PROPOSED);
  servicesByConfig.set(PROPOSED, dirs.map(realDir));
  try {
    return ask();
  } finally {
    if (before === undefined) servicesByConfig.delete(PROPOSED);
    else servicesByConfig.set(PROPOSED, before);
  }
};

const isServiceDir = (dir: string): boolean => {
  const own = realDir(dir);
  return [...servicesByConfig.values()].some((dirs) => dirs.includes(own));
};

const holdsService = (dir: string): boolean => {
  const own = realDir(dir);
  return [...servicesByConfig.values()].some((dirs) => dirs.some((each) => isWithinDir(each, own)));
};

/** Whether a directory is a submodule, or in one, that a loaded configuration names as a service of its own. */
export const inSubmoduleService = (dir: string): boolean => {
  // One not checked out is an empty folder, in no checkout but its superproject's.
  if (isServiceDir(dir) && superprojectOf(dir) !== undefined) return true;
  const top = checkoutTopOf(dir);
  return top !== undefined && isServiceDir(top) && superprojectOf(top) !== undefined;
};

/** The submodules a service's framework builds into it, by the service's directory. */
const partsByService = new Map<string, readonly string[]>();

/**
 * Says which directories below a service its framework builds into it, a
 * layer of it say, so that a submodule holding one is read as part of the service
 * whatever else it could be: a layer keeps a script that starts it alone, as an
 * application does. Said again, it replaces what was said for that service.
 */
export const takeAsParts = (rootDir: string, dirs: readonly string[]): void => {
  const own = resolve(rootDir);
  const tops = dirs.flatMap((dir) => {
    const top = checkoutTopOf(dir);
    return top !== undefined && isBelowDir(top, own) ? [realDir(top)] : [];
  });
  if (tops.length === 0) partsByService.delete(own);
  else partsByService.set(own, tops);
};

const isPart = (dir: string): boolean => {
  const own = realDir(dir);
  return [...partsByService.values()].some((tops) => tops.includes(own));
};

/** Whether each submodule starts by itself, as a comparison decided it for both its sides, by directory. */
const startsGiven = new Map<string, boolean>();

/**
 * Hands a reading whether each submodule below a service starts by itself, by
 * its path there, in place of looking. The two sides of a comparison are told
 * the same, so a script added to a library is a changed script, and not a
 * library gone from one side.
 */
export const giveStarts = (rootDir: string, starts: Readonly<Record<string, boolean>>): void => {
  for (const [path, alone] of Object.entries(starts)) startsGiven.set(realDir(resolve(rootDir, path)), alone);
};

const startsAlone = (dir: string): boolean => startsGiven.get(realDir(dir)) ?? certainlyStarts(dir);

/** What a loaded configuration says of a submodule. Of two that differ, the one that loses nothing. */
export const submoduleRoleOf = (dir: string): SubmoduleRole | undefined => {
  const own = realDir(dir);
  const said = [...rolesByConfig.values()].flatMap((roles) => roles.get(own) ?? []);
  return said.includes('part') ? 'part' : said[0];
};

/** Whether a submodule is known to be apart, with nothing guessed: a service, one the person put apart, one that holds a service. */
const isSetApart = (dir: string): boolean => {
  if (isServiceDir(dir)) return true;
  const role = submoduleRoleOf(dir);
  return role === undefined ? !isPart(dir) && holdsService(dir) : role === 'apart';
};

/**
 * Whether a directory is a submodule no service around it is read into: one
 * that is a configured service, or holds one, or is an application of its own.
 *
 * Every other submodule is part of what is around it. The question decides what
 * is lost, so it is asked narrowly: read into a service by mistake, code is
 * there to be seen; left out by mistake, it is gone. Whether one is an
 * application is a guess, and what the configuration says of it goes before.
 */
export const isApartSubmodule = (dir: string): boolean =>
  isSubmoduleDir(dir) && (isSetApart(dir) || (submoduleRoleOf(dir) === undefined && !isPart(dir) && startsAlone(dir)));

/** {@link isApartSubmodule} with nothing guessed, for a walk whose files are not the application's code. */
const isSubmoduleSetApart = (dir: string): boolean => isSubmoduleDir(dir) && isSetApart(dir);

/**
 * The checked-out submodules below a service's directory that are not part of
 * it, absolute and sorted: where every walk of the service stops.
 *
 * Asked of the checkout the directory is in, so a service in a folder of the
 * superproject, not at its top, stops at the ones below it too. The nearest
 * ones only: what is nested in one is behind it.
 */
export const submodulesApartBelow = (rootDir: string): string[] => apartBelow(rootDir, isApartSubmodule);

/** {@link submodulesApartBelow} for files that are not the application's code, as {@link deploymentEntriesOf} walks them. */
export const submodulesSetApartBelow = (rootDir: string): string[] => apartBelow(rootDir, isSubmoduleSetApart);

const apartBelow = (rootDir: string, isApart: (dir: string) => boolean): string[] => {
  const own = resolve(rootDir);
  const visit = (top: string, depth: number): string[] =>
    pathsNamedAt(top)
      .map((path) => join(top, ...path.split('/')))
      .filter((dir) => isBelowDir(dir, own) && isCheckout(dir))
      .flatMap((dir) => {
        if (isApart(dir)) return [dir];
        return depth < MOST_NESTED ? visit(dir, depth + 1) : [];
      });
  const top = checkoutTopOf(own);
  if (top === undefined) return [];
  // Asked where a walk starts, so the walk itself goes by the file as it is now.
  submodulesByTop.delete(top);
  return visit(top, 1).sort();
};

/**
 * Whether each checked-out submodule below a directory starts by itself, by its
 * path there, whatever else is known of it: what {@link giveStarts} takes, and
 * what a build writes down for a comparison made later.
 */
export const submoduleStartsBelow = (rootDir: string): Record<string, boolean> => {
  const own = resolve(rootDir);
  const top = checkoutTopOf(own);
  if (top === undefined) return {};
  return Object.fromEntries(
    submodulesOf(top)
      .filter(({ dir }) => isBelowDir(dir, own) && isCheckout(dir))
      .map(({ dir }) => [relative(own, dir).split(sep).join('/'), startsAlone(dir)]),
  );
};

/** The way out for a submodule that is not here and that its service does not need, by its path below the service; a clause, for the command to stand beside. */
export const putApartInstead = (path: string): string =>
  `if the service does not need it, set "submodules": { ${JSON.stringify(path)}: "apart" } in its entry in flowatlas.config.json`;

/** What to do about one that no `.gitmodules` names, so that no command brings it and no build finds it. */
export const noAddressFor = (path: string): string =>
  `The .gitmodules around it does not name it, so git has no address to clone it from: add it there, or put its files in place. Or, ${putApartInstead(path)}.`;

/** A submodule that is part of a service and whose files are not here. */
export interface AbsentSubmodule {
  /** Its path below the directory asked about, POSIX. */
  readonly path: string;
  readonly dir: string;
  /** The repository that records it. */
  readonly superproject: string;
  /** The commit recorded for it; none where git was not there to say. */
  readonly sha?: string;
  /** The command that brings it, run in the directory asked about; none where no `.gitmodules` says where it comes from. */
  readonly bring?: string;
}

/** Whether the configuration, and no guess, keeps what is at a path out of the service around it: a service, one that holds one, or one put apart. */
export const isPutApart = (dir: string): boolean => isSetApart(dir);

/** Whether a submodule's directory has none of its files: no checkout, and at most what a tool left beside where they were. */
export const isAbsent = (dir: string): boolean => {
  if (isCheckout(dir)) return false;
  try {
    return readdirSync(dir).every((name) => name === 'node_modules' || name.startsWith('.'));
  } catch {
    return true;
  }
};

/** How git writes the mode of a submodule's entry in an index, and the mark of an index kept in two files. */
const GITLINK_MODE = Buffer.from([0, 0, 0xe0, 0]);
const SPLIT_INDEX = Buffer.from('link');

/** What names another repository to git, or another index: a hook is started with these. */
const REPOSITORY_ENV = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX', 'GIT_NAMESPACE']);

const indexPathOf = (repo: string): string => {
  const dot = join(repo, '.git');
  if (statSync(dot).isDirectory()) return join(dot, 'index');
  return join(resolve(repo, /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dot, 'utf8'))?.[1] ?? '.git'), 'index');
};

/**
 * The submodules a repository's index records, by path, with the commit of
 * each: the ones it has, whatever is on disk and whatever `.gitmodules` still
 * names. Undefined where there is no index to ask. Git is started only for an
 * index that may hold one.
 */
const recordedIn = (repo: string): Map<string, string> | undefined => {
  try {
    const index = readFileSync(indexPathOf(repo));
    if (!index.includes(GITLINK_MODE) && !index.includes(SPLIT_INDEX)) return new Map();
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !REPOSITORY_ENV.has(name)));
    const rows = execFileSync('git', ['-C', repo, 'ls-files', '--stage', '-z'], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env });
    return new Map(rows.split('\0').flatMap((row) => {
      const [, sha, path] = /^160000 ([0-9a-f]+) \d\t(.+)$/s.exec(row) ?? [];
      return sha === undefined || path === undefined ? [] : [[path, sha] as const];
    }));
  } catch {
    return undefined;
  }
};

/**
 * The submodules below a service's directory that are part of it and are not
 * checked out, by path (R233).
 *
 * Asked of what the superproject records and not of the disk, where one never
 * checked out is an empty folder like any other, and a service without it would
 * read as a service that has nothing there. What it holds cannot be seen, so
 * one is part of the service unless it is a service or the configuration puts
 * it apart.
 */
export const absentSubmodulesBelow = (rootDir: string): AbsentSubmodule[] => {
  const own = resolve(rootDir);
  const from = (dir: string): string => relative(own, dir).split(sep).join('/');
  const visit = (superproject: string, depth: number): AbsentSubmodule[] => {
    const named = pathsNamedAt(superproject);
    const recorded = recordedIn(superproject) ?? new Map(named.map((path) => [path, undefined] as const));
    return [...recorded].flatMap(([path, sha]) => {
      const dir = join(superproject, ...path.split('/'));
      if (safePath(path) === undefined || throughLink(superproject, path) || !isBelowDir(dir, own)) return [];
      if (!isAbsent(dir)) return depth < MOST_NESTED && isCheckout(dir) && !isApartSubmodule(dir) ? visit(dir, depth + 1) : [];
      if (isSetApart(dir)) return [];
      // Git takes the path from where it is run, inside the superproject; a nested one is brought from the repository it is in.
      const nested = isBelowDir(superproject, own);
      const bring = `git ${nested ? `-C ${shellPath(from(superproject))} ` : ''}submodule update --init -- ${shellPath(nested ? path : from(dir))}`;
      return [{ path: from(dir), dir, superproject, ...(sha === undefined ? {} : { sha }), ...(named.includes(path) ? { bring } : {}) }];
    });
  };
  const top = checkoutTopOf(own);
  return top === undefined ? [] : visit(top, 1).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
};

/**
 * {@link submodulesApartBelow} relative to the directory, POSIX, to be written
 * down with how its files were chosen; undefined where no submodule is below it,
 * so nothing is to be decided again.
 */
export const submodulesFoundApart = (rootDir: string): string[] | undefined => {
  const own = resolve(rootDir);
  const top = checkoutTopOf(own);
  if (top === undefined || !submodulesOf(top).some(({ dir }) => isBelowDir(dir, own))) return undefined;
  return submodulesApartBelow(own).map((dir) => relative(own, dir).split(sep).join('/'));
};

/**
 * What a directory holds, less the submodules directly in it that are apart:
 * `readdirSync` for a walk of a service's own files, throwing as it does.
 *
 * Readers walk a repository for different files - deployments, schemas,
 * environment files, state machines - each with a walk of its own, bounded as
 * its files need. What they share is that another application kept here is not
 * theirs to read, so that is said once, in the call each lists a directory with.
 */
export const ownEntriesOf = (dir: string): Dirent[] => entriesLess(dir, isApartSubmodule);

/**
 * {@link ownEntriesOf} for files that are not the application's code: what
 * deploys it, what describes its infrastructure. An application kept as a
 * submodule is only guessed to be one, and the description of a deployment is
 * never lost to a guess: only a service, or what the person put apart, is passed by.
 */
export const deploymentEntriesOf = (dir: string): Dirent[] => entriesLess(dir, isSubmoduleSetApart);

/** The submodules of a checkout, at any depth, by its top; kept for the walk of a repository, which asks of every directory in it. */
const submodulesByTop = new Map<string, ReadonlySet<string>>();

/** The top of the checkout a directory is in, for each directory a walk came to; null for one in none. */
const topByDir = new Map<string, string | null>();

const forgetSubmodules = (): void => {
  submodulesByTop.clear();
  topByDir.clear();
};

/**
 * A listing less the submodules in it that are apart. In a repository that has
 * none it is the listing, with nothing done for each entry: which checkout a
 * directory is in is what the one above it is in, and the listing itself shows where another begins, so the
 * disk is asked about no directory (R233).
 */
const entriesLess = (dir: string, isApart: (dir: string) => boolean): Dirent[] => {
  const entries = readdirSync(dir, { withFileTypes: true });
  const own = resolve(dir);
  const isTop = entries.some((entry) => entry.name === '.git') && !isNoRepositoryDir(own);
  const known = isTop ? own : topByDir.get(own) ?? topByDir.get(dirname(own));
  const top = known === undefined ? checkoutTopOf(own) ?? null : known;
  topByDir.set(own, top);
  let submodules = top === null ? undefined : submodulesByTop.get(top);
  if (top !== null && submodules === undefined) {
    submodules = new Set(submodulesOf(top).map((submodule) => submodule.dir));
    submodulesByTop.set(top, submodules);
  }
  if (submodules === undefined || submodules.size === 0) return entries;
  const named = submodules;
  return entries.filter((entry) => {
    if (!entry.isDirectory()) return true;
    const below = join(own, entry.name);
    return !named.has(below) || !isApart(below);
  });
};
