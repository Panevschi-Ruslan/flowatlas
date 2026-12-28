/*
 * The commit each repository is compared with (R234).
 *
 * `flowatlas diff` reads every service at one name, and a pull request's base
 * commit is only in the repository the pull request is in. So the action writes
 * one local ref of its own in each repository, pointing at that repository's
 * own base, and gives `diff` the ref. It is any flowatlas version's `diff`, and
 * nothing is pushed. Services that are folders of one repository share its ref,
 * and submodules have the one of their superproject when the change is there:
 * what each of them was is what that commit records (R235).
 *
 * A repository that was there before the action is somebody's: nothing in it is
 * changed but the refs under `refs/flowatlas/`. Its files, HEAD, branches,
 * remote-tracking refs and depth stay as they are.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { BASE_REFS, plainName } from './lib.mjs';

/** Set in a clone the action made, at the commit it cloned, for a runner that keeps it until the next run. */
const CLONED = 'refs/flowatlas/cloned';
/** Holds, in a submodule, the commit the superproject's base records for it, where that had to be fetched (R235). */
const RECORDED = 'refs/flowatlas/recorded';

/** What git answers in a directory, or null when it refuses; it never asks for a password. */
const ask = (dir, args, env = {}) => {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
    }).trim();
  } catch {
    return null;
  }
};

const isRefName = (name) => ask('.', ['check-ref-format', '--allow-onelevel', name]) !== null;

/** Whether a value names a branch or a tag, and is nothing else to git: not an option, not a refspec. */
export const isRef = (value) => plainName(value) && isRefName(value);

/** The same for a commit: a ref, a full or short SHA, `HEAD`, and any of them with `~1` or `^` after it. */
export const isCommit = (value) => plainName(value) && isRefName(value.replace(/(?:[~^]\d*)+$/, ''));

/** The root of the repository a directory is in, or null. */
export const rootOf = (dir) => ask(dir, ['rev-parse', '--show-toplevel']);

/** A path with its links followed; one not on disk by its nearest directory that is. */
export const placed = (path) => (existsSync(path) || dirname(path) === path ? realpathSync.native(path) : join(placed(dirname(path)), basename(path)));

const same = (a, b) => placed(a) === placed(b);

/** Whether a directory is the root of a repository: a folder inside one is not a repository. */
const isRepository = (dir) => {
  const root = rootOf(dir);
  return root !== null && same(root, dir);
};

const isWithin = (path, dir) => {
  const rel = relative(dir, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/**
 * The superprojects a repository is a submodule in, the nearest first, as
 * `diff` climbs them (R233): no further than the project reaches, which is
 * `extent`, the directories of its configuration and of its services.
 */
export const superprojectsOf = (root, extent) => {
  const found = [];
  for (let at = root; extent.some((path) => !isWithin(path, placed(at))); ) {
    const above = ask(at, ['rev-parse', '--show-superproject-working-tree']);
    if (above === null || above === '') break;
    found.push((at = above));
  }
  return found;
};

/** The paths of a repository's submodules by name, as `.gitmodules` gives them on disk or at a commit. */
const pathsByName = (dir, commit) => {
  const listed = ask(dir, ['config', ...(commit === undefined ? ['--file', join(dir, '.gitmodules')] : ['--blob', `${commit}:.gitmodules`]), '--null', '--get-regexp', '^submodule\\..*\\.path$']) ?? '';
  return new Map(listed.split('\0').filter((row) => row.includes('\n')).map((row) => [row.slice(0, row.indexOf('\n')), row.slice(row.indexOf('\n') + 1)]));
};

/** The submodules a commit records that are checked out here: where each is today, and the commit recorded. A moved one keeps its name. */
const recordedAt = (dir, commit) => {
  const then = [...pathsByName(dir, commit)];
  const now = pathsByName(dir);
  return (ask(dir, ['ls-tree', '-r', '-z', '--full-tree', commit]) ?? '').split('\0').flatMap((row) => {
    const [, sha, path] = /^160000 commit ([0-9a-f]+)\t([^]*)$/.exec(row) ?? [];
    if (sha === undefined) return [];
    const name = then.find(([, at]) => at === path)?.[0];
    const there = join(dir, now.get(name) ?? path);
    return existsSync(there) && isRepository(there) ? [{ dir: there, sha }] : [];
  });
};

/** The submodules that are checked out at another commit than their superproject records: none of them is what the change has. */
export const strayedIn = (dir) => recordedAt(dir, 'HEAD').flatMap((each) => (commitIn(each.dir, 'HEAD') === each.sha ? strayedIn(each.dir) : [each]));

/**
 * Brings what a commit of a superproject records into its submodules, nested
 * ones too, where it is not: a checkout fetches one commit of each. One that
 * cannot be fetched is left to `diff`, which names it and never calls it safe.
 */
export const fetchRecorded = (dir, commit) => {
  for (const { dir: there, sha } of recordedAt(dir, commit)) {
    if ((commitIn(there, sha) ?? fetchInto(there, sha, RECORDED)) !== null) fetchRecorded(there, sha);
  }
};

export const commitIn = (dir, name) => ask(dir, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`]);

/** Marks a clone as the action's own. */
export const markClone = (dir) => ask(dir, ['update-ref', '--', CLONED, 'HEAD']) !== null;

/** Whether a repository is as the action cloned it: once anybody moved its HEAD it is theirs. */
export const isClone = (dir) => {
  const cloned = commitIn(dir, CLONED);
  return cloned !== null && cloned === commitIn(dir, 'HEAD');
};

/** A repository's origin, as its configuration says it. */
const originOf = (dir) => ask(dir, ['config', '--get', 'remote.origin.url']);

/** `owner/repo` of a repository's origin, for a person to read, or null. */
export const repositoryOf = (dir) => /[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(originOf(dir) ?? '')?.[1] ?? null;

/**
 * Whether a repository is the one this run is for, by its origin: one of
 * `names`, which are the run's repository and a pull request's own when it is a
 * fork. One without an origin is, when the step runs in it.
 */
export const isCalling = (dir, names) => {
  const origin = repositoryOf(dir)?.toLowerCase();
  if (origin !== undefined) return names.some((name) => name?.toLowerCase() === origin);
  const here = rootOf('.');
  return here !== null && same(here, dir);
};

/**
 * Whether what is checked out has a commit in it: is it, or comes after it. A
 * history cut short ends at commits that still name their parents, so the merge
 * commit of a pull request says what it merged at any depth.
 */
export const holds = (dir, commit) => {
  if (typeof commit !== 'string' || commit === '') return false;
  if (ask(dir, ['merge-base', '--is-ancestor', '--end-of-options', commit, 'HEAD']) !== null) return true;
  const ends = (ask(dir, ['rev-list', '--max-parents=0', 'HEAD']) ?? '').split('\n').filter((line) => line !== '');
  return ends.some((end) => (ask(dir, ['cat-file', 'commit', end]) ?? '').split('\n\n')[0].split('\n').includes(`parent ${commit}`));
};

/** Whether a repository is what `git clone --depth=1` of this address leaves: a clone 0.8.1 of the action made, which has no mark. */
export const looksCloned = (dir, repo) => originOf(dir) === `https://github.com/${repo}.git` && ask(dir, ['rev-parse', '--is-shallow-repository']) === 'true';

/** The refs of its origin a name can stand for, a tag first as git has it, each with the commit it is at. */
const remoteRefs = (dir, name, env) => {
  const branch = name.startsWith('origin/') ? name.slice('origin/'.length) : name;
  const asked = name.startsWith('refs/') ? [name] : [`refs/tags/${name}`, `refs/heads/${name}`, `refs/heads/${branch}`];
  const listed = ask(dir, ['ls-remote', '--quiet', '--', 'origin', ...asked, ...asked.map((ref) => `${ref}^{}`)], env) ?? '';
  const at = new Map(listed.split('\n').filter((line) => line !== '').map((line) => line.split('\t').reverse()));
  return asked.filter((ref) => at.has(ref)).map((ref) => ({ ref, commit: at.get(`${ref}^{}`) ?? at.get(ref) }));
};

/**
 * Brings one commit of its origin into a repository, under the action's own ref
 * and no other. A full history stays full: only one that was already cut short
 * is given the commit alone.
 */
const fetchInto = (dir, from, ref, env) => {
  const shallow = ask(dir, ['rev-parse', '--is-shallow-repository']) === 'true';
  const args = ['--quiet', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules', '--refmap=', ...(shallow ? ['--depth=1'] : [])];
  const fetched = ask(dir, ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', 'fetch', ...args, '--', 'origin', `+${from}:${ref}`], env);
  return fetched === null ? null : commitIn(dir, ref);
};

/**
 * The commit `base` names in the repository of this run: what it has, or else
 * what its origin has, since a checkout fetches one commit unless told
 * otherwise. Null when neither has it.
 */
export const callingBase = (dir, base, ref, env) => {
  const here = commitIn(dir, base);
  if (here !== null) return here;
  if (/^[0-9a-f]{40}$/i.test(base)) return fetchInto(dir, base, ref, env);
  const [found] = remoteRefs(dir, base, env);
  if (found === undefined) return null;
  return commitIn(dir, found.commit) ?? fetchInto(dir, found.ref, ref, env);
};

/** Takes away what an earlier run compared with, so that nothing is compared with it by mistake. */
export const clearBases = (dir) => {
  for (const old of (ask(dir, ['for-each-ref', '--format=%(refname)', BASE_REFS]) ?? '').split('\n')) if (old !== '') ask(dir, ['update-ref', '-d', '--', old]);
};

/** Points the action's ref at a repository's base, or at nothing. Throws when it is left at anything else. */
export const writeBase = (dir, ref, commit) => {
  ask(dir, commit === null ? ['update-ref', '-d', '--', ref] : ['update-ref', '--', ref, commit]);
  if (commitIn(dir, ref) !== commit) throw new Error(`${ref} could not be written in ${dir}`);
};
