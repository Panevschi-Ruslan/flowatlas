import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { freshnessPathFor, freshnessSchema, loadConfig, unreadByService } from '@flowatlas/core';
import type { DiffReport } from '@flowatlas/linker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { watchProject } from '../build/watch.js';
import { buildProject, type BuildResult } from './build.js';
import { changedSinceBuild, checkWorkingTree } from './check-change.js';
import { runDiff } from './diff.js';
import { runDoctorCommand } from './doctor.js';
import { runExtract } from './extract.js';
import { unlinkRepos } from './link.js';

/**
 * Two services in one directory, Nest and FastAPI (P437): every command that
 * finds a service by its directory has two to tell apart, and each keeps its
 * own routes through all of them. The Nest service is configured first, so a
 * lookup by directory alone finds it for both.
 */
const FIXTURES = resolve(import.meta.dirname, '../../../../fixtures');
// Beside the fixtures, so the copies still resolve the packages hoisted there.
const scratch = mkdtempSync(join(FIXTURES, '.scratch-shared-directory-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const NEST = 'src/orders.controller.ts';
const PYTHON = 'app/main.py';

const controller = (...routes: string[]): string =>
  [
    "import { Controller, Get } from '@nestjs/common';",
    '',
    "@Controller('orders')",
    'export class OrdersController {',
    ...routes.map((route) => `  @Get('${route}')\n  ${route}(): string {\n    return '${route}';\n  }`),
    '}',
    '',
  ].join('\n');

const application = (...routes: string[]): string =>
  ['from fastapi import FastAPI', '', 'app = FastAPI()', ...routes.map((route) => `\n\n@app.get("/stock/${route}")\ndef ${route}():\n    return "${route}"`), ''].join('\n');

const FILES: Readonly<Record<string, string>> = {
  'package.json': JSON.stringify({ name: 'shop', private: true, dependencies: { '@nestjs/common': '^11.0.0', '@nestjs/core': '^11.0.0' } }),
  'tsconfig.json': JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', experimentalDecorators: true, emitDecoratorMetadata: true, skipLibCheck: true, types: [] },
    include: ['src'],
  }),
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module.js';\n\nconst start = async (): Promise<void> => {\n  const app = await NestFactory.create(AppModule);\n  await app.listen(3000);\n};\nvoid start();\n",
  'src/app.module.ts': "import { Module } from '@nestjs/common';\nimport { OrdersController } from './orders.controller.js';\n\n@Module({ controllers: [OrdersController] })\nexport class AppModule {}\n",
  [NEST]: controller('open'),
  'requirements.txt': 'fastapi\n',
  [PYTHON]: application('low'),
};

interface Shared {
  readonly config: string;
  readonly repo: string;
  readonly write: (file: string, text: string) => void;
}

const project = (name: string): Shared => {
  const root = join(scratch, name);
  const repo = join(root, 'shop');
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  };
  for (const [file, text] of Object.entries(FILES)) write(file, text);
  const config = join(root, 'flowatlas.config.json');
  const services = [
    { name: 'shop', repo: './shop', type: 'nestjs' },
    { name: 'shop-api', repo: './shop', type: 'fastapi' },
  ];
  writeFileSync(config, JSON.stringify({ services }));
  return { config, repo, write };
};

const git = (repo: string, ...args: string[]): void => {
  execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
};

interface HasNodes {
  readonly nodes: ReadonlyArray<{ type: string; repo?: string | undefined; label: string }>;
}

/** Each service's own routes. */
const routesOf = (graph: HasNodes): Record<string, string[]> => {
  const of = (service: string): string[] => graph.nodes.filter((node) => node.type === 'entry' && node.repo === service).map((node) => node.label).sort();
  return { shop: of('shop'), 'shop-api': of('shop-api') };
};

const routes = (nest: readonly string[], python: readonly string[]): Record<string, string[]> => ({
  shop: nest.map((route) => `GET /orders/${route}`),
  'shop-api': python.map((route) => `GET /stock/${route}`),
});

const modes = ({ plan }: BuildResult): Record<string, string | undefined> => ({ shop: plan['shop']?.mode, 'shop-api': plan['shop-api']?.mode });

const quietIo = { out: (): void => {}, err: (): void => {} };

describe('Nest and FastAPI in one directory (P437)', () => {
  describe('built', () => {
    let shared: Shared;
    let first: BuildResult;
    beforeAll(async () => {
      shared = project('built');
      first = await buildProject({ config: shared.config });
    }, 120_000);

    it('gives each service its own reader and its own routes', () => {
      expect(first.report.services.map(({ name, extractor }) => [name, extractor])).toEqual([
        ['shop', '@flowatlas/extractor-nestjs'],
        ['shop-api', '@flowatlas/extractor-python'],
      ]);
      expect(routesOf(first.project)).toEqual(routes(['open'], ['low']));
    });

    it('reads neither again where nothing changed, and only the one whose file did', async () => {
      const { config, write } = shared;
      expect(modes(await buildProject({ config }))).toEqual({ shop: 'skip', 'shop-api': 'skip' });

      write(PYTHON, application('low', 'gone'));
      const python = await buildProject({ config });
      expect(modes(python)).toEqual({ shop: 'skip', 'shop-api': 'full' });
      expect(routesOf(python.project)).toEqual(routes(['open'], ['gone', 'low']));

      write(NEST, controller('open', 'late'));
      const nest = await buildProject({ config });
      expect(nest.plan['shop']?.mode).not.toBe('skip');
      expect(nest.plan['shop-api']?.mode).toBe('skip');
      expect(routesOf(nest.project)).toEqual(routes(['late', 'open'], ['gone', 'low']));

      write(PYTHON, application('low'));
      write(NEST, controller('open'));
      expect(routesOf((await buildProject({ config })).project)).toEqual(routes(['open'], ['low']));
    }, 240_000);
  });

  it('is watched as two: a save rebuilds the service whose file it is', async () => {
    const { config, write } = project('watched');
    const rebuilds: BuildResult[] = [];
    const handle = await watchProject({ config, debounceMs: 40, print: () => {}, onRebuild: (result) => rebuilds.push(result) });
    /** The rebuild that read the save: a save may reach the watch twice, and the other one skips both. */
    const readAfter = async (file: string, text: string): Promise<BuildResult | undefined> => {
      const before = rebuilds.length;
      const read = (): BuildResult | undefined => rebuilds.slice(before).find((result) => Object.values(modes(result)).some((mode) => mode !== 'skip'));
      write(file, text);
      await expect.poll(read, { timeout: 60_000, interval: 50 }).toBeDefined();
      return read();
    };
    try {
      expect(routesOf(rebuilds[0]!.project)).toEqual(routes(['open'], ['low']));
      const python = await readAfter(PYTHON, application('low', 'gone'));
      expect(python?.plan['shop']?.mode).toBe('skip');
      expect(routesOf(python!.project)).toEqual(routes(['open'], ['gone', 'low']));
      const nest = await readAfter(NEST, controller('open', 'late'));
      expect(nest?.plan['shop-api']?.mode).toBe('skip');
      expect(routesOf(nest!.project)).toEqual(routes(['late', 'open'], ['gone', 'low']));
    } finally {
      await handle.close();
    }
  }, 240_000);

  it('is stamped as two: freshness says a new file of the service that would read it', async () => {
    const { config, write } = project('stamped');
    const { dbPath } = await buildProject({ config });
    const freshness = freshnessSchema.parse(JSON.parse(readFileSync(freshnessPathFor(dbPath), 'utf8')));
    const stamped = (service: string): string[] => Object.keys(freshness.services[service]?.files ?? {});
    expect(stamped('shop')).toContain(NEST);
    expect(stamped('shop')).not.toContain(PYTHON);
    expect(stamped('shop-api')).toContain(PYTHON);
    expect(stamped('shop-api')).not.toContain(NEST);
    expect(unreadByService(freshness)).toEqual([]);
    write('app/orders.py', '');
    expect(unreadByService(freshness)).toEqual([{ service: 'shop-api', files: ['app/orders.py'], dirsLeft: 0 }]);
    write('src/late.ts', 'export {};\n');
    expect(unreadByService(freshness)).toEqual([
      { service: 'shop', files: ['src/late.ts'], dirsLeft: 0 },
      { service: 'shop-api', files: ['app/orders.py'], dirsLeft: 0 },
    ]);
  }, 120_000);

  it('is one report of doctor for each, and an extract of the one named', async () => {
    const { config, repo, write } = project('asked');
    write(PYTHON, `${application('low')}\n\nname = "x"\n\n\n@app.get(name + str(len(name)))\ndef odd():\n    return 1\n`);
    await buildProject({ config });
    const rows = (service?: string): number => runDoctorCommand({ config, contracts: false, baseline: false, ...(service === undefined ? {} : { service }) }, quietIo).report.unresolved.total;
    expect(rows('shop')).toBe(0);
    expect(rows('shop-api')).toBe(1);
    expect(rows()).toBe(1);

    const out = join(repo, '..', 'out');
    expect(routesOf((await runExtract(repo, { config, service: 'shop-api', out })).graph)['shop']).toEqual([]);
    const other = join(repo, '..');
    await expect(runExtract(other, { config, service: 'shop-api', out })).rejects.toThrow(`is not the directory of "shop-api", which is ${repo}`);
  }, 120_000);

  it('is compared as two by check-change and by diff, and neither tells the FastAPI service to install packages', async () => {
    const { config, repo, write } = project('compared');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'base');
    await buildProject({ config });
    expect(changedSinceBuild(loadConfig(config)).changed).toEqual([]);

    const added = (report: DiffReport): string[] => report.nodes.added.filter((id) => id.startsWith('entry:')).sort();
    const PYTHON_ROUTE = 'entry:shop-api:http:GET:/stock/gone';
    const NEST_ROUTE = 'entry:shop:http:GET:/orders/late';

    write(PYTHON, application('low', 'gone'));
    const python = await checkWorkingTree(loadConfig(config), {});
    expect(python.read).toEqual(['shop-api']);
    expect(added(python.report)).toEqual([PYTHON_ROUTE]);

    write(NEST, controller('open', 'late'));
    const both = await checkWorkingTree(loadConfig(config), {});
    expect(both.read).toEqual(['shop', 'shop-api']);
    expect(added(both.report)).toEqual([PYTHON_ROUTE, NEST_ROUTE]);

    git(repo, 'commit', '-q', '-am', 'head');
    const { report } = await runDiff('HEAD~1', 'HEAD', { config, format: 'json' }, quietIo);
    expect(added(report)).toEqual([PYTHON_ROUTE, NEST_ROUTE]);
    const missing = report.warnings.filter(({ reason }) => reason === 'node-modules-missing').map(({ service }) => service);
    expect([...new Set(missing)]).toEqual(['shop']);
  }, 240_000);

  it('keeps the other when one is unlinked, with its routes and its graph server', async () => {
    for (const [removed, kept, left] of [
      ['shop', 'shop-api', routes([], ['low'])],
      ['shop-api', 'shop', routes(['open'], [])],
    ] as const) {
      const { config, repo, write } = project(`without-${removed}`);
      write('.mcp.json', JSON.stringify({ mcpServers: { flowatlas: { command: 'flowatlas' } } }));
      await buildProject({ config });
      unlinkRepos([removed], { config, print: () => {} });
      expect(loadConfig(config).config.services.map(({ name }) => name)).toEqual([kept]);
      const servers = (): object => (JSON.parse(readFileSync(join(repo, '.mcp.json'), 'utf8')) as { mcpServers: object }).mcpServers;
      expect(servers()).toHaveProperty('flowatlas');
      expect(routesOf((await buildProject({ config })).project)).toEqual(left);
      unlinkRepos([kept], { config, print: () => {} });
      expect(servers()).not.toHaveProperty('flowatlas');
      expect(existsSync(join(repo, PYTHON))).toBe(true);
    }
  }, 240_000);
});
