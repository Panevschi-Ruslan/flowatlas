import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIELDS_READ_META, NOT_REACHED_META, ruleSchema, SCHEMA_VERSION, type GraphEdge, type GraphNode, type ProjectGraph } from '@flowatlas/core';
import { blastRadius, deadChannels, deadEntries, DIFF_FORMAT_VERSION, evaluateRules, lostJoins, openGraphDb, surveyChannels, writeGraphDb, type DiffReport, type GraphDb, type LinkReport } from '@flowatlas/linker';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildFlowTree, flatten } from './query/flow.js';
import { findPath } from './query/path.js';
import { createFlowatlasServer } from './server.js';
import { edge, entry, node } from './test-graph.js';
import { verdictOf } from './tools/changes.js';

/**
 * One channel two transports share (R254), asked by everything that walks it.
 *
 * `shop` publishes `orders` with Kafka from one way in and with Redis from
 * another, and from a third with both. `billing` takes it from Kafka,
 * `screens` from Redis, and `archive` from a bus nobody read the transport of,
 * which either may reach. `refunds` is published with Kafka alone and taken
 * from Redis alone, so nothing passes through it.
 */

const WAY = (name: string): string => `entry:shop:http:POST:/${name}`;
const KAFKA = 'producer:shop#src/kafka.ts:5:3';
const REDIS = 'producer:shop#src/redis.ts:5:3';
const REFUND = 'producer:shop#src/refunds.ts:5:3';
const BILLING = 'consumer:billing#src/orders.ts:Orders.onOrder';
const SCREENS = 'consumer:screens#src/orders.ts:Screens.onOrder';
const ARCHIVE = 'consumer:archive#src/orders.ts:Archive.onOrder';
const REFUNDED = 'consumer:screens#src/refunds.ts:Screens.onRefund';
const ORDERS = 'channel:orders';
const REFUNDS = 'channel:refunds';

/** The way in of each handler, as a reader writes it beside the consumer. */
const takes = (consumer: string): string => `entry:${consumer.split('#')[0]!.replace('consumer:', '')}:event:${consumer.split(':').at(-1)}`;
const handlerOf = (id: string): string => id.replace('consumer:', '');
const consumer = (id: string, label: string, file: string, adapter: string, ...reads: string[]): GraphNode[] => {
  const repo = id.split('#')[0]!.replace('consumer:', '');
  return [
    node(id, { type: 'consumer', repo, label, file, line: 3, meta: { adapter, entryId: takes(id) } }),
    entry(takes(id), { kind: 'event', repo, label, file, line: 3 }),
    node(handlerOf(id), { repo, label, file, line: 3, meta: { [FIELDS_READ_META]: reads.map((field) => ({ field, line: 4 })) } }),
  ];
};

const nodes: GraphNode[] = [
  ...['kafka', 'redis', 'both', 'refund'].map((name) => entry(WAY(name), { repo: 'shop', label: `POST /${name}`, meta: { method: 'POST', path: `/${name}` } })),
  node(KAFKA, { type: 'producer', repo: 'shop', label: 'orders', file: 'src/kafka.ts', line: 5, meta: { adapter: 'nestjs-kafka' } }),
  node(REDIS, { type: 'producer', repo: 'shop', label: 'orders', file: 'src/redis.ts', line: 5, meta: { adapter: 'redis-pubsub' } }),
  node(REFUND, { type: 'producer', repo: 'shop', label: 'refunds', file: 'src/refunds.ts', line: 5, meta: { adapter: 'nestjs-kafka' } }),
  node(ORDERS, { type: 'channel', repo: 'shop', label: 'orders' }),
  node(REFUNDS, { type: 'channel', repo: 'shop', label: 'refunds' }),
  ...consumer(BILLING, 'Orders.onOrder', 'src/orders.ts', 'nestjs-kafka', 'id', 'total'),
  ...consumer(SCREENS, 'Screens.onOrder', 'src/orders.ts', 'redis-pubsub', 'id', 'label'),
  ...consumer(ARCHIVE, 'Archive.onOrder', 'src/orders.ts', 'house-bus', 'id'),
  ...consumer(REFUNDED, 'Screens.onRefund', 'src/refunds.ts', 'redis-pubsub', 'id'),
];

const emits = (from: string, to: string, ...apart: string[]): GraphEdge => edge(from, to, { type: 'emits', ...(apart.length === 0 ? {} : { meta: { [NOT_REACHED_META]: apart } }) });
const consumes = (from: string, to: string, ...apart: string[]): GraphEdge => edge(from, to, { type: 'consumes', ...(apart.length === 0 ? {} : { meta: { [NOT_REACHED_META]: apart } }) });

const edges: GraphEdge[] = [
  edge(WAY('kafka'), KAFKA),
  edge(WAY('redis'), REDIS),
  edge(WAY('both'), KAFKA, { line: 1 }),
  edge(WAY('both'), REDIS, { line: 2 }),
  edge(WAY('refund'), REFUND),
  { ...emits(KAFKA, ORDERS, SCREENS), params: ['{id:string;total:number}'] },
  { ...emits(REDIS, ORDERS, BILLING), params: ['{id:string;label:string}'] },
  consumes(ORDERS, BILLING, REDIS),
  consumes(ORDERS, SCREENS, KAFKA),
  consumes(ORDERS, ARCHIVE),
  emits(REFUND, REFUNDS, REFUNDED),
  consumes(REFUNDS, REFUNDED, REFUND),
  ...[BILLING, SCREENS, ARCHIVE, REFUNDED].map((id) => edge(id, handlerOf(id), { type: 'handles' })),
];

const survey = surveyChannels(nodes, edges);
const report = {
  schemaVersion: SCHEMA_VERSION,
  builtAt: '2026-01-01T00:00:00.000Z',
  configHash: 'test',
  services: [],
  httpOut: { total: 0, linked: 0, byMarker: 0, unknownEnv: 0, noRoute: 0, ambiguous: 0, external: 0, dynamic: 0 },
  ui: { total: 0, resolved: 0, unresolved: 0, byReason: {} },
  channels: { total: 2, linked: survey.linked, noConsumers: survey.noConsumers, noProducers: survey.noProducers },
  routes: { total: 0, called: 0, uncalled: [], duplicated: [] },
  types: { total: 0, sharedPackage: 0 },
  unresolved: [],
  totals: { nodes: 0, edges: 0, types: 0, missed: 0, sites: 0, notes: 0, findings: 0, unresolved: 0 },
} as LinkReport;

const project = {
  schemaVersion: SCHEMA_VERSION,
  builtAt: '2026-01-01T00:00:00.000Z',
  services: ['shop', 'billing', 'screens', 'archive'].map((name) => ({ name, type: 'nestjs', repo: `./${name}`, extractor: null })),
  nodes,
  edges,
  types: {},
  unresolved: [],
} as unknown as ProjectGraph;

const directory = mkdtempSync(join(tmpdir(), 'flowatlas-r254-'));
let db: GraphDb;
let client: Client;

const call = async (name: string, args: Record<string, unknown>): Promise<string> => {
  const response = (await client.callTool({ name, arguments: { verbose: true, ...args } })) as { content: Array<{ text: string }> };
  return response.content[0]!.text;
};

beforeAll(async () => {
  const dbPath = join(directory, 'graph.db');
  writeGraphDb(project, report, dbPath);
  db = openGraphDb(dbPath);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath, toolsPollMs: 0, allTools: true }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
  db.close();
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const HANDLERS = [BILLING, SCREENS, ARCHIVE, REFUNDED];
/** Which handlers each way in reaches: what every surface has to say. */
const REACHED: Record<string, string[]> = {
  kafka: [BILLING, ARCHIVE],
  redis: [SCREENS, ARCHIVE],
  both: [BILLING, SCREENS, ARCHIVE],
  refund: [],
};
const waysTo = (handler: string): string[] => Object.keys(REACHED).filter((name) => REACHED[name]!.includes(handler)).map(WAY).sort();

describe('a channel some of whose ends no message passes between (R254)', () => {
  it.each(Object.keys(REACHED))('the flow of /%s goes on to the handlers its publish reaches', (name) => {
    const found = new Set(flatten(buildFlowTree(db, WAY(name)).root).map(({ node: { id } }) => id));
    expect(HANDLERS.filter((id) => found.has(id))).toEqual(REACHED[name]);
  });

  it('a path is found where the flow goes, and nowhere else', () => {
    for (const [name, handlers] of Object.entries(REACHED)) {
      for (const handler of HANDLERS) expect([name, handler, findPath(db, WAY(name), handler).found]).toEqual([name, handler, handlers.includes(handler)]);
    }
  });

  it('a path that is not there for that reason alone says so, and one with no way at all does not', async () => {
    expect(findPath(db, WAY('refund'), REFUNDED).apart).toEqual({ channel: REFUNDS, said: expect.stringContaining('src/refunds.ts:5 (shop) does not reach Screens.onRefund (screens)') });
    expect(findPath(db, WAY('kafka'), SCREENS).apart).toMatchObject({ channel: ORDERS });
    expect(findPath(db, WAY('refund'), BILLING)).not.toHaveProperty('apart');
    expect(findPath(db, WAY('kafka'), BILLING)).not.toHaveProperty('apart');
    expect(JSON.parse(await call('get_flow', { entry: WAY('refund'), to: REFUNDED })).apart).toMatchObject({ channel: REFUNDS });
  });

  it('a walk back from a handler comes to the ways in that reach it', () => {
    for (const handler of HANDLERS) {
      const walked = db.reverseReach(handler, { edgeTypes: ['calls', 'emits', 'consumes', 'handles'], maxDepth: 20, maxNodes: 100 }).rows;
      expect([handler, walked.filter(({ type }) => type === 'entry').map(({ id }) => id).sort()]).toEqual([handler, waysTo(handler)]);
      expect([handler, blastRadius(db, [handler]).rows.flatMap(({ entries }) => entries.map(({ id }) => id)).sort()]).toEqual([handler, waysTo(handler)]);
    }
  });

  it('impact names the same ways in', async () => {
    for (const handler of HANDLERS) {
      const said = await call('impact', { symbol: handler });
      for (const name of Object.keys(REACHED)) expect([handler, name, said.includes(JSON.stringify(WAY(name)))]).toEqual([handler, name, REACHED[name]!.includes(handler)]);
    }
  });

  it('the survey counts a channel nothing passes through as joined at neither end', () => {
    expect(survey).toMatchObject({ linked: 1, noConsumers: [REFUNDS], noProducers: [REFUNDS] });
  });

  it('the first look at a project counts it as the build does', async () => {
    expect(JSON.parse(await call('start_here', {})).channels).toEqual({ noConsumers: [REFUNDS], noProducers: [REFUNDS] });
  });

  it('only the handler nothing reaches is dead, and its reason says that there is a publisher', () => {
    const dead = deadEntries(db, report).map(({ id, reason }) => [id, reason]);
    expect(dead.filter(([id]) => HANDLERS.map(takes).includes(id!))).toEqual([[takes(REFUNDED), expect.stringContaining('has publishers, and none of them reaches it')]]);
    const channels = deadChannels(db, report);
    expect(channels.map(({ id }) => id)).toEqual([REFUNDS]);
    expect(channels[0]!.reason).toContain('no publisher of it reaches a consumer');
  });

  it('a rule about what is reached walks the same way', () => {
    const never = (name: string, to: string) =>
      ruleSchema.parse({ name: `${name}-${to}`, forbid: { from: { route: `POST /${name}`, service: 'shop' }, to: { service: to }, reach: 'transitive' } });
    const services = { billing: BILLING, screens: SCREENS, archive: ARCHIVE };
    for (const [name, handlers] of Object.entries(REACHED)) {
      for (const [service, handler] of Object.entries(services)) {
        const { violations } = evaluateRules({ nodes, edges, tags: {} }, [never(name, service)]);
        expect([name, service, violations.length > 0]).toEqual([name, service, handlers.includes(handler)]);
      }
    }
  });

  it('a diff says that a handler lost its publisher where the one left does not reach it', () => {
    const base = { nodes, edges, unresolved: [] };
    const head = { nodes, edges: edges.filter(({ from }) => from !== REDIS).map((each) => each), unresolved: [] };
    expect(lostJoins(base, head).map((each) => JSON.stringify(each)).filter((each) => each.includes(SCREENS))).toHaveLength(1);
    expect(lostJoins(base, head).map((each) => JSON.stringify(each)).filter((each) => each.includes(BILLING) || each.includes(ARCHIVE))).toEqual([]);
    expect(lostJoins(base, base)).toEqual([]);
  });

  describe('what_changed', () => {
    const saidOf = (joins: Partial<DiffReport['joins']>) => (service?: string) =>
      verdictOf(
        {
          diffFormatVersion: DIFF_FORMAT_VERSION,
          nodes: { added: [], removed: [], changed: [], moved: [] },
          edges: { added: [], removed: [], changed: [] },
          types: { added: [], removed: [], changed: [] },
          unresolved: { added: [], removed: [] },
          joins: { lost: [], ...joins },
          impact: [],
          flows: [],
          contracts: { new: [], fixed: [], preexisting: [], ignored: [] },
          rules: { new: [], fixed: [], existing: [], excused: [] },
          spec: null,
          warnings: [],
          base: { ref: 'main', services: Object.fromEntries(['shop', 'billing', 'screens', 'relay'].map((name) => [name, {}])) },
          head: { ref: null, services: {} },
        } as unknown as DiffReport,
        service === undefined ? {} : { service },
      );
    const ends = { channel: ORDERS, publishers: [KAFKA], consumers: [SCREENS] };
    const calls = ['relay (src/push.ts:4): redis.publish'];

    it('says that a guess is settled, for the services at its two ends, and calls the change safe', () => {
      const said = saidOf({ settled: [{ kind: 'guess', ...ends }] });
      for (const service of [undefined, 'shop', 'screens']) expect(said(service).because.join('\n')).toContain('a guess is settled: on `channel:orders`');
      expect(said('billing').because.join('\n')).not.toContain('a guess is settled');
      expect(said().verdict).toBe('safe');
    });

    it.each(['broken', 'weaker'] as const)('does not know where a guess may have been right: %s', (kind) => {
      const said = saidOf({ perhaps: [{ kind, ...ends, calls }] });
      for (const service of [undefined, 'shop', 'screens', 'relay']) {
        expect(said(service).verdict).toBe('unknown');
        expect(said(service).because[0]).toMatch(/^perhaps broken: .*relay \(src\/push\.ts:4\): redis\.publish/);
        // `check` decides by the same line.
        expect(said(service).open).toEqual([said(service).because[0]]);
      }
      expect(said('billing').verdict).toBe('safe');
    });

    it('says that two ends are joined by a guess now, and calls the change safe', () => {
      const said = saidOf({ perhaps: [{ kind: 'guessed', ...ends, calls }] });
      expect(said().verdict).toBe('safe');
      expect(said().because.join('\n')).toContain('were apart, and are joined by a guess now, because of `relay (src/push.ts:4): redis.publish`');
    });
  });

  it('who_emits, who_consumes and check_contract say which ends do not meet', async () => {
    for (const [tool, channel, pairs] of [
      ['who_emits', 'orders', ['src/kafka.ts:5 (shop) does not reach Screens.onOrder (screens)', 'src/redis.ts:5 (shop) does not reach Orders.onOrder (billing)']],
      ['who_consumes', 'refunds', ['src/refunds.ts:5 (shop) does not reach Screens.onRefund (screens)']],
      ['check_contract', 'refunds', ['src/refunds.ts:5 (shop) does not reach Screens.onRefund (screens)']],
    ] as const) {
      const { note } = JSON.parse(await call(tool, { channel }));
      for (const pair of pairs) expect(note).toContain(pair);
    }
  });

  it('what a handler reads is set only against the publishes that reach it, and the other way round', async () => {
    const answer = JSON.parse(await call('check_contract', { channel: 'orders' }));
    expect(answer.missing).toEqual([]);
    expect(answer.unused).toEqual([]);
    expect(answer.producers.map(({ sends }: { sends: string[] }) => sends)).toEqual([['id', 'total'], ['id', 'label']]);
  });
});
