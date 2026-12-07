import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { contentHash, dirStamps, FRESHNESS_FILE, FRESHNESS_FORMAT_VERSION, type Freshness } from '@flowatlas/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createFlowatlasServer } from '../server.js';
import { UNREAD_RECHECK_MS, withStale } from './fresh.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
const GRAPH = join(ROOT, 'fixtures', 'multi-repo', '.flowatlas', 'graph.db');
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-unread-'));
const PAST = new Date('2026-01-01T00:00:00Z');
const DEAD_ROUTE = 'entry:billing:http:GET:/invoices/:param';

/** A web service a build read: one file, its directories dated in the past and recorded. */
const webService = (root: string): Freshness['services'][string] => {
  const dir = join(root, 'web');
  mkdirSync(join(dir, 'src'), { recursive: true });
  const text = 'export const app = 1;\n';
  writeFileSync(join(dir, 'src', 'app.ts'), text);
  const stat = statSync(join(dir, 'src', 'app.ts'));
  for (const rel of ['src', '.']) utimesSync(join(dir, rel), PAST, PAST);
  return {
    dir,
    commit: null,
    branch: null,
    dirty: false,
    files: { 'src/app.ts': [stat.size, stat.mtimeMs, contentHash(text)] },
    dirs: dirStamps(dir, ['src/app.ts']),
    select: {},
  };
};

/** A database beside a freshness file (or none), and a client connected to a server over it. */
const serverOver = async (name: string, freshness: boolean, options: { configPath?: string; rebuild?: () => void } = {}) => {
  const root = join(scratch, name);
  const out = join(root, '.flowatlas');
  mkdirSync(out, { recursive: true });
  copyFileSync(GRAPH, join(out, 'graph.db'));
  if (freshness) {
    const written: Freshness = { freshnessFormatVersion: FRESHNESS_FORMAT_VERSION, builtAt: '2026-11-27T10:00:00.000Z', services: { web: webService(root) } };
    writeFileSync(join(out, FRESHNESS_FILE), JSON.stringify(written));
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createFlowatlasServer(
    options.configPath === undefined
      ? { dbPath: join(out, 'graph.db'), allTools: true, toolsPollMs: 0 }
      : { configPath: options.configPath, allTools: true, toolsPollMs: 0, ...(options.rebuild === undefined ? {} : { rebuild: options.rebuild }) },
  );
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  const call = async (tool: string, args: Record<string, unknown>): Promise<{ text: string; json: any }> => {
    const response = (await client.callTool({ name: tool, arguments: { verbose: true, ...args } })) as { content: Array<{ text: string }> };
    const text = response.content[0]!.text;
    return { text, json: JSON.parse(text) };
  };
  return { root, out, client, call };
};

const clients: Client[] = [];
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  for (const client of clients) await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

/** Past the look's cache, so the next answer looks again. */
const later = (): void => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + UNREAD_RECHECK_MS + 1);
};

describe('an answer about absence says when the graph never read a file added since (P413)', () => {
  let plain: Awaited<ReturnType<typeof serverOver>>;
  let watched: Awaited<ReturnType<typeof serverOver>>;

  beforeAll(async () => {
    plain = await serverOver('plain', false);
    watched = await serverOver('watched', true);
    clients.push(plain.client, watched.client);
  });

  it('leaves a current answer as it is, byte for byte', async () => {
    const without = await plain.call('who_calls', { symbol: DEAD_ROUTE });
    const current = await watched.call('who_calls', { symbol: DEAD_ROUTE });
    expect(current.text).toBe(without.text);
    expect(current.json.unread).toBeUndefined();
  });

  it('flags who_calls with no callers once another service gains a source file', async () => {
    writeFileSync(join(watched.root, 'web', 'src', 'invoice.client.ts'), "export const invoice = (id: string) => fetch(`/invoices/${id}`);\n");
    writeFileSync(join(watched.root, 'web', 'src', 'README.md'), '# web\n');
    later();
    const flagged = await watched.call('who_calls', { symbol: DEAD_ROUTE });
    expect(flagged.json.unread).toEqual({ files: 1, first: 'web/src/invoice.client.ts', since: '2026-11-27T10:00:00.000Z', fix: 'run flowatlas build' });
    const dead = await watched.call('dead', { service: 'billing' });
    expect(dead.json.unread).toMatchObject({ files: 1 });
    // A compact answer keeps it too.
    const compact = (await watched.client.callTool({ name: 'who_calls', arguments: { symbol: DEAD_ROUTE } })) as { content: Array<{ text: string }> };
    expect(JSON.parse(compact.content[0]!.text).unread).toMatchObject({ files: 1, first: 'web/src/invoice.client.ts' });
  });

  it('keeps an answer about another service as it is', async () => {
    const flow = await watched.call('get_flow', { entry: 'entry:orders:http:POST:/orders' });
    expect(flow.json.unread).toBeUndefined();
  });

  it('start_here says it in a line of its own, not as unread', async () => {
    const start = await watched.call('start_here', {});
    expect(start.json.added).toBe('web: 1 source file added since the build is not in the graph (src/invoice.client.ts)');
    expect(start.json.unread).toBeUndefined();
  });
});

describe('a server told to rebuild on a change', () => {
  it('starts the same throttled build from unread as from stale, and says rebuilding', async () => {
    const root = join(scratch, 'rebuild');
    mkdirSync(root, { recursive: true });
    const configPath = join(root, 'flowatlas.config.json');
    writeFileSync(configPath, JSON.stringify({ services: [{ name: 'web', repo: './web', type: 'angular' }], mcp: { rebuild: 'on-change' } }));
    let builds = 0;
    const over = await serverOver('rebuild', true, { configPath, rebuild: () => (builds += 1) });
    clients.push(over.client);
    writeFileSync(join(over.root, 'web', 'src', 'invoice.client.ts'), 'export {}\n');
    later();
    const first = await over.call('who_calls', { symbol: DEAD_ROUTE });
    const second = await over.call('dead', {});
    expect(first.json.unread.rebuilding).toBe(true);
    expect(second.json.unread.rebuilding).toBe(true);
    expect(builds).toBe(1);
  });

  it('marks stale and unread alike when both are said', () => {
    let asked = 0;
    const handle = { path: join(scratch, 'watched', '.flowatlas', 'graph.db'), onStale: () => (asked += 1) > 0 };
    const answer = withStale(handle, { root: { node: { id: 'channel:order.created' }, children: [] } }, { tool: 'who_calls' }) as { unread?: { rebuilding?: boolean } };
    expect(answer.unread?.rebuilding).toBe(true);
    expect(asked).toBe(1);
  });
});
