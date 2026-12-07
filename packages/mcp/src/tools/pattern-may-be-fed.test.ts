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
 * A pattern that selects nothing read beside a publish whose name was not
 * read (R184), asked about: one service publishes to the exchange `alerts`
 * with a key a helper returns, so the exchange is read and the key is not; a
 * handler in another service binds `alert.#` on that exchange. The graph is
 * joined by the linker's own pass, so what is asked is what a build holds.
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

const ROUTE = 'entry:shop:http:POST:/orders';
const ROUTE_METHOD = 'shop#src/orders.service.ts:OrdersService.place';
const SEND = 'producer:shop#src/events.service.ts:27:13';
const PATTERN_CHANNEL = 'channel:alerts.alert.#';
const ON_ALERT = 'consumer:notifier#src/alerts.listener.ts:AlertsListener.onAlert';
const ON_ALERT_METHOD = 'notifier#src/alerts.listener.ts:AlertsListener.onAlert';

const graphOf = (): ProjectGraph => {
  const nodes = new Map<string, GraphNode>(
    [
      entry(ROUTE, { repo: 'shop', label: 'POST /orders' }),
      node(ROUTE_METHOD, { repo: 'shop' }),
      node(SEND, { type: 'producer', label: 'message ?', repo: 'shop', file: 'src/events.service.ts', line: 27, meta: { adapter: 'topic-bus', exchange: 'alerts', channelVia: 'unresolved' } }),
      node(PATTERN_CHANNEL, { type: 'channel', label: 'alerts.alert.#', repo: 'notifier', meta: { [SUBSCRIBED_PATTERN_META]: pattern } }),
      node(ON_ALERT, { type: 'consumer', label: 'AlertsListener.onAlert', repo: 'notifier', file: 'src/alerts.listener.ts', line: 8, meta: { adapter: 'topic-bus', exchange: 'alerts' } }),
      node(ON_ALERT_METHOD, { repo: 'notifier', file: 'src/alerts.listener.ts', line: 8 }),
    ].map((each) => [each.id, each]),
  );
  const given: GraphEdge[] = [
    edge(ROUTE, ROUTE_METHOD, { type: 'handles' }),
    edge(ROUTE_METHOD, SEND),
    edge(PATTERN_CHANNEL, ON_ALERT, { type: 'consumes', meta: { [SUBSCRIBED_PATTERN_META]: pattern } }),
    edge(ON_ALERT, ON_ALERT_METHOD, { type: 'handles' }),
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
  const dbPath = join(mkdtempSync(join(tmpdir(), 'flowatlas-r184-')), 'graph.db');
  writeGraphDb(graphOf(), report, dbPath);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath, toolsPollMs: 0, allTools: true }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
});

describe('a pattern possibly fed by a publish whose name was not read (R184)', () => {
  it('the build leaves the row saying it may be fed, never that nothing matches', () => {
    const rows = graphOf().unresolved;
    expect(rows.map((row) => row.reason)).toEqual(['pattern-may-be-fed-by-unread']);
  });

  it('who_emits on the pattern channel says possibly, with the publish, and is not complete', async () => {
    const answer = await call('who_emits', { channel: PATTERN_CHANNEL });
    expect(answer.producers).toEqual([]);
    expect(answer.maybe.map((row: { id: string }) => row.id)).toEqual([SEND]);
    expect(answer.note).toContain('possibly fed by 1 publish whose name was not read');
    expect(answer.complete).toBe(false);
    expect(answer.left).toEqual(expect.arrayContaining([expect.stringContaining('may feed it')]));
  });

  it('impact on the handler says the consumer on the way may be fed by the publish, not that nothing reaches it', async () => {
    const answer = await call('impact', { symbol: ON_ALERT_METHOD });
    // With the way in reaching the publish, a maybe (R195).
    expect(answer.mayBeFedBy).toEqual([
      { consumer: ON_ALERT, channel: 'alerts.alert.#', publishes: [SEND], waysIn: [{ publish: SEND, ways: [ROUTE], maybe: true }] },
    ]);
    expect(answer.entriesNone).toContain('may be fed by a publish whose name was not read');
    expect(answer.entriesNone).not.toContain('nothing in the graph reaches this');
    expect(answer.complete).toBe(false);
  });
});
