import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkChangeAnswer } from '@flowatlas/mcp';
import { loadConfig } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runDiff, type DiffOptions } from '../commands/diff.js';
import { git, makeRepository, nestApp, writeFiles } from '../commands/test-superproject.js';
import { EXIT } from '../exit.js';
import { withLibraries, type LibrariesRead } from './libraries-at-ref.js';
import { withWorktree } from './worktree.js';

/**
 * A service read at a ref with the libraries it keeps as submodules (R233):
 * `src/shared`, which it imports and which keeps `money` in a submodule of its
 * own, and `vendor/theme`, which nothing in it names.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const NOWHERE = '1234567890abcdef1234567890abcdef12345678';
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-libraries-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const shop = join(scratch, 'shop');
const shared = join(shop, 'src', 'shared');
const money = join(shared, 'money');
const theme = join(shop, 'vendor', 'theme');
const config = join(shop, 'flowatlas.config.json');

const prices = (...methods: string[]): string => `import { Injectable } from '@nestjs/common';
import { rounded } from './money/round';
@Injectable()
export class Prices {
  total(): number {
    return rounded(1);
  }
${methods.map((name) => `  ${name}(): number {\n    return 2;\n  }\n`).join('')}}
`;

/** Tags a commit of `repo` recording `path` at `sha`, its checkout left as it was. */
const recorded = (repo: string, tag: string, path: string, sha: string): void => {
  git(repo, 'update-index', '--cacheinfo', `160000,${sha},${path}`);
  git(repo, 'tag', tag, git(repo, 'commit-tree', git(repo, 'write-tree').trim(), '-m', tag).trim());
  git(repo, 'reset', '-q');
};

const diff = (base: string | undefined, options: DiffOptions = {}, head?: string) => runDiff(base, head, { config, ...options }, quiet);
const said = (run: Awaited<ReturnType<typeof diff>>) => run.report.warnings.filter((warning) => !warning.reason.startsWith('node-modules'));

/** Each repository's records of worktrees, its index and configuration, and what git says of its files. */
const state = () =>
  [shop, shared, money, theme].map((repo) => {
    const dir = git(repo, 'rev-parse', '--absolute-git-dir').trim();
    return {
      records: existsSync(join(dir, 'worktrees')) ? readdirSync(join(dir, 'worktrees')) : [],
      config: readFileSync(join(dir, 'config'), 'utf8'),
      head: git(repo, 'rev-parse', 'HEAD'),
      status: git(repo, 'status', '--porcelain'),
    };
  });

beforeAll(() => {
  const sources = join(scratch, '.sources');
  const moneySource = makeRepository(join(sources, 'money'), { 'round.ts': 'export const rounded = (value: number): number => Math.round(value);\n' });
  const sharedSource = makeRepository(join(sources, 'shared'), { 'package.json': { name: 'prices' }, 'prices.ts': prices(), '.gitignore': 'node_modules\n' }, { money: moneySource });
  const themeSource = makeRepository(join(sources, 'theme'), { 'theme.ts': 'export const theme = 1;\n' });
  makeRepository(
    shop,
    {
      ...nestApp('shop', 'carts'),
      '.gitignore': '.flowatlas/\nnode_modules\n',
      'flowatlas.config.json': { services: [{ name: 'shop', repo: '.', type: 'nestjs' }], output: '.flowatlas' },
      // A tsconfig leaving a folder out does not make the folder something it reads.
      'tsconfig.json': { compilerOptions: { target: 'ES2022', module: 'commonjs', experimentalDecorators: true }, include: ['src'], exclude: ['vendor/theme'] },
      'src/app.controller.ts': `import { Controller, Get } from '@nestjs/common';
import { Prices } from './shared/prices';
@Controller('carts')
export class AppController {
  constructor(private readonly prices: Prices) {}
  @Get()
  list() {
    return this.prices.total();
  }
}
`,
      'src/app.module.ts': `import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { Prices } from './shared/prices';
@Module({ controllers: [AppController], providers: [Prices] })
export class AppModule {}
`,
    },
    { 'src/shared': sharedSource, 'vendor/theme': themeSource },
  );
  git(shop, 'submodule', '--quiet', 'update', '--init', '--recursive');
  git(shop, 'tag', 'v1');
  recorded(shop, 'no-shared', 'src/shared', NOWHERE);
  recorded(shop, 'no-theme', 'vendor/theme', NOWHERE);
  // The shared library at a commit whose own `money` is nowhere.
  recorded(shared, 'no-money', 'money', NOWHERE);
  recorded(shop, 'no-money', 'src/shared', git(shared, 'rev-parse', 'no-money').trim());
}, 60_000);

/** Reads the tree at a ref with its libraries, as a side of a comparison does. */
const placedAt = <T>(ref: string, fn: (dir: string, read: LibrariesRead) => T, apart: string[] = []): Promise<T> =>
  withWorktree(shop, git(shop, 'rev-parse', ref).trim(), (tree) => withLibraries(shop, tree, apart, (read) => Promise.resolve(fn(tree.dir, read))));

describe('the tree of a service read at a commit', () => {
  it('holds each library at the commit it records, a nested one too, and leaves nothing behind', async () => {
    const before = state();
    await placedAt('v1', (dir, read) => {
      expect([read.hole, read.whole]).toEqual([undefined, true]);
      expect(readFileSync(join(dir, 'src/shared/prices.ts'), 'utf8')).toBe(prices());
      expect(existsSync(join(dir, 'src/shared/money/round.ts'))).toBe(true);
      for (const path of ['src/shared', 'src/shared/money', 'vendor/theme']) expect(existsSync(join(dir, path, '.git'))).toBe(true);
    });
    expect(state()).toEqual(before);
  });

  it('leaves nothing behind after a reading that fails', async () => {
    const before = state();
    await expect(
      placedAt('v1', () => {
        throw new Error('unreadable');
      }),
    ).rejects.toThrow('unreadable');
    expect(state()).toEqual(before);
    expect(state().map(({ records }) => records)).toEqual([[], [], [], []]);
  });

  it('gives a library its installed packages, and takes the link away', async () => {
    mkdirSync(join(shared, 'node_modules', 'left'), { recursive: true });
    try {
      await placedAt('v1', (dir) => expect(existsSync(join(dir, 'src/shared/node_modules/left'))).toBe(true));
      expect(existsSync(join(shared, 'node_modules', 'left'))).toBe(true);
    } finally {
      rmSync(join(shared, 'node_modules'), { recursive: true });
    }
  });

  it('leaves out a submodule that is a service of its own', async () => {
    await placedAt('v1', (dir, read) => {
      expect(readdirSync(join(dir, 'vendor/theme'))).toEqual([]);
      expect([read.hole, read.whole]).toEqual([undefined, true]);
    }, [theme]);
  });

  it('names the missing library the service reads, itself or through another, and not one it does not name', async () => {
    await placedAt('no-shared', (_, { hole }) => expect(hole).toMatchObject({ path: 'src/shared', sha: NOWHERE, why: 'commit-missing', dir: shared }));
    await placedAt('no-money', (_, { hole }) => expect(hole).toMatchObject({ path: 'src/shared/money', sha: NOWHERE, dir: money }));
    // It is not there, so the graph is not whole; nothing reads it, so the service is.
    await placedAt('no-theme', (_, read) => expect([read.hole, read.whole]).toEqual([undefined, false]));
  });

  it('tells a library from a package or a word of the same name', async () => {
    const root = join(scratch, 'naming');
    const source = makeRepository(join(scratch, '.sources', 'core'), { 'index.ts': 'export {};\n' });
    makeRepository(root, { 'package.json': { dependencies: { '@angular/core': '17.0.0' } } }, { 'vendor/core': source });
    recorded(root, 'gone', 'vendor/core', NOWHERE);
    const read = async (files: Record<string, unknown>): Promise<boolean> =>
      withWorktree(root, git(root, 'rev-parse', 'gone').trim(), async (tree) => {
        writeFiles(tree.dir, files);
        git(tree.dir, 'add', '-A', '--', ...Object.keys(files));
        return withLibraries(root, tree, [], ({ hole }) => Promise.resolve(hole !== undefined));
      });
    expect(await read({ 'src/a.ts': "import { Component } from '@angular/core';\n// the core of it\n" })).toBe(false);
    expect(await read({ 'src/a.ts': "import { a } from './core/a';\n" })).toBe(false);
    expect(await read({ 'src/a.ts': "import { a } from '../vendor/core/a';\n" })).toBe(true);
    expect(await read({ 'src/a.ts': "import { a } from '@/core/a';\n" })).toBe(true);
    expect(await read({ 'tsconfig.json': { compilerOptions: { paths: { kit: ['./vendor/core/index.ts'] } } } })).toBe(true);
    expect(await read({ 'package.json': { workspaces: ['vendor/*'] } })).toBe(true);
    expect(await read({ 'main.tf': 'module "net" {\n  source = "./vendor/core"\n}\n' })).toBe(true);
  }, 60_000);
});

describe('a comparison of a service with libraries', () => {
  it('shows a library moved between the two sides as a change, at the commit each records', async () => {
    writeFileSync(join(shared, 'prices.ts'), prices('discount'));
    git(shared, 'commit', '-qam', 'discount');
    git(shop, 'commit', '-qam', 'move the library');
    git(shop, 'tag', 'v2');
    const { report } = await diff('v1');
    expect(report.nodes.added).toEqual(['shop#src/shared/prices.ts:Prices.discount']);
    expect(report.nodes.removed).toEqual([]);
    // Both sides at a ref, from what the first run kept and what it reads now.
    expect((await diff('v1', {}, 'v2')).report.nodes.added).toEqual(report.nodes.added);
    expect((await diff('v2')).report.nodes.added).toEqual([]);
  }, 120_000);

  it('compares nothing in a service whose library is not here at that commit, and passes no gate', async () => {
    const before = state();
    for (const _ of ['first', 'and again, with nothing kept from it']) {
      const run = await diff('no-shared', { failOnContractBreak: true });
      expect(said(run)).toEqual([
        {
          reason: 'ref-not-found',
          service: 'shop',
          message: 'shop: it reads src/shared, a submodule recorded at 12345678 for no-shared, a commit that is not in this checkout, so it was not compared and is assumed unchanged',
          hint: `Fetch it first: git -C src/shared fetch origin ${NOWHERE}`,
        },
      ]);
      expect(run.report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
      expect(run.exitCode).toBe(EXIT.failed);
    }
    expect(state()).toEqual(before);
  }, 120_000);

  it('compares it when the library that is not here is one it does not read, and keeps no such graph', async () => {
    const run = await diff('no-theme', { failOnContractBreak: true });
    expect(said(run)).toEqual([]);
    expect(run.exitCode).toBe(EXIT.ok);
    expect(run.report.base.services['shop']?.cached).toBe(false);
    expect((await diff('no-theme')).report.base.services['shop']?.cached).toBe(false);
  }, 120_000);

  it('says how to check out a library that is not', async () => {
    // As a clone made without its submodules has it: an empty folder, and git knowing the name.
    renameSync(shared, `${shared}-aside`);
    mkdirSync(shared);
    try {
      await buildProject({ config });
      const run = await diff('v1');
      expect(said(run)).toMatchObject([{ reason: 'ref-not-found', message: expect.stringContaining('and it is not checked out'), hint: 'If the service does not need it, set "submodules": { "src/shared": "apart" } in its entry in flowatlas.config.json; otherwise check it out first: git -C . submodule update --init -- src/shared' }]);
      expect(run.report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
      const check = await checkWorkingTree(loadConfig(config), { base: 'v1' });
      expect(checkChangeAnswer(check, { maxNodes: 10 })).toMatchObject({ verdict: 'unknown' });
      expect(check.report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
      // Nor against the graph built here, which has no more of it: what it would say of a change nobody can see.
      expect(checkChangeAnswer(await checkWorkingTree(loadConfig(config), { services: ['shop'] }), { maxNodes: 10 })).toMatchObject({ verdict: 'unknown' });
    } finally {
      rmSync(shared, { recursive: true });
      renameSync(`${shared}-aside`, shared);
    }
  }, 120_000);

  it('refuses an environment whose pin needs such a library, and reads one that has it', async () => {
    await expect(diff(undefined, { env: 'prod', pin: ['shop=no-shared'] })).rejects.toMatchObject({
      message: expect.stringContaining('shop: it reads src/shared, a submodule recorded at 12345678 for no-shared'),
    });
    const { report } = await diff(undefined, { env: 'prod', pin: ['shop=v1'] });
    expect(report.nodes.added).toEqual(['shop#src/shared/prices.ts:Prices.discount']);
  }, 120_000);

  it('check-change answers unknown for it', async () => {
    await buildProject({ config });
    const check = await checkWorkingTree(loadConfig(config), { base: 'no-shared' });
    expect(check.report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
    expect(checkChangeAnswer(check, { maxNodes: 10 })).toMatchObject({ verdict: 'unknown' });
  }, 120_000);

  it('reads a library the working tree no longer has, from what git kept of it', async () => {
    git(shop, 'rm', '-q', '-f', 'vendor/theme');
    try {
      await placedAt('v1', (dir, read) => {
        expect(existsSync(join(dir, 'vendor/theme/theme.ts'))).toBe(true);
        expect([read.hole, read.whole]).toEqual([undefined, true]);
      });
      expect(readdirSync(join(shop, '.git/modules/vendor/theme')).includes('worktrees')).toBe(false);
    } finally {
      git(shop, 'reset', '-q', '--hard');
    }
  });
});
