import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';

/**
 * A route's contract with its callers is one call (P428), against four Nest
 * services: stock's `POST /items` called once with `quantity` sent as `qty`;
 * pricing's `POST /items`, the same path, called with every field it reads;
 * stock's `POST /bins` called by the gateway and by a worker that names
 * `zone` `area`; stock's `POST /counts` called four times, once with
 * `counted` sent as `count`.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');
const CONFIG = join(ROOT, 'fixtures', 'route-contract-callers', 'flowatlas.config.json');

const STOCK_ITEMS = 'entry:stock:http:POST:/items';
const PRICING_ITEMS = 'entry:pricing:http:POST:/items';
const BINS = 'entry:stock:http:POST:/bins';
const COUNTS = 'entry:stock:http:POST:/counts';

let client: Client;

beforeAll(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ configPath: CONFIG, allTools: true, toolsPollMs: 0 }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  // Listed first, so the client checks each answer against the output schema its tool lists.
  await client.listTools();
});
afterAll(async () => {
  await client.close();
});

const call = async (args: Record<string, unknown>): Promise<any> =>
  JSON.parse(((await client.callTool({ name: 'check_contract', arguments: args })) as { content: Array<{ text: string }> }).content[0]!.text);

describe('check_contract on a route with a few callers (P428)', () => {
  it('answers a caller sending a renamed field in the same answer, settled, with no call after it', async () => {
    const answer = await call({ edge: 'POST /items', from: 'gateway', to: 'stock' });
    expect(answer.entry).toBe(STOCK_ITEMS);
    expect(answer.settled).toBe('1 caller: 2 differences (qty sent, not read; quantity read, not sent), all listed');
    expect(answer.next).toBeUndefined();
    expect(answer.compared).toHaveLength(1);
    const [row] = answer.compared;
    expect(row.from).toMatch(/^http_out:gateway#src\/stock\.client\.ts:/);
    // The route is not named again, and a field the route's reads place is said by its name.
    expect(row).not.toHaveProperty('to');
    expect(row.fields).toEqual({ missing: [{ field: 'quantity' }], unused: [{ field: 'qty' }] });
  });

  it('answers the same by the entry id, and verbose holds the rows with no call after them', async () => {
    const compact = await call({ edge: STOCK_ITEMS });
    expect(compact.settled).toMatch(/^1 caller: 2 differences/);
    const verbose = await call({ edge: STOCK_ITEMS, verbose: true });
    expect(verbose.settled).toBeUndefined();
    expect(verbose.next).toBeUndefined();
    expect(verbose.compared[0].fields.unused).toEqual([{ field: 'qty' }]);
    expect(verbose.compared[0].request).toMatchObject({ left: '{name:string;qty:number}', right: 'type:stock#CreateItemDto' });
  });

  it('says a route whose callers send every field it reads, under its name, agrees', async () => {
    const answer = await call({ edge: 'POST /items', to: 'pricing' });
    expect(answer.entry).toBe(PRICING_ITEMS);
    expect(answer.settled).toBe('1 caller, every field sent is read under its name, and every field read is sent');
    expect(answer.compared[0]).not.toHaveProperty('fields');
  });

  it('names how many of several callers differ, and which', async () => {
    const answer = await call({ edge: 'POST /bins' });
    expect(answer.settled).toBe('1 of 2 callers differ: 2 differences (area sent, not read; zone read, not sent), all listed');
    expect(answer.compared.map((row: { from: string }) => row.from.split('#')[0])).toEqual(['http_out:gateway', 'http_out:worker']);
  });

  it('keeps only the callers in the service given as from', async () => {
    const worker = await call({ edge: 'POST /bins', from: 'worker' });
    expect(worker).toMatchObject({ entry: BINS, from: 'worker', callers: 1 });
    expect(worker.settled).toMatch(/^1 caller: 2 differences/);
    const gateway = await call({ edge: 'POST /bins', from: 'gateway' });
    expect(gateway.settled).toBe('1 caller, every field sent is read under its name, and every field read is sent');
    // A method of the caller keeps the requests it sends.
    const method = await call({ edge: 'POST /bins', from: 'worker#src/stock.client.ts:WorkerStockClient.createBin' });
    expect(method.callers).toBe(1);
  });

  it('says a from that keeps no caller, never falling back to every caller', async () => {
    const none = await call({ edge: 'POST /bins', from: 'pricing' });
    expect(none).toMatchObject({ callers: 0, none: 'none of its callers is in pricing: they are in gateway (1), worker (1)' });
    expect(none.compared).toBeUndefined();
    expect(none.settled).toBeUndefined();
    expect(none.next).toEqual([`check_contract({edge: "${BINS}"})`]);
    expect((await call({ edge: 'POST /bins', from: 'nowhere' })).none).toBe('"nowhere" names no service, call site or symbol');
  });

  it('picks the route by the service given as to, among two serving the same path', async () => {
    expect((await call({ edge: 'POST /items' })).candidates).toEqual([PRICING_ITEMS, STOCK_ITEMS]);
    expect((await call({ edge: 'POST /items', to: 'stock' })).entry).toBe(STOCK_ITEMS);
    expect((await call({ edge: 'POST /items', to: 'pricing' })).entry).toBe(PRICING_ITEMS);
    expect(await call({ edge: 'POST /counts', to: 'pricing' })).toMatchObject({ error: 'no route of pricing answers "POST /counts"', servedBy: [COUNTS] });
    expect(await call({ edge: 'POST /items', to: 'billing' })).toMatchObject({ error: '"billing" names no service', servedBy: [PRICING_ITEMS, STOCK_ITEMS] });
    expect((await call({ edge: COUNTS, to: 'pricing' })).error).toBe(`no route of pricing answers "${COUNTS}"`);
  });

  it('narrows the comparison to the field asked', async () => {
    const answer = await call({ edge: 'POST /items', to: 'stock', field: 'qty' });
    expect(answer.settled).toBe('1 caller: 1 difference (qty sent, not read), all listed');
    expect(answer.compared[0].fields).toEqual({ unused: [{ field: 'qty' }] });
  });

  it('keeps the pair calls past three callers, the ones that differ first, counted', async () => {
    const answer = await call({ edge: 'POST /counts' });
    expect(answer.callers).toBe(4);
    expect(answer.compared).toBeUndefined();
    expect(answer.settled).toBeUndefined();
    expect(answer.differ).toBe("by the body's fields, 1 of 4 callers differ from what the route reads");
    expect(answer.next[0]).toMatch(/^check_contract\(\{from: "http_out:gateway#src\/counts\.client\.ts:27:/);
    const differing = await call({ from: answer.next[0].match(/from: "([^"]+)"/)[1], to: COUNTS });
    expect(differing.settled).toBe('2 differences, all listed');
  });

  it('says both ways on a pair whose body matches: every field sent is read, and every field read is sent', async () => {
    const answer = await call({ edge: 'POST /counts' });
    const agreeing = await call({ from: answer.next[1].match(/from: "([^"]+)"/)[1], to: COUNTS });
    expect(agreeing.settled).toBe('every field sent is read under its name, and every field read is sent');
  });
});
