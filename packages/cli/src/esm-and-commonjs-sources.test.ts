import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ProjectGraph } from '@flowatlas/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildProject, type BuildResult } from './commands/build.js';

/**
 * `fixtures/esm-and-commonjs-sources` (R216), built: a server written in
 * `.mts` with its store in `.cts`, and a caller written in `.cts` alone. None
 * of it was read before, so the routes, the call to them and the queue
 * between the two were not in the graph and nothing said so.
 */
const CONFIG = resolve(import.meta.dirname, '../../../fixtures/esm-and-commonjs-sources/flowatlas.config.json');

let built: BuildResult;
let graph: ProjectGraph;

beforeAll(async () => {
  built = await buildProject({ config: CONFIG, builtAt: '2026-01-01T00:00:00.000Z' });
  graph = built.project;
}, 240_000);

const targets = (type: string, from: string): string[] =>
  graph.edges.filter((edge) => edge.type === type && edge.from === from).map((edge) => edge.to).sort();

describe('ES module and CommonJS sources (R216)', () => {
  it('reads the routes a .mts router declares, reached through ./x.mjs and ./x.js', () => {
    const routes = graph.nodes.filter((node) => node.type === 'entry' && node.repo === 'orders').map((node) => node.id).sort();
    expect(routes).toEqual(['entry:orders:http:GET:/health', 'entry:orders:http:GET:/orders', 'entry:orders:http:POST:/orders']);
    expect(targets('calls', 'orders#src/routes/orders.mts:POST /@11')).toEqual(['orders#src/store.cts:placeOrder']);
  });

  it('joins a .cts caller to those routes, and a .cts publish to a .cts consumer', () => {
    expect(targets('http_calls', 'http_out:storefront#src/orders-client.cts:3:21')).toEqual(['entry:orders:http:GET:/orders']);
    expect(targets('http_calls', 'http_out:storefront#src/orders-client.cts:8:21')).toEqual(['entry:orders:http:POST:/orders']);
    expect(built.report.channels).toMatchObject({ total: 1, linked: 1 });
    expect(targets('consumes', 'channel:order-placed')).toEqual(['consumer:storefront#src/notify.cts:notifier@6@src/notify.cts:4']);
  });

  it('reads a service with no .ts at all as TypeScript', () => {
    const routes = graph.nodes.filter((node) => node.type === 'entry' && node.repo === 'storefront').map((node) => node.id).sort();
    expect(routes).toEqual(['entry:storefront:event:order-placed', 'entry:storefront:http:GET:/shelf', 'entry:storefront:http:POST:/checkout']);
  });

  it('leaves a test and a declaration file of either kind out, and stamps the sources it read', () => {
    expect(graph.nodes.some((node) => node.file?.includes('.test.') || node.file?.endsWith('.d.mts'))).toBe(false);
    const cache = JSON.parse(readFileSync(built.cachePath, 'utf8')) as { repos: Record<string, { files: Record<string, unknown> }> };
    expect(Object.keys(cache.repos['orders']?.files ?? {}).sort()).toEqual([
      'src/routes/health.ts',
      'src/routes/orders.mts',
      'src/server.mts',
      'src/store.cts',
    ]);
  });
});
