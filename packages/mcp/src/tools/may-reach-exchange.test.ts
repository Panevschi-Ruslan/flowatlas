import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PUBLISHED_PATTERN_META, SCHEMA_VERSION, type GraphEdge, type GraphNode, type ProjectGraph, type SubscriptionPattern } from '@flowatlas/core';
import { joinSubscribedPatterns, writeGraphDb, type LinkReport } from '@flowatlas/linker';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';
import { edge, node } from '../test-graph.js';

/**
 * A publish sent to a pattern scoped to an exchange, beside a listener whose
 * exchange was not read (R201): the reader keeps `exchange: null` on the
 * listener, as it does on a publish (R195). Asked who consumes the pattern's
 * channel, the answer lists the listener as a maybe, "on an exchange not read".
 */

const pattern: SubscriptionPattern = {
  kind: 'segments',
  text: 'alert.*',
  delimiter: '.',
  one: '*',
  many: '#',
  manyAt: 'anywhere',
  manyMayBeEmpty: true,
  scope: { adapter: 'topic-bus', exchange: 'alerts' },
};

const SEND = 'producer:shop#src/alerts.service.ts:12:5';
const PATTERN_CHANNEL = 'channel:alert.* (exchange alerts)';
const ON_ALERT = 'consumer:notifier#src/alerts.listener.ts:AlertsListener.onAlert';

const graphOf = (): ProjectGraph => {
  const nodes = new Map<string, GraphNode>(
    [
      node(SEND, { type: 'producer', label: 'message alert.*', repo: 'shop', file: 'src/alerts.service.ts', line: 12, meta: { adapter: 'topic-bus', exchange: 'alerts' } }),
      node(PATTERN_CHANNEL, { type: 'channel', label: 'alert.* (exchange alerts)', repo: 'shop', meta: { [PUBLISHED_PATTERN_META]: pattern } }),
      node(ON_ALERT, { type: 'consumer', label: 'AlertsListener.onAlert', repo: 'notifier', file: 'src/alerts.listener.ts', line: 8, meta: { adapter: 'topic-bus', exchange: null } }),
    ].map((each) => [each.id, each]),
  );
  const given: GraphEdge[] = [edge(SEND, PATTERN_CHANNEL, { type: 'emits', meta: { [PUBLISHED_PATTERN_META]: pattern } })];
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
  const dbPath = join(mkdtempSync(join(tmpdir(), 'flowatlas-r201-')), 'graph.db');
  writeGraphDb(graphOf(), report, dbPath);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath, toolsPollMs: 0, allTools: true }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
});

describe('a published pattern possibly reaching a listener on an exchange not read (R201)', () => {
  it('the build says it may reach the listener, on an exchange not read', () => {
    const [row] = graphOf().unresolved;
    expect(row?.reason).toBe('pattern-may-be-fed-by-unread');
    expect(row?.message).toContain('may reach 1 listener of topic-bus on an exchange not read (src/alerts.listener.ts:8 in notifier)');
  });

  it('who_consumes on the pattern channel lists it under maybe, worded', async () => {
    const answer = await call('who_consumes', { channel: PATTERN_CHANNEL });
    expect(answer.maybe.map((row: { id: string }) => row.id)).toEqual([ON_ALERT]);
    expect(answer.note).toContain('possibly reaches 1 listener on an exchange not read');
    expect(answer.complete).toBe(false);
  });
});
