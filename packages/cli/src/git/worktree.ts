/**
 * Reading a repository at another commit without touching what is checked out.
 *
 * `git worktree add --detach` puts the commit somewhere else on disk and leaves
 * the working tree exactly as it was — uncommitted work included. That is the
 * whole reason this file exists rather than a stash and a checkout: a tool that
 * reads your repository must never be able to lose your work.
 */
import { execFile, spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { pathKey, toPosixPath } from '@flowatlas/core';
import { takenAwayBy, whileRunning } from '../made-by-run.js';

const run = promisify(execFile);

/** Runs git in a repository and hands back stdout, or throws with its stderr. */
const git = async (repo: string, args: readonly string[]): Promise<string> => {
  const { stdout } = await whileRunning(() => run('git', ['-C', repo, ...args], { maxBuffer: 8 * 1024 * 1024 }));
  return stdout.trim();
};

const quietly = async (repo: string, args: readonly string[]): Promise<string | null> => {
  try {
    return await git(repo, args);
  } catch {
    return null;
  }
};

/**
 * A path as the file system knows it. The native call, because on Windows it
 * is the one that expands a short name (`RUNNER~1`, which a temporary
 * directory is often spelled with) into the long one git prints (P199).
 */
export const real = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};
export { real as realPath };

/**
 * Whether two paths name one directory, each spelled as its source spells it
 * (P199): git prints `C:/work/api` on Windows where Node gives `C:\work\api`,
 * and a Windows file system does not tell letters apart by their case.
 */
export const samePlace = (a: string, b: string, caseless: boolean = process.platform === 'win32'): boolean => {
  const key = (path: string): string => {
    const posix = pathKey(toPosixPath(path));
    const trimmed = posix.length > 1 ? posix.replace(/\/+$/, '') : posix;
    return caseless ? trimmed.toLowerCase() : trimmed;
  };
  return key(a) === key(b);
};

/**
 * Whether this directory is the root of a git repository.
 *
 * The top level rather than "git answers here", because every directory inside
 * a repository answers here, and a service configured at a subdirectory of one
 * is not a repository whose refs mean anything about that service.
 */
export const isGitRepo = async (dir: string): Promise<boolean> => {
  const top = await quietly(dir, ['rev-parse', '--show-toplevel']);
  return top !== null && samePlace(real(top), real(dir));
};

/** The commit a ref names, or null when the repository has no such ref. */
export const resolveSha = async (repo: string, ref: string): Promise<string | null> =>
  quietly(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);

/**
 * What kind of name a ref is (P117): a sha names one commit for ever, a tag
 * names one by agreement, a branch names whichever commit it points at now.
 * A pins file naming a branch says what runs only until the branch moves.
 */
export type RefKind = 'sha' | 'tag' | 'branch' | 'other';

export const refKindOf = async (repo: string, ref: string, sha: string): Promise<RefKind> => {
  if (/^[0-9a-f]{7,64}$/i.test(ref) && sha.toLowerCase().startsWith(ref.toLowerCase())) return 'sha';
  if ((await quietly(repo, ['show-ref', '--verify', '--quiet', `refs/tags/${ref}`])) !== null) return 'tag';
  if ((await quietly(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${ref}`])) !== null) return 'branch';
  if ((await quietly(repo, ['show-ref', '--verify', '--quiet', `refs/remotes/${ref}`])) !== null) return 'branch';
  return 'other';
};

/** When a commit was made, ISO-8601, or null when the repository cannot say. */
export const commitDateOf = async (repo: string, sha: string): Promise<string | null> => {
  const date = await quietly(repo, ['show', '-s', '--format=%cI', sha]);
  return date === null || date === '' ? null : date;
};

/**
 * True when the working tree has changes the ref-based read would not see.
 * `apart` is folders of the repository, from its top, that are asked about by
 * themselves: the other services of a monorepo (R235).
 */
export const isDirty = async (repo: string, apart: readonly string[] = []): Promise<boolean> => {
  const status = await quietly(repo, ['status', '--porcelain', ...(apart.length === 0 ? [] : ['--', ':(top)', ...apart.map((folder) => `:(top,exclude,literal)${folder}`)])]);
  return status !== null && status !== '';
};

/**
 * Worktree records left behind by a run that was killed.
 *
 * Cheap, safe, and it only removes entries whose directory is gone — which is
 * exactly what a temporary directory the operating system cleared leaves.
 */
export const pruneWorktrees = async (repo: string): Promise<void> => {
  await quietly(repo, ['worktree', 'prune']);
};

/** Where the dependencies the type checker resolved against came from. */
export type NodeModules = 'linked' | 'present' | 'missing';

export interface Checkout {
  /** Absolute path of the detached worktree. */
  dir: string;
  sha: string;
  nodeModules: NodeModules;
}

/**
 * Dependencies for a tree that has none, without installing any.
 *
 * A worktree is the tracked files and nothing else, and the type checker needs
 * the packages to resolve an imported shape. Installing per revision is
 * minutes; a symlink to what is already installed is free. What it costs is
 * honesty about versions: the packages are the working tree's, not the ref's,
 * and that is recorded rather than hidden.
 */
export const linkDependencies = (repo: string, dir: string): NodeModules => {
  const target = join(dir, 'node_modules');
  // A repository that keeps its stubs in git already has them here, and
  // replacing them with the checkout's would be answering a question nobody
  // asked.
  if (existsSync(target)) return 'present';
  const source = join(repo, 'node_modules');
  if (!existsSync(source)) return 'missing';
  try {
    // A junction on Windows (P199): a directory symbolic link there needs a
    // privilege an ordinary account and a CI runner lack, and a junction does
    // the same job for a local directory without one.
    symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir');
    return 'linked';
  } catch {
    return 'missing';
  }
};

/** Removes a link and never what it points at; a real directory is left alone. */
export const unlinkIfSymlink = (path: string): void => {
  try {
    if (lstatSync(path).isSymbolicLink()) unlinkSync(path);
  } catch {
    // Not there, which is the state we wanted it in.
  }
};

/**
 * Git's arguments for a detached worktree of a commit at `dir`, made with none
 * of the repository's hooks (R233). Git runs `post-checkout` for a worktree it
 * adds, and a hook there is for the person working in the checkout:
 * flowatlas's own would start a build for every comparison. No hook can be
 * found below `/dev/null`, on Windows either, where there is no such directory.
 * What a commit's files need to be read (git-lfs, line endings) is a filter, and runs.
 *
 * And with every file of the commit (R235): git copies a sparse checkout to the
 * worktrees it adds, and what the person working there leaves out would read as
 * not there at that commit.
 */
export const addWorktree = (dir: string, sha: string): string[] => ['-c', 'core.hooksPath=/dev/null', '-c', 'core.sparseCheckout=false', 'worktree', 'add', '--detach', '--', dir, sha];

/**
 * Takes a worktree away at once, for a run that is being ended: its record in
 * the repository `args` name to git, and its directory. Forced twice, because
 * git keeps a lock on one it has not finished making.
 */
export const removeWorktreeNow = (args: readonly string[], dir: string): void => {
  unlinkIfSymlink(join(dir, 'node_modules'));
  spawnSync('git', [...args, 'worktree', 'remove', '--force', '--force', '--', dir], { stdio: 'ignore' });
  rmSync(dir, { recursive: true, force: true });
  spawnSync('git', [...args, 'worktree', 'prune'], { stdio: 'ignore' });
};

/**
 * A repository at one commit, for as long as `fn` needs it, and then gone.
 *
 * The removal is in a `finally`, so a read that throws still leaves the
 * repository as it found it. `--force` because the tree it is removing has an
 * output directory and a `node_modules` in it that git knows nothing about, and
 * refusing to clean up after ourselves is not a safety feature.
 */
export const withWorktree = async <T>(
  repo: string,
  sha: string,
  fn: (checkout: Checkout) => Promise<T>,
  options: {
    keep?: boolean;
    /** Gives the tree its dependencies, in place of the one link at its root (R235), and says how to take them away. */
    link?: (dir: string) => { nodeModules: NodeModules; unlink: () => void };
  } = {},
): Promise<T> => {
  const root = real(repo);
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'flowatlas-wt-'));
  const dir = join(parent, sha.slice(0, 8));

  // The one thing this must never do. A worktree at the checkout itself would
  // mean git rewriting the files somebody is working in.
  if (samePlace(real(parent), root) || samePlace(dir, root)) {
    rmSync(parent, { recursive: true, force: true });
    throw new Error(`refusing to make a worktree of ${repo} inside itself`);
  }

  let unlink = (): void => {};
  const forget =
    options.keep === true
      ? undefined
      : takenAwayBy(() => {
          unlink();
          removeWorktreeNow(['-C', repo], dir);
          rmSync(parent, { recursive: true, force: true });
        });
  try {
    await git(repo, addWorktree(dir, sha));
    const linked = options.link?.(dir);
    if (linked !== undefined) unlink = linked.unlink;
    return await fn({ dir, sha, nodeModules: linked === undefined ? linkDependencies(repo, dir) : linked.nodeModules });
  } finally {
    unlink();
    // Kept only when somebody asked for it in as many words, and even then the
    // link into the checkout's own packages goes, so nothing left behind can
    // lead a later `rm -rf` back into a repository.
    unlinkIfSymlink(join(dir, 'node_modules'));
    if (options.keep !== true) {
      await quietly(repo, ['worktree', 'remove', '--force', '--', dir]);
      rmSync(parent, { recursive: true, force: true });
      await pruneWorktrees(repo);
    }
    forget?.();
  }
};
