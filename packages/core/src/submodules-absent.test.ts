import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { absentSubmodulesBelow, deploymentEntriesOf, ownEntriesOf, rememberServices } from './submodules.js';
import { forgetCheckouts } from './upward-walk.js';

/** How often the disk was asked for a `.git`. */
let asked = 0;
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    existsSync: (path: string): boolean => {
      if (basename(path) === '.git') asked += 1;
      return fs.existsSync(path);
    },
  };
});

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-absent-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  forgetCheckouts();
  rememberServices(join(scratch, 'flowatlas.config.json'), []);
});

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', [...['user.name=Test', 'user.email=test@example.com', 'commit.gpgsign=false', 'protocol.file.allow=always'].flatMap((setting) => ['-c', setting]), ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: join(scratch, 'no-gitconfig'), GIT_CONFIG_NOSYSTEM: '1' },
  });

const repository = (name: string, files: Record<string, string>, submodules: Record<string, string> = {}): string => {
  const dir = join(scratch, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, 'init', '-q');
  for (const [path, from] of Object.entries(submodules)) git(dir, 'submodule', '--quiet', 'add', from, path);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'first');
  return dir;
};

describe('a submodule that is not checked out (R233)', () => {
  it('is known from what the index records, whatever is left on disk', () => {
    const deep = repository('deep', { 'deep.ts': '' });
    const kit = repository('kit', { 'kit.ts': '' }, { deep });
    const shop = repository('shop', { 'apps/web/main.ts': '' }, { 'layers/base': kit, "apps/web/it's": deep });
    git(shop, 'submodule', '--quiet', 'update', '--init', '--recursive');
    const said = (dir: string) => absentSubmodulesBelow(dir).map(({ path, bring }) => [path, bring]);
    expect(said(shop)).toEqual([]);

    git(join(shop, 'layers/base'), 'submodule', '--quiet', 'deinit', '-f', 'deep');
    expect(said(shop)).toEqual([['layers/base/deep', 'git -C layers/base submodule update --init -- deep']]);

    git(shop, 'submodule', '--quiet', 'deinit', '-f', '--all');
    const sha = git(kit, 'rev-parse', 'HEAD').trim();
    expect(absentSubmodulesBelow(shop)[1]).toMatchObject({ path: 'layers/base', superproject: shop, sha });
    expect(said(shop)).toEqual([
      ["apps/web/it's", "git submodule update --init -- 'apps/web/it'\\''s'"],
      ['layers/base', 'git submodule update --init -- layers/base'],
    ]);
    // Asked of a service in a folder of it: what is below that folder, and the path as git takes it there.
    expect(said(join(shop, 'apps/web'))).toEqual([["it's", "git submodule update --init -- 'it'\\''s'"]]);

    // What a tool left there is none of its files; the folder gone is no removal; files put there by hand are read.
    mkdirSync(join(shop, 'layers/base/node_modules/x'), { recursive: true });
    rmSync(join(shop, "apps/web/it's"), { recursive: true });
    expect(said(shop)).toHaveLength(2);
    writeFileSync(join(shop, 'layers/base/kit.ts'), '');
    expect(said(shop).map(([path]) => path)).toEqual(["apps/web/it's"]);
    rmSync(join(shop, 'layers/base'), { recursive: true });

    // Named by no .gitmodules it is missing all the same, and nothing says where it comes from.
    git(shop, 'rm', '-q', '--cached', '.gitmodules');
    rmSync(join(shop, '.gitmodules'));
    expect(said(shop)).toEqual([["apps/web/it's", undefined], ['layers/base', undefined]]);

    // A service, or one the configuration puts apart, is no part of the service around it.
    rememberServices(join(scratch, 'flowatlas.config.json'), [shop, join(shop, 'layers/base')], [[join(shop, "apps/web/it's"), 'apart']]);
    expect(said(shop)).toEqual([]);
    rememberServices(join(scratch, 'flowatlas.config.json'), []);

    // Taken out of the repository, it is gone and not missing.
    git(shop, 'rm', '-q', '--cached', 'layers/base');
    expect(said(shop).map(([path]) => path)).toEqual(["apps/web/it's"]);
  });

  it('costs a repository that has none no look at the disk for each directory', () => {
    const files = Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`src/m${at}/deep/a.ts`, '']));
    const plain = repository('plain', files);
    const walk = (list: typeof ownEntriesOf, dir: string): number =>
      list(dir).reduce((sum, entry) => sum + (entry.isDirectory() && entry.name !== '.git' ? walk(list, join(dir, entry.name)) : 1), 0);
    asked = 0;
    expect(walk(ownEntriesOf, plain)).toBe(41);
    expect(walk(deploymentEntriesOf, plain)).toBe(41);
    expect(absentSubmodulesBelow(plain)).toEqual([]);
    expect(asked).toBeLessThan(5);
  });
});
