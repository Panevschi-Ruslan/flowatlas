/**
 * The library submodules of a tree read at a commit (R233).
 *
 * `git worktree add` leaves a submodule's folder empty, so a service importing
 * from a library kept in one lost the library on that side alone, and a
 * comparison reported what nobody changed. Each library is put where the tree
 * has it, at the commit the tree records for it: a detached worktree of the
 * library's own local repository, nested ones included. A worktree keeps a
 * `.git` file, which is what a service's walk stops at.
 *
 * Nothing is fetched, and the library's checkout is never taken for the
 * recorded commit. One that cannot be put there is a hole in the service's
 * code if the service names it or a walk of the service reads it, and is of no
 * account otherwise.
 */
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { absentSubmodulesBelow, checkoutTopOf, GITMODULES, isTestFile, isWithinDir, parseJsonc, refusedSubmodulesOf, submodulePath, submoduleRefusal, submodulesOf, type AbsentSubmodule } from '@flowatlas/core';
import { takenAwayBy, whileRunning } from '../made-by-run.js';
import { shellPath } from '../shell-path.js';
import type { ReadBy } from './read-by.js';
import { addWorktree, linkDependencies, removeWorktreeNow, unlinkIfSymlink } from './worktree.js';

const run = promisify(execFile);

/** A library's repository on disk: its checkout, or only what git kept of it under the superproject's `.git/modules`. */
interface Repository {
  checkout?: string;
  /** What names it to git. The kept directory's own setting points at a checkout that may be gone, so it is overridden. */
  args: readonly string[];
}

const checkedOut = (dir: string): Repository => ({ checkout: dir, args: ['-C', dir] });
const keptAt = (gitDir: string): Repository => ({ args: [`--git-dir=${gitDir}`, `--work-tree=${gitDir}`] });

const git = async (repository: Repository, args: readonly string[]): Promise<string | undefined> => {
  try {
    const { stdout } = await whileRunning(() => run('git', [...repository.args, ...args], { maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } }));
    return stdout;
  } catch {
    return undefined;
  }
};

/** A library the tree records and that could not be put in it, or that is at a path nothing is read or made at. */
export interface MissingLibrary {
  /** Its path in the service's repository, POSIX. */
  path: string;
  /** None for a refused path no commit is recorded at. */
  sha?: string;
  why: 'commit-missing' | 'not-checked-out' | 'refused';
  /** What is wrong with a refused path. */
  because?: string;
  /** Whether it is beside the service and not below it, where no `submodules` of its entry reaches. */
  beside?: true;
  /** The command that brings it, given the directory it is about as the reader would write it. None when nothing says where it is cloned from. */
  dir: string;
  fetch?: (dir: string) => string;
}

interface Placed {
  repository: Repository;
  dir: string;
  path: string;
  /** Called once it is taken away; none for one that is kept. */
  forget?: () => void;
}

/**
 * The submodules a `.gitmodules` file names, name to path. A path is what core
 * takes for one (`submodulePath`): one that climbs, is absolute, is git's own
 * or goes through a link is left out, so nothing is read or made there, and
 * handed to `refused` as it is written.
 */
const namedIn = async (file: string, refused: (path: string, why: string) => void = () => {}): Promise<Map<string, string>> => {
  const rows = existsSync(file) ? await git({ args: [] }, ['config', '--file', file, '--null', '--get-regexp', '^submodule\\..*\\.path$']) : undefined;
  const found = new Map<string, string>();
  for (const row of (rows ?? '').split('\0')) {
    const cut = row.indexOf('\n');
    // A name is a directory under `.git/modules`, and one that climbs is none git would make.
    const name = row.slice('submodule.'.length, cut - '.path'.length);
    if (cut <= 0 || name.split(/[\\/]/).includes('..')) continue;
    const written = row.slice(cut + 1);
    const path = submodulePath(dirname(file), written);
    if (path !== undefined) found.set(name, path);
    else refused(written, submoduleRefusal(dirname(file), written) ?? '');
  }
  return found;
};

/**
 * An entry at a refused path, as a library that is missing (R233): the code may
 * still read what is there, and a comparison without it would be wrong in
 * silence. None for a path no code is read at - git's own, or the repository or
 * one around it - and for one that is a service of its own.
 */
const refusedLibrary = (written: string, because: string, prefix: string, holder: string, apart: readonly string[]): MissingLibrary[] => {
  if (/^[./]*$/.test(written) || written.toLowerCase().split(/[\\/]/).includes('.git')) return [];
  if (apart.some((dir) => isWithinDir(resolve(holder, written), dir))) return [];
  return [{ path: isAbsolute(written) ? written : posix.join(prefix, written), why: 'refused', because, dir: holder }];
};

/** What a library is found by: its name, which it keeps when it moves, in the repository that records it. */
const repositoryOf = async (owner: Repository, name: string): Promise<{ repository?: Repository; at?: string; kept?: string; uninitialised: boolean }> => {
  const path = owner.checkout === undefined ? undefined : (await namedIn(join(owner.checkout, GITMODULES))).get(name);
  const at = owner.checkout === undefined || path === undefined ? undefined : join(owner.checkout, path);
  if (at !== undefined) return existsSync(join(at, '.git')) ? { repository: checkedOut(at), at, uninitialised: false } : { at, uninitialised: true };
  // Named by the older tree alone: git keeps the repository of a submodule that was taken out.
  const common = (await git(owner, ['rev-parse', '--path-format=absolute', '--git-common-dir']))?.trim();
  const kept = common === undefined ? undefined : join(common, 'modules', name);
  return kept !== undefined && existsSync(join(kept, 'HEAD')) ? { repository: keptAt(kept), uninitialised: false } : { ...(kept === undefined ? {} : { kept }), uninitialised: false };
};

/** The query and fragment of an http address, where a token can be. A path of the disk may hold the same characters. */
const HTTP_QUERY = /^(https?:\/\/(?:[^/]*@)?[^?#]*)[?#].*$/is;

/**
 * Where a library is cloned from, as the tree's `.gitmodules` says it; one
 * relative to the superproject's own address is worked out as git does. An
 * address is printed, so what may be a secret in one is left out.
 */
const addressOf = async (owner: Repository, tree: string, name: string): Promise<string | undefined> => {
  const written = (await git({ args: [] }, ['config', '--file', join(tree, GITMODULES), '--get', `submodule.${name}.url`]))?.trim();
  if (written === undefined || written === '') return undefined;
  let address = written;
  if (/^\.\.?\//.test(written)) {
    let base = ((await git(owner, ['config', '--get', 'remote.origin.url']))?.trim() ?? owner.checkout ?? '').replace(HTTP_QUERY, '$1').replace(/\/+$/, '');
    let rest = written;
    for (let step = /^\.\.?\//.exec(rest)?.[0]; step !== undefined; step = /^\.\.?\//.exec(rest)?.[0]) {
      rest = rest.slice(step.length);
      if (step === '../') base = base.replace(/[/:][^/:]*$/, (last) => (last.startsWith(':') ? ':' : ''));
    }
    address = base.endsWith(':') ? `${base}${rest}` : `${base}/${rest}`;
    if (owner.checkout !== undefined && !isAbsolute(address) && !/^[^/]*:/.test(address)) address = resolve(owner.checkout, address);
  }
  // Over http whatever stands before the host is a credential, a token alone too; an ssh address needs its user.
  return address.replace(HTTP_QUERY, '$1').replace(/^(https?:\/\/)[^/]*@/i, '$1').replace(/^([\w+.-]+:\/\/)[^/@]*:[^/]*@/, '$1');
};

/** How many repositories deep a nested library is looked for, as core looks (`submodulesOf`). */
const MOST_NESTED = 8;

interface Placing {
  /** The directories of the other services: a submodule that is one is read as itself. */
  apart: readonly string[];
  placed: Placed[];
  missing: MissingLibrary[];
  /** Whether they stay on disk after the reading. */
  keep: boolean;
}

/** The commit a tree records for a submodule at a path of it. */
const recordedAt = async (owner: Repository, sha: string, path: string): Promise<string | undefined> =>
  /^160000 \w+ ([0-9a-f]+)\t/.exec((await git(owner, ['ls-tree', '--full-tree', '-z', sha, '--', path])) ?? '')?.[1];

const place = async (owner: Repository, tree: string, sha: string, prefix: string, depth: number, into: Placing): Promise<void> => {
  const refused: Array<[path: string, why: string]> = [];
  const named = await namedIn(join(tree, GITMODULES), (path, why) => refused.push([path, why]));
  for (const [path, why] of refused) {
    const recorded = await recordedAt(owner, sha, path);
    into.missing.push(...refusedLibrary(path, why, prefix, owner.checkout ?? tree, into.apart).map((library) => ({ ...library, ...(recorded === undefined ? {} : { sha: recorded }) })));
  }
  for (const [name, path] of named) {
    const recorded = await recordedAt(owner, sha, path);
    if (recorded === undefined) continue;
    const { repository, at, kept: missingAt, uninitialised } = await repositoryOf(owner, name);
    if (at !== undefined && into.apart.some((dir) => isWithinDir(at, dir))) continue;
    const full = posix.join(prefix, path);
    if (repository === undefined) {
      const missing = { path: full, sha: recorded, why: 'not-checked-out' as const };
      if (uninitialised && owner.checkout !== undefined) {
        into.missing.push({ ...missing, dir: owner.checkout, fetch: (dir) => `git -C ${shellPath(dir)} submodule update --init -- ${shellPath(path)}` });
        continue;
      }
      // Named by the older tree alone and never cloned: no command of `git submodule` brings one the checkout does
      // not name. It is cloned to where git keeps it, and not left bare, which `git submodule` could not use later.
      const address = await addressOf(owner, tree, name);
      into.missing.push({
        ...missing,
        dir: missingAt ?? tree,
        ...(address === undefined || missingAt === undefined
          ? {}
          : { fetch: (dir) => `git clone --bare -- ${shellPath(address)} ${shellPath(dir)} && git --git-dir=${shellPath(dir)} config core.bare false` }),
      });
      continue;
    }
    if ((await git(repository, ['cat-file', '-e', `${recorded}^{commit}`])) === undefined) {
      const kept = repository.checkout === undefined;
      into.missing.push({
        path: full,
        sha: recorded,
        why: 'commit-missing',
        dir: repository.checkout ?? (repository.args[0] as string).slice('--git-dir='.length),
        // A kept repository's own setting names a checkout that is gone, and git goes there first unless told another.
        fetch: (dir) => `git ${kept ? `--git-dir=${shellPath(dir)} --work-tree=.` : `-C ${shellPath(dir)}`} fetch origin ${recorded}`,
      });
      continue;
    }
    const dir = join(tree, path);
    // Clears the records of worktrees whose directory is gone, and no other: one a run left by being killed
    // outright (SIGKILL) stays for as long as its directory does, and is in the way of nothing here.
    await git(repository, ['worktree', 'prune']);
    // Said before it is made, so one that fails half-way is taken away too.
    into.placed.push({ repository, dir, path: full, ...(into.keep ? {} : { forget: takenAwayBy(() => removeWorktreeNow(repository.args, dir)) }) });
    await whileRunning(() => run('git', [...repository.args, ...addWorktree(dir, recorded)]));
    if (repository.checkout !== undefined) linkDependencies(repository.checkout, dir);
    if (depth < MOST_NESTED) await place(repository, dir, recorded, full, depth + 1, into);
  }
};

/** Files that can bring a library into a reading: code, the documents code imports, and what maps a name to a path. */
const NAMING_FILES = [
  ...['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro', 'graphql', 'gql', 'proto', 'prisma', 'tf'].map((extension) => `*.${extension}`),
  '*package.json',
  '*tsconfig*.json',
  '*jsconfig*.json',
];

const jsonOf = (file: string): Record<string, unknown> => {
  try {
    const value: unknown = parseJsonc(readFileSync(file, 'utf8'));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

const dependenciesOf = (manifest: Record<string, unknown>): Record<string, unknown> => ({
  ...record(manifest['dependencies']),
  ...record(manifest['devDependencies']),
  ...record(manifest['peerDependencies']),
  ...record(manifest['optionalDependencies']),
});

const strings = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []);

const slashed = (path: string): string => path.replace(/\\+/g, '/');

/** The paths a manifest or a tsconfig maps names to. What it includes or excludes is no such thing: a walk stops at a submodule. */
const mappedPaths = (file: string): string[] => {
  const json = jsonOf(file);
  if (basename(file) === 'package.json') return [...Object.values(dependenciesOf(json)), ...Object.values(record(json['imports']))].flatMap(strings).map((each) => each.replace(/^(?:file|link|portal|workspace):/, ''));
  const references = Array.isArray(json['references']) ? json['references'].map((each) => record(each)['path']) : [];
  return [...strings(json['extends']), ...references.flatMap(strings), ...Object.values(record(record(json['compilerOptions'])['paths'])).flatMap(strings)];
};

/** Whether a workspace pattern of the tree takes in a path: a member is imported by a name only its own manifest says. */
const isMember = (tree: string, path: string): boolean => {
  const declared = jsonOf(join(tree, 'package.json'))['workspaces'];
  const patterns = strings(Array.isArray(declared) ? declared : record(declared)['packages']);
  const pnpm = join(tree, 'pnpm-workspace.yaml');
  if (existsSync(pnpm)) for (const line of readFileSync(pnpm, 'utf8').matchAll(/^\s*-\s*['"]?([^'"#\s]+)/gm)) patterns.push(line[1] as string);
  return patterns.some((pattern) => {
    const wanted = pattern.replace(/^\.\//, '').replace(/\/+$/, '').split('/');
    const parts = path.split('/');
    return wanted.every((part, at) => part === '**' || part === '*' || part === parts[at]) && (wanted.includes('**') || wanted.length === parts.length);
  });
};

/**
 * Whether what a tree says could bring in the library at `path`.
 *
 * Asked of the text and not of a compiler, since the library is the very thing
 * that is not there to resolve against. A path is followed from the file that
 * writes it. A bare name counts when it opens with the library's folder, after
 * an alias's sign or none, or holds that folder without being a package the
 * manifest declares. Where that cannot tell, the answer is yes: a service said
 * not to be compared is a nuisance, and one compared without its code is wrong.
 * A backslash is taken for a separator here, in the path and in what names it.
 */
const names = (tree: string, prefix: string, at: string, by?: ReadBy): boolean => {
  const path = slashed(at);
  if (prefix === '' && isMember(tree, path) && by?.hasUnknown() !== false) return true;
  const folder = basename(path);
  const said = spawnSync('git', ['-C', tree, 'grep', '-I', '-z', '-F', '-e', folder, '--', ...NAMING_FILES], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  // 1 is "no line holds it"; anything else but 0 is no answer.
  if (said.status === 1) return false;
  if (said.status !== 0) return true;

  const within = (candidate: string): boolean => candidate === path || candidate.startsWith(`${path}/`);
  const from = (file: string, said: string): boolean => {
    const written = slashed(said);
    return within(posix.join(prefix, dirname(file), written)) || within(posix.join(prefix, written));
  };
  const tails = path.split('/').map((_, at, parts) => parts.slice(at).join('/'));
  const declared = Object.keys(dependenciesOf(jsonOf(join(tree, 'package.json'))));
  const mapped = new Set<string>();
  for (const row of said.stdout.split('\n')) {
    const cut = row.indexOf('\0');
    if (cut < 0) continue;
    const file = row.slice(0, cut);
    // What a test names is read by no service, nor what another folder of the repository does (R235).
    if (by === undefined ? isTestFile(file) : !by.has(file)) continue;
    if (file.endsWith('.json')) {
      if (mapped.has(file)) continue;
      mapped.add(file);
      if (mappedPaths(join(tree, file)).some((written) => from(file, written))) return true;
      continue;
    }
    for (const [, , quoted = ''] of row.slice(cut + 1).matchAll(/(["'`])([^"'`]+)\1/g)) {
      const written = slashed(quoted);
      if (from(file, written)) return true;
      if (written.startsWith('.') || !written.split('/').includes(folder)) continue;
      const bare = written.replace(/^[@~#$]?\//, '');
      if (tails.some((tail) => bare === tail || bare.startsWith(`${tail}/`))) return true;
      if (!/\s/.test(written) && !declared.some((name) => written === name || written.startsWith(`${name}/`))) return true;
    }
  }
  return false;
};

/** Whether a service reads what is in a library, at its path in the service's repository, with nothing naming it; `refused` for one at a path nothing is read at. */
export type Walked = (path: string, refused?: boolean) => boolean;

/** The first missing library the service's code could read, itself or through one that is there. */
const firstRead = (tree: string, { placed, missing }: { placed: ReadonlyArray<{ dir: string; path: string }>; missing: readonly MissingLibrary[] }, walked: Walked, by?: ReadBy): MissingLibrary | undefined => {
  const unnamed = missing.find((library) => walked(library.path, library.why === 'refused'));
  if (unnamed !== undefined) return unnamed;
  const trees = [{ dir: tree, path: '' }];
  const waiting = [...placed];
  for (const at of trees) {
    const own = at.path === '' ? by : undefined;
    const hole = missing.find((library) => names(at.dir, at.path, library.path, own));
    if (hole !== undefined) return hole;
    for (const library of [...waiting]) {
      if (!walked(library.path) && !names(at.dir, at.path, library.path, own)) continue;
      waiting.splice(waiting.indexOf(library), 1);
      trees.push(library);
    }
  }
  return undefined;
};

/**
 * The library a service's working tree reads and does not have checked out. The
 * other side, read at a ref, may well have it, and the two are then not
 * comparable: everything the library holds would read as gone. Or one at a path
 * nothing is read at. Which submodules there are is what the index records, not
 * what is on disk, where one not checked out is no more than an empty folder. A
 * service that is not at the top of its repository may also read one beside it,
 * when it names it.
 */
export const libraryNotCheckedOut = (repo: string, apart: readonly string[], walked: Walked): MissingLibrary | undefined => {
  const missingOf = ({ path, dir, superproject, sha, bring }: AbsentSubmodule): MissingLibrary => ({
    path,
    ...(sha === undefined ? {} : { sha }),
    why: 'not-checked-out',
    dir: superproject,
    ...(bring === undefined ? {} : { fetch: (at: string) => `git -C ${shellPath(at)} submodule update --init -- ${shellPath(relative(superproject, dir).split(sep).join('/'))}` }),
  });
  const part = absentSubmodulesBelow(repo)[0];
  if (part !== undefined) return missingOf(part);
  const top = checkoutTopOf(repo);
  if (top !== undefined && top !== repo) {
    const beside = absentSubmodulesBelow(top).find((absent) => names(repo, relative(top, repo).split(sep).join('/'), absent.path));
    if (beside !== undefined) return { ...missingOf(beside), beside: true };
  }
  if (!existsSync(join(repo, GITMODULES))) return undefined;
  const libraries = submodulesOf(repo).filter(({ dir }) => !apart.some((service) => isWithinDir(dir, service)));
  const refused = refusedSubmodulesOf(repo).flatMap(({ path, superproject, why }) => refusedLibrary(path, why, relative(repo, superproject).split(sep).join('/'), superproject, apart));
  const notThere = libraries
    .filter((library) => !library.checkedOut)
    .flatMap(({ path, dir, superproject }): MissingLibrary[] => {
      const own = relative(superproject, dir).split(sep).join('/');
      const staged = spawnSync('git', ['--literal-pathspecs', '-C', superproject, 'ls-files', '--stage', '--', own], { encoding: 'utf8' }).stdout;
      const sha = /^160000 ([0-9a-f]+) /.exec(staged)?.[1];
      return sha === undefined ? [] : [{ path, sha, why: 'not-checked-out', dir: superproject, fetch: (at) => `git -C ${shellPath(at)} submodule update --init -- ${shellPath(own)}` }];
    });
  const missing = [...notThere, ...refused];
  return missing.length === 0 ? undefined : firstRead(repo, { placed: libraries.filter((library) => library.checkedOut), missing }, walked);
};

export interface LibrariesRead {
  /** The library the service reads and that is not there, when there is one. */
  hole?: MissingLibrary;
  /** The same for one service of several in the tree (R235), by what it reads there. */
  holeFor: (walked: Walked, by?: () => ReadBy) => MissingLibrary | undefined;
  /** Whether every library is there. A graph read with one missing, though nothing seems to name it, is not kept. */
  whole: boolean;
}

/**
 * Puts a tree's libraries in it for as long as `fn` reads it.
 *
 * They are taken away before the tree they are in, whatever happened, so no
 * repository keeps a record of a directory that is gone. One the tree records
 * and names nowhere cannot be put there, and is missing as well.
 */
export const withLibraries = async <T>(
  repo: string,
  tree: { dir: string; sha: string },
  apart: readonly string[],
  fn: (read: LibrariesRead) => Promise<T>,
  options: { keep?: boolean; walked?: Walked } = {},
): Promise<T> => {
  const placing: Placing = { apart, placed: [], missing: [], keep: options.keep === true };
  try {
    await place(checkedOut(repo), tree.dir, tree.sha, '', 1, placing);
    const known = new Set(placing.missing.map(({ path }) => path));
    placing.missing.push(
      ...absentSubmodulesBelow(tree.dir)
        .filter(({ path }) => !known.has(path) && !apart.some((dir) => isWithinDir(join(repo, path), dir)))
        .map(({ path, sha }): MissingLibrary => ({ path, ...(sha === undefined ? {} : { sha }), why: 'not-checked-out', dir: repo })),
    );
    const holeFor: LibrariesRead['holeFor'] = (walked, by) => (placing.missing.length === 0 ? undefined : firstRead(tree.dir, placing, walked, by?.()));
    const hole = holeFor(options.walked ?? (() => false));
    return await fn({ ...(hole === undefined ? {} : { hole }), holeFor, whole: placing.missing.every(({ sha }) => sha === undefined) });
  } finally {
    // The innermost first: each was made after the one it is in.
    for (const { repository, dir, forget } of placing.placed.reverse()) {
      unlinkIfSymlink(join(dir, 'node_modules'));
      if (options.keep === true) continue;
      await git(repository, ['worktree', 'remove', '--force', '--', dir]);
      await git(repository, ['worktree', 'prune']);
      forget?.();
    }
  }
};
