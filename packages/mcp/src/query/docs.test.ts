import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, type ProjectGraph } from '@flowatlas/core';
import { DOCS_FORMAT_VERSION, openGraphDb, writeGraphDb, type DocsIndex, type LinkReport } from '@flowatlas/linker';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';
import { edge, entry, node } from '../test-graph.js';
import { checkDocBlock, docSubjectOf, resolveDocTarget } from './docs.js';

/**
 * `docs` on the answers about a node (P120): a page of blocks indexed in
 * `docs.json` beside the database, each checked against the graph when it is
 * asked about, so an agent learns there is a page it must keep true.
 */
const FIXED = '2026-01-01T00:00:00.000Z';
const ROUTE = 'entry:shop:http:POST:/carts';
const HANDLER = 'shop#src/carts.controller.ts:CartsController.create';
const SERVICE = 'shop#src/carts.service.ts:CartsService.add';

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

const graph: ProjectGraph = {
  schemaVersion: SCHEMA_VERSION,
  builtAt: FIXED,
  services: [{ name: 'shop', repo: './shop', type: 'nestjs', extractor: null }],
  nodes: [
    entry(ROUTE, { repo: 'shop', label: 'POST /carts', file: 'src/carts.controller.ts', line: 5, meta: { method: 'POST', path: '/carts' } }),
    node(HANDLER, { repo: 'shop', label: 'CartsController.create', file: 'src/carts.controller.ts', line: 5 }),
    node(SERVICE, { repo: 'shop', label: 'CartsService.add', file: 'src/carts.service.ts', line: 9 }),
    node('channel:cart.created', { type: 'channel', label: 'cart.created', repo: '' }),
  ],
  edges: [edge(ROUTE, HANDLER, { type: 'handles' }), edge(HANDLER, SERVICE)],
  types: {},
  unresolved: [],
};

const dir = mkdtempSync(join(tmpdir(), 'flowatlas-mcp-docs-'));
const dbPath = join(dir, 'with', 'graph.db');
const bareDbPath = join(dir, 'without', 'graph.db');
let client: Client;
let bare: Client;

const connect = async (path: string): Promise<Client> => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath: path }).connect(serverSide);
  const made = new Client({ name: 'test', version: '0' });
  await made.connect(clientSide);
  return made;
};

const call = async (on: Client, name: string, args: Record<string, unknown>): Promise<any> => {
  const response = (await on.callTool({ name, arguments: { verbose: true, ...args } })) as { content: Array<{ text: string }> };
  return JSON.parse(response.content[0]!.text);
};

beforeAll(async () => {
  mkdirSync(join(dir, 'with'), { recursive: true });
  mkdirSync(join(dir, 'without'), { recursive: true });
  writeGraphDb(graph, report(), dbPath);
  writeGraphDb(graph, report(), bareDbPath);
  const db = openGraphDb(dbPath, { readonly: true });
  const route = db.node(ROUTE)!;
  const fingerprint = docSubjectOf(db, { kind: 'flow', options: {}, view: 'steps' }, route).fingerprint;
  db.close();
  const index: DocsIndex = {
    docsFormatVersion: DOCS_FORMAT_VERSION,
    mentions: [],
    deadMentions: [],
    files: ['docs/carts.md'],
    blocks: [
      { file: 'docs/carts.md', line: 3, kind: 'flow', id: 'POST /carts', node: ROUTE, view: 'steps', state: 'ok', fingerprint },
      // Written against an older graph: checked now, it is stale.
      { file: 'docs/carts.md', line: 12, kind: 'flow', id: 'POST /carts', node: ROUTE, view: 'tour', state: 'ok', fingerprint: '00000000' },
      { file: 'docs/carts.md', line: 20, kind: 'ref', id: 'CartsService.add', node: SERVICE, state: 'ok' },
      { file: 'docs/carts.md', line: 25, kind: 'flow', id: 'DELETE /carts', state: 'gone', near: [ROUTE] },
    ],
    problems: [],
  };
  writeFileSync(join(dir, 'with', 'docs.json'), JSON.stringify(index));
  client = await connect(dbPath);
  bare = await connect(bareDbPath);
});

afterAll(async () => {
  await client.close();
  await bare.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('a block whose fingerprint was made with a secret (R249)', () => {
  it('is what it was while its steps are, and changed when they are not', () => {
    const db = openGraphDb(dbPath, { readonly: true });
    const asked = { kind: 'flow', id: 'POST /carts', options: {}, view: 'steps', fingerprint: '00000000' } as const;
    const { steps } = docSubjectOf(db, asked, db.node(ROUTE)!);
    const more = [...steps, { kind: 'emits', from: 'shop', to: 'billing', label: 'cart.created', confidence: 'static' }] as typeof steps;
    expect(checkDocBlock(db, { ...asked, recorded: steps, cleaned: true }).state).toBe('ok');
    expect(checkDocBlock(db, { ...asked, recorded: steps }).state).toBe('changed');
    expect(checkDocBlock(db, { ...asked, recorded: more, cleaned: true }).state).toBe('changed');
    db.close();
  });
});

describe('docs on an answer (P120)', () => {
  it('get_flow and describe_for_prompt name the blocks about the way in, each checked now', async () => {
    const expected = [
      { file: 'docs/carts.md', line: 3, kind: 'flow', state: 'ok' },
      { file: 'docs/carts.md', line: 12, kind: 'flow', state: 'changed' },
    ];
    expect((await call(client, 'get_flow', { entry: 'POST /carts' })).docs).toEqual(expected);
    expect((await call(client, 'describe_for_prompt', { id: 'POST /carts' })).docs).toEqual(expected);
  });

  it('impact names the page that mentions the symbol', async () => {
    expect((await call(client, 'impact', { symbol: SERVICE })).docs).toEqual([{ file: 'docs/carts.md', line: 20, kind: 'ref', state: 'ok' }]);
  });

  it('start_here counts the blocks that no longer say what the graph says', async () => {
    expect((await call(client, 'start_here', {})).staleDocs).toBe(2);
    expect((await call(client, 'start_here', { service: 'shop' })).staleDocs).toBe(1);
  });

  it('says nothing about docs where no index was written', async () => {
    expect((await call(bare, 'get_flow', { entry: 'POST /carts' })).docs).toBeUndefined();
    expect((await call(bare, 'start_here', {})).staleDocs).toBeUndefined();
  });
});

describe('resolveDocTarget', () => {
  it('takes a channel without its prefix, and names nothing it cannot single out', () => {
    const db = openGraphDb(dbPath, { readonly: true });
    try {
      expect(resolveDocTarget(db, { kind: 'channel', id: 'cart.created', options: {} })).toMatchObject({ found: 'node', node: { id: 'channel:cart.created' } });
      expect(resolveDocTarget(db, { kind: 'channel', id: 'CartsService.add', options: {} })).toMatchObject({ found: 'gone' });
      expect(resolveDocTarget(db, { kind: 'flow', id: 'POST /carts', options: { service: 'billing' } })).toMatchObject({ found: 'gone' });
      const gone = resolveDocTarget(db, { kind: 'flow', id: 'POST /cart', options: {} });
      expect(gone).toEqual({ found: 'gone', near: [ROUTE] });
      expect(checkDocBlock(db, { kind: 'ref', id: 'CartsService.add', options: {} }).state).toBe('ok');
    } finally {
      db.close();
    }
  });
});

describe('a prompt block', () => {
  /** The fingerprint of the way in, whose service runs a query on `line` that has a gap. */
  const fingerprintAt = (line: number, id: string): string => {
    const path = join(dir, `prompt-${line}${id}`, 'graph.db');
    mkdirSync(join(dir, `prompt-${line}${id}`), { recursive: true });
    const query = `db_query:shop#src/carts.service.ts:${line}:4${id}`;
    const gap = { reason: 'dynamic-table-name', file: 'src/carts.service.ts', line, service: 'shop', symbol: query, message: 'no table' };
    writeGraphDb(
      {
        ...graph,
        nodes: [...graph.nodes, node(query, { type: 'db_query', repo: 'shop', label: 'read ?', file: 'src/carts.service.ts', line })],
        edges: [...graph.edges, edge(SERVICE, query)],
        unresolved: [gap],
      } as ProjectGraph,
      report(),
      path,
    );
    const db = openGraphDb(path, { readonly: true });
    try {
      const subject = docSubjectOf(db, { kind: 'flow', options: {}, view: 'prompt' }, db.node(ROUTE)!);
      expect(subject.prompt?.gaps.map((each) => each.id)).toContain(query);
      return subject.fingerprint;
    } finally {
      db.close();
    }
  };

  it('says the same when only the line of a gap moved, for the second query of a statement too (R253)', () => {
    expect(fingerprintAt(12, '')).toBe(fingerprintAt(15, ''));
    expect(fingerprintAt(12, '@2')).toBe(fingerprintAt(15, '@2'));
  });
});

describe('a channel block', () => {
  it("draws a consumer's call back into the service that declared the channel as a step to that service (P224)", () => {
    const path = join(dir, 'channel', 'graph.db');
    mkdirSync(join(dir, 'channel'), { recursive: true });
    const route = 'entry:shop:http:GET:/carts/:param';
    writeGraphDb(
      {
        ...graph,
        nodes: [
          node('channel:cart.created', { type: 'channel', label: 'cart.created', repo: 'shop' }),
          node('producer:shop#p:4', { type: 'producer', label: 'event cart.created', repo: 'shop' }),
          node('consumer:mail#c:MailConsumer.on', { type: 'consumer', label: 'MailConsumer.on', repo: 'mail' }),
          node('mail#c:MailConsumer.on', { label: 'MailConsumer.on', repo: 'mail' }),
          node('http_out:mail#c:9', { type: 'http_out', label: 'GET /carts/:param', repo: 'mail' }),
          entry(route, { repo: 'shop', label: 'GET /carts/:param', meta: { method: 'GET', path: '/carts/:param' } }),
        ],
        edges: [
          edge('producer:shop#p:4', 'channel:cart.created', { type: 'emits' }),
          edge('channel:cart.created', 'consumer:mail#c:MailConsumer.on', { type: 'consumes' }),
          edge('consumer:mail#c:MailConsumer.on', 'mail#c:MailConsumer.on', { type: 'handles' }),
          edge('mail#c:MailConsumer.on', 'http_out:mail#c:9'),
          edge('http_out:mail#c:9', route, { type: 'http_calls' }),
        ],
      },
      report(),
      path,
    );
    const db = openGraphDb(path, { readonly: true });
    try {
      const { sequence } = docSubjectOf(db, { kind: 'channel', options: {}, view: 'mermaid' }, db.node('channel:cart.created')!);
      expect(sequence.steps.map((step) => `${step.kind} ${step.from} > ${step.to} ${step.label}`)).toEqual([
        'emits shop > channel:cart.created cart.created',
        'consumes channel:cart.created > mail cart.created',
        'http_calls mail > shop GET /carts/:param',
      ]);
      expect(sequence.participants.map((participant) => participant.id)).toEqual(['shop', 'channel:cart.created', 'mail']);
    } finally {
      db.close();
    }
  });
});
