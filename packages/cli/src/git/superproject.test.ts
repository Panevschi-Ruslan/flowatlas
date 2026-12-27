import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LoadedConfig } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commitAtRef, extentOf, superprojectOf, superprojectsOf, withoutRepository } from './superproject.js';
import { commitAll, gitIn, newRepository } from './test-submodules.js';
import { withWorktree } from './worktree.js';

/**
 * What a ref names for a service that is a git submodule (R233): a shop whose
 * `services/api` is a submodule, and whose `services/api/shared/money` is a
 * submodule of that one.
 */
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-superproject-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const shop = join(scratch, 'shop');
const api = join(shop, 'services', 'api');
const money = join(api, 'shared', 'money');
const alone = join(scratch, 'alone');
/** A project of the shop as a whole. */
const WHOLE = [shop, api];
const NOWHERE = '1234567890abcdef1234567890abcdef12345678';

/** Tags a commit of `repo` that records `path` at `sha`, or has nothing there, leaving the checkout as it was. */
const recorded = (repo: string, tag: string, path: string, sha: string | null): void => {
  if (sha === null) gitIn(repo, 'update-index', '--force-remove', path);
  else gitIn(repo, 'update-index', '--cacheinfo', `160000,${sha},${path}`);
  const tree = gitIn(repo, 'write-tree');
  gitIn(repo, 'tag', tag, gitIn(repo, 'commit-tree', tree, '-m', tag));
  gitIn(repo, 'reset', '-q');
};

let apiFirst: string;
let apiSecond: string;
let moneyFirst: string;
let moneySecond: string;

beforeAll(() => {
  for (const name of ['money', 'api']) {
    mkdirSync(join(scratch, 'upstream', name), { recursive: true });
    writeFileSync(join(scratch, 'upstream', name, 'index.ts'), 'export const one = 1;\n');
  }
  moneyFirst = newRepository(join(scratch, 'upstream', 'money'));
  newRepository(join(scratch, 'upstream', 'api'));
  newRepository(alone);
  gitIn(join(scratch, 'upstream', 'api'), 'submodule', '--quiet', 'add', join(scratch, 'upstream', 'money'), 'shared/money');
  apiFirst = commitAll(join(scratch, 'upstream', 'api'), 'money');

  mkdirSync(join(shop, 'services'), { recursive: true });
  gitIn(shop, 'init', '-q', '-b', 'main');
  gitIn(shop, 'submodule', '--quiet', 'add', join(scratch, 'upstream', 'api'), 'services/api');
  gitIn(shop, 'submodule', '--quiet', 'update', '--init', '--recursive');
  commitAll(shop, 'first');
  gitIn(shop, 'tag', 'release-1');

  // Both submodules one commit on, on their own `main`, and recorded all the way up on a branch of the shop's alone.
  gitIn(money, 'checkout', '-q', '-B', 'main');
  writeFileSync(join(money, 'index.ts'), 'export const two = 2;\n');
  moneySecond = commitAll(money, 'second');
  gitIn(api, 'checkout', '-q', '-B', 'main');
  apiSecond = commitAll(api, 'second');
  gitIn(shop, 'checkout', '-q', '-b', 'next');
  commitAll(shop, 'second');
}, 60_000);

describe('a submodule and its superproject', () => {
  it('names the superproject and the path in it, at every level, and none for a repository of its own', () => {
    expect(superprojectOf(api, WHOLE)).toEqual({ dir: shop, path: 'services/api' });
    expect(superprojectsOf(money, WHOLE)).toEqual([
      { dir: api, path: 'shared/money' },
      { dir: shop, path: 'services/api' },
    ]);
    expect(superprojectOf(join(api, 'shared'), WHOLE)).toEqual({ dir: shop, path: 'services/api' });
    expect(superprojectOf(alone, WHOLE)).toBeUndefined();
    expect(superprojectOf(shop, WHOLE)).toBeUndefined();
  });
});

describe('the commit a ref names for a service', () => {
  it('is the one the superproject records, not the submodule\'s own branch of that name', () => {
    expect(gitIn(api, 'rev-parse', 'main')).toBe(apiSecond);
    expect(commitAtRef(api, 'main', WHOLE)).toEqual({ kind: 'commit', sha: apiFirst });
    expect(commitAtRef(api, 'HEAD', WHOLE)).toEqual({ kind: 'commit', sha: apiSecond });
    // A ref only the superproject has.
    expect(commitAtRef(api, 'release-1', WHOLE)).toEqual({ kind: 'commit', sha: apiFirst });
  });

  it('is read through each level for a submodule in a submodule', () => {
    expect(commitAtRef(money, 'main', WHOLE)).toEqual({ kind: 'commit', sha: moneyFirst });
    expect(commitAtRef(money, 'next', WHOLE)).toEqual({ kind: 'commit', sha: moneySecond });
  });

  it('is the submodule\'s own, and said to be, when the superproject has no such ref', () => {
    gitIn(api, 'tag', 'api-only', apiFirst);
    expect(commitAtRef(api, 'api-only', WHOLE)).toEqual({ kind: 'own-ref', sha: apiFirst });
    // Of a nested one, the nearest superproject that has the ref is asked.
    expect(commitAtRef(money, 'api-only', WHOLE)).toEqual({ kind: 'commit', sha: moneyFirst });
    expect(commitAtRef(api, 'no-such', WHOLE)).toEqual({ kind: 'no-such-ref', submodule: true });
    expect(commitAtRef(alone, 'no-such', WHOLE)).toEqual({ kind: 'no-such-ref', submodule: false });
  });

  it('is unchanged for a repository that is no submodule', () => {
    expect(commitAtRef(alone, 'main', WHOLE)).toEqual({ kind: 'commit', sha: gitIn(alone, 'rev-parse', 'main') });
  });

  it('says a recorded commit that is not on disk, and which repository lacks it', () => {
    recorded(shop, 'unfetched', 'services/api', NOWHERE);
    const missing = { kind: 'missing', sha: NOWHERE, path: 'services/api', repo: api };
    expect(commitAtRef(api, 'unfetched', WHOLE)).toEqual(missing);
    expect(commitAtRef(money, 'unfetched', WHOLE)).toEqual(missing);
  });

  it('says a path the superproject does not have there, and one that was plain files', () => {
    recorded(shop, 'before-api', 'services/api', null);
    expect(commitAtRef(api, 'before-api', WHOLE)).toEqual({ kind: 'absent', path: 'services/api' });
    const blob = gitIn(shop, 'hash-object', '-w', '.gitmodules');
    gitIn(shop, 'update-index', '--force-remove', 'services/api');
    gitIn(shop, 'update-index', '--add', '--cacheinfo', `100644,${blob},services/api/index.ts`);
    gitIn(shop, 'tag', 'one-repository', gitIn(shop, 'commit-tree', gitIn(shop, 'write-tree'), '-m', 'files'));
    gitIn(shop, 'reset', '-q');
    expect(commitAtRef(api, 'one-repository', WHOLE)).toEqual({ kind: 'not-a-submodule', path: 'services/api' });
  });

  it('follows a submodule that was moved, by the name it keeps', () => {
    const moved = join(scratch, 'moved');
    gitIn(scratch, 'clone', '-q', '--branch', 'main', '--recurse-submodules', shop, moved);
    gitIn(moved, 'mv', 'services/api', 'apps-api');
    commitAll(moved, 'move');
    expect(commitAtRef(join(moved, 'apps-api'), 'release-1', [moved])).toEqual({ kind: 'commit', sha: apiFirst });
  });
});

describe('a project that does not reach outside a submodule', () => {
  it('means that submodule\'s own refs, and no fallback', () => {
    for (const extent of [[api], [join(api, 'shared'), api]]) {
      expect(superprojectOf(api, extent)).toBeUndefined();
      expect(commitAtRef(api, 'main', extent)).toEqual({ kind: 'commit', sha: apiSecond });
      expect(commitAtRef(api, 'release-1', extent)).toEqual({ kind: 'no-such-ref', submodule: false });
    }
    // One place outside it, the configuration's or a service's, and the shop's refs count again.
    expect(commitAtRef(api, 'main', [api, join(shop, 'services', 'web')])).toEqual({ kind: 'commit', sha: apiFirst });
    // A name that only starts like the submodule's is outside it.
    expect(commitAtRef(api, 'main', [`${api}-old`])).toEqual({ kind: 'commit', sha: apiFirst });
  });

  it('is decided level by level: inside the outer submodule and across its inner one, the outer\'s refs', () => {
    expect(superprojectsOf(money, [api, money])).toEqual([{ dir: api, path: 'shared/money' }]);
    // The api's own `main` records the second commit; the shop's `main` leads to the first.
    expect(commitAtRef(money, 'main', [api, money])).toEqual({ kind: 'commit', sha: moneySecond });
    expect(commitAtRef(money, 'main', WHOLE)).toEqual({ kind: 'commit', sha: moneyFirst });
  });

  it('compares real paths, of a configured directory that is not on disk too', () => {
    const alias = join(scratch, 'alias');
    symlinkSync(shop, alias, 'junction');
    const loaded = (root: string, ...repos: string[]) =>
      ({ rootDir: root, config: { services: repos.map((repo) => ({ name: repo, repo })) }, repoDir: (service: { repo: string }) => join(root, service.repo) }) as unknown as LoadedConfig;
    expect(extentOf(loaded(join(alias, 'services', 'api'), '.', 'not-here'))).toEqual([api, api, join(api, 'not-here')]);
    expect(superprojectOf(api, extentOf(loaded(join(alias, 'services', 'api'), '.', 'not-here')))).toBeUndefined();
  });
});

describe('a worktree of a submodule', () => {
  const gitDir = (): string => gitIn(api, 'rev-parse', '--absolute-git-dir');
  const state = () => ({
    status: gitIn(api, 'status', '--porcelain'),
    head: gitIn(api, 'rev-parse', 'HEAD'),
    index: readFileSync(join(gitDir(), 'index')),
    config: readFileSync(join(gitDir(), 'config'), 'utf8'),
    shop: gitIn(shop, 'status', '--porcelain'),
  });
  const records = (): string[] => (existsSync(join(gitDir(), 'worktrees')) ? readdirSync(join(gitDir(), 'worktrees')) : []);

  it('is that commit\'s files, and leaves no record, checkout, index or configuration changed', async () => {
    const before = state();
    let dir = '';
    await withWorktree(api, apiFirst, async (checkout) => {
      dir = checkout.dir;
      expect(gitIn(dir, 'rev-parse', 'HEAD')).toBe(apiFirst);
      expect(records()).toHaveLength(1);
    });
    expect(existsSync(dir)).toBe(false);
    expect(records()).toEqual([]);
    expect(state()).toEqual(before);
  });

  it('leaves none after a reading that fails either', async () => {
    const before = state();
    await expect(withWorktree(api, apiFirst, () => Promise.reject(new Error('unreadable')))).rejects.toThrow('unreadable');
    expect(records()).toEqual([]);
    expect(state()).toEqual(before);
  });
});

it('takes the repository a hook runs in out of an environment, and nothing else', () => {
  expect(withoutRepository({ PATH: 'bin', GIT_DIR: 'x', GIT_INDEX_FILE: 'y', GIT_SSH_COMMAND: 'ssh' })).toEqual({ PATH: 'bin', GIT_SSH_COMMAND: 'ssh' });
});
