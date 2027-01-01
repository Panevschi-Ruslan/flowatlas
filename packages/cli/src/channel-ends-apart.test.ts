import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOT_REACHED_META, readAccepted, SCHEMA_VERSION, type GraphEdge, type GraphNode, type ProjectGraph } from '@flowatlas/core';
import { surveyChannels, writeGraphDb, type LinkReport } from '@flowatlas/linker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleFor, openDbFromOptions } from './db.js';
import { runHotspots } from './commands/hotspots.js';
import { runPath } from './commands/path.js';
import { packDatabase } from './commands/visualise.js';
import { overviewOf } from './overview/overview.js';
import { createModel, shortestPath } from './visualise/graph.js';
import { packOverview } from './visualise/overview.js';
import { createPageContext } from './visualise/panels/context.js';

/**
 * One channel two transports share (R254), asked by the commands and the page.
 *
 * `shop` publishes `orders` with Kafka from one way in and with Redis from
 * another. `billing` takes it from Kafka; `screens` takes it from Redis and
 * asks `prices` over HTTP. `refunds` is published with Kafka and taken from
 * Redis alone.
 */
const WAY = (name: string): string => `entry:shop:http:POST:/${name}`;
const KAFKA = 'producer:shop#src/kafka.ts:5:3';
const REDIS = 'producer:shop#src/redis.ts:5:3';
const REFUND = 'producer:shop#src/refunds.ts:5:3';
const BILLING = 'consumer:billing#src/orders.ts:Orders.onOrder';
const SCREENS = 'consumer:screens#src/orders.ts:Screens.onOrder';
const REFUNDED = 'consumer:screens#src/refunds.ts:Screens.onRefund';
const ORDERS = 'channel:orders';
const REFUNDS = 'channel:refunds';
const ASK = 'http_out:screens#src/orders.ts:9:5';
const PRICES = 'entry:prices:http:GET:/prices';

const node = (id: string, type: GraphNode['type'], repo: string, label: string, file = 'src/app.ts'): GraphNode => ({ id, type, repo, label, file, line: 5, ...(type === 'entry' ? { kind: 'http' } : {}) });
const edge = (from: string, to: string, type: GraphEdge['type'], ...apart: string[]): GraphEdge => ({
  from,
  to,
  type,
  confidence: 'static',
  ...(apart.length === 0 ? {} : { meta: { [NOT_REACHED_META]: apart } }),
});

const nodes: GraphNode[] = [
  ...['kafka', 'redis', 'refund'].map((name) => node(WAY(name), 'entry', 'shop', `POST /${name}`)),
  node(KAFKA, 'producer', 'shop', 'orders', 'src/kafka.ts'),
  node(REDIS, 'producer', 'shop', 'orders', 'src/redis.ts'),
  node(REFUND, 'producer', 'shop', 'refunds', 'src/refunds.ts'),
  node(ORDERS, 'channel', 'shop', 'orders'),
  node(REFUNDS, 'channel', 'shop', 'refunds'),
  node(BILLING, 'consumer', 'billing', 'Orders.onOrder', 'src/orders.ts'),
  node(SCREENS, 'consumer', 'screens', 'Screens.onOrder', 'src/orders.ts'),
  node(REFUNDED, 'consumer', 'screens', 'Screens.onRefund', 'src/refunds.ts'),
  node(ASK, 'http_out', 'screens', 'GET /prices', 'src/orders.ts'),
  node(PRICES, 'entry', 'prices', 'GET /prices'),
];
const edges: GraphEdge[] = [
  edge(WAY('kafka'), KAFKA, 'calls'),
  edge(WAY('redis'), REDIS, 'calls'),
  edge(WAY('refund'), REFUND, 'calls'),
  edge(KAFKA, ORDERS, 'emits', SCREENS),
  edge(REDIS, ORDERS, 'emits', BILLING),
  edge(ORDERS, BILLING, 'consumes', REDIS),
  edge(ORDERS, SCREENS, 'consumes', KAFKA),
  edge(REFUND, REFUNDS, 'emits', REFUNDED),
  edge(REFUNDS, REFUNDED, 'consumes', REFUND),
  edge(SCREENS, ASK, 'calls'),
  edge(ASK, PRICES, 'http_calls'),
];

const directory = mkdtempSync(join(tmpdir(), 'flowatlas-apart-'));
const dbPath = join(directory, 'graph.db');

beforeAll(() => {
  const { linked, noConsumers, noProducers } = surveyChannels(nodes, edges);
  const project = {
    schemaVersion: SCHEMA_VERSION,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: ['shop', 'billing', 'screens', 'prices'].map((name) => ({ name, type: 'nestjs', repo: `./${name}`, extractor: null })),
    nodes,
    edges,
    types: {},
    unresolved: [],
  } as unknown as ProjectGraph;
  const report = {
    schemaVersion: SCHEMA_VERSION,
    builtAt: '2026-01-01T00:00:00.000Z',
    configHash: 'test',
    services: [],
    httpOut: { total: 1, linked: 1, byMarker: 0, unknownEnv: 0, noRoute: 0, ambiguous: 0, external: 0, dynamic: 0 },
    ui: { total: 0, resolved: 0, unresolved: 0, byReason: {} },
    channels: { total: 2, linked, noConsumers, noProducers },
    routes: { total: 4, called: 1, uncalled: [], duplicated: [] },
    types: { total: 0, sharedPackage: 0 },
    unresolved: [],
    totals: { nodes: nodes.length, edges: edges.length, types: 0, missed: 0, sites: 0, notes: 0, findings: 0, unresolved: 0 },
  } as unknown as LinkReport;
  writeGraphDb(project, report, dbPath);
});

afterAll(() => rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const packed = () => {
  const db = openDbFromOptions({ db: dbPath });
  try {
    return { data: packDatabase(db, readAccepted(dbPath)), ids: db.allNodes().map(({ id }) => id) };
  } finally {
    db.close();
  }
};

describe('a channel some of whose ends no message passes between (R254), in the commands and on the page', () => {
  it('hotspots counts no channel toward a handler nothing published on it reaches', () => {
    const ranked = new Map(runHotspots({ db: dbPath, top: 50 }).result.rows.map((row) => [row.id, row.byEdgeType]));
    expect(ranked.get(BILLING)).toEqual({ consumes: 1 });
    expect(ranked.get(SCREENS)).toEqual({ consumes: 1 });
    expect(ranked.has(REFUNDED)).toBe(false);
  });

  it('path says that the ends are parted, and where', () => {
    const lines: string[] = [];
    const io = { out: (text: string) => lines.push(text), err: (text: string) => lines.push(text) };
    const run = runPath(WAY('refund'), REFUNDED, { db: dbPath, format: 'tree' }, io as never);
    expect(run.state).toBe('none');
    expect(lines.join('\n')).toContain('it would go through channel:refunds, where not every end reaches every other');
  });

  it('the overview counts a message, a handler and a question by the ends that reach each other', () => {
    const handle = handleFor({ db: dbPath });
    const db = openDbFromOptions({ db: dbPath });
    try {
      const { crossings, load, questions } = overviewOf(db, handle);
      expect(crossings.map(({ from, to, messages }) => [from, to, messages]).filter(([, , messages]) => messages !== 0)).toEqual([
        ['shop', 'billing', 1],
        ['shop', 'screens', 1],
      ]);
      expect(load.channels.map(({ id, count }) => [id, count])).toEqual([[ORDERS, 2]]);
      expect(questions.map(({ ask }) => ask)).toContain('Does anything handle refunds?');
    } finally {
      db.close();
      handle.close();
    }
  });

  it('the page has a verdict on a crossing for each publish and handler that reach each other, and no other', () => {
    const position = new Map(nodes.map(({ id }, i) => [id, i]));
    const { overview } = packOverview({ verdictOf: () => 3 }, nodes, edges, position, new Map());
    const named = Object.keys(overview?.verdicts ?? {}).filter((key) => key.includes(':')).map((key) => key.split(':').map(Number));
    expect(named.map(([k, c]) => [edges[k!]!.from, edges[c!]!.to])).toEqual([
      [KAFKA, BILLING],
      [REDIS, SCREENS],
    ]);
  });

  it('the page leads out of a service only by the ways in whose publish reaches the handler that leaves', () => {
    const { data } = packed();
    const page = createPageContext(data);
    const leaves = page.entryIx.filter((i: number) => page.reachesCrossing[i] === 1).map((i: number) => page.nodes[i]![page.LB]);
    expect(leaves).toContain('POST /redis');
    expect(leaves).not.toContain('POST /kafka');
    expect(leaves).not.toContain('POST /refund');
  });

  it('the path finder of the page names the channel the ends are parted at', () => {
    const { data, ids } = packed();
    const model = createModel(data);
    const asked = (from: string, to: string) => shortestPath(model, { from: ids.indexOf(from), to: ids.indexOf(to) });
    expect(asked(WAY('refund'), REFUNDED)).toMatchObject({ found: false, apart: ids.indexOf(REFUNDS) });
    expect(asked(WAY('refund'), BILLING)).toMatchObject({ found: false, apart: null });
    expect(asked(WAY('redis'), SCREENS)).toMatchObject({ found: true, notThrough: [] });
  });
});
