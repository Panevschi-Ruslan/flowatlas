import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, type ProjectGraph } from '@flowatlas/core';
import { writeGraphDb, type LinkReport } from '@flowatlas/linker';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listNote } from '../compact.js';
import { createFlowatlasServer } from '../server.js';
import { edge, entry, node } from '../test-graph.js';

/**
 * P425: a list whose rows say a fact on some of them says once what the rows
 * add up to, and what a row without it means. A pilot's agent was handed a
 * class's rows, some with `writes` and `complete: true`, read the rest as
 * unknown, and read the class's source to check.
 */
const FIXED = '2026-01-01T00:00:00.000Z';

const report = (): LinkReport => ({
  schemaVersion: SCHEMA_VERSION,
  builtAt: FIXED,
  configHash: 'test',
  services: [],
  httpOut: { total: 0, linked: 0, byMarker: 0, unknownEnv: 0, noRoute: 0, ambiguous: 0, external: 0, dynamic: 0 },
  ui: { total: 0, resolved: 0, unresolved: 0, byReason: {} },
  channels: { total: 0, linked: 0, noConsumers: [], noProducers: [] },
  routes: { total: 0, called: 0, uncalled: [], duplicated: [] },
  types: { total: 0, sharedPackage: 0 },
  unresolved: [],
  totals: { nodes: 0, edges: 0, types: 0, missed: 0, sites: 0, notes: 0, findings: 0, unresolved: 0 },
});

const FILE = 'src/coupons/coupons.service.ts';
const CLASS = `shop#${FILE}:CouponsService`;
const method = (name: string): string => `${CLASS}.${name}`;
const query = (line: number): string => `db_query:shop#${FILE}:${line}:5`;

const READING_FILE = 'src/notes/notes.service.ts';
const READING = `shop#${READING_FILE}:NotesService`;

const CLIENT_FILE = 'src/clients/stock.client.ts';
const CLIENT = `shop#${CLIENT_FILE}:StockClient`;
const OTHER_CLIENT = `shop#src/clients/mail.client.ts:MailClient`;
const STOCK_ROUTE = 'entry:stock:http:POST:/reservations';

const graph: ProjectGraph = {
  schemaVersion: SCHEMA_VERSION,
  builtAt: FIXED,
  services: [
    { name: 'shop', repo: './shop', type: 'nestjs', extractor: null },
    { name: 'stock', repo: './stock', type: 'nestjs', extractor: null },
  ],
  nodes: [
    node(CLASS, { type: 'provider', label: 'CouponsService', repo: 'shop', file: FILE, line: 5 }),
    node(method('create'), { label: 'CouponsService.create', repo: 'shop', file: FILE, line: 10, meta: { signature: { params: [{ name: 'body', type: 'string' }] } } }),
    node(method('remove'), { label: 'CouponsService.remove', repo: 'shop', file: FILE, line: 20 }),
    node(method('list'), { label: 'CouponsService.list', repo: 'shop', file: FILE, line: 30 }),
    node(method('findOne'), { label: 'CouponsService.findOne', repo: 'shop', file: FILE, line: 40 }),
    node(method('sync'), { label: 'CouponsService.sync', repo: 'shop', file: FILE, line: 50 }),
    node(method('purge'), { label: 'CouponsService.purge', repo: 'shop', file: FILE, line: 60 }),
    node(query(12), { type: 'db_query', label: 'write coupons', repo: 'shop', file: FILE, line: 12, meta: { op: 'write', table: 'coupons', tables: ['coupons'] } }),
    node(query(22), { type: 'db_query', label: 'delete coupons', repo: 'shop', file: FILE, line: 22, meta: { op: 'delete', table: 'coupons', tables: ['coupons'] } }),
    node(query(32), { type: 'db_query', label: 'read coupons', repo: 'shop', file: FILE, line: 32, meta: { op: 'read', table: 'coupons', tables: ['coupons'] } }),
    // A write whose table the reading could not name: it writes, somewhere.
    node(query(62), { type: 'db_query', label: 'write ?', repo: 'shop', file: FILE, line: 62, meta: { op: 'write', table: null, tables: [] } }),
    node(READING, { type: 'provider', label: 'NotesService', repo: 'shop', file: READING_FILE, line: 3 }),
    node(`${READING}.list`, { label: 'NotesService.list', repo: 'shop', file: READING_FILE, line: 8 }),
    node(`${READING}.findOne`, { label: 'NotesService.findOne', repo: 'shop', file: READING_FILE, line: 14 }),
    node(CLIENT, { type: 'provider', label: 'StockClient', repo: 'shop', file: CLIENT_FILE, line: 4 }),
    node(`${CLIENT}.reserve`, { label: 'StockClient.reserve', repo: 'shop', file: CLIENT_FILE, line: 9 }),
    node(`http_out:shop#${CLIENT_FILE}:11:20`, { type: 'http_out', label: 'POST /reservations', repo: 'shop', file: CLIENT_FILE, line: 11 }),
    entry(STOCK_ROUTE, { label: 'POST /reservations', repo: 'stock', file: 'src/reservations.controller.ts', meta: { method: 'POST', path: '/reservations' } }),
    node(OTHER_CLIENT, { type: 'provider', label: 'MailClient', repo: 'shop', file: 'src/clients/mail.client.ts', line: 4 }),
  ],
  edges: [
    edge(method('create'), query(12)),
    edge(method('remove'), query(22)),
    edge(method('list'), query(32)),
    edge(method('purge'), query(62)),
    edge(`${CLIENT}.reserve`, `http_out:shop#${CLIENT_FILE}:11:20`),
    edge(`http_out:shop#${CLIENT_FILE}:11:20`, STOCK_ROUTE, { type: 'http_calls' }),
  ],
  types: {},
  // A call in sync the reading could not follow: what it does is not read, so sync is unsure, not "writes nothing".
  unresolved: [
    {
      service: 'shop',
      file: FILE,
      line: 52,
      reason: 'call-dynamic-receiver',
      message: 'the receiver has no single class',
      symbol: 'CouponsService.sync -> this.handlers[kind].run',
    },
  ],
};

let client: Client;

const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const response = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> };
  return JSON.parse(response.content[0]!.text);
};

beforeAll(async () => {
  const dbPath = join(mkdtempSync(join(tmpdir(), 'flowatlas-p425-')), 'graph.db');
  writeGraphDb(graph, report(), dbPath);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath, allTools: true }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
});

const rowsOf = (answer: { matches: Array<{ id: string }> }): Map<string, Record<string, unknown>> =>
  new Map(answer.matches.map((row) => [row.id, row as Record<string, unknown>]));

describe('a list says once what its rows add up to (P425)', () => {
  it('names the methods that write and says the others write nothing the graph reads', async () => {
    const answer = await call('find_symbol', { query: 'CouponsService', service: 'shop' });
    expect(answer.complete).toBe(true);
    expect(answer.settled).toBe(
      '3 of 6 methods write coupons (create, remove), a table not read (purge); 1 unsure, past a place not read: sync (see unread); the other 2 write nothing the graph reads',
    );
    // What is settled names no further call (P403).
    expect(answer.next).toBeUndefined();
  });

  it('says on a row where the graph could not read it, and counts that row unsure, not as writing nothing', async () => {
    const rows = rowsOf(await call('find_symbol', { query: 'CouponsService', service: 'shop' }));
    expect(rows.get(method('sync'))).toMatchObject({ unread: 'line 52: call-dynamic-receiver' });
    expect(rows.get(method('sync'))).not.toHaveProperty('writes');
    expect(rows.get(method('purge'))).toMatchObject({ writes: ['a table not read'] });
    expect(rows.get(method('list'))).not.toHaveProperty('writes');
    expect(rows.get(method('list'))).not.toHaveProperty('unread');
  });

  it('says nothing where no row shows the fact', async () => {
    const answer = await call('find_symbol', { query: 'NotesService', service: 'shop' });
    expect(answer.settled).toBeUndefined();
    expect(answer.next).toBeDefined();
  });

  it('is said by compact answers only: a verbose one is as the tool wrote it', async () => {
    const answer = await call('find_symbol', { query: 'CouponsService', service: 'shop', verbose: true });
    expect(answer.settled).toBeUndefined();
  });

  it('settles each answer of several on its own, and keeps the call\'s next where one does not', async () => {
    const answer = await call('find_symbol', { queries: ['CouponsService', 'NotesService'], service: 'shop' });
    expect(answer.answers[0]).toMatchObject({ asked: 'CouponsService', settled: expect.stringContaining('3 of 6 methods write coupons') });
    expect(answer.answers[1].settled).toBeUndefined();
    expect(answer.next).toBeDefined();
  });

  it('says which classes have requests, and where they land, on a search of classes', async () => {
    const answer = await call('search', { query: 'Client', kinds: ['classes'], service: 'shop' });
    expect(answer.settled).toBe('1 of 2 classes has requests landing on stock (StockClient); the other 1 has none the graph reads');
  });
});

describe('the note on what a list row leaves out (P425)', () => {
  it('says what went, and that the facts the rows show are whole', async () => {
    const answer = await call('find_symbol', { query: 'CouponsService', service: 'shop', detail: 2 });
    expect(answer.note).toBe(listNote(['signature'], ['writes', 'reach']));
    expect(answer.note).toBe(
      "rows leave out signature: get_flow({entry: id}) or impact({symbol: id}) at detail 2 gives one node's, verbose: true every row's; shown whole: writes, reach",
    );
  });

  it('names no fact where the rows show none, and names them in a fixed order', () => {
    expect(listNote(['fails'])).not.toContain('whole');
    expect(listNote(['fails'], ['reach', 'lands', 'writes'])).toMatch(/; shown whole: writes, lands, reach$/);
  });
});
