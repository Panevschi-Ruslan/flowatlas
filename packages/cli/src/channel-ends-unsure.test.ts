import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PERHAPS_REACHED_META, SCHEMA_VERSION, type GraphEdge, type GraphNode, type ProjectGraph } from '@flowatlas/core';
import { surveyChannels, writeGraphDb, type LinkReport } from '@flowatlas/linker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleFor, openDbFromOptions } from './db.js';
import { runImpact } from './commands/impact.js';
import { overviewOf } from './overview/overview.js';

/**
 * Two ends of one channel that only something not read may join (R254), asked
 * by the commands: `shop` publishes `orders` with Kafka and `admin` with Redis;
 * `billing` takes it from Kafka and `screens` from Redis.
 */
const WAY = (service: string): string => `entry:${service}:http:POST:/orders`;
const SHOP = 'producer:shop#src/kafka.ts:5:3';
const ADMIN = 'producer:admin#src/redis.ts:5:3';
const BILLING = 'consumer:billing#src/orders.ts:Orders.onOrder';
const SCREENS = 'consumer:screens#src/orders.ts:Screens.onOrder';
const HANDLER = SCREENS.replace('consumer:', '');
const ORDERS = 'channel:orders';

const node = (id: string, type: GraphNode['type'], repo: string, label: string, file = 'src/app.ts'): GraphNode => ({ id, type, repo, label, file, line: 5, ...(type === 'entry' ? { kind: 'http' } : {}) });
const edge = (from: string, to: string, type: GraphEdge['type'], ...perhaps: string[]): GraphEdge => ({ from, to, type, confidence: 'static', ...(perhaps.length === 0 ? {} : { meta: { [PERHAPS_REACHED_META]: perhaps } }) });

const nodes: GraphNode[] = [
  node(WAY('shop'), 'entry', 'shop', 'POST /orders'),
  node(WAY('admin'), 'entry', 'admin', 'POST /orders'),
  node(SHOP, 'producer', 'shop', 'orders', 'src/kafka.ts'),
  node(ADMIN, 'producer', 'admin', 'orders', 'src/redis.ts'),
  node(ORDERS, 'channel', 'shop', 'orders'),
  node(BILLING, 'consumer', 'billing', 'Orders.onOrder', 'src/orders.ts'),
  node(SCREENS, 'consumer', 'screens', 'Screens.onOrder', 'src/orders.ts'),
  node(HANDLER, 'method', 'screens', 'Screens.onOrder', 'src/orders.ts'),
];
const edges: GraphEdge[] = [
  edge(WAY('shop'), SHOP, 'calls'),
  edge(WAY('admin'), ADMIN, 'calls'),
  edge(SHOP, ORDERS, 'emits', SCREENS),
  edge(ADMIN, ORDERS, 'emits', BILLING),
  edge(ORDERS, BILLING, 'consumes', ADMIN),
  edge(ORDERS, SCREENS, 'consumes', SHOP),
  edge(SCREENS, HANDLER, 'handles'),
];

const directory = mkdtempSync(join(tmpdir(), 'flowatlas-unsure-'));
const dbPath = join(directory, 'graph.db');

beforeAll(() => {
  const { linked, noConsumers, noProducers } = surveyChannels(nodes, edges);
  const names = ['shop', 'admin', 'billing', 'screens'];
  const project = { schemaVersion: SCHEMA_VERSION, builtAt: '2026-01-01T00:00:00.000Z', services: names.map((name) => ({ name, type: 'nestjs', repo: `./${name}`, extractor: null })), nodes, edges, types: {}, unresolved: [] } as unknown as ProjectGraph;
  const report = {
    schemaVersion: SCHEMA_VERSION,
    builtAt: '2026-01-01T00:00:00.000Z',
    configHash: 'test',
    services: [],
    httpOut: { total: 0, linked: 0, byMarker: 0, unknownEnv: 0, noRoute: 0, ambiguous: 0, external: 0, dynamic: 0 },
    ui: { total: 0, resolved: 0, unresolved: 0, byReason: {} },
    channels: { total: 1, linked, noConsumers, noProducers },
    routes: { total: 2, called: 0, uncalled: [], duplicated: [] },
    types: { total: 0, sharedPackage: 0 },
    unresolved: [],
    totals: { nodes: nodes.length, edges: edges.length, types: 0, missed: 0, sites: 0, notes: 0, findings: 0, unresolved: 0 },
  } as unknown as LinkReport;
  writeGraphDb(project, report, dbPath);
});

afterAll(() => rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('two ends that only something not read may join (R254), in the commands', () => {
  it('the overview counts what passes between them as guessed, and what surely passes as not', () => {
    const handle = handleFor({ db: dbPath });
    const db = openDbFromOptions({ db: dbPath });
    try {
      expect(overviewOf(db, handle).crossings.map(({ from, to, messages, guessed }) => [from, to, messages, guessed])).toEqual([
        ['admin', 'billing', 1, 1],
        ['admin', 'screens', 1, 0],
        ['shop', 'billing', 1, 0],
        ['shop', 'screens', 1, 1],
      ]);
    } finally {
      db.close();
      handle.close();
    }
  });

  it('impact names a way in that may only perhaps reach the code as a guess', () => {
    const said = (channel?: string): string => {
      let text = '';
      runImpact(HANDLER, { db: dbPath, format: 'tree', color: false, ascii: true, ...(channel === undefined ? {} : { channel }) }, { out: (chunk) => void (text += chunk), err: () => {} });
      return text;
    };
    expect(said()).toMatch(/orders {2}2 ways in, 1 of them a guess, taken by Screens\.onOrder \(screens\): POST \/orders \(admin\).*, POST \/orders \(shop\).* a guess/);
    const lines = said('orders').split('\n').filter((line) => line.startsWith('  POST /orders'));
    expect(lines.map((line) => [line.includes('(shop)'), line.includes('a guess')])).toEqual([[false, false], [true, true]]);
  });
});
