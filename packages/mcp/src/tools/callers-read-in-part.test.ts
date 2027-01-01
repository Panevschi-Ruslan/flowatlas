import { join } from 'node:path';
import { FIELDS_READ_META, makeMessageTypeId, MESSAGE_TYPE_KIND, type Unresolved } from '@flowatlas/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';
import { edge, entry, node, removeTestDbs, testDbDirectory, writeTestDb } from '../test-graph.js';

/**
 * Every answer that counts callers or a channel's ends, beside a service whose
 * client is of a package nobody installed (R265): it says who may be missing,
 * and is not complete. One graph served three times: with nothing missing,
 * with a package nobody knows, and with one that sends requests alone.
 */
const FILE = 'src/orders.controller.ts';
const CONTROLLER = `orders#${FILE}:OrdersController`;
const CREATE = `${CONTROLLER}.create`;
const SAVE = 'orders#src/orders.service.ts:OrdersService.save';
const SPARE = 'orders#src/orders.service.ts:OrdersService.spare';
const ROUTE = 'entry:orders:http:POST:/orders';
const CALLED = 'entry:orders:http:GET:/orders';
const PLACED = 'channel:order.placed';
/** Sent by code no way in leads to, so only a message reaches it. */
const SPARED = 'channel:order.spared';
const SPARED_TYPE = makeMessageTypeId(SPARED, 'SPARED');
/** Its handler reads a field its publisher does not send. */
const PAID = 'channel:order.paid';
const PUBLISH = 'orders#src/orders.service.ts:OrdersService.save#emit';
const ASKS = 'gateway#src/orders.client.ts:OrdersClient.list#http';
const LINE = 'billing was read in part: ';

const missing = (name: string): Unresolved => ({
  service: 'billing',
  file: 'src/orders.client.ts',
  line: 10,
  reason: 'di-type-unresolved',
  meta: { cause: 'module-not-installed', package: name },
});

interface Answer {
  complete?: boolean;
  settled?: string;
  left?: string[];
  verdict?: string;
  total?: number;
  uncalled?: number;
  answers?: Answer[];
}
type Ask = (tool: string, args: Record<string, unknown>) => Promise<Answer>;

const clients: Client[] = [];

const served = async (name: string, unresolved: Unresolved[]): Promise<Ask> => {
  const path = join(testDbDirectory, `${name}.db`);
  writeTestDb(
    {
      nodes: [
        entry(ROUTE, { label: 'POST /orders', file: FILE, meta: { path: '/orders', verb: 'POST' } }),
        entry(CALLED, { label: 'GET /orders', file: FILE, meta: { path: '/orders', verb: 'GET' } }),
        node(CONTROLLER, { type: 'provider', kind: 'controller', label: 'OrdersController', file: FILE }),
        node(CREATE, { label: 'OrdersController.create', file: FILE }),
        node(SAVE, { label: 'OrdersService.save' }),
        node(SPARE, { label: 'OrdersService.spare' }),
        node(PUBLISH, { type: 'producer', label: 'emit order.placed' }),
        node(PLACED, { type: 'channel', label: 'order.placed', repo: '' }),
        node(SPARED, { type: 'channel', label: 'order.spared', repo: '' }),
        node(SPARED_TYPE, { type: 'channel', kind: MESSAGE_TYPE_KIND, label: 'SPARED', repo: '', meta: { channel: SPARED, messageType: 'SPARED' } }),
        node(PAID, { type: 'channel', label: 'order.paid', repo: '' }),
        node(`${PAID}#sent`, { type: 'producer', label: 'emit order.paid' }),
        node(`${PAID}#taken`, { type: 'consumer', label: 'on order.paid' }),
        node('orders#src/orders.paid.ts:onPaid', { type: 'function', label: 'onPaid', file: 'src/orders.paid.ts', meta: { [FIELDS_READ_META]: [{ field: 'total', line: 5 }] } }),
        node(ASKS, { type: 'http_out', label: 'GET /orders', repo: 'gateway' }),
      ],
      edges: [
        edge(ROUTE, CREATE, { type: 'handles' }),
        edge(CREATE, SAVE),
        edge(SAVE, PUBLISH),
        edge(PUBLISH, PLACED, { type: 'emits' }),
        edge(SPARE, SPARED, { type: 'emits' }),
        edge(`${PAID}#sent`, PAID, { type: 'emits', params: ['{ id: string }'] }),
        edge(PAID, `${PAID}#taken`, { type: 'consumes' }),
        edge(`${PAID}#taken`, 'orders#src/orders.paid.ts:onPaid', { type: 'handles' }),
        edge(ASKS, CALLED, { type: 'http_calls' }),
      ],
      unresolved,
      uncalled: [ROUTE],
      noConsumers: [PLACED],
      alsoServices: ['billing', 'gateway'],
    },
    path,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath: path, allTools: true, toolsPollMs: 0 }).connect(serverSide);
  const client = new Client({ name: 'read-in-part', version: '0' });
  await client.connect(clientSide);
  // Listed first, so each answer is checked against the schema its tool lists.
  await client.listTools();
  clients.push(client);
  return async (tool, args) => {
    const reply = (await client.callTool({ name: tool, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    expect(reply.isError, reply.content[0]?.text).toBeUndefined();
    return JSON.parse(reply.content[0]!.text) as Answer;
  };
};

let whole: Ask;
let unknown: Ask;
let requests: Ask;
beforeAll(async () => {
  whole = await served('whole', []);
  unknown = await served('unknown', [missing('@acme/kit')]);
  requests = await served('requests', [missing('@nestjs/axios')]);
});
afterAll(async () => {
  for (const client of clients) await client.close();
  removeTestDbs();
});

const linesOf = (answer: Answer): string[] => (answer.left ?? []).filter((said) => said.startsWith(`unread: ${LINE}`));

/** The answers about who calls: a request may be missing from each. */
const CALLERS: ReadonlyArray<[string, Record<string, unknown>]> = [
  ['who_calls', { symbol: ROUTE }],
  ['who_calls', { symbol: SAVE }],
  ['who_calls', { symbols: [SAVE, CREATE] }],
  ['dead', { service: 'orders' }],
  ['dead', { id: CONTROLLER }],
  ['dead', { id: FILE }],
  ['list_entries', { service: 'orders', called: false }],
  ['list_entries', { service: 'orders', called: true }],
  ['list_entries', { service: 'orders', reach: 'dead' }],
  ['list_entries', { in: CONTROLLER }],
];

/** The answers about a channel's two ends: a message may be. */
const ENDS: ReadonlyArray<[string, Record<string, unknown>]> = [
  ['who_consumes', { channel: 'order.placed' }],
  ['who_consumes', { channel: 'order.placed', type: 'NOT_READ' }],
  ['who_emits', { channel: 'order.placed' }],
  ['who_calls', { symbol: SPARED }],
  ['who_consumes', { channel: 'order.spared', type: 'SPARED' }],
  ['dead', { id: SPARED_TYPE }],
  ['check_contract', { channel: 'order.placed' }],
  ['dead', { service: 'orders', kind: 'channels' }],
];

describe('answers about callers beside a service read in part (R265)', () => {
  it.each(CALLERS)('%s %j is complete with nothing missing, and names a client of requests that is', async (tool, args) => {
    expect((await whole(tool, args)).complete).toBe(true);
    const answer = await requests(tool, args);
    expect(answer.complete).toBe(false);
    expect(answer.settled).toBeUndefined();
    expect(linesOf(answer)).toEqual([
      `unread: ${LINE}@nestjs/axios is not installed, so a request from it to orders may be missing here (src/orders.client.ts:10). Install it in billing, then run flowatlas build`,
    ]);
  });

  it.each(ENDS)('%s %j names a package nobody knows, and stays whole beside a client of requests', async (tool, args) => {
    const before = await whole(tool, args);
    expect(linesOf(before)).toEqual([]);
    const answer = await unknown(tool, args);
    expect(answer.complete).toBe(false);
    expect(linesOf(answer)).toHaveLength(1);
    expect(linesOf(answer)[0]).toContain('a message between it and orders may be missing here');
    expect((await requests(tool, args)).left).toEqual(before.left);
  });

  it('dead keeps its verdict on a route nothing calls and on the code behind it, and says what it was judged without', async () => {
    const before = await whole('dead', { id: ROUTE });
    expect([before.verdict, before.complete]).toEqual(['dead', undefined]);
    const route = await requests('dead', { id: ROUTE });
    expect([route.verdict, route.complete, linesOf(route).length]).toEqual(['dead', false, 1]);
    // Alive, but only through the route nothing calls.
    expect(linesOf(await requests('dead', { id: SAVE }))).toHaveLength(1);
    // One of several asked: the call points at the answer that is not whole.
    const both = await requests('dead', { ids: [ROUTE, CALLED] });
    expect(both.answers?.map((answer) => answer.complete)).toEqual([false, undefined]);
    expect(both.complete).toBe(false);
  });

  it('is not said where no caller could change the answer', async () => {
    // A route that is called; a method no way in leads to; ways in listed with nothing about callers.
    expect(linesOf(await requests('dead', { id: CALLED }))).toEqual([]);
    expect((await requests('dead', { id: SPARE })).left).toBeUndefined();
    expect((await requests('list_entries', { service: 'orders' })).complete).toBe(true);
  });

  it('holds back no finding: a field read and never sent is listed as before, though the contract is not complete', async () => {
    const before = await whole('findings', { kind: 'field-never-sent' });
    expect(before.total).toBe(1);
    expect(await unknown('findings', { kind: 'field-never-sent' })).toEqual(before);
    expect((await whole('check_contract', { channel: 'order.paid' })).complete).toBe(true);
    expect((await unknown('check_contract', { channel: 'order.paid' })).complete).toBe(false);
  });

  it('is kept to the service the rows are asked of', async () => {
    expect(linesOf(await requests('who_calls', { symbol: SAVE, callersIn: 'billing' }))).toHaveLength(1);
    expect(linesOf(await requests('who_calls', { symbol: SAVE, callersIn: 'gateway' }))).toEqual([]);
    expect(linesOf(await unknown('who_consumes', { channel: 'order.placed', service: 'billing' }))).toHaveLength(1);
    expect(linesOf(await unknown('who_consumes', { channel: 'order.placed', service: 'gateway' }))).toEqual([]);
    // The callers a route's contract counts, each compared with it.
    expect(linesOf(await whole('check_contract', { edge: ROUTE }))).toEqual([]);
    expect(linesOf(await requests('check_contract', { edge: ROUTE }))).toHaveLength(1);
    expect(linesOf(await requests('check_contract', { edge: ROUTE, from: 'billing' }))).toHaveLength(1);
    expect(linesOf(await requests('check_contract', { edge: ROUTE, from: 'gateway' }))).toEqual([]);
  });
});
