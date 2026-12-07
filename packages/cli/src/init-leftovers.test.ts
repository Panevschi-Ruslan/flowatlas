import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig, parseConfig, readResolvedPackageJson, type RepoGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { afterEach, describe, expect, it } from 'vitest';
import { devOnlyTransportLine, devOnlyTransportsOf } from './build/dev-evidence.js';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

/**
 * R205: a service nested in another's folder is left out of the outer one's
 * reading (`fixtures/nested-service-folders`), and a broker client declared
 * only in devDependencies is read where the service's source imports it and
 * not where only its tests do (`fixtures/dev-dependency-clients`).
 */
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures');

const temporary: string[] = [];

afterEach(() => {
  while (temporary.length > 0) {
    const dir = temporary.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

const routes = (graph: RepoGraph): string[] =>
  graph.nodes
    .filter((node) => node.type === 'entry')
    .map((node) => node.label)
    .sort();

describe('a service nested in another service\'s folder (R205)', () => {
  const fixture = join(FIXTURES, 'nested-service-folders');
  const read = (config?: ReturnType<typeof loadConfig>): Promise<RepoGraph> =>
    extractRepo({
      rootDir: join(fixture, 'server'),
      repo: 'server',
      registry: createRegistry(),
      extraPasses: EXTRA_PASSES,
      noTypes: true,
      ...(config === undefined ? {} : { config: config.config, configDir: config.rootDir }),
    });

  it('is left out of the outer service, which keeps a folder that is no service', async () => {
    const graph = await read(loadConfig(join(fixture, 'flowatlas.config.json')));
    expect(routes(graph)).toEqual(['GET /health']);
    expect(graph.nodes.some((node) => node.file === 'shared/clock.ts')).toBe(true);
  }, 60_000);

  it('is read as part of it where the configuration does not name it', async () => {
    expect(routes(await read())).toEqual(['GET /health', 'GET /invoices/:param', 'GET /orders', 'POST /orders']);
  }, 60_000);
});

describe('a broker client declared only for the build (R205)', () => {
  const STUB = join(FIXTURES, 'dev-dependency-clients/ingest/node_modules/kafkajs');

  const worker = (files: Record<string, string>): string => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-dev-client-')));
    temporary.push(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'toolkit', devDependencies: { kafkajs: '2.0.0', vitest: '1.0.0' } }));
    cpSync(STUB, join(dir, 'node_modules/kafkajs'), { recursive: true });
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    return dir;
  };

  const brokers = (dir: string): string[] =>
    createRegistry()
      .detect(readResolvedPackageJson(dir) ?? {}, {}, parseConfig({}), dir)
      .broker.map((adapter) => adapter.name);

  const said = (dir: string): string[] =>
    devOnlyTransportsOf(parseConfig({}), () => dir, [{ name: 'toolkit', repo: dir, type: 'worker' } as never]).map(devOnlyTransportLine);

  it('is read in a bundled worker whose source imports it, and the build names the file', async () => {
    const ingest = join(FIXTURES, 'dev-dependency-clients/ingest');
    expect(brokers(ingest)).toContain('nestjs-kafka');
    expect(said(ingest)).toEqual(['toolkit read with nestjs-kafka from devDependencies: kafkajs, imported by src/main.ts']);
    const graph = await extractRepo({ rootDir: ingest, repo: 'ingest', registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });
    expect(graph.nodes.filter((node) => node.type === 'consumer').map((node) => node.label)).toEqual(['store']);
  }, 60_000);

  it('is not read where only a test and a tool configuration import it, and the build says so', () => {
    const dir = worker({
      'src/index.ts': 'export const total = (values: number[]): number => values.reduce((a, b) => a + b, 0);\n',
      'src/index.test.ts': "import { Kafka } from 'kafkajs';\nnew Kafka({ brokers: [] }).consumer({ groupId: 'test' });\n",
      'vitest.config.ts': "import 'kafkajs';\nexport default {};\n",
    });
    expect(brokers(dir)).not.toContain('nestjs-kafka');
    expect(said(dir)).toEqual([
      'toolkit not read with nestjs-kafka: kafkajs only in devDependencies, and none of its source files imports it (tests and tool configuration aside)',
    ]);
  });

  it('is read as before where it is declared for run time, and nothing is said', () => {
    const dir = worker({ 'src/index.ts': 'export const nothing = 1;\n' });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'toolkit', dependencies: { kafkajs: '2.0.0' } }));
    expect(brokers(dir)).toContain('nestjs-kafka');
    expect(said(dir)).toEqual([]);
  });
});
