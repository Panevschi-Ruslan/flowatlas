import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';
import { edge, entry, node, removeTestDbs, testDbDirectory, writeTestDb } from '../test-graph.js';

/**
 * A route said aloud as `to` beside a call site (R228), where two services serve the address: the one the
 * caller's request lands on is the entry, and a caller landing on neither is told the routes it could mean.
 */

const BILLING = 'entry:billing:http:GET:/api/status';
const ORDERS = 'entry:orders:http:GET:/api/status';
const TO_BILLING = 'http_out:web#src/billing.client.ts:8:5';
const ELSEWHERE = 'http_out:web#src/health.client.ts:4:5';

let client: Client;

const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
  const response = (await client.callTool({ name, arguments: { verbose: true, ...args } })) as { content: Array<{ text: string }> };
  return JSON.parse(response.content[0]!.text);
};

beforeAll(async () => {
  const dbPath = join(testDbDirectory, 'r228.db');
  writeTestDb(
    {
      nodes: [
        entry(BILLING, { repo: 'billing', label: 'GET /api/status', meta: { method: 'GET', path: '/api/status' } }),
        entry(ORDERS, { repo: 'orders', label: 'GET /api/status', meta: { method: 'GET', path: '/api/status' } }),
        node(TO_BILLING, { type: 'http_out', repo: 'web', label: 'GET /api/status', file: 'src/billing.client.ts', line: 8 }),
        node(ELSEWHERE, { type: 'http_out', repo: 'web', label: 'GET /health', file: 'src/health.client.ts', line: 4 }),
      ],
      edges: [edge(TO_BILLING, BILLING, { type: 'http_calls' })],
    },
    dbPath,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath, toolsPollMs: 0, allTools: true }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
  removeTestDbs();
});

describe('a route said aloud beside a call site (R228)', () => {
  it('is the entry of the two serving the address that the call lands on', async () => {
    const answer = await call('check_contract', { from: TO_BILLING, to: 'GET /api/status' });
    expect(answer.error).toBeUndefined();
    expect(answer.edge).toMatchObject({ from: TO_BILLING, to: BILLING, type: 'http_calls' });
  });

  it('names both where the call lands on neither, each with the call checking it', async () => {
    const answer = await call('check_contract', { from: ELSEWHERE, to: 'GET /api/status' });
    expect(answer.error).toBe('"GET /api/status" names no one entry');
    expect(answer.candidates).toEqual([BILLING, ORDERS]);
    expect(answer.next).toHaveLength(2);
  });
});
