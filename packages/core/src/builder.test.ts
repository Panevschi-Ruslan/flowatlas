import { describe, expect, it } from 'vitest';
import { EDGE_END_MISSING_REASON, GraphBuilder } from './builder.js';
import { causePartsOf } from './cant-follow.js';
import { DanglingEdgeError, DuplicateTypeError } from './errors.js';
import type { GraphEdge } from './model/edges.js';
import type { GraphNode } from './model/nodes.js';
import type { TypeEntry } from './model/types.js';
import { SCHEMA_VERSION } from './schema/version.js';

const FIXED = '2026-01-01T00:00:00.000Z';

const builder = (): GraphBuilder => new GraphBuilder({ repo: 'orders', generatedAt: FIXED });

const node = (id: string, over: Partial<GraphNode> = {}): GraphNode => ({
  id,
  type: 'method',
  label: id,
  repo: 'orders',
  ...over,
});

const edge = (from: string, to: string, over: Partial<GraphEdge> = {}): GraphEdge => ({
  from,
  to,
  type: 'calls',
  confidence: 'static',
  ...over,
});

const type = (over: Partial<TypeEntry> = {}): TypeEntry => ({
  name: 'Order',
  kind: 'object',
  declaredIn: 'orders#src/order.ts',
  structuralHash: 'hash-1',
  ...over,
});

describe('GraphBuilder', () => {
  it('builds an empty graph at the current schema version', () => {
    const graph = builder().build();
    expect(graph).toEqual({
      schemaVersion: SCHEMA_VERSION,
      valuesLeftOut: true,
      repo: 'orders',
      generatedAt: FIXED,
      nodes: [],
      edges: [],
      types: {},
      unresolved: [],
    });
  });

  it('keeps one node per id and merges meta with the existing keys winning', () => {
    const b = builder();
    b.addNode(node('a', { meta: { first: 1, shared: 'kept' } }));
    b.addNode(node('a', { label: 'ignored', meta: { second: 2, shared: 'discarded' } }));
    const graph = b.build();
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]?.label).toBe('a');
    expect(graph.nodes[0]?.meta).toEqual({ first: 1, second: 2, shared: 'kept' });
  });

  it('keeps one edge per from/type/to', () => {
    const b = builder();
    b.addNode(node('a'));
    b.addNode(node('b'));
    b.addEdge(edge('a', 'b'));
    b.addEdge(edge('a', 'b'));
    expect(b.build().edges).toHaveLength(1);
  });

  it('distinguishes edges that differ only by type', () => {
    const b = builder();
    b.addNode(node('a'));
    b.addNode(node('b'));
    b.addEdge(edge('a', 'b', { type: 'calls' }));
    b.addEdge(edge('a', 'b', { type: 'injects' }));
    expect(b.build().edges).toHaveLength(2);
  });

  it('upgrades to the stronger confidence when the same edge arrives twice', () => {
    const b = builder();
    b.addNode(node('a'));
    b.addNode(node('b'));
    b.addEdge(edge('a', 'b', { confidence: 'heuristic' }));
    b.addEdge(edge('a', 'b', { confidence: 'static' }));
    expect(b.build().edges[0]?.confidence).toBe('static');
  });

  it('does not downgrade an edge that already has stronger confidence', () => {
    const b = builder();
    b.addNode(node('a'));
    b.addNode(node('b'));
    b.addEdge(edge('a', 'b', { confidence: 'marker' }));
    b.addEdge(edge('a', 'b', { confidence: 'runtime' }));
    expect(b.build().edges[0]?.confidence).toBe('marker');
  });

  it('fills fields the first contribution left empty', () => {
    const b = builder();
    b.addNode(node('a'));
    b.addNode(node('b'));
    b.addEdge(edge('a', 'b', { confidence: 'heuristic' }));
    b.addEdge(
      edge('a', 'b', {
        confidence: 'static',
        params: ['type:orders#Dto'],
        returns: 'type:orders#Order',
        file: 'src/a.ts',
        line: 12,
      }),
    );
    expect(b.build().edges[0]).toMatchObject({
      confidence: 'static',
      params: ['type:orders#Dto'],
      returns: 'type:orders#Order',
      file: 'src/a.ts',
      line: 12,
    });
  });

  it('never overwrites a field the first contribution set', () => {
    const b = builder();
    b.addNode(node('a'));
    b.addNode(node('b'));
    b.addEdge(edge('a', 'b', { returns: 'type:orders#First' }));
    b.addEdge(edge('a', 'b', { returns: 'type:orders#Second' }));
    expect(b.build().edges[0]?.returns).toBe('type:orders#First');
  });

  it('does not alias the params array it was given', () => {
    const b = builder();
    b.addNode(node('a'));
    b.addNode(node('b'));
    const params = ['type:orders#Dto'];
    b.addEdge(edge('a', 'b', { params }));
    params.push('type:orders#Leaked');
    expect(b.build().edges[0]?.params).toEqual(['type:orders#Dto']);
  });

  it('keeps one type per id', () => {
    const b = builder();
    b.addType('type:orders#Order', type());
    b.addType('type:orders#Order', type({ meta: { seen: 2 } }));
    const graph = b.build();
    expect(Object.keys(graph.types)).toEqual(['type:orders#Order']);
    expect(graph.types['type:orders#Order']?.meta).toEqual({ seen: 2 });
  });

  it('refuses the same type id with a different structure', () => {
    const b = builder();
    b.addType('type:orders#Order', type({ structuralHash: 'hash-1' }));
    expect(() => b.addType('type:orders#Order', type({ structuralHash: 'hash-2' }))).toThrow(
      DuplicateTypeError,
    );
  });

  it('deduplicates unresolved rows per site and exposes the count', () => {
    const b = builder();
    b.addUnresolved({ file: 'src/a.ts', line: 3, reason: 'channel-dynamic' });
    b.addUnresolved({ file: 'src/a.ts', line: 3, reason: 'channel-dynamic' });
    b.addUnresolved({ file: 'src/a.ts', line: 4, reason: 'channel-dynamic' });
    expect(b.unresolved).toHaveLength(2);
    expect(b.counts.unresolved).toBe(2);
    expect(b.build().unresolved).toHaveLength(2);
  });

  it('keeps two rows about one node at one site apart by what each says was not read (R177)', () => {
    const b = builder();
    const at = { file: 'src/a.ts', line: 3, reason: 'channel-from-environment', symbol: 'producer:orders#src/a.ts:3:5' };
    b.addUnresolved({ ...at, message: 'publish -> process.env.BUS' });
    b.addUnresolved({ ...at, message: 'publish -> process.env.TOPIC' });
    b.addUnresolved({ ...at, message: 'publish -> process.env.BUS' });
    expect(b.unresolved.map((row) => row.message)).toEqual(['publish -> process.env.BUS', 'publish -> process.env.TOPIC']);
  });

  it('folds rows below action by reason and by level, never across the two', () => {
    // One reason raising both levels is not a case any pass makes today, and a
    // fold keyed on the reason alone would answer it by inventing a number:
    // one row, one level, and the count of both.
    const b = builder();
    b.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'mixed', level: 'info' });
    b.addUnresolved({ file: 'src/b.ts', line: 2, reason: 'mixed', level: 'info' });
    b.addUnresolved({ file: 'src/c.ts', line: 3, reason: 'mixed', level: 'nothing' });
    const rows = b.build().unresolved;
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => [row.level, row.sites ?? 1])).toEqual(
      expect.arrayContaining([
        ['info', 2],
        ['nothing', 1],
      ]),
    );
  });

  it("keeps in a fold's own meta only what every row folded into it says (P338)", () => {
    // Two navigations under different prefixes fold into one row; the fold says neither prefix for both, and each place
    // still names its own address in the fold's list.
    const b = builder();
    b.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'unread', level: 'info', symbol: 'A navigates to /portal/${x}', meta: { cause: 'unread', why: 'dynamic', prefix: '/portal/' } });
    b.addUnresolved({ file: 'src/b.ts', line: 2, reason: 'unread', level: 'info', symbol: 'B navigates to /search${q}', meta: { cause: 'unread', why: 'dynamic', prefix: '/search' } });
    const [row] = b.build().unresolved;
    expect(row?.sites).toBe(2);
    expect(row?.meta?.['why']).toBe('dynamic');
    expect(row?.meta).not.toHaveProperty('prefix');
    const causes = row?.meta?.['causes'] as Array<{ readonly samples: Array<{ readonly symbol: string; readonly meta?: Record<string, unknown> }> }>;
    expect(causes[0]?.samples.map((sample) => [sample.symbol, sample.meta])).toEqual([
      ['A navigates to /portal/${x}', { prefix: '/portal/' }],
      ['B navigates to /search${q}', { prefix: '/search' }],
    ]);
    // Rows that agree keep what they say.
    const same = builder();
    same.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'unread', level: 'info', meta: { prefix: '/portal/' } });
    same.addUnresolved({ file: 'src/b.ts', line: 2, reason: 'unread', level: 'info', meta: { prefix: '/portal/' } });
    expect(same.build().unresolved[0]?.meta).toEqual({ prefix: '/portal/' });
  });

  it('says each value only places past the samples write, once, with how many write it and the first (P344)', () => {
    const b = builder();
    const row = (file: string, prefix: string): void => {
      b.addUnresolved({ file, line: 1, reason: 'unread', level: 'info', symbol: `${file} ${prefix}`, meta: { cause: 'unread', why: 'dynamic', prefix } });
    };
    row('src/a.ts', '/portal/');
    row('src/b.ts', '/search');
    row('src/c.ts', '/portal/');
    // A fourth place writing a sample's value adds nothing; the fifth and the seventh write one value none does, the sixth another.
    row('src/d.ts', '/search');
    row('src/e.ts', '/admin/');
    row('src/f.ts', '/help/');
    row('src/g.ts', '/admin/');
    const [folded] = b.build().unresolved;
    expect(folded?.sites).toBe(7);
    const [part] = folded?.meta?.['causes'] as Array<{ readonly samples: unknown[]; readonly differing?: unknown }>;
    expect(part?.samples).toHaveLength(3);
    expect(part?.differing).toEqual([
      { sites: 2, first: { file: 'src/e.ts', line: 1, symbol: 'src/e.ts /admin/', meta: { prefix: '/admin/' } } },
      { sites: 1, first: { file: 'src/f.ts', line: 1, symbol: 'src/f.ts /help/', meta: { prefix: '/help/' } } },
    ]);
    // Read back from the row, the part keeps it.
    expect(causePartsOf(folded as never)[0]?.differing).toEqual(part?.differing);
    // Places past the samples writing only what a sample writes add nothing.
    const quiet = builder();
    for (const [file, prefix] of [['src/a.ts', '/a/'], ['src/b.ts', '/b/'], ['src/c.ts', '/a/'], ['src/d.ts', '/b/']] as const) {
      quiet.addUnresolved({ file, line: 1, reason: 'unread', level: 'info', meta: { cause: 'unread', prefix } });
    }
    const [none] = quiet.build().unresolved[0]?.meta?.['causes'] as Array<{ readonly differing?: unknown }>;
    expect(none).not.toHaveProperty('differing');
  });

  it("says in a fold what to do only where every row folded into it says the same (R255)", () => {
    const hintOf = (...hints: ReadonlyArray<string | undefined>): string | undefined => {
      const b = new GraphBuilder({ repo: 'shop' });
      hints.forEach((hint, index) => b.addUnresolved({ file: `src/${index}.ts`, line: 1, reason: 'call-dynamic-receiver', level: 'info', ...(hint === undefined ? {} : { hint }) }));
      const [folded, ...others] = b.build().unresolved;
      expect([others.length, folded?.sites]).toEqual([0, hints.length]);
      return folded?.hint;
    };
    const differ = 'What to do differs from place to place, and no place is listed here.';
    expect(hintOf('inject a class', 'inject a class')).toBe('inject a class');
    expect(hintOf('declare find on Orders', 'declare create on Stock')).toBe(differ);
    expect(hintOf('declare find on Orders', 'declare create on Stock', 'declare find on Orders')).toBe(differ);
    expect(hintOf('declare find on Orders', undefined)).toBe(differ);
    expect(hintOf(undefined, undefined)).toBeUndefined();
  });

  it('keeps a row that counts its own sites, one per thing it describes', () => {
    // One row per skipped test directory, each standing for its files: folding
    // them would lose which directory, and add a row's count to a count of rows.
    const b = builder();
    b.addUnresolved({ file: 'src/e2e/a.ts', line: 1, reason: 'skipped', level: 'info', sites: 3 });
    b.addUnresolved({ file: 'src/test/b.ts', line: 1, reason: 'skipped', level: 'info', sites: 5 });
    b.addUnresolved({ file: 'src/c.ts', line: 1, reason: 'skipped', level: 'info' });
    b.addUnresolved({ file: 'src/d.ts', line: 1, reason: 'skipped', level: 'info' });
    const rows = b.build().unresolved;
    expect(rows.map((row) => [row.file, row.sites ?? 1])).toEqual([
      ['src/c.ts', 2],
      ['src/e2e/a.ts', 3],
      ['src/test/b.ts', 5],
    ]);
  });

  it('takes back the rows a later reader answered, before the rest are folded', () => {
    const b = builder();
    b.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'call-dynamic-receiver', level: 'info', symbol: 'run -> orchestrator.run' });
    b.addUnresolved({ file: 'src/a.ts', line: 2, reason: 'call-dynamic-receiver', level: 'info', symbol: 'run -> scheduler.schedule' });
    b.addUnresolved({ file: 'src/b.ts', line: 3, reason: 'call-dynamic-receiver', level: 'info', symbol: 'go -> orchestrator.run' });
    b.withdrawUnresolved((row) => row.symbol?.endsWith('orchestrator.run') === true);
    expect(b.build().unresolved).toEqual([
      { file: 'src/a.ts', line: 2, reason: 'call-dynamic-receiver', level: 'info', symbol: 'run -> scheduler.schedule' },
    ]);
  });

  it('leaves out an edge to a node that was never added, and names it in a row (R180)', () => {
    const b = builder();
    b.addNode(node('a', { file: 'src/a.ts', line: 3 }));
    b.addNode(node('b'));
    b.addEdge(edge('a', 'b'));
    b.addEdge(edge('a', 'missing', { file: 'src/a.ts', line: 7 }));
    b.addEdge(edge('gone', 'a'));
    const graph = b.build();
    expect(graph.edges.map((e) => `${e.from}->${e.to}`)).toEqual(['a->b']);
    expect(graph.unresolved).toEqual([
      expect.objectContaining({
        file: 'src/a.ts',
        line: 3,
        reason: EDGE_END_MISSING_REASON,
        level: 'action',
        symbol: 'a',
        meta: { edge: { from: 'gone', type: 'calls', to: 'a' }, missing: ['gone'] },
      }),
      expect.objectContaining({
        file: 'src/a.ts',
        line: 7,
        reason: EDGE_END_MISSING_REASON,
        symbol: 'a',
        meta: { edge: { from: 'a', type: 'calls', to: 'missing' }, missing: ['missing'] },
      }),
    ]);
    expect(b.counts.edges).toBe(1);
  });

  it('throws when asked to, for a splice that has to read the repository again', () => {
    const b = new GraphBuilder({ repo: 'orders', generatedAt: FIXED, dangling: 'throw' });
    b.addNode(node('a'));
    b.addEdge(edge('a', 'missing'));
    expect(() => b.build()).toThrow(DanglingEdgeError);
  });

  it('names the offending edges in the dangling error', () => {
    const b = new GraphBuilder({ repo: 'orders', generatedAt: FIXED, dangling: 'throw' });
    b.addNode(node('a'));
    b.addEdge(edge('a', 'missing'));
    try {
      b.build();
      expect.unreachable('build should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(DanglingEdgeError);
      expect((error as DanglingEdgeError).edges).toHaveLength(1);
      expect((error as DanglingEdgeError).message).toContain('missing');
    }
  });

  it('produces the same bytes regardless of insertion order', () => {
    const fill = (order: readonly string[]): string => {
      const b = builder();
      for (const id of order) b.addNode(node(id));
      b.addEdge(edge('c', 'a'));
      b.addEdge(edge('a', 'b'));
      b.addEdge(edge('a', 'b', { type: 'injects' }));
      b.addType('type:orders#B', type({ name: 'B', structuralHash: 'b' }));
      b.addType('type:orders#A', type({ name: 'A', structuralHash: 'a' }));
      b.addUnresolved({ file: 'src/z.ts', line: 1, reason: 'r' });
      b.addUnresolved({ file: 'src/a.ts', line: 9, reason: 'r' });
      b.addUnresolved({ file: 'src/a.ts', line: 2, reason: 'r' });
      return JSON.stringify(b.build());
    };
    expect(fill(['a', 'b', 'c'])).toBe(fill(['c', 'b', 'a']));
  });

  it('sorts nodes, edges, types and unresolved rows', () => {
    const b = builder();
    for (const id of ['c', 'a', 'b']) b.addNode(node(id));
    b.addEdge(edge('b', 'a'));
    b.addEdge(edge('a', 'c'));
    b.addEdge(edge('a', 'b'));
    b.addType('type:orders#B', type({ structuralHash: 'b' }));
    b.addType('type:orders#A', type({ structuralHash: 'a' }));
    b.addUnresolved({ file: 'src/b.ts', line: 1, reason: 'r' });
    b.addUnresolved({ file: 'src/a.ts', line: 5, reason: 'z' });
    b.addUnresolved({ file: 'src/a.ts', line: 5, reason: 'a' });
    const graph = b.build();
    expect(graph.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(graph.edges.map((e) => `${e.from}>${e.to}`)).toEqual(['a>b', 'a>c', 'b>a']);
    expect(Object.keys(graph.types)).toEqual(['type:orders#A', 'type:orders#B']);
    expect(graph.unresolved.map((u) => `${u.file}:${u.line}:${u.reason}`)).toEqual([
      'src/a.ts:5:a',
      'src/a.ts:5:z',
      'src/b.ts:1:r',
    ]);
  });

  it('answers has and getNode for the stored nodes', () => {
    const b = builder();
    b.addNode(node('a'));
    expect(b.has('a')).toBe(true);
    expect(b.has('b')).toBe(false);
    expect(b.getNode('a')?.id).toBe('a');
    expect(b.getNode('b')).toBeUndefined();
  });

  it('reports counts of everything collected', () => {
    const b = builder();
    b.addNode(node('a'));
    b.addNode(node('b'));
    b.addEdge(edge('a', 'b'));
    b.addType('type:orders#A', type());
    b.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'r' });
    expect(b.counts).toEqual({ nodes: 2, edges: 1, types: 1, unresolved: 1 });
  });

  it('stamps a timestamp when none was fixed', () => {
    const graph = new GraphBuilder({ repo: 'orders' }).build();
    expect(Number.isNaN(Date.parse(graph.generatedAt))).toBe(false);
  });
});
