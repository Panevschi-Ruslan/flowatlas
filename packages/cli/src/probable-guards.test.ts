import { PROMPT_LIMITS, PROMPT_WALK, readAccepted, type GraphEdge, type GraphNode } from '@flowatlas/core';
import { routeInventory } from '@flowatlas/linker';
import { buildFlowTree, createFlowatlasServer, describeAnswer, gatherPromptSubject } from '@flowatlas/mcp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, describe, expect, it } from 'vitest';
import { packDatabase } from './commands/visualise.js';
import { renderDoctorText } from './doctor/render.js';
import { runDoctorComplete } from './doctor/run.js';
import { doctorReportSchema } from './doctor/schema.js';
import { graphOf } from './render/graphify.js';
import { renderTree } from './render/tree.js';
import { renderInventoryMarkdown } from './report/spec.js';
import { buildTestProject } from './test-graph.js';
import { createModel } from './visualise/graph.js';
import { accessOf, accessSay, stepIdOf, subjectOf } from './visualise/steps.js';

/**
 * A check that is only probable, in every answer that lists a route's checks
 * (P437), and one that is certain, which reads as it always did.
 *
 * The graph is written by hand: `meta.access` with `confidence`, `unsure` and
 * `unread` is what a reader writes that knows why.
 */
const ENTRY = 'entry:orders:http:DELETE:/stock/:param';
const BARE = 'entry:orders:http:GET:/stock';
const SURE = 'orders#app/deps.py:require_token';
const MAYBE = 'orders#app/deps.py:maybe_token';
const HANDLER = 'orders#app/main.py:remove';

const nodeOf = (id: string, over: Partial<GraphNode>): GraphNode => ({ id, type: 'function', label: id.split(':').pop() ?? id, repo: 'orders', file: 'app/deps.py', line: 3, ...over });

const nodes: GraphNode[] = [
  nodeOf(ENTRY, {
    type: 'entry',
    kind: 'http',
    label: 'DELETE /stock/:param',
    file: 'app/main.py',
    line: 20,
    meta: {
      method: 'DELETE',
      path: '/stock/:param',
      access: {
        guards: [
          { id: SURE, name: 'require_token', layer: 'guard', where: 'module', via: 'router dependencies', file: 'app/main.py', line: 8 },
          {
            id: MAYBE,
            name: 'maybe_token',
            layer: 'guard',
            where: 'route',
            via: 'Depends',
            file: 'app/main.py',
            line: 20,
            confidence: 'heuristic',
            unsure: [{ why: 'it returns before it refuses', file: 'app/deps.py', line: 19 }],
          },
        ],
        unread: [{ what: 'install_checks(app)', why: 'what it is handed is decided when the program runs', file: 'app/main.py', line: 6 }],
      },
    },
  }),
  nodeOf(BARE, { type: 'entry', kind: 'http', label: 'GET /stock', file: 'app/main.py', line: 30, meta: { method: 'GET', path: '/stock' } }),
  nodeOf(SURE, { line: 11, meta: { fieldsRead: [{ field: 'owner', line: 12 }] } }),
  nodeOf(MAYBE, { line: 17, meta: { fieldsRead: [{ field: 'token', line: 18 }], fieldsUnread: [{ why: 'the whole body is handed on', line: 19 }] } }),
  nodeOf(HANDLER, { file: 'app/main.py', line: 21 }),
];

const edgeOf = (from: string, to: string, type: GraphEdge['type'], over: Partial<GraphEdge> = {}): GraphEdge => ({ from, to, type, confidence: 'static', ...over });
const guard = (order: number): Partial<GraphEdge> => ({ meta: { order, layer: 'guard', scope: 'route' } });

const { db, dbPath } = buildTestProject('probable-guards', {
  nodes,
  edges: [
    edgeOf(ENTRY, SURE, 'guarded_by', guard(0)),
    edgeOf(ENTRY, MAYBE, 'guarded_by', { ...guard(1), confidence: 'heuristic' }),
    edgeOf(ENTRY, HANDLER, 'handles'),
    edgeOf(BARE, MAYBE, 'guarded_by', { ...guard(0), confidence: 'heuristic' }),
    edgeOf(BARE, HANDLER, 'handles'),
  ],
});
afterAll(() => db.close());

const PLAIN = 'entry:gateway:http:POST:/orders';
const treeOf = (id: string): ReturnType<typeof buildFlowTree>['root'] => buildFlowTree(db, id, { depth: 3 }).root;

describe('a check that is only probable (P437)', () => {
  it('is said by get_flow, and one that is certain reads as it did', () => {
    const [sure, maybe] = treeOf(ENTRY).guards ?? [];
    expect(maybe).toMatchObject({ label: 'maybe_token', confidence: 'heuristic' });
    expect(sure).not.toHaveProperty('confidence');
    for (const each of treeOf(PLAIN).guards ?? []) expect(each).not.toHaveProperty('confidence');
  });

  it('is marked in the tree of the terminal and in the drawings', () => {
    const lines = renderTree(treeOf(ENTRY), { detail: 1, color: false, ascii: true }).split('\n');
    expect(lines.find((line) => line.includes('maybe_token'))).toMatch(/maybe_token ~heuristic/);
    expect(lines.find((line) => line.includes('require_token'))).not.toContain('~');
    const links = graphOf(treeOf(ENTRY)).links.filter(({ type }) => type === 'guarded_by');
    expect(links.map(({ target, confidence }) => [target, confidence])).toEqual([
      [MAYBE, 'heuristic'],
      [SURE, 'static'],
    ]);
  });

  it('is explained with its reason and its place, and so is what was not read', () => {
    const { markdown } = describeAnswer(db, { handle: { path: dbPath, repoDir: () => undefined } as never }, { id: ENTRY, maxSteps: PROMPT_LIMITS.maxSteps, maxChars: PROMPT_LIMITS.maxChars }) as { markdown: string };
    expect(markdown).toContain('- maybe_token · this route (Depends), only probable: it returns before it refuses (app/deps.py:19)\n');
    expect(markdown).toContain('- require_token · a module (router dependencies)\n');
    expect(markdown).toContain('- not read: install_checks(app) at app/main.py:6: what it is handed is decided when the program runs\n');
  });

  it('is marked by check_contract where it reads the body, and where it was not read', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createFlowatlasServer({ dbPath, allTools: true, toolsPollMs: 0 }).connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(clientSide);
    // Listed first, so the client checks the answer against the schema the tool lists.
    await client.listTools();
    const reply = (await client.callTool({ name: 'check_contract', arguments: { edge: ENTRY } })) as { content: Array<{ text: string }> };
    await client.close();
    const { reads } = JSON.parse(reply.content[0]!.text) as { reads: object[] };
    expect(reads).toEqual([
      { field: 'owner', id: SURE, line: 12, layer: 'guard' },
      { field: 'token', id: MAYBE, line: 18, layer: 'guard', confidence: 'heuristic' },
    ]);
    expect(reply.content[0]!.text).toContain('unsure: guard maybe_token (probable): the whole body is handed on, line 19');
  });

  it('is said the same on the page, whose prompt is the same text', () => {
    const model = createModel(packDatabase(db, readAccepted(dbPath)));
    const index = model.nodes.findIndex((_, position) => stepIdOf(model, position) === ENTRY);
    const access = accessOf(model, index);
    expect(access?.g.map(accessSay)).toEqual([
      'require_token · a module (router dependencies)',
      'maybe_token · this route (Depends), only probable: it returns before it refuses (app/deps.py:19)',
    ]);
    expect(access?.g[0]).toHaveLength(3);
    const node = db.node(ENTRY);
    const subject = node === undefined ? undefined : gatherPromptSubject(db, node);
    const page = subjectOf(model, { node: index }, { walk: PROMPT_WALK, limits: PROMPT_LIMITS });
    expect(page?.access).toEqual(subject?.access);
    expect(page?.access?.unread).toEqual(['install_checks(app) at app/main.py:6: what it is handed is decided when the program runs']);
  });

  it('is listed by doctor once with every way in it is in front of, and the reason where one is known', () => {
    const report = runDoctorComplete({ db, unresolved: [] } as never, { contracts: false });
    expect(report.unresolved.guards).toEqual([
      {
        service: 'orders',
        probable: [{ id: MAYBE, name: 'maybe_token', why: ['it returns before it refuses (app/deps.py:19)', expect.stringContaining('not recognised')], entries: [ENTRY, BARE] }],
        unread: [{ what: 'install_checks(app)', why: 'what it is handed is decided when the program runs', file: 'app/main.py', line: 6, entries: [ENTRY] }],
      },
    ]);
    expect(doctorReportSchema.parse(report).unresolved.guards).toEqual(report.unresolved.guards);
    const text = renderDoctorText(report, { repoDirs: new Map([['orders', 'orders-api']]) });
    expect(text).toContain('guards: 1 only probable, 1 thing in front of a way in not read');
    expect(text).toContain('probable: maybe_token, in front of DELETE /stock/:param, GET /stock: it returns before it refuses (app/deps.py:19);');
    expect(text).toContain('not read: install_checks(app) at orders-api/app/main.py:6, in front of DELETE /stock/:param: what it is handed');
  });

  it('is not said by doctor of a service whose checks are certain', () => {
    const report = runDoctorComplete({ db, unresolved: [] } as never, { contracts: false, service: 'gateway' });
    expect(report.unresolved).not.toHaveProperty('guards');
    expect(renderDoctorText(report)).not.toContain('guards:');
  });

  it('makes a route `probable` in the inventory only where no check of it is certain', () => {
    const rows = routeInventory(db, ['orders']);
    const of = (id: string): (typeof rows)[number] | undefined => rows.find((row) => row.id === id);
    expect(of(ENTRY)).not.toHaveProperty('guardedProbably');
    expect(of(BARE)).toMatchObject({ guarded: true, guardedProbably: true });
    expect(renderInventoryMarkdown(rows.filter(({ id }) => id === BARE))).toContain('| probable |');
  });
});
