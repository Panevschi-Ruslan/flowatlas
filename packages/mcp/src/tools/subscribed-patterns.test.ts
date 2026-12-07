import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, SUBSCRIBED_PATTERN_META, type GraphEdge, type GraphNode, type ProjectGraph, type SubscriptionPattern } from '@flowatlas/core';
import { joinSubscribedPatterns, writeGraphDb, type LinkReport } from '@flowatlas/linker';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';
import { edge, entry, node } from '../test-graph.js';

/**
 * Answers through a subscription by a pattern (P407), on the probe the
 * ticket was written from: one service publishes `order.created`,
 * `order.shipped` and `payment.refunded` through an in-process bus, and a
 * legacy route publishes on a name whose first part is not read
 * (`${…}.created`, R183); handlers listen to `order.*`, `order.created` and `**`. The
 * graph is joined by the linker's own pass, so what is asked of it is what a
 * build would hold.
 */

const pattern = (text: string): SubscriptionPattern => ({
  kind: 'segments',
  text,
  delimiter: '.',
  one: '*',
  many: '**',
  manyAt: 'anywhere',
  manyMayBeEmpty: false,
  scope: { adapter: 'shop-bus', service: 'shop' },
});

const channel = (name: string, meta?: Record<string, unknown>): GraphNode => node(`channel:${name}`, { type: 'channel', label: name, repo: 'shop', ...(meta === undefined ? {} : { meta }) });
const producer = (id: string): GraphNode => node(id, { type: 'producer', repo: 'shop', meta: { adapter: 'shop-bus' } });
const consumer = (id: string, label: string): GraphNode => node(id, { type: 'consumer', label, repo: 'shop', file: 'src/listeners.ts', line: 4, meta: { adapter: 'shop-bus' } });

const PLACE = 'entry:shop:http:POST:/orders';
const LEGACY = 'entry:shop:http:POST:/legacy';
const PLACE_METHOD = 'shop#src/orders.service.ts:OrdersService.place';
const LEGACY_METHOD = 'shop#src/legacy.service.ts:LegacyService.send';
const REFUND_METHOD = 'shop#src/payments.service.ts:PaymentsService.refund';
const SEND_CREATED = 'producer:shop#src/orders.service.ts:10:5';
const SEND_SHIPPED = 'producer:shop#src/orders.service.ts:14:5';
const SEND_LEGACY = 'producer:shop#src/legacy.service.ts:6:5';
const SEND_REFUND = 'producer:shop#src/payments.service.ts:8:5';
const ON_CREATED = 'consumer:shop#src/listeners.ts:Listeners.created';
const ON_ANY_ORDER = 'consumer:shop#src/listeners.ts:Listeners.anyOrder';
const ON_EVERYTHING = 'consumer:shop#src/listeners.ts:Listeners.everything';
const ANY_ORDER = 'shop#src/listeners.ts:Listeners.anyOrder';

const graphOf = (): ProjectGraph => {
  const anyOrder = pattern('order.*');
  const everything = pattern('**');
  const nodes = new Map<string, GraphNode>(
    [
      entry(PLACE, { repo: 'shop', label: 'POST /orders' }),
      entry(LEGACY, { repo: 'shop', label: 'POST /legacy' }),
      node(PLACE_METHOD, { repo: 'shop' }),
      node(LEGACY_METHOD, { repo: 'shop' }),
      node(REFUND_METHOD, { repo: 'shop' }),
      channel('order.created'),
      channel('order.shipped'),
      channel('payment.refunded'),
      channel('${…}.created'),
      channel('order.*', { [SUBSCRIBED_PATTERN_META]: anyOrder }),
      channel('**', { [SUBSCRIBED_PATTERN_META]: everything }),
      producer(SEND_CREATED),
      producer(SEND_SHIPPED),
      producer(SEND_LEGACY),
      producer(SEND_REFUND),
      consumer(ON_CREATED, 'Listeners.created'),
      consumer(ON_ANY_ORDER, 'Listeners.anyOrder'),
      consumer(ON_EVERYTHING, 'Listeners.everything'),
      node(ANY_ORDER, { repo: 'shop', file: 'src/listeners.ts', line: 4, meta: { fieldsRead: [{ field: 'id', line: 5 }, { field: 'total', line: 6 }] } }),
      node('shop#src/listeners.ts:Listeners.created', { repo: 'shop' }),
      node('shop#src/listeners.ts:Listeners.everything', { repo: 'shop' }),
    ].map((each) => [each.id, each]),
  );
  const given: GraphEdge[] = [
    edge(PLACE, PLACE_METHOD, { type: 'handles' }),
    edge(LEGACY, LEGACY_METHOD, { type: 'handles' }),
    edge(PLACE_METHOD, SEND_CREATED),
    edge(PLACE_METHOD, SEND_SHIPPED),
    edge(LEGACY_METHOD, SEND_LEGACY),
    edge(REFUND_METHOD, SEND_REFUND),
    edge(SEND_CREATED, 'channel:order.created', { type: 'emits', params: ['{id:string;total:number}'] }),
    edge(SEND_SHIPPED, 'channel:order.shipped', { type: 'emits', params: ['{id:string}'] }),
    edge(SEND_LEGACY, 'channel:${…}.created', { type: 'emits', params: ['{id:string;total:number}'] }),
    edge(SEND_REFUND, 'channel:payment.refunded', { type: 'emits' }),
    edge('channel:order.created', ON_CREATED, { type: 'consumes' }),
    edge('channel:order.*', ON_ANY_ORDER, { type: 'consumes', meta: { [SUBSCRIBED_PATTERN_META]: anyOrder } }),
    edge('channel:**', ON_EVERYTHING, { type: 'consumes', meta: { [SUBSCRIBED_PATTERN_META]: everything } }),
    edge(ON_CREATED, 'shop#src/listeners.ts:Listeners.created', { type: 'handles' }),
    edge(ON_ANY_ORDER, ANY_ORDER, { type: 'handles' }),
    edge(ON_EVERYTHING, 'shop#src/listeners.ts:Listeners.everything', { type: 'handles' }),
  ];
  const edges = new Map(given.map((each) => [`${each.from} ${each.type} ${each.to}`, each]));
  const unresolved = joinSubscribedPatterns(nodes, edges);
  return {
    schemaVersion: SCHEMA_VERSION,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: [{ name: 'shop', type: 'nestjs', repo: './shop' }],
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    types: {},
    unresolved,
  } as never;
};

const report: LinkReport = {
  schemaVersion: SCHEMA_VERSION,
  builtAt: '2026-01-01T00:00:00.000Z',
  configHash: 'test',
  services: [],
  httpOut: { total: 0, linked: 0, byMarker: 0, unknownEnv: 0, noRoute: 0, ambiguous: 0, external: 0, dynamic: 0 },
  ui: { total: 0, resolved: 0, unresolved: 0, byReason: {} },
  channels: { total: 0, linked: 0, noConsumers: [], noProducers: [] },
  routes: { total: 0, called: 0, uncalled: [], duplicated: [] },
  types: { total: 0, sharedPackage: 0 },
  unresolved: [],
  totals: { nodes: 0, edges: 0, types: 0, missed: 0, sites: 0, notes: 0, findings: 0, unresolved: 0 },
};

let client: Client;

const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
  const response = (await client.callTool({ name, arguments: { verbose: true, ...args } })) as { content: Array<{ text: string }> };
  return JSON.parse(response.content[0]!.text);
};

beforeAll(async () => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'flowatlas-p407-')), 'graph.db');
  writeGraphDb(graphOf(), report, dbPath);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath, toolsPollMs: 0, allTools: true }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
});

describe('a subscription by a pattern, asked about (P407)', () => {
  it('who_consumes lists the pattern consumer with via: pattern and the pattern', async () => {
    const answer = await call('who_consumes', { channel: 'order.shipped' });
    expect(answer.consumers.map((row: { id: string; via?: string; pattern?: string }) => [row.id, row.via, row.pattern])).toEqual([
      [ON_ANY_ORDER, 'pattern', 'order.*'],
      [ON_EVERYTHING, 'pattern', '**'],
    ]);
    const hole = await call('who_consumes', { channel: '${…}.created' });
    expect(hole.consumers.find((row: { id: string }) => row.id === ON_ANY_ORDER)).toMatchObject({ via: 'pattern', pattern: 'order.*', maybe: true });
  });

  it('who_emits of the pattern channel lists the publishes of every channel it selects, by channel', async () => {
    const answer = await call('who_emits', { channel: 'order.*' });
    expect(answer.producers).toEqual([]);
    expect(answer.pattern).toBe('order.*');
    expect(answer.selects).toEqual([
      { channel: 'channel:${…}.created', producers: [SEND_LEGACY], maybe: true },
      { channel: 'channel:order.created', producers: [SEND_CREATED] },
      { channel: 'channel:order.shipped', producers: [SEND_SHIPPED] },
    ]);
  });

  it('check_contract on the pattern channel says which selected channel never sends a field its handler reads', async () => {
    const answer = await call('check_contract', { channel: 'order.*' });
    expect(answer.missing).toEqual([expect.objectContaining({ field: 'total', channel: 'channel:order.shipped' })]);
    expect(answer.unused).toEqual([]);
  });

  it('impact walks through the pattern join, a maybe said as a maybe', async () => {
    const answer = await call('impact', { symbol: ANY_ORDER });
    const row = answer.throughChannels.find((through: { consumer: string }) => through.consumer === ON_ANY_ORDER);
    expect(row.channels).toEqual(expect.arrayContaining([{ channel: '${…}.created', maybe: true }, 'order.created', 'order.shipped']));
    expect(row.ways).toBe(2);
  });

  it('start_here counts no channel as missing its other half', async () => {
    const answer = await call('start_here', {});
    expect(answer.channels).toEqual({ noConsumers: [], noProducers: [] });
  });
});
