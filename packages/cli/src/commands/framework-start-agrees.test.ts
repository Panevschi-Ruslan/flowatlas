import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONFIG_FILENAME, readFreshness, type RepoGraph } from '@flowatlas/core';
import type { DiffReport } from '@flowatlas/linker';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { watchProject, type FileWatcher, type WatchIgnored } from '../build/watch.js';
import { ownBin } from '../own-path.js';
import { serviceGraphPath } from './build.js';
import { git, makeSuperproject, nestApp, writeFiles } from './test-superproject.js';

/**
 * R233: whether a submodule is an application hangs, for this one, on how a
 * framework starts, which the core is told by this command and does not know.
 * A way in that was not told would list other files than the rest. So each is
 * asked of the same repository, in a process of its own: `services/billing` has
 * no script, says how to import it as a library does, never listens and is not
 * configured; its one sign is the `NestFactory.create` in its entry file.
 */
const BIN = ownBin(import.meta.url);
const CORE = import.meta.resolve('@flowatlas/core');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-start-agrees-')));
let made = 0;
let dir: string;
let config: string;

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const run = (...args: string[]): string => {
  const done = spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8' });
  expect(done.status, `${args.join(' ')}: ${done.stderr}`).toBe(0);
  return done.stdout;
};

const inBilling = (files: readonly string[]): string[] => files.filter((file) => file.startsWith('services/billing'));

const filesOf = (path: string): string[] => (JSON.parse(readFileSync(path, 'utf8')) as RepoGraph).nodes.flatMap((node) => node.file ?? []);

const saysApart = (path: string): boolean =>
  (JSON.parse(readFileSync(path, 'utf8')) as RepoGraph).unresolved.some((row) => row.reason === 'submodule-read-apart' && row.symbol === 'services/billing');

const build = (): string[] => {
  run('build', '--config', config);
  return Object.keys(readFreshness(join(dir, '.flowatlas', 'graph.db'))?.services['gateway']?.files ?? {});
};

/**
 * A file of the gateway's and one of the application's, both new since the
 * build: only the first is unread. A note in each folder above the second, since
 * a folder nothing was read in is looked into only when it was given an entry.
 */
const addFiles = (): void => {
  writeFiles(dir, { 'notes.md': 'a\n', 'services/notes.md': 'a\n', 'services/billing/notes.md': 'a\n' });
  writeFiles(join(dir, 'src'), { 'added.ts': 'export const added = 1;\n' });
  writeFiles(join(dir, 'services/billing/src'), { 'added.ts': 'export const added = 1;\n' });
};
const UNREAD = /1 source file added since the build is not in the graph \(src\/added\.ts\)/;

beforeEach(() => {
  made += 1;
  const { 'src/main.ts': _main, 'package.json': _manifest, ...billing } = nestApp('billing', 'billing');
  dir = makeSuperproject(
    join(scratch, String(made)),
    {
      ...nestApp('gateway', 'gateway'),
      'tsconfig.json': { compilerOptions: { target: 'ES2022', module: 'commonjs', experimentalDecorators: true }, include: ['**/*.ts'] },
      '.gitignore': '.flowatlas\n',
      [CONFIG_FILENAME]: { services: [{ name: 'gateway', repo: '.', type: 'nestjs' }], output: '.flowatlas' },
    },
    {
      'services/billing': {
        ...billing,
        'package.json': { name: 'billing', main: './dist/main.js', dependencies: { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0' } },
        'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nvoid NestFactory.create(AppModule).then((app) => app.init());\n",
      },
    },
  );
  config = join(dir, CONFIG_FILENAME);
});

describe('a submodule started only as its framework starts one is an application to every way in', { timeout: 120_000 }, () => {
  it('build, and its extract child', () => {
    expect(inBilling(build())).toEqual([]);
    const graph = serviceGraphPath(join(dir, '.flowatlas'), 'gateway');
    expect(inBilling(filesOf(graph))).toEqual([]);
    expect(saysApart(graph)).toBe(true);
  });

  it('extract by itself', () => {
    const out = join(dir, '.flowatlas', 'alone');
    run('extract', '.', '--config', config, '--out', out);
    expect(inBilling(filesOf(join(out, 'graph.json')))).toEqual([]);
    expect(saysApart(join(out, 'graph.json'))).toBe(true);
  });

  it('init, and link after it', () => {
    const out = join(dir, '.flowatlas-setup.json');
    run('init', '--dir', '.', '--out', out, '--yes', '--no-mcp');
    const repos = (): string[] => (JSON.parse(readFileSync(out, 'utf8')) as { services: Array<{ repo: string }> }).services.map(({ repo }) => repo).sort();
    // Not one of the submodules it takes for libraries.
    expect(repos()).toEqual(['.', './services/billing']);
    rmSync(out);
    run('link', '.', '--config', out, '--no-mcp');
    expect(repos()).toEqual(['.']);
    run('build', '--config', out);
    expect(inBilling(filesOf(serviceGraphPath(join(dir, '.flowatlas'), 'gateway')))).toEqual([]);
  });

  it('watch', async () => {
    const opened: Array<{ paths: readonly string[]; ignored: WatchIgnored }> = [];
    const watcher: FileWatcher = { on: () => undefined, add: () => Promise.resolve(), unwatch: () => undefined, close: () => Promise.resolve() };
    const handle = await watchProject({
      config,
      print: () => undefined,
      openWatcher: (paths, ignored) => {
        opened.push({ paths: [...paths], ignored });
        return Promise.resolve(watcher);
      },
    });
    try {
      const repository = opened.find((each) => each.paths.includes(dir) && !each.ignored(join(dir, 'src/main.ts'), 'file'));
      // Its deployment is the gateway's, so it is watched; its code is read as no part of it.
      expect(repository?.ignored(join(dir, 'services/billing/main.tf'), 'file')).toBe(false);
      const graph = serviceGraphPath(join(dir, '.flowatlas'), 'gateway');
      expect(inBilling(filesOf(graph))).toEqual([]);
      expect(saysApart(graph)).toBe(true);
    } finally {
      await handle.close();
    }
  });

  it('diff and check-change, the side read at a ref and the side read as it stands', () => {
    build();
    // A route of the application's, uncommitted: no change of the gateway's.
    writeFiles(join(dir, 'services/billing/src'), {
      'late.controller.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller('late')\nexport class Late {\n  @Get()\n  all(): number {\n    return 1;\n  }\n}\n",
    });
    run('diff', 'main', '--config', config);
    const report = JSON.parse(readFileSync(join(dir, '.flowatlas', 'diff.json'), 'utf8')) as DiffReport;
    expect(report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
    for (const args of [[], ['--base', 'main'], ['--service', 'gateway']]) {
      const answer = JSON.parse(run('check-change', '--config', config, '--format', 'json', ...args)) as object;
      expect(JSON.stringify(answer), args.join(' ')).not.toMatch(/billing|late/);
    }
  });

  it('doctor', () => {
    build();
    addFiles();
    const said = run('doctor', '--config', config, '--format', 'json');
    expect(said).toMatch(UNREAD);
    expect(said).not.toContain('services/billing/src/added.ts');
  });

  it('the graph server, and a process that was told of no framework', async () => {
    build();
    addFiles();
    const client = new Client({ name: 'start-agrees', version: '0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN, 'mcp', '--config', config] }));
    try {
      const answer = JSON.stringify(await client.callTool({ name: 'start_here', arguments: {} }));
      expect(answer).toContain('src/added.ts');
      expect(answer).not.toContain('services/billing/src/added.ts');
    } finally {
      await client.close();
    }
    const alone = join(scratch, `alone-${made}.mjs`);
    writeFileSync(
      alone,
      `import { hasStartingEntry, readFreshness, unreadByService } from ${JSON.stringify(CORE)};\nprocess.stdout.write(JSON.stringify([hasStartingEntry(process.argv[2] + '/services/billing'), unreadByService(readFreshness(process.argv[2] + '/.flowatlas/graph.db')).map((each) => each.files)]));\n`,
    );
    expect(existsSync(new URL(CORE)) && pathToFileURL(alone).protocol).toBe('file:');
    const told = spawnSync(process.execPath, [alone, dir], { encoding: 'utf8' });
    // It does not know the start, and gives the build's answer all the same.
    expect(JSON.parse(told.stdout)).toEqual([false, [['src/added.ts']]]);
  });

  it('records what it found with how the files were chosen, and nothing where no submodule is below', () => {
    build();
    const freshness = (): unknown => readFreshness(join(dir, '.flowatlas', 'graph.db'))?.services['gateway']?.select?.apart;
    expect(freshness()).toEqual(['services/billing']);
    git(dir, 'rm', '-q', '-f', 'services/billing');
    build();
    expect(freshness()).toBeUndefined();
  });
});
