import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CONFIG_FILENAME, FlowatlasError, loadConfig } from '@flowatlas/core';
import { afterEach, describe, expect, it } from 'vitest';
import { ownBin } from '../own-path.js';
import { UNKNOWN_TYPE } from '../stacks.js';
import { defaultScanDir, repoPathFor, runInit, scanCandidates, scanDirectory, suggestName } from './init.js';
import { angularApp, git, makeRepository, makeSuperproject, nestApp, toolRoot, writeFiles } from './test-superproject.js';

const temporary: string[] = [];

const makeRoot = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'flowatlas-init-'));
  temporary.push(dir);
  return dir;
};

const makeRepo = (root: string, dir: string, pkg: Record<string, unknown>): string => {
  const path = join(root, dir);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'package.json'), JSON.stringify(pkg, null, 2));
  return path;
};

/** A workspace with the tool in `flowatlas/` and repositories beside it. */
const makeWorkspace = (): { root: string; configDir: string; out: string } => {
  const root = makeRoot();
  const configDir = join(root, 'flowatlas');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, 'package.json'), JSON.stringify({ name: 'flowatlas' }));
  return { root, configDir, out: join(configDir, CONFIG_FILENAME) };
};

const silent = (): ((message: string) => void) => () => undefined;

afterEach(() => {
  while (temporary.length > 0) {
    const dir = temporary.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

describe('suggestName', () => {
  it('drops the scope from a package name', () => {
    expect(suggestName({ name: '@project/orders' }, '/repos/orders-service')).toBe('orders');
  });

  it('uses an unscoped package name as is', () => {
    expect(suggestName({ name: 'orders' }, '/repos/x')).toBe('orders');
  });

  it('falls back to the directory name', () => {
    expect(suggestName({}, '/repos/orders-service')).toBe('orders-service');
  });
});

describe('scanCandidates', () => {
  it('finds sibling repositories and skips the tool itself', () => {
    const { root, configDir } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api', dependencies: { '@nestjs/core': '10.0.0' } });
    makeRepo(root, 'web', { name: 'web', dependencies: { '@angular/core': '17.0.0' } });
    const found = scanCandidates(root, configDir);
    expect(found.map((c) => c.name)).toEqual(['api', 'web']);
    expect(found.map((c) => c.repo)).toEqual(['../api', '../web']);
  });

  it('offers a worker on a broker client alone as a worker, and a framework beside one as the framework (P415)', () => {
    const { root, configDir } = makeWorkspace();
    makeRepo(root, 'billing', { name: 'billing', dependencies: { kafkajs: '2.2.4' } });
    makeRepo(root, 'api', { name: 'api', dependencies: { express: '4.19.0', kafkajs: '2.2.4' } });
    makeRepo(root, 'cache', { name: 'cache', dependencies: { ioredis: '5.4.1' } });
    expect(scanCandidates(root, configDir).map((c) => [c.name, c.type])).toEqual([
      ['api', 'express'],
      ['billing', 'worker'],
      ['cache', UNKNOWN_TYPE],
    ]);
  });

  it('ignores directories without a manifest and the usual noise', () => {
    const { root, configDir } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api' });
    mkdirSync(join(root, 'notes'));
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'node_modules', 'package.json'), '{"name":"nm"}');
    mkdirSync(join(root, '.hidden'));
    writeFileSync(join(root, '.hidden', 'package.json'), '{"name":"h"}');
    expect(scanCandidates(root, configDir).map((c) => c.name)).toEqual(['api']);
  });

  it('reports a directory that cannot be read', () => {
    const { configDir } = makeWorkspace();
    expect(() => scanCandidates(join(configDir, 'nope'), configDir)).toThrow(FlowatlasError);
  });

  /**
   * R107: `init --dir .` on a video platform wrote one service and left out the Angular
   * client that is half the repository. The two halves were declared all along,
   * in `pnpm-workspace.yaml`, so what the command had to learn was to read it.
   */
  it('suggests one service per application of a workspace, and no libraries', () => {
    const { root, configDir } = makeWorkspace();
    const repo = makeRepo(root, 'product', {
      name: 'product',
      // At the root, where a repository with one deployable server usually keeps
      // them. The server's own manifest declares nothing.
      dependencies: { express: '4.19.0' },
    });
    writeFileSync(
      join(repo, 'pnpm-workspace.yaml'),
      ['packages:', '  - server', '  - client', "  - 'packages/*'", ''].join('\n'),
    );
    makeRepo(repo, 'server', { name: '@product/server', exports: { './*': './dist/*' } });
    makeRepo(repo, 'client', {
      name: '@product/client',
      devDependencies: { '@angular/core': '17.0.0' },
    });
    makeRepo(repo, 'packages/models', { name: '@product/models', main: 'dist/index.js' });

    const found = scanCandidates(root, configDir);
    expect(found.map((c) => [c.name, c.repo, c.type])).toEqual([
      ['client', '../product/client', 'angular'],
      ['server', '../product/server', 'express'],
    ]);
  });

  /**
   * R192: a member that is a workspace of applications - its folder keeps the
   * framework for the applications below it, themselves members through a
   * pattern of their own - was offered beside them and read their code again.
   */
  const nestedServerWorkspace = (): { root: string; configDir: string; repo: string } => {
    const { root, configDir } = makeWorkspace();
    const repo = makeRepo(root, 'shop', { name: 'shop', private: true });
    writeFileSync(
      join(repo, 'pnpm-workspace.yaml'),
      ['packages:', '  - "apps/*"', '  - "apps/server/apps/*"', '  - "apps/server/libs/*"', ''].join('\n'),
    );
    makeRepo(repo, 'apps/web', { name: '@shop/web', dependencies: { react: '18.0.0' } });
    makeRepo(repo, 'apps/server', {
      name: '@shop/server',
      scripts: { dev: 'turbo run dev --filter=@shop/gateway' },
      dependencies: { '@nestjs/core': '11.0.0', '@nestjs/common': '11.0.0' },
    });
    for (const app of ['gateway', 'orders-worker']) {
      makeRepo(repo, `apps/server/apps/${app}`, {
        name: `@shop/${app}`,
        scripts: { start: 'node dist/main.js' },
        dependencies: { '@nestjs/core': '11.0.0' },
      });
      mkdirSync(join(repo, `apps/server/apps/${app}/src`), { recursive: true });
      writeFileSync(join(repo, `apps/server/apps/${app}/src/main.ts`), 'await NestFactory.create(AppModule);\n');
    }
    makeRepo(repo, 'apps/server/libs/auth', { name: '@shop/auth', main: 'dist/index.js' });
    return { root, configDir, repo };
  };

  it('offers the applications below a member that holds them, not the member (R192)', () => {
    const { root, configDir } = nestedServerWorkspace();
    const notes: string[] = [];
    const found = scanCandidates(root, configDir, notes);
    expect(found.map((c) => [c.name, c.repo, c.type])).toEqual([
      ['gateway', '../shop/apps/server/apps/gateway', 'nestjs'],
      ['orders-worker', '../shop/apps/server/apps/orders-worker', 'nestjs'],
      ['web', '../shop/apps/web', 'react'],
    ]);
    expect(notes).toContain(
      'Took 1 workspace member(s) for workspaces of applications, not services: server (../shop/apps/server, holding gateway, orders-worker). ' +
        'Each keeps the dependencies of the applications below it and no entry file of its own starts one; add it with `flowatlas link <dir>` if it is an application.',
    );
  });

  it('still offers a member holding applications when an entry of its own starts one (R192)', () => {
    const { root, configDir, repo } = nestedServerWorkspace();
    writeFileSync(join(repo, 'apps/server/main.ts'), 'NestFactory.create(AppModule).then((app) => app.listen(3000));\n');
    const notes: string[] = [];
    const found = scanCandidates(root, configDir, notes);
    expect(found.map((c) => c.name)).toEqual(['gateway', 'orders-worker', 'server', 'web']);
    // Its whole folder is its code, and the build leaves the applications' out
    // of it (R205), so nothing is said of reading them again.
    expect(notes.join('\n')).not.toContain('workspaces of applications');
    expect(notes.join('\n')).not.toContain('read again');
  });

  it('says nothing more of a member holding applications whose own code is kept apart from them (R192)', () => {
    const { root, configDir, repo } = nestedServerWorkspace();
    mkdirSync(join(repo, 'apps/server/src'), { recursive: true });
    writeFileSync(join(repo, 'apps/server/src/main.ts'), 'await NestFactory.create(AppModule);\n');
    const notes: string[] = [];
    expect(scanCandidates(root, configDir, notes).map((c) => c.name)).toEqual(['gateway', 'orders-worker', 'server', 'web']);
    expect(notes.join('\n')).not.toContain('server (');
  });

  it('suggests a single-package repository exactly as it did before', () => {
    const { root, configDir } = makeWorkspace();
    makeRepo(root, 'orders', { name: 'orders', dependencies: { '@nestjs/core': '10.0.0' } });
    makeRepo(root, 'notes', { name: 'notes', dependencies: { lodash: '4.0.0' } });

    expect(scanCandidates(root, configDir).map((c) => [c.name, c.repo, c.type])).toEqual([
      ['notes', '../notes', UNKNOWN_TYPE],
      ['orders', '../orders', 'nestjs'],
    ]);
  });

  // A repository of nothing but libraries still has code worth reading, and
  // offering nothing at all would be a worse answer than offering the whole.
  it('falls back to the whole repository when no member looks like an application', () => {
    const { root, configDir } = makeWorkspace();
    const repo = makeRepo(root, 'toolkit', {
      name: 'toolkit',
      workspaces: ['packages/*'],
    });
    makeRepo(repo, 'packages/parse', { name: '@toolkit/parse', main: 'dist/index.js' });

    expect(scanCandidates(root, configDir).map((c) => c.repo)).toEqual(['../toolkit']);
  });

  it('tells two members of the same name apart by the scope they declared', () => {
    const { root, configDir } = makeWorkspace();
    const repo = makeRepo(root, 'product', { name: 'product', workspaces: ['apps/*'] });
    makeRepo(repo, 'apps/shop', { name: '@shop/web', dependencies: { next: '15.0.0' } });
    makeRepo(repo, 'apps/admin', { name: '@admin/web', dependencies: { next: '15.0.0' } });

    // Sorted by name and then by where it is, so `apps/admin` comes first and
    // keeps the plain suggestion; the second gets its scope back.
    expect(scanCandidates(root, configDir).map((c) => [c.name, c.repo])).toEqual([
      ['web', '../product/apps/admin'],
      ['shop-web', '../product/apps/shop'],
    ]);
  });
});

describe('runInit', () => {
  /**
   * The first build of a fresh project failed on every service, and the error
   * told the reader to re-run the command that had just written the file.
   *
   * `init` computed each repository path relative to the directory it was
   * handed; `build` resolved them against the directory that file turned out to
   * be in. Where the two are separated by a symbolic link they differ by
   * however many levels the link skips, and on macOS `/tmp` is such a link, so
   * anyone who pointed `--out` there got a configuration that could not load.
   */
  it('writes paths that load, even reached through a link', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api', dependencies: { '@nestjs/core': '10.0.0' } });

    const linked = join(makeRoot(), 'by-another-name');
    // A junction on Windows, which needs no privilege a directory link does (P199).
    symlinkSync(join(out, '..'), linked, process.platform === 'win32' ? 'junction' : 'dir');

    const result = await runInit({
      dir: root,
      out: join(linked, CONFIG_FILENAME),
      yes: true,
      print: silent(),
    });

    expect(result.config.services[0]?.repo).toBe('../api');
    expect(() => loadConfig(result.configPath)).not.toThrow();
  });

  it('writes a configuration that the loader accepts', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api', dependencies: { '@nestjs/core': '10.0.0' } });
    makeRepo(root, 'web', { name: 'web', dependencies: { '@angular/core': '17.0.0' } });

    const result = await runInit({ dir: root, out, yes: true, print: silent() });

    // `realpath`, not `resolve`: the path the caller typed may go through a
    // link, and every repo path in the file is written relative to where the
    // file really is so that `build` resolves them to the same place.
    expect(result.configPath).toBe(realpathSync(resolve(out)));
    expect(result.config.services).toEqual([
      { name: 'api', repo: '../api', type: 'nestjs' },
      { name: 'web', repo: '../web', type: 'angular' },
    ]);
    expect(result.config.output).toBe('.flowatlas');
    expect(result.config.adapters).toEqual({
      auto: true,
      force: {},
      entry: { registries: [], http: [], procedures: [] },
      broker: { custom: [] },
      starters: [],
      http: { clients: [] },
      infra: { modules: [] },
      db: { localBaseClasses: [], tables: [] },
      frontend: { localClientClasses: [] },
    });

    const loaded = loadConfig(out);
    expect(loaded.config.services).toHaveLength(2);
    expect(loaded.repoDir('api')).toBe(join(root, 'api'));
  });

  it('names the packages of the workspace that services declare, and no service, no settings of a tool nor a package nobody uses (R235)', async () => {
    const root = makeRoot();
    makeRepo(root, '.', { name: 'shop', workspaces: ['apps/*', 'packages/*'] });
    const sources: Record<string, string> = { contracts: 'index.ts', core: 'index.ts', unused: 'index.ts', 'eslint-config': 'index.ts', base: 'vitest.config.ts', presets: 'index.js' };
    for (const [name, source] of Object.entries(sources)) {
      writeFileSync(join(makeRepo(root, `packages/${name}`, { name: `@shop/${name}`, ...(name === 'contracts' ? { dependencies: { '@shop/core': 'workspace:*' } } : {}) }), source), 'export {};\n');
    }
    const nest = { '@nestjs/core': '10.0.0' };
    const tools = Object.fromEntries(['eslint-config', 'base', 'presets'].map((name) => [`@shop/${name}`, 'workspace:*']));
    makeRepo(root, 'apps/catalog', { name: '@shop/catalog', dependencies: { ...nest, '@shop/contracts': 'workspace:*' }, devDependencies: tools });
    makeRepo(root, 'apps/orders', { name: '@shop/orders', dependencies: { ...nest, '@shop/catalog': 'workspace:*', '@shop/contracts': 'workspace:*' } });

    const { config } = await runInit({ dir: root, out: join(root, CONFIG_FILENAME), yes: true, print: silent() });
    expect(config.services.map(({ name }) => name)).toEqual(['catalog', 'orders']);
    expect(config.sharedPackages).toEqual(['@shop/contracts', '@shop/core']);
  });

  it('writes valid JSON ending in a newline', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api' });
    await runInit({ dir: root, out, yes: true, print: silent() });
    const text = readFileSync(out, 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    expect(() => JSON.parse(text)).not.toThrow();
  });

  it('keeps a repository whose type it could not guess, marked as unknown', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'tooling', { name: 'tooling', dependencies: { lodash: '4.0.0' } });
    const result = await runInit({ dir: root, out, yes: true, print: silent() });
    expect(result.config.services[0]).toEqual({
      name: 'tooling',
      repo: '../tooling',
      type: UNKNOWN_TYPE,
    });
  });

  it('names a framework it has no reader for, and says the repository is left out', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api', dependencies: { astro: '4.16.0' } });
    const messages: string[] = [];
    const result = await runInit({ dir: root, out, yes: true, print: (m) => messages.push(m) });
    // The configuration still holds it: a repository nobody can read is still a
    // repository of this project, and `type` is an open string.
    expect(result.config.services[0]).toEqual({ name: 'api', repo: '../api', type: UNKNOWN_TYPE });
    const said = messages.join('\n');
    expect(said).toContain('No reader yet for: api (Astro)');
    expect(said).toContain('contribute nothing to the graph');
    expect(said).not.toContain('Could not tell the type of');
  });

  it('still says it could not tell, when the manifest gave nothing away', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'tooling', { name: 'tooling', dependencies: { lodash: '4.0.0' } });
    const messages: string[] = [];
    await runInit({ dir: root, out, yes: true, print: (m) => messages.push(m) });
    const said = messages.join('\n');
    expect(said).toContain('Could not tell the type of: tooling');
    expect(said).not.toContain('No reader yet');
  });

  // R182: an empty configuration was written without a word, and the build of
  // it then read as normal. Now nothing is written unless --force asks for it.
  it('says where it looked and writes nothing when there is nothing to find', async () => {
    const { root, out } = makeWorkspace();
    const run = runInit({ dir: root, out, yes: true, print: silent() });
    await expect(run).rejects.toThrow(/No repository found to read: looked at the 1 folder\(s\) directly under/);
    await expect(runInit({ dir: root, out, yes: true, print: silent() })).rejects.toMatchObject({ code: 'init-found-nothing', hint: expect.stringContaining('--force') });
    expect(existsSync(out)).toBe(false);
  });

  it('writes the empty configuration when --force asks for it', async () => {
    const { root, out } = makeWorkspace();
    const messages: string[] = [];
    const result = await runInit({ dir: root, out, yes: true, force: true, print: (m) => messages.push(m) });
    expect(result.config.services).toEqual([]);
    expect(messages.join(' ')).toContain('No repositories found');
    expect(loadConfig(out).config.services).toEqual([]);
  });

  it('refuses to overwrite an existing configuration', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api' });
    await runInit({ dir: root, out, yes: true, print: silent() });
    await expect(runInit({ dir: root, out, yes: true, print: silent() })).rejects.toThrow(
      FlowatlasError,
    );
  });

  it('overwrites when told to', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api' });
    await runInit({ dir: root, out, yes: true, print: silent() });
    makeRepo(root, 'web', { name: 'web' });
    const again = await runInit({ dir: root, out, yes: true, force: true, print: silent() });
    expect(again.config.services.map((s) => s.name)).toEqual(['api', 'web']);
  });

  it('lists what it wrote', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api', dependencies: { '@nestjs/core': '10.0.0' } });
    const messages: string[] = [];
    await runInit({ dir: root, out, yes: true, print: (m) => messages.push(m) });
    const printed = messages.join('\n');
    expect(printed).toContain('1 service(s)');
    expect(printed).toContain('api');
    expect(printed).toContain('../api');
  });
});

describe('init --agents --review-skill (P431)', () => {
  const REVIEW = join('.claude', 'skills', 'flowatlas-review-change', 'SKILL.md');
  const GUIDE = join('.claude', 'skills', 'flowatlas', 'SKILL.md');

  it('writes the review skill beside the guide when both are asked for, and not otherwise', async () => {
    const { root, out } = makeWorkspace();
    const api = makeRepo(root, 'api', { name: 'api', dependencies: { '@nestjs/core': '10.0.0' } });
    const messages: string[] = [];
    const init = (options: object) => runInit({ dir: root, out, yes: true, force: true, mcp: false, print: (m) => messages.push(m), ...options });
    await init({ reviewSkill: true });
    expect(existsSync(join(api, GUIDE))).toBe(false);
    expect(existsSync(join(api, REVIEW))).toBe(false);
    await init({ agents: true });
    expect(existsSync(join(api, GUIDE))).toBe(true);
    expect(existsSync(join(api, REVIEW))).toBe(false);
    await init({ agents: true, reviewSkill: true });
    expect(readFileSync(join(api, REVIEW), 'utf8')).toContain('disable-model-invocation: true');
    expect(messages.some((message) => message.startsWith('  installed: ') && message.endsWith(REVIEW))).toBe(true);
  });
});

describe('runInit without a terminal', () => {
  it('says so instead of hanging on a prompt nobody can answer', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api', dependencies: { '@nestjs/core': '10.0.0' } });
    expect(process.stdin.isTTY).not.toBe(true);
    await expect(runInit({ dir: root, out, print: silent() })).rejects.toThrow(
      /not interactive/i,
    );
  });

  it('says it found nothing, rather than asking, when there is nothing to ask about', async () => {
    const { root, out } = makeWorkspace();
    await expect(runInit({ dir: root, out, print: silent() })).rejects.toThrow(/No repository found to read/);
  });
});

/**
 * `init --dir .` at the root of one repository (R182): its children are
 * `apps/` and `packages/`, none a repository, and scanning them wrote an
 * empty configuration.
 */
describe('init at the root of one repository', () => {
  const monorepo = (): string => {
    const root = makeRoot();
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', private: true }));
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n  - packages/*\n');
    makeRepo(root, 'apps/web', { name: '@shop/web', dependencies: { react: '18.0.0' } });
    makeRepo(root, 'apps/api', { name: '@shop/api', dependencies: { '@nestjs/core': '10.0.0' } });
    makeRepo(root, 'packages/shared', { name: '@shop/shared', main: 'index.js' });
    return root;
  };

  it('reads a workspace root given as --dir as the repository it is', async () => {
    const root = monorepo();
    const out = join(root, CONFIG_FILENAME);
    const messages: string[] = [];
    const result = await runInit({ dir: root, out, yes: true, mcp: false, print: (m) => messages.push(m) });
    expect(result.config.services.map((s) => [s.name, s.repo, s.type])).toEqual([
      ['api', './apps/api', 'nestjs'],
      ['web', './apps/web', 'react'],
    ]);
    expect(messages.join('\n')).toContain('as one repository');
  });

  it('reads a checkout root the same way, by its .git', () => {
    const root = makeRoot();
    mkdirSync(join(root, '.git'));
    makeRepo(root, '.', { name: 'orders', dependencies: { express: '4.0.0' } });
    makeRepo(root, 'docs', { name: 'orders-docs' });
    const scan = scanDirectory(root, root);
    expect(scan.asRepository).toBe(true);
    expect(scan.candidates.map((c) => [c.name, c.repo, c.type])).toEqual([['orders', '.', 'express']]);
  });

  it('proposes the folders of a checkout whose root has no manifest of its own', () => {
    const root = makeRoot();
    mkdirSync(join(root, '.git'));
    makeRepo(root, 'client', { name: 'client', dependencies: { vue: '3.0.0' } });
    makeRepo(root, 'server', { name: 'server', dependencies: { koa: '2.0.0' } });
    const scan = scanDirectory(root, root);
    expect(scan.asRepository).toBe(false);
    expect(scan.candidates.map((c) => [c.name, c.repo, c.type])).toEqual([
      ['client', './client', 'vue'],
      ['server', './server', 'koa'],
    ]);
  });

  /**
   * R205: a checkout root whose manifest is tooling only, with the client and
   * the server in folders of their own, was one service typed from whichever
   * nested manifest came first.
   */
  const toolingRoot = (): string => {
    const root = makeRoot();
    mkdirSync(join(root, '.git'));
    makeRepo(root, '.', {
      name: 'storefront',
      private: true,
      scripts: { dev: 'concurrently "npm:dev --prefix client" "npm:dev --prefix server"', lint: 'eslint .' },
      devDependencies: { concurrently: '8.0.0', eslint: '9.0.0', prettier: '3.0.0' },
    });
    makeRepo(root, 'client', { name: 'storefront-client', dependencies: { react: '18.0.0' } });
    makeRepo(root, 'server', { name: 'storefront-server', dependencies: { express: '4.0.0' } });
    makeRepo(root, 'docs', { name: 'storefront-docs' });
    return root;
  };

  it('proposes the client and the server of a root that is tooling only, each typed from its own manifest (R205)', () => {
    const root = toolingRoot();
    const scan = scanDirectory(root, root);
    expect(scan.asRepository).toBe(true);
    expect(scan.candidates.map((c) => [c.name, c.repo, c.type])).toEqual([
      ['storefront-client', './client', 'react'],
      ['storefront-server', './server', 'express'],
    ]);
    expect(scan.notes).toContain(
      'Read storefront (.) as the application(s) in its folders, storefront-client, storefront-server, each typed from its own package.json: ' +
        'its own package.json declares tooling only and no entry file of its own starts an application; add it with `flowatlas link <dir>` if it is one.',
    );
  });

  it('proposes the same folders when the root is scanned as a child from above (R205)', () => {
    const { root, configDir } = makeWorkspace();
    const repo = toolingRoot();
    const notes: string[] = [];
    const parent = join(root, 'repos');
    mkdirSync(parent);
    // The checkout, moved under a folder of repositories.
    const moved = join(parent, 'storefront');
    mkdirSync(moved);
    for (const folder of ['client', 'server', 'docs']) {
      mkdirSync(join(moved, folder));
      writeFileSync(join(moved, folder, 'package.json'), readFileSync(join(repo, folder, 'package.json')));
    }
    writeFileSync(join(moved, 'package.json'), readFileSync(join(repo, 'package.json')));
    expect(scanCandidates(parent, configDir, notes).map((c) => [c.name, c.type])).toEqual([
      ['storefront-client', 'react'],
      ['storefront-server', 'express'],
    ]);
    expect(notes.join('\n')).toContain('as the application(s) in its folders');
  });

  it('keeps a root with an entry of its own as one service (R205)', () => {
    const root = toolingRoot();
    writeFileSync(join(root, 'server.js'), "require('./server/app').listen(3000);\n");
    const scan = scanDirectory(root, root);
    expect(scan.candidates.map((c) => [c.name, c.repo])).toEqual([['storefront', '.']]);
    expect(scan.notes.join('\n')).not.toContain('in its folders');
  });

  it('keeps a root whose own manifest gives a framework away as one service (R205)', () => {
    const root = toolingRoot();
    makeRepo(root, '.', { name: 'storefront', dependencies: { express: '4.0.0' } });
    const scan = scanDirectory(root, root);
    expect(scan.candidates.map((c) => [c.name, c.repo, c.type])).toEqual([['storefront', '.', 'express']]);
  });

  it('still looks into a plain folder holding two repositories', () => {
    const { root, configDir } = makeWorkspace();
    makeRepo(root, 'orders', { name: 'orders', dependencies: { express: '4.0.0' } });
    makeRepo(root, 'payments', { name: 'payments', dependencies: { fastify: '4.0.0' } });
    const scan = scanDirectory(root, configDir);
    expect(scan.asRepository).toBe(false);
    expect(scan.candidates.map((c) => c.name)).toEqual(['orders', 'payments']);
  });

  it('names a checkout root it looked at when nothing is there', async () => {
    const root = makeRoot();
    mkdirSync(join(root, '.git'));
    mkdirSync(join(root, 'notes'));
    const out = join(root, CONFIG_FILENAME);
    await expect(runInit({ dir: root, out, yes: true, print: silent() })).rejects.toThrow(
      `looked at ${realpathSync(root)} as one repository, and at the 1 folder(s) directly under it`,
    );
    expect(existsSync(out)).toBe(false);
  });

  it('names the folder one level down that holds the repositories, as the --dir to try', async () => {
    const root = makeRoot();
    mkdirSync(join(root, '.git'));
    makeRepo(root, 'src/orders', { name: 'orders', dependencies: { '@nestjs/core': '10.0.0' } });
    makeRepo(root, 'src/payments', { name: 'payments', dependencies: { '@nestjs/core': '10.0.0' } });
    await expect(runInit({ dir: root, out: join(root, CONFIG_FILENAME), yes: true, print: silent() })).rejects.toMatchObject({
      hint: expect.stringContaining(`src holds 2 folder(s) with a package.json: try --dir ${join(realpathSync(root), 'src')}`),
    });
  });
});

/**
 * `init` with no `--dir` (R196): the quickstart at a monorepo's root without
 * `--dir .` read the root's parent, which held other projects or nothing.
 */
describe('init with no --dir', () => {
  const monorepoIn = (parent: string): string => {
    const root = join(parent, 'shop');
    makeRepo(parent, 'shop', { name: 'shop', private: true });
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
    makeRepo(root, 'apps/web', { name: '@shop/web', dependencies: { react: '18.0.0' } });
    makeRepo(root, 'apps/api', { name: '@shop/api', dependencies: { '@nestjs/core': '10.0.0' } });
    return root;
  };

  it('reads the workspace root it stands in when nothing beside it is a repository', async () => {
    const parent = makeRoot();
    const root = monorepoIn(parent);
    mkdirSync(join(parent, 'notes'));
    const messages: string[] = [];
    const result = await runInit({ out: join(root, CONFIG_FILENAME), yes: true, mcp: false, print: (m) => messages.push(m) });
    expect(result.config.services.map((s) => [s.name, s.repo])).toEqual([
      ['api', './apps/api'],
      ['web', './apps/web'],
    ]);
    const real = realpathSync(root);
    expect(messages[0]).toBe(
      `No --dir given: reading ${real} itself, a repository or workspace root with no other repository beside it; pass --dir ${realpathSync(parent)} to look at the folders under it instead.`,
    );
  });

  it('keeps to the folders beside it when it is one of several sibling repositories', async () => {
    const parent = makeRoot();
    const root = monorepoIn(parent);
    makeRepo(parent, 'payments', { name: 'payments', dependencies: { express: '4.0.0' } });
    const messages: string[] = [];
    const result = await runInit({ out: join(root, CONFIG_FILENAME), yes: true, mcp: false, print: (m) => messages.push(m) });
    expect(result.config.services.map((s) => [s.name, s.repo])).toEqual([['payments', '../payments']]);
    expect(messages[0]).toBe(
      `No --dir given: looking at the folders under ${realpathSync(parent)}, which holds 1 other repository beside this one; pass --dir ${realpathSync(root)} to read it alone.`,
    );
  });

  it('looks at the folders beside a configuration kept in a folder that is no repository, as before', async () => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'orders', { name: 'orders', dependencies: { express: '4.0.0' } });
    const messages: string[] = [];
    const result = await runInit({ out, yes: true, mcp: false, print: (m) => messages.push(m) });
    expect(result.config.services.map((s) => s.repo)).toEqual(['../orders']);
    expect(messages[0]).toBe(`No --dir given: looking at the folders under ${realpathSync(root)}, beside this one.`);
  });

  it('says nothing of the choice when --dir is given', async () => {
    const parent = makeRoot();
    const root = monorepoIn(parent);
    const messages: string[] = [];
    await runInit({ dir: root, out: join(root, CONFIG_FILENAME), yes: true, mcp: false, print: (m) => messages.push(m) });
    expect(messages.join('\n')).not.toContain('No --dir given');
  });
});

/**
 * R233: a project whose applications are git submodules of one superproject
 * was read as the superproject alone, one service typed from the root's
 * manifest, and nothing said the submodules were there.
 */
describe('init on a superproject', { timeout: 60_000 }, () => {
  /** Runs init in `cwd` and returns what it wrote, as `[name, repo, type]`, and what it said. */
  const init = async (configDir: string, dir?: string, cwd = configDir) => {
    const messages: string[] = [];
    const result = await runInit({
      cwd,
      ...(dir === undefined ? {} : { dir }),
      out: join(configDir, CONFIG_FILENAME),
      yes: true,
      mcp: false,
      print: (message) => messages.push(message),
    });
    const written = JSON.parse(readFileSync(result.configPath, 'utf8')) as { services: Array<{ name: string; repo: string; type: string }> };
    return { services: written.services.map((s) => [s.name, s.repo, s.type]), messages };
  };

  const applications = { 'services/orders': nestApp('orders', 'orders'), 'services/web': angularApp('web') };
  const proposed = [
    ['orders', './services/orders', 'nestjs'],
    ['web', './services/web', 'angular'],
  ];

  it('proposes each submodule, and not a root that is a command-line tool', async () => {
    const shop = makeSuperproject(makeRoot(), toolRoot, applications);
    const { services, messages } = await init(shop, shop);
    expect(services).toEqual(proposed);
    expect(messages[0]).toBe('read as a superproject: 2 submodules in .gitmodules');
    expect(messages.join('\n')).toContain('Not offered: shop (.)');
    expect(messages.join('\n')).not.toContain('as one repository');
  });

  it('proposes the root as well when it serves something of its own', async () => {
    const server = makeSuperproject(makeRoot(), { ...toolRoot, ...nestApp('gateway', 'gateway') }, applications);
    expect((await init(server, server)).services).toEqual([['gateway', '.', 'nestjs'], ...proposed]);
    // A framework that starts itself: a script that runs it, and a folder for it to serve.
    const page = { 'package.json': { name: 'admin', scripts: { dev: 'next dev' }, dependencies: { next: '14.0.0' } }, 'app/page.tsx': 'export default () => null;\n' };
    const browser = makeSuperproject(makeRoot(), page, applications);
    expect((await init(browser, browser)).services).toEqual([['admin', '.', 'nextjs'], ...proposed]);
    // The same framework for tooling alone, with a script that starts the submodules.
    const tooling = makeSuperproject(makeRoot(), { 'package.json': page['package.json'] }, applications);
    expect((await init(tooling, tooling)).services).toEqual(proposed);
  });

  it('still proposes what the root holds beside its submodules', async () => {
    const plain = makeSuperproject(makeRoot(), { ...toolRoot, 'admin/package.json': { name: 'admin', dependencies: { react: '18.0.0' } } }, applications);
    expect((await init(plain, plain)).services).toEqual([['admin', './admin', 'react'], ...proposed]);
    // A workspace whose globs take in the submodules offers each once.
    const workspace = makeSuperproject(
      makeRoot(),
      {
        'package.json': { name: 'shop', private: true, workspaces: ['services/*', 'apps/*'] },
        'apps/admin/package.json': { name: 'admin', dependencies: { react: '18.0.0' } },
      },
      applications,
    );
    expect((await init(workspace, workspace)).services).toEqual([['admin', './apps/admin', 'react'], ...proposed]);
  });

  it('names a submodule with no checkout, and leaves it out of the configuration', async () => {
    const root = makeRoot();
    const shop = makeSuperproject(root, toolRoot, applications);
    // A clone made without its submodules, and one of them initialised since.
    const clone = join(root, 'clone');
    git(root, 'clone', '-q', shop, clone);
    expect(() => scanDirectory(clone, clone)).not.toThrow();
    git(clone, 'submodule', '--quiet', 'update', '--init', 'services/orders');
    const { services, messages } = await init(clone, clone);
    expect(services).toEqual([proposed[0]]);
    expect(messages[0]).toBe('read as a superproject: 2 submodules in .gitmodules');
    expect(messages).toContain('services/web is a submodule with no checkout: run git submodule update --init -- services/web');
    // The folder of submodules, given as --dir, names it too.
    rmSync(join(clone, CONFIG_FILENAME));
    const folder = await init(clone, join(clone, 'services'));
    expect(folder.services).toEqual([proposed[0]]);
    expect(folder.messages).toContain('web is a submodule with no checkout: run git submodule update --init -- services/web');
  });

  /** Runs a command `init` printed as it stands, in a shell where the person is, `flowatlas` being this one. */
  const paste = (command: string | undefined, cwd: string): string =>
    execFileSync('/bin/sh', ['-c', `flowatlas() { "${process.execPath}" "${ownBin(import.meta.url)}" "$@"; }\n${command ?? 'exit 9'}`], {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'protocol.file.allow', GIT_CONFIG_VALUE_0: 'always' },
    });

  it.skipIf(process.platform === 'win32')('prints commands that work where it was run: at the root, in a submodule, and with --dir or --out elsewhere', async () => {
    const root = makeRoot();
    const shop = makeSuperproject(root, toolRoot, applications);
    const at: ReadonlyArray<readonly [name: string, cwd: string, options: { dir?: string; out?: string }]> = [
      ['root', '.', {}],
      ['folder', '.', { dir: 'services' }],
      ['inside', 'services/orders', {}],
      ['deeper', 'services/orders/src', {}],
      ['beside', 'services', { dir: '..', out: '../setup.json' }],
    ];
    for (const [name, below, options] of at) {
      const clone = join(root, name);
      git(root, 'clone', '-q', shop, clone);
      git(clone, 'submodule', '--quiet', 'update', '--init', 'services/orders');
      const cwd = join(clone, below);
      const messages: string[] = [];
      await runInit({ ...options, cwd, yes: true, mcp: false, print: (message) => messages.push(message) });
      const missing = messages.filter((line) => line.includes('is a submodule with no checkout'));
      expect(missing).toHaveLength(1);
      expect(existsSync(join(clone, 'services/web/package.json'))).toBe(false);
      paste(/: run (.+)$/.exec(missing[0] ?? '')?.[1], cwd);
      expect(existsSync(join(clone, 'services/web/package.json')), name).toBe(true);
      // The root is offered, with the command that adds it, wherever the superproject itself was read.
      const link = /add it with `(.+)` if it is one/.exec(messages.join('\n'))?.[1];
      if (name === 'folder') continue;
      paste(`${link ?? 'exit 9'} --no-mcp`, cwd);
      const config = options.out === undefined ? join(cwd, CONFIG_FILENAME) : join(cwd, options.out);
      expect(loadConfig(config).config.services.map((service) => realpathSync(resolve(config, '..', service.repo))), name).toContain(realpathSync(clone));
    }
  });

  it('names them when none is checked out and there is nothing else to read', async () => {
    const root = makeRoot();
    const shop = makeSuperproject(root, { 'README.md': 'shop' }, applications);
    const clone = join(root, 'clone');
    git(root, 'clone', '-q', shop, clone);
    const failure = await init(clone, clone).then(
      () => undefined,
      (error: unknown) => error as FlowatlasError,
    );
    expect(failure?.code).toBe('init-found-nothing');
    expect(failure?.hint).toContain('services/orders is a submodule with no checkout: run git submodule update --init -- services/orders');
    expect(existsSync(join(clone, CONFIG_FILENAME))).toBe(false);
  });

  it('reads the superproject with no --dir, from its root and from inside a submodule at any depth', async () => {
    const root = makeRoot();
    const deep = { 'services/orders': nestApp('orders', 'orders'), 'clients/browser/web': angularApp('web') };
    const shop = makeSuperproject(root, toolRoot, deep);
    // One repository beside the superproject, which would otherwise have the parent read (R196).
    makeRepo(root, 'elsewhere', { name: 'elsewhere', dependencies: { express: '4.0.0' } });
    const fromRoot = await init(shop);
    expect(fromRoot.services).toEqual([
      ['orders', './services/orders', 'nestjs'],
      ['web', './clients/browser/web', 'angular'],
    ]);
    expect(fromRoot.messages.slice(0, 2)).toEqual([
      `No --dir given: reading ${realpathSync(shop)} itself, a superproject of applications; pass --dir ${realpathSync(root)} to look at the folders under it instead.`,
      'read as a superproject: 2 submodules in .gitmodules',
    ]);
    const inside = await init(join(shop, 'services/orders'));
    expect(inside.services).toEqual([
      ['orders', '.', 'nestjs'],
      ['web', '../../clients/browser/web', 'angular'],
    ]);
    expect(inside.messages[0]).toContain(`reading ${realpathSync(shop)}, the superproject this folder is in a submodule of`);
    const web = await init(join(shop, 'clients/browser/web/src'));
    expect(web.services.map(([name]) => name)).toEqual(['orders', 'web']);
  });

  it('reads a submodule nested in another, and names one that is not checked out from inside its own superproject', async () => {
    const root = makeRoot();
    const source = (name: string, files: Record<string, unknown>) => makeRepository(join(root, '.sources', name), files);
    const orders = makeRepository(join(root, '.sources', 'orders'), nestApp('orders', 'orders'), {
      'extra/audit': source('audit', nestApp('audit', 'audit')),
      'extra/refunds': source('refunds', nestApp('refunds', 'refunds')),
    });
    const shop = makeRepository(join(root, 'shop'), toolRoot, { 'services/orders': orders });
    git(join(shop, 'services/orders'), 'submodule', '--quiet', 'update', '--init', 'extra/audit');
    const { services, messages } = await init(shop, shop);
    expect(services).toEqual([
      ['audit', './services/orders/extra/audit', 'nestjs'],
      ['orders', './services/orders', 'nestjs'],
    ]);
    expect(messages[0]).toBe('read as a superproject: 1 submodule in .gitmodules');
    expect(messages).toContain('services/orders/extra/refunds is a submodule with no checkout: run git -C services/orders submodule update --init -- extra/refunds');
  });

  it('keeps a repository whose submodules are libraries one repository, and names a missing one', async () => {
    const root = makeRoot();
    const vendored = {
      'vendor/money': { 'package.json': { name: 'money', main: 'index.js' }, 'index.js': 'module.exports = {};\n' },
      'docs/theme': { 'package.json': { name: 'theme', main: 'index.js', peerDependencies: { vue: '3.0.0' } }, 'index.js': 'module.exports = {};\n' },
    };
    const api = makeSuperproject(root, nestApp('api', 'orders'), vendored);
    const { services, messages } = await init(api, api);
    expect(services).toEqual([['api', '.', 'nestjs']]);
    expect(messages.join('\n')).not.toContain('superproject');
    expect(messages.join('\n')).toContain('as one repository');
    const clone = join(root, 'clone');
    git(root, 'clone', '-q', api, clone);
    const missing = await init(clone, clone);
    expect(missing.services).toEqual([['api', '.', 'nestjs']]);
    expect(missing.messages).toContain('vendor/money is a submodule with no checkout: run git submodule update --init -- vendor/money');
    // And with no --dir, from inside the library: that repository alone, as before.
    expect(defaultScanDir(realpathSync(join(api, 'vendor/money'))).dir).toBe(realpathSync(join(api, 'vendor/money')));
  });

  it('names the libraries of a superproject that holds nothing else, and offers none', async () => {
    const library = (name: string) => ({ 'package.json': { name, main: 'index.js' }, 'index.js': 'module.exports = {};\n' });
    const theme = { 'package.json': { name: 'theme', main: 'index.js', peerDependencies: { vue: '3.0.0' } }, 'index.js': 'module.exports = {};\n' };
    const shop = makeSuperproject(makeRoot(), { 'README.md': 'shop' }, { money: library('money'), theme, 'vendor/dates': library('dates') });
    for (const dir of [shop, undefined]) {
      const failure = await init(shop, dir).then(
        () => undefined,
        (error: unknown) => error as FlowatlasError,
      );
      expect(failure?.code).toBe('init-found-nothing');
      expect(failure?.hint).toContain('Took 3 submodule(s) for libraries, not services: dates, money, theme.');
      expect(failure?.hint).not.toContain('try --dir');
      expect(existsSync(join(shop, CONFIG_FILENAME))).toBe(false);
    }
    // A folder of the root's own beside them is read, as it is without them.
    writeFiles(join(shop, 'server'), nestApp('server', 'orders'));
    const { services, messages } = await init(shop, shop);
    expect(services).toEqual([['server', './server', 'nestjs']]);
    expect(messages.join('\n')).toContain('Took 3 submodule(s) for libraries');
  });

  it.skipIf(process.platform === 'win32')('names each submodule whose path it does not read, and why, on one line', async () => {
    const shop = makeSuperproject(makeRoot(), toolRoot, { ...applications, 'services\\mail': nestApp('mail', 'mail') });
    writeFileSync(join(shop, '.gitmodules'), `${readFileSync(join(shop, '.gitmodules'), 'utf8')}[submodule "x"]\n\tpath = "../a\\nb"\n`);
    const { services, messages } = await init(shop, shop);
    expect(services).toEqual(proposed);
    const move = 'Move the submodule to a path inside the repository, with no backslash and no symbolic link in it.';
    expect(messages.filter((line) => line.startsWith('Not read:'))).toEqual([
      String.raw`Not read: the submodule $'../a\012b' in .gitmodules: its path is not one inside the repository. ${move}`,
      `Not read: the submodule services\\mail in .gitmodules: its path holds a backslash. ${move}`,
    ]);
    // With nothing else there, it is said with the failure.
    const alone = makeSuperproject(makeRoot(), { 'README.md': 'shop' }, { 'services\\mail': nestApp('mail', 'mail') });
    rmSync(join(alone, 'services\\mail', 'package.json'));
    await expect(init(alone, alone)).rejects.toMatchObject({ hint: expect.stringContaining('Not read: the submodule services\\mail') });
  });

  it('names a library among the applications, and quotes a path a shell would read more in', async () => {
    const root = makeRoot();
    const shop = makeSuperproject(root, toolRoot, {
      ...applications,
      'libs/guards': { 'package.json': { name: 'guards', main: 'index.js', peerDependencies: { '@nestjs/core': '10.0.0' } } },
      'services/back office': nestApp('back-office', 'office'),
    });
    rmSync(join(shop, 'services/back office'), { recursive: true });
    const { services, messages } = await init(shop, shop);
    expect(services).toEqual(proposed);
    expect(messages.find((line) => line.startsWith('Took 1 submodule(s) for libraries'))).toContain('guards');
    expect(messages).toContain("services/back office is a submodule with no checkout: run git submodule update --init -- 'services/back office'");
  });

  it('reads a superproject found among the folders of --dir the same way', async () => {
    const root = makeRoot();
    makeSuperproject(root, toolRoot, applications);
    makeRepo(root, 'billing', { name: 'billing', dependencies: { express: '4.0.0' } });
    const { services, messages } = await init(root, root);
    expect(services).toEqual([
      ['billing', './billing', 'express'],
      ['orders', './shop/services/orders', 'nestjs'],
      ['web', './shop/services/web', 'angular'],
    ]);
    expect(messages).toContain('./shop: read as a superproject: 2 submodules in .gitmodules');
  });
});

/**
 * Many repositories nothing reads are counted and grouped, not listed (R170):
 * a hundred names after "Could not tell the type of:" is a wall nobody reads.
 */
describe('init over many repositories it cannot read', () => {
  const many = (): { root: string; out: string } => {
    const { root, out } = makeWorkspace();
    makeRepo(root, 'api', { name: 'api', dependencies: { '@nestjs/core': '10.0.0' } });
    for (const name of ['catalogue-web', 'loans-web', 'holds-web']) {
      makeRepo(root, name, { name, dependencies: { 'solid-js': '1.9.0' } });
    }
    for (const name of ['scripts', 'ops', 'mailer', 'reports']) {
      makeRepo(root, name, { name, dependencies: { lodash: '4.0.0', dayjs: '1.11.0' } });
    }
    makeRepo(root, 'palette', { name: '@lending/palette', main: 'index.js' });
    return { root, out };
  };

  it('counts them, names the stacks it recognised, and says what the rest have in common', async () => {
    const { root, out } = many();
    const messages: string[] = [];
    const result = await runInit({ dir: root, out, yes: true, mcp: false, print: (m) => messages.push(m) });
    const said = messages.join('\n');
    expect(result.config.services).toHaveLength(9);
    expect(said).toContain('  api  ../api  nestjs');
    expect(said).toContain('  and 8 that nothing here reads:');
    expect(said).toContain('No reader yet for 3 repositories: Solid (3).');
    expect(said).toContain('Could not tell the type of 5 repositories. Of those:');
    expect(said).toContain('  5 have no tsconfig.json, so may hold no TypeScript at all');
    expect(said).toContain('  1 declare no dependency at all');
    expect(said).toContain('  1 are libraries: their package.json says how to import them');
    expect(said).toContain('  the dependencies they declare most: dayjs (4), lodash (4)');
    expect(said).toContain('--list-unknown');
    for (const name of ['catalogue-web', 'scripts', 'mailer', 'palette']) expect(said).not.toContain(name);
  });

  it('names every one when asked', async () => {
    const { root, out } = many();
    const messages: string[] = [];
    await runInit({ dir: root, out, yes: true, mcp: false, listUnknown: true, print: (m) => messages.push(m) });
    const said = messages.join('\n');
    expect(said).toContain('No reader yet for: catalogue-web (Solid), holds-web (Solid), loans-web (Solid).');
    expect(said).toContain('Could not tell the type of: mailer, ops, palette, reports, scripts.');
    expect(said).not.toContain('Of those');
  });
});

/**
 * R205: a broker client declared only in devDependencies gives a worker away
 * where the package's own source imports it, and the line names the file.
 */
describe('init and a broker client declared for the build', () => {
  it('types a worker from a client only in devDependencies that its source imports, and names the file', () => {
    const { root, configDir } = makeWorkspace();
    const repo = makeRepo(root, 'ingest', { name: 'ingest', devDependencies: { kafkajs: '2.0.0', typescript: '5.0.0' } });
    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'src/consumer.ts'), "import { Kafka } from 'kafkajs';\nexport const kafka = new Kafka({ brokers: [] });\n");
    const notes: string[] = [];
    expect(scanCandidates(root, configDir, notes).map((c) => [c.name, c.type])).toEqual([['ingest', 'worker']]);
    expect(notes).toContain('Typed ingest (../ingest) worker from kafkajs, only in its devDependencies and imported by src/consumer.ts.');
  });

  it('does not type a worker from a client only its tests and tool configuration import', () => {
    const { root, configDir } = makeWorkspace();
    const repo = makeRepo(root, 'toolkit', { name: 'toolkit', devDependencies: { kafkajs: '2.0.0' } });
    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'src/index.ts'), 'export const add = (a: number, b: number): number => a + b;\n');
    writeFileSync(join(repo, 'src/index.test.ts'), "import { Kafka } from 'kafkajs';\nnew Kafka({ brokers: [] });\n");
    writeFileSync(join(repo, 'vitest.config.ts'), "import 'kafkajs';\nexport default {};\n");
    const notes: string[] = [];
    expect(scanCandidates(root, configDir, notes).map((c) => [c.name, c.type])).toEqual([['toolkit', UNKNOWN_TYPE]]);
    expect(notes).toContain(
      'Did not type toolkit (../toolkit) as a worker: kafkajs is only in its devDependencies and none of its source files imports it (tests and tool configuration aside).',
    );
  });

  it('says nothing of a client declared for run time', () => {
    const { root, configDir } = makeWorkspace();
    makeRepo(root, 'ingest', { name: 'ingest', dependencies: { kafkajs: '2.0.0' } });
    const notes: string[] = [];
    expect(scanCandidates(root, configDir, notes).map((c) => c.type)).toEqual(['worker']);
    expect(notes).toEqual([]);
  });
});

describe('repoPathFor', () => {
  it('writes a path relative to the configuration', () => {
    expect(repoPathFor('/work/project/flowatlas', '/work/project/api')).toBe('../api');
    expect(repoPathFor('/work/project', '/work/project/api')).toBe('./api');
    expect(repoPathFor('/work/project', '/work/project')).toBe('.');
  });

  it('writes it absolute when the relative path would climb to the root of the file system', () => {
    expect(repoPathFor('/tmp/out/config', '/Users/someone/code/api')).toBe('/Users/someone/code/api');
    expect(repoPathFor('/a', '/b/api')).toBe('/b/api');
  });

  it('writes an absolute path the loader accepts', async () => {
    const { root, out } = makeWorkspace();
    const api = makeRepo(root, 'api', { name: 'api', dependencies: { '@nestjs/core': '10.0.0' } });
    writeFileSync(out, JSON.stringify({ services: [{ name: 'api', repo: realpathSync(api), type: 'nestjs' }] }));
    expect(loadConfig(out).repoDir(loadConfig(out).config.services[0] as never)).toBe(realpathSync(api));
  });
});
