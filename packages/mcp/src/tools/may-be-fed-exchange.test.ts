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
 * A pattern scoped to an exchange, beside a publish whose exchange was not
 * read (R195): one service publishes `alert.raised` on an exchange a setting
 * holds, from a route; a handler in another service binds `alert.#` on
 * `alerts`. Asked about, the handler may be fed by that publish, and the
 * answer lists the way in reaching it as a maybe. A second handler, on a
 * channel a publish is read on, answers as it always did.
 */

const pattern: SubscriptionPattern = {
  kind: 'segments',
  text: 'alert.#',
  delimiter: '.',
  one: '*',
  many: '#',
  manyAt: 'anywhere',
  manyMayBeEmpty: true,
  scope: { adapter: 'topic-bus', exchange: 'alerts' },
};

const ROUTE = 'entry:shop:http:POST:/alerts';
const ROUTE_METHOD = 'shop#src/alerts.service.ts:AlertsService.raise';
const SEND = 'producer:shop#src/alerts.service.ts:12:5';
const RAISED = 'channel:alert.raised';
const PATTERN_CHANNEL = 'channel:alert.# (exchange alerts)';
const ON_ALERT = 'consumer:notifier#src/alerts.listener.ts:AlertsListener.onAlert';
const ON_ALERT_METHOD = 'notifier#src/alerts.listener.ts:AlertsListener.onAlert';
const ORDERS_ROUTE = 'entry:shop:http:POST:/orders';
const ORDERS_METHOD = 'shop#src/orders.service.ts:OrdersService.place';
const PLACE = 'producer:shop#src/orders.service.ts:20:5';
const PLACED = 'channel:order.placed';
const ON_PLACED = 'consumer:notifier#src/orders.listener.ts:OrdersListener.onPlaced';
const ON_PLACED_METHOD = 'notifier#src/orders.listener.ts:OrdersListener.onPlaced';

const graphOf = (): ProjectGraph => {
  const nodes = new Map<string, GraphNode>(
    [
      entry(ROUTE, { repo: 'shop', label: 'POST /alerts' }),
      node(ROUTE_METHOD, { repo: 'shop' }),
      node(SEND, { type: 'producer', label: 'message alert.raised', repo: 'shop', file: 'src/alerts.service.ts', line: 12, meta: { adapter: 'topic-bus', exchange: null, channelVia: 'literal' } }),
      node(RAISED, { type: 'channel', label: 'alert.raised', repo: 'shop' }),
      node(PATTERN_CHANNEL, { type: 'channel', label: 'alert.# (exchange alerts)', repo: 'notifier', meta: { [SUBSCRIBED_PATTERN_META]: pattern } }),
      node(ON_ALERT, { type: 'consumer', label: 'AlertsListener.onAlert', repo: 'notifier', file: 'src/alerts.listener.ts', line: 8, meta: { adapter: 'topic-bus', exchange: 'alerts' } }),
      node(ON_ALERT_METHOD, { repo: 'notifier', file: 'src/alerts.listener.ts', line: 8 }),
      entry(ORDERS_ROUTE, { repo: 'shop', label: 'POST /orders' }),
      node(ORDERS_METHOD, { repo: 'shop' }),
      node(PLACE, { type: 'producer', label: 'message order.placed', repo: 'shop', file: 'src/orders.service.ts', line: 20, meta: { adapter: 'topic-bus', exchange: 'orders' } }),
      node(PLACED, { type: 'channel', label: 'order.placed', repo: 'shop' }),
      node(ON_PLACED, { type: 'consumer', label: 'OrdersListener.onPlaced', repo: 'notifier', file: 'src/orders.listener.ts', line: 5, meta: { adapter: 'topic-bus', exchange: 'orders' } }),
      node(ON_PLACED_METHOD, { repo: 'notifier', file: 'src/orders.listener.ts', line: 5 }),
    ].map((each) => [each.id, each]),
  );
  const given: GraphEdge[] = [
    edge(ROUTE, ROUTE_METHOD, { type: 'handles' }),
    edge(ROUTE_METHOD, SEND),
    edge(SEND, RAISED, { type: 'emits' }),
    edge(PATTERN_CHANNEL, ON_ALERT, { type: 'consumes', meta: { [SUBSCRIBED_PATTERN_META]: pattern } }),
    edge(ON_ALERT, ON_ALERT_METHOD, { type: 'handles' }),
    edge(ORDERS_ROUTE, ORDERS_METHOD, { type: 'handles' }),
    edge(ORDERS_METHOD, PLACE),
    edge(PLACE, PLACED, { type: 'emits' }),
    edge(PLACED, ON_PLACED, { type: 'consumes' }),
    edge(ON_PLACED, ON_PLACED_METHOD, { type: 'handles' }),
  ];
  const edges = new Map(given.map((each) => [`${each.from} ${each.type} ${each.to}`, each]));
  const unresolved = joinSubscribedPatterns(nodes, edges);
  return {
    schemaVersion: SCHEMA_VERSION,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: [
      { name: 'shop', type: 'nestjs', repo: './shop' },
      { name: 'notifier', type: 'nestjs', repo: './notifier' },
    ],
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
  const dbPath = join(mkdtempSync(join(tmpdir(), 'flowatlas-r195-')), 'graph.db');
  writeGraphDb(graphOf(), report, dbPath);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath, toolsPollMs: 0, allTools: true }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
});

describe('a pattern possibly fed by a publish on an exchange not read (R195)', () => {
  it('the build says it may be fed by the publish, on an exchange not read', () => {
    const [row] = graphOf().unresolved;
    expect(row?.reason).toBe('pattern-may-be-fed-by-unread');
    expect(row?.message).toContain('may be fed by 1 publish of topic-bus on an exchange not read (src/alerts.service.ts:12 in shop)');
  });

  it('who_emits on the pattern channel lists it under maybe, worded', async () => {
    const answer = await call('who_emits', { channel: PATTERN_CHANNEL });
    expect(answer.maybe.map((row: { id: string }) => row.id)).toEqual([SEND]);
    expect(answer.note).toContain('possibly fed by 1 publish on an exchange not read');
    expect(answer.complete).toBe(false);
  });

  it('impact on the handler lists the publish and the way in reaching it, a maybe', async () => {
    const answer = await call('impact', { symbol: ON_ALERT_METHOD });
    expect(answer.mayBeFedBy).toEqual([
      { consumer: ON_ALERT, channel: 'alert.# (exchange alerts)', publishes: [], exchangeNotRead: [SEND], waysIn: [{ publish: SEND, ways: [ROUTE], maybe: true }] },
    ]);
    expect(answer.entriesNone).toContain('may be fed by a publish whose exchange was not read');
  });

  it('a handler with no publish not read answers as before: no mayBeFedBy, its way in across the channel', async () => {
    const answer = await call('impact', { symbol: ON_PLACED_METHOD });
    expect(answer.mayBeFedBy).toBeUndefined();
    expect(JSON.stringify(answer)).not.toContain('exchangeNotRead');
    expect(JSON.stringify(answer)).toContain(ORDERS_ROUTE);
  });
});
