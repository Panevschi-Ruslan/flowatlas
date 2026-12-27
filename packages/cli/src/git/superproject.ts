/**
 * Services that are git submodules of one superproject (R233).
 *
 * A submodule is a repository of its own, with branches of its own, and none
 * of them is what the project was at a ref: that is the commit the
 * superproject's tree records for the submodule's path (its gitlink). Read at
 * its own `main`, a submodule whose checkout is its `main` is compared with
 * itself and nothing is ever said to change; and a branch that exists only in
 * the superproject names nothing in it. So a ref given for the whole project
 * is looked up in the superproject first, through every level of nesting, and
 * in the submodule only when the superproject has no such ref.
 *
 * That holds while the project reaches outside the submodule. One wholly inside
 * it is that application alone, and means the application's own refs, as its CI
 * reads them with no superproject around it: `superprojectOf` stops there.
 *
 * Everything here reads. Nothing is fetched: a recorded commit that is not on
 * disk is said to be missing, with the command that would bring it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { uninitialisedIn, type LoadedConfig } from '@flowatlas/core';
import { shellPath } from '../shell-path.js';
import { real } from './worktree.js';

/** One git answer, or undefined when it has none. A partial clone is not let fetch what it lacks. */
const git = (dir: string, args: readonly string[]): string | undefined => {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    });
  } catch {
    return undefined;
  }
};

/** What git hands a hook to say which repository it is in; `git -C` elsewhere would still answer for that one. */
const REPOSITORY_ENV = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX', 'GIT_NAMESPACE', 'GIT_SHALLOW_FILE', 'GIT_GRAFT_FILE', 'GIT_IMPLICIT_WORK_TREE']);

/** An environment that names no repository, for a process that asks about several. */
export const withoutRepository = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !REPOSITORY_ENV.has(name)));

/**
 * Takes the hook's repository out of this process's environment, and so out of
 * every git and every child it starts (R233).
 *
 * Every repository a run reads is found by its path, and nothing reads what is
 * staged, so there is no call the variables are right for: left in, a
 * `pre-push` compared one repository with itself under every service's name, or
 * found no repository at all. What configures git (`GIT_CONFIG_*`, a CI job's
 * credentials among it) names none, and stays. Called where the command starts,
 * and by the comparisons a program can call without it.
 */
export const forgetRepository = (): void => {
  for (const name of REPOSITORY_ENV) delete process.env[name];
  // Nothing here has a reason to write a repository's index: `git status` does, to keep what it worked out,
  // and runs the repository's `post-index-change` hook when it has.
  process.env['GIT_OPTIONAL_LOCKS'] = '0';
};

/** The command, run in `from`, that checks out the submodule a directory is, when it is one that is not checked out. */
export const initialiseCommand = (dir: string, from: string): string | undefined => {
  const above = uninitialisedIn(dir);
  if (above === undefined) return undefined;
  const path = (base: string, to: string): string => shellPath(relative(base, to).split(sep).join('/') || '.');
  return `git -C ${path(from, real(above))} submodule update --init -- ${path(real(above), real(dir))}`;
};

/** Where a submodule sits: its superproject's root, and its path in it as git writes one. */
export interface Superproject {
  dir: string;
  path: string;
}

/** A path with its links followed, one not on disk by its nearest directory that is: a service may not be checked out. */
const placed = (path: string): string => {
  const at = resolve(path);
  return existsSync(at) || dirname(at) === at ? real(at) : join(placed(dirname(at)), basename(at));
};

/**
 * Everywhere a project reaches: its configuration's directory and every
 * configured service's. All of them, whichever a run selects, so one ref never
 * means two things in one project.
 */
export const extentOf = (loaded: LoadedConfig): string[] =>
  [loaded.rootDir, ...loaded.config.services.map((service) => loaded.repoDir(service))].map(placed);

const isWithin = (path: string, dir: string): boolean => {
  const rel = relative(dir, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/**
 * The superproject the repository around `dir` is a submodule of, or undefined
 * when it is of none, or when the project (`extentOf`) lies wholly inside the
 * submodule and so is no part of it that the superproject's refs speak for.
 */
export const superprojectOf = (dir: string, extent: readonly string[]): Superproject | undefined => {
  const above = git(dir, ['rev-parse', '--show-superproject-working-tree'])?.trim();
  const top = git(dir, ['rev-parse', '--show-toplevel'])?.trim();
  if (above === undefined || above === '' || top === undefined) return undefined;
  const root = real(above);
  const submodule = real(top);
  if (extent.every((path) => isWithin(path, submodule))) return undefined;
  return { dir: root, path: relative(root, submodule).split(sep).join('/') };
};

/** Every superproject above `dir` the project reaches into, the nearest first: a submodule can hold submodules. */
export const superprojectsOf = (dir: string, extent: readonly string[]): Superproject[] => {
  const found: Superproject[] = [];
  for (let at = superprojectOf(dir, extent); at !== undefined; at = superprojectOf(at.dir, extent)) found.push(at);
  return found;
};

/** What a ref names for one repository. `path` is the submodule's in its superproject, for saying it. */
export type CommitAtRef =
  /** The commit to read: the repository's own ref, or the one its superproject records. */
  | { kind: 'commit'; sha: string }
  /** The superproject has no such ref, so the submodule's own ref of that name is the one read. */
  | { kind: 'own-ref'; sha: string }
  /** The superproject has nothing at the path there: the service is not in the project at that ref. */
  | { kind: 'absent'; path: string }
  /** The superproject holds the path there, but not as a submodule: its files are the superproject's own. */
  | { kind: 'not-a-submodule'; path: string }
  /** The commit is recorded and is not in the repository on disk; `repo` is the one that lacks it. */
  | { kind: 'missing'; sha: string; path: string; repo: string }
  /** No repository asked has such a ref. */
  | { kind: 'no-such-ref'; submodule: boolean };

/** The commit a ref names in this repository, or undefined when it has none. */
const ownCommit = (repo: string, ref: string): string | undefined => git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])?.trim();

/**
 * Where a submodule was at a commit of its superproject. A submodule keeps its
 * name when it is moved, so its path there is the one `.gitmodules` gave that
 * name; read at today's path, a moved submodule would be a service that is new.
 */
const pathAt = (above: Superproject, commit: string): string => {
  const listed = git(above.dir, ['config', '--file', join(above.dir, '.gitmodules'), '--null', '--get-regexp', '^submodule\\..*\\.path$']);
  for (const row of (listed ?? '').split('\0')) {
    const cut = row.indexOf('\n');
    if (cut < 0 || row.slice(cut + 1) !== above.path) continue;
    const then = git(above.dir, ['config', '--blob', `${commit}:.gitmodules`, '--get', row.slice(0, cut)])?.trim();
    if (then !== undefined && then !== '') return then;
  }
  return above.path;
};

/** The commit `ref` names for the repository around `dir`, read through the superprojects the project (`extentOf`) reaches into. */
export const commitAtRef = (dir: string, ref: string, extent: readonly string[]): CommitAtRef => {
  const above = superprojectOf(dir, extent);
  if (above === undefined) {
    const sha = ownCommit(dir, ref);
    return sha === undefined ? { kind: 'no-such-ref', submodule: false } : { kind: 'commit', sha };
  }
  const holder = commitAtRef(above.dir, ref, extent);
  if (holder.kind === 'no-such-ref') {
    const sha = ownCommit(dir, ref);
    return sha === undefined ? { kind: 'no-such-ref', submodule: true } : { kind: 'own-ref', sha };
  }
  if (holder.kind !== 'commit' && holder.kind !== 'own-ref') return holder;

  const path = pathAt(above, holder.sha);
  const row = git(above.dir, ['ls-tree', '--full-tree', '-z', holder.sha, '--', path]);
  const entry = /^(\d+) \w+ ([0-9a-f]+)\t/.exec(row ?? '');
  if (entry === null) return { kind: 'absent', path };
  const [, mode, sha] = entry as unknown as [string, string, string];
  if (mode !== '160000') return { kind: 'not-a-submodule', path };
  if (git(dir, ['cat-file', '-e', `${sha}^{commit}`]) === undefined) return { kind: 'missing', sha, path, repo: real(dir) };
  return { kind: 'commit', sha };
};
