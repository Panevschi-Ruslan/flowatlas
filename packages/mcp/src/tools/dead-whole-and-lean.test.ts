import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';

/**
 * `dead`'s list, whole and lean (P419): a compact list says how many of each
 * kind it judged, so "27 of 60 routes" needs no list call beside it, and the
 * reason its rows share once; `verbose: true` answers as it did.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const FIXTURE = join(ROOT, 'fixtures', 'multi-repo');
const SHARED = 'no http_calls/hits from any repo (may be a public API)';

let client: Client;

type Row = Record<string, unknown> & { id: string; verdict: string };

const ask = async (args: Record<string, unknown>): Promise<{ text: string; answer: Record<string, unknown> }> => {
  const reply = (await client.callTool({ name: 'dead', arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  expect(reply.isError).toBeUndefined();
  const text = reply.content[0]!.text;
  return { text, answer: JSON.parse(text) as Record<string, unknown> };
};

beforeAll(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createFlowatlasServer({ configPath: join(FIXTURE, 'flowatlas.config.json'), allTools: true, toolsPollMs: 0 });
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  // Listed first, so the client checks every answer below against the output schema the tool lists.
  await client.listTools();
});

afterAll(async () => {
  await client.close();
});

describe("dead's list, whole and lean (P419)", () => {
  it('says how many of each kind it judged, and its rows by verdict, in place of counts', async () => {
    const { answer } = await ask({ service: 'orders' });
    const rows = answer.rows as Row[];
    const judged = answer.judged as Record<string, Record<string, number>>;
    // The ways in by the kind each is, the rest by the kind asked.
    expect(Object.keys(judged)).toEqual(['http', 'channels', 'providers']);
    expect(answer.counts).toBeUndefined();
    const kindOf = (id: string): string => (id.startsWith('entry:') ? id.split(':')[2]! : id.startsWith('channel:') ? 'channels' : 'providers');
    for (const [kind, said] of Object.entries(judged)) {
      const listed = rows.filter((row) => kindOf(row.id) === kind);
      const byVerdict: Record<string, number> = {};
      for (const row of listed) byVerdict[row.verdict] = (byVerdict[row.verdict] ?? 0) + 1;
      const { of, ...verdicts } = said;
      expect(verdicts, kind).toEqual(byVerdict);
      expect(of, kind).toBeGreaterThanOrEqual(listed.length);
    }
    // Every http route of the service, as list_entries counts them: the total "4 of N routes" is said here.
    const routes = (await client.callTool({ name: 'list_entries', arguments: { service: 'orders', kind: 'http', verbose: true } })) as { content: Array<{ text: string }> };
    expect(judged.http!.of).toBe((JSON.parse(routes.content[0]!.text) as { total: number }).total);
    expect(answer.complete).toBe(true);
  });

  it('counts the whole list on a page of it', async () => {
    const whole = (await ask({ service: 'orders' })).answer;
    const page = (await ask({ service: 'orders', maxNodes: 1 })).answer;
    expect((page.rows as Row[]).length).toBe(1);
    expect(page.judged).toEqual(whole.judged);
  });

  it('says a reason every row of a verdict shares once, and keeps one that differs on its row', async () => {
    const { answer } = await ask({ service: 'orders' });
    expect(answer.reasons).toEqual({ dead: SHARED });
    const rows = answer.rows as Row[];
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get('entry:orders:http:POST:/orders')!.reason).toBeUndefined();
    expect(byId.get('channel:order.archived')!.reason).toBe('no consumer in any repo');
    expect(String(byId.get('entry:orders:http:POST:/orders/:param/archive')!.reason)).toContain('one segment off');
  });

  it('drops a label the id says aloud, and keeps one that names the parameters', async () => {
    const { answer } = await ask({ service: 'orders', kind: 'entries' });
    const byId = new Map((answer.rows as Row[]).map((row) => [row.id, row]));
    expect(byId.get('entry:orders:http:POST:/orders')!.label).toBeUndefined();
    expect(byId.get('entry:orders:http:POST:/orders/:param/archive')!.label).toBe('POST /orders/:id/archive');
    expect(byId.get('entry:orders:http:POST:/orders/:param/archive')!.rawPath).toBeUndefined();
    expect(Object.keys(answer.judged as object)).toEqual(['http']);
  });

  it('answers verbose: true as before, byte for byte', async () => {
    const { text, answer } = await ask({ service: 'orders', verbose: true });
    expect(answer.judged).toBeUndefined();
    expect(answer.reasons).toBeUndefined();
    expect((answer.rows as Row[]).every((row) => typeof row.reason === 'string')).toBe(true);
    // The snapshot the suite records (`expected.mcp`) is this answer, written out with indentation.
    const recorded = JSON.parse(readFileSync(join(FIXTURE, 'expected.mcp', 'dead.by-service.json'), 'utf8')) as unknown;
    expect(text).toBe(JSON.stringify(recorded));
  });

  it("says the shared reason of a class's ways in once too, beside the class's own", async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = createFlowatlasServer({ configPath: join(ROOT, 'fixtures', 'rows-name-handling-code', 'flowatlas.config.json'), allTools: true, toolsPollMs: 0 });
    await server.connect(serverSide);
    const other = new Client({ name: 'test', version: '0' });
    await other.connect(clientSide);
    try {
      const reply = (await other.callTool({ name: 'dead', arguments: { id: 'ReportsController' } })) as { content: Array<{ text: string }> };
      const answer = JSON.parse(reply.content[0]!.text) as Record<string, unknown>;
      expect(answer.reasons).toEqual({ dead: SHARED });
      // The class's own reason is no row's: it stays.
      expect(answer.reason).toBe('4 routes hand it work; the liveliest is alive');
      expect((answer.waysIn as Row[]).map(({ id, verdict, reason }) => ({ id, verdict, reason }))).toEqual([
        { id: 'entry:shop-api:http:DELETE:/api/reports/:param', verdict: 'dead', reason: undefined },
        { id: 'entry:shop-api:http:GET:/api/reports/daily', verdict: 'alive', reason: undefined },
        { id: 'entry:shop-api:http:GET:/api/reports/weekly', verdict: 'dead', reason: undefined },
        { id: 'entry:shop-api:http:POST:/api/reports/export', verdict: 'alive', reason: undefined },
      ]);
    } finally {
      await other.close();
    }
  });
});
