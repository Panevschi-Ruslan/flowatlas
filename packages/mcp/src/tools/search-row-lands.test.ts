import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { landsReader, MOST_LANDS } from '../query/requests.js';
import { createFlowatlasServer } from '../server.js';
import { buildTestDb, edge, entry, node, removeTestDbs } from '../test-graph.js';

/**
 * A search row for a client says where its requests land (P423): asked which
 * service answers the requests a gateway's client class sends, an agent
 * searched the class, read its `reach` and `from`, and spent a `get_flow` on
 * one of its ways in to find the service.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');
const CONFIG = join(ROOT, 'fixtures', 'gateway-client-lands', 'flowatlas.config.json');

const SHIPPING_CLIENT = 'gateway#src/clients/shipping.client.ts:ShippingClient';
const FULFILMENT_CLIENT = 'gateway#src/clients/fulfilment.client.ts:FulfilmentClient';
const CONTROLLER = 'gateway#src/delivery.controller.ts:DeliveryController';

let client: Client;

const call = async (name: string, args: Record<string, unknown>, verbose = false): Promise<any> => {
  const response = (await client.callTool({ name, arguments: { ...(verbose ? { verbose: true } : {}), ...args } })) as { content: Array<{ text: string }> };
  return JSON.parse(response.content[0]!.text);
};

beforeAll(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createFlowatlasServer({ configPath: CONFIG, allTools: true });
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
  removeTestDbs();
});

const classRow = (answer: any, id: string): any => answer.results.classes.find((row: { id: string }) => row.id === id);

describe("search: a client class's row says the services its requests land on", () => {
  it('one service, and next names find_symbol on the class rather than impact or describe_for_prompt', async () => {
    for (const verbose of [false, true]) {
      const answer = await call('search', { query: 'ShippingClient' }, verbose);
      expect(classRow(answer, SHIPPING_CLIENT).lands).toEqual(['shipping']);
      expect(answer.next).toEqual(['find_symbol({query: "ShippingClient"})']);
    }
  });

  it('several services, most routes first, and a request joined to no route counted', async () => {
    const answer = await call('search', { query: 'FulfilmentClient' });
    expect(classRow(answer, FULFILMENT_CLIENT).lands).toEqual(['orders', 'shipping', '1 request joined to no route']);
  });

  it('nothing on a class that only calls the clients it injects', async () => {
    const answer = await call('search', { query: 'DeliveryController' });
    expect(classRow(answer, CONTROLLER).lands).toBeUndefined();
    expect(answer.next[0]).toMatch(/^impact\(/);
  });
});

describe("search: a method's row found by words says its routes", () => {
  it('the route and its service', async () => {
    const answer = await call('search', { query: 'fulfilment place' });
    const place = answer.best.find((row: { id: string }) => row.id === `${FULFILMENT_CLIENT}.place`);
    expect(place.lands).toEqual(['POST /orders (orders)']);
  });

  it('a request joined to no route, as read', async () => {
    const answer = await call('search', { query: 'notify courier' });
    const notify = answer.best.find((row: { id: string }) => row.id === `${FULFILMENT_CLIENT}.notifyCourier`);
    expect(notify.lands).toEqual(['POST ${COURIER_URL}/messages (joined to no route)']);
  });
});

describe("find_symbol: the class's row says lands, its methods' rows requests as before", () => {
  it('lands on the class, none beside the requests on a method', async () => {
    const answer = await call('find_symbol', { query: 'FulfilmentClient' });
    const rows = answer.matches as Array<{ id: string; lands?: string[]; requests?: unknown[] }>;
    expect(rows.find((row) => row.id === FULFILMENT_CLIENT)?.lands).toEqual(['orders', 'shipping', '1 request joined to no route']);
    const place = rows.find((row) => row.id === `${FULFILMENT_CLIENT}.place`);
    expect(place?.requests).toEqual([{ route: 'entry:orders:http:POST:/orders', by: 'orders#src/orders.controller.ts:OrdersController.place' }]);
    expect(place?.lands).toBeUndefined();
  });
});

describe('landsReader: bounded', () => {
  it(`names at most ${MOST_LANDS} services and counts the rest`, () => {
    const services = ['a', 'b', 'c', 'd', 'e', 'f'];
    const nodes = [
      node('gw#src/c.ts:Client', { type: 'provider', label: 'Client', repo: 'gw' }),
      ...services.flatMap((service, index) => [
        node(`gw#src/c.ts:Client.m${index}`, { repo: 'gw' }),
        node(`http_out:gw:${index}`, { type: 'http_out', repo: 'gw', meta: { method: 'GET', url: `/x${index}` } }),
        entry(`entry:${service}:http:GET:/x${index}`, { label: `GET /x${index}`, repo: service }),
      ]),
    ];
    const edges = services.flatMap((service, index) => [
      edge(`gw#src/c.ts:Client.m${index}`, `http_out:gw:${index}`),
      edge(`http_out:gw:${index}`, `entry:${service}:http:GET:/x${index}`, { type: 'http_calls' }),
    ]);
    const db = buildTestDb({ nodes, edges });
    const lands = landsReader(db);
    expect(lands.of(db.node('gw#src/c.ts:Client'))).toEqual({ lands: ['a', 'b', 'c', 'd', '+2 more services'] });
    expect(lands.of(db.node('gw#src/c.ts:Client.m0'))).toEqual({ lands: ['GET /x0 (a)'] });
    expect(lands.of(db.node('gw#src/c.ts:Client.m0'), { code: false })).toEqual({});
  });
});
