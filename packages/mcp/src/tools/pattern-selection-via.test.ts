import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, SUBSCRIBED_PATTERN_META, type GraphEdge, type GraphNode, type ProjectGraph, type SubscriptionPattern } from '@flowatlas/core';
import { joinMessageTypes, joinSubscribedPatterns, writeGraphDb, type LinkReport } from '@flowatlas/linker';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';
import { edge, node } from '../test-graph.js';

/**
 * A handler reached through a pattern, asked about by type (R204): `shop`
 * publishes `ORDER_PLACED` on `order.created`; a dispatcher subscribed by
 * `order.*` switches on the type and hands it to `onPlaced`, and one
 * subscribed by the name `order.created` chooses it with an `if`. Asked
 * `who_consumes({channel, type})`, the first row says the pattern joined it
 * (`via: pattern`, the pattern) and keeps how it chooses under `selectedVia`;
 * the second keeps its own `via`, as before.
 */

const pattern: SubscriptionPattern = {
  kind: 'segments',
  text: 'order.*',
  delimiter: '.',
  one: '*',
  many: '**',
  manyAt: 'anywhere',
  manyMayBeEmpty: false,
  scope: { adapter: 'shop-bus', service: 'shop' },
};

const SEND = 'producer:shop#src/orders.service.ts:10:5';
const DISPATCH = 'consumer:shop#src/dispatch.ts:Dispatch.handle';
const ON_PLACED = 'consumer:shop#src/dispatch.ts:Dispatch.onPlaced';
const AUDIT = 'consumer:shop#src/audit.ts:Audit.handle';
const AUDIT_PLACED = 'consumer:shop#src/audit.ts:Audit.onPlaced';

const graphOf = (): ProjectGraph => {
  const nodes = new Map<string, GraphNode>(
    [
      node('channel:order.created', { type: 'channel', label: 'order.created', repo: 'shop' }),
      node('channel:order.*', { type: 'channel', label: 'order.*', repo: 'shop', meta: { [SUBSCRIBED_PATTERN_META]: pattern } }),
      node(SEND, { type: 'producer', repo: 'shop', file: 'src/orders.service.ts', line: 10, meta: { adapter: 'shop-bus', messageTypes: ['ORDER_PLACED'], discriminator: 'type' } }),
      node(DISPATCH, {
        type: 'consumer',
        label: 'Dispatch.handle',
        repo: 'shop',
        file: 'src/dispatch.ts',
        line: 4,
        meta: { adapter: 'shop-bus', discriminator: 'type', selects: [{ type: 'ORDER_PLACED', consumer: ON_PLACED, via: 'switch', line: 6 }] },
      }),
      node(ON_PLACED, { type: 'consumer', label: 'Dispatch.onPlaced', repo: 'shop', file: 'src/dispatch.ts', line: 9, meta: { selectedBy: DISPATCH } }),
      node(AUDIT, {
        type: 'consumer',
        label: 'Audit.handle',
        repo: 'shop',
        file: 'src/audit.ts',
        line: 4,
        meta: { adapter: 'shop-bus', discriminator: 'type', selects: [{ type: 'ORDER_PLACED', consumer: AUDIT_PLACED, via: 'if', line: 5 }] },
      }),
      node(AUDIT_PLACED, { type: 'consumer', label: 'Audit.onPlaced', repo: 'shop', file: 'src/audit.ts', line: 7, meta: { selectedBy: AUDIT } }),
    ].map((each) => [each.id, each]),
  );
  const given: GraphEdge[] = [
    edge(SEND, 'channel:order.created', { type: 'emits' }),
    edge('channel:order.*', DISPATCH, { type: 'consumes', meta: { [SUBSCRIBED_PATTERN_META]: pattern } }),
    edge('channel:order.created', AUDIT, { type: 'consumes' }),
  ];
  const edges = new Map(given.map((each) => [`${each.from} ${each.type} ${each.to}`, each]));
  const unresolved = [...joinSubscribedPatterns(nodes, edges), ...joinMessageTypes(nodes, edges)];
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
  const dbPath = join(mkdtempSync(join(tmpdir(), 'flowatlas-r204-')), 'graph.db');
  writeGraphDb(graphOf(), report, dbPath);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath, toolsPollMs: 0, allTools: true }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
});

describe('a handler reached through a pattern, asked about by type (R204)', () => {
  it('says via: pattern and the pattern, how it chooses under selectedVia; a handler joined by the name keeps its via', async () => {
    const answer = await call('who_consumes', { channel: 'order.created', type: 'ORDER_PLACED' });
    const rows = answer.consumers.map((row: Record<string, unknown>) => ({ id: row['id'], via: row['via'], pattern: row['pattern'], selectedVia: row['selectedVia'] }));
    expect(rows).toEqual([
      { id: AUDIT_PLACED, via: 'if', pattern: undefined, selectedVia: undefined },
      { id: ON_PLACED, via: 'pattern', pattern: 'order.*', selectedVia: 'switch' },
    ]);
  });

  it('the channel asked without a type says the same join on the dispatcher', async () => {
    const answer = await call('who_consumes', { channel: 'order.created' });
    const dispatch = answer.consumers.find((row: { id: string }) => row.id === DISPATCH);
    expect(dispatch).toMatchObject({ via: 'pattern', pattern: 'order.*' });
    expect(dispatch.selectedVia).toBeUndefined();
  });
});
