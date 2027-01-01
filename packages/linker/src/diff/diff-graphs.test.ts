import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { markApart, quotedWithoutValues, type ProjectGraph } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffGraphs,impactedNodes } from './diff-graphs.js';
import { lostJoins, NEVER_PRODUCED } from './lost-joins.js';
import { graphDiffSchema, graphDiffSchemaV2, graphDiffSchemaV3, graphDiffSchemaV4, parseGraphDiff } from './schema.js';
import { edge, field, graphOf, node, object, ofEarlier } from './test-graph.js';
import { DIFF_FORMAT_VERSION, sectionsMissing } from './types.js';

describe('diffGraphs', () => {
  it('names a node that appeared and one that went away', () => {
    const base = graphOf({ nodes: [node('orders#a.ts:A.one'), node('orders#a.ts:A.gone')] });
    const head = graphOf({ nodes: [node('orders#a.ts:A.one'), node('orders#a.ts:A.new')] });

    const diff = diffGraphs(base, head);

    expect(diff.nodes.added).toEqual(['orders#a.ts:A.new']);
    expect(diff.nodes.removed).toEqual(['orders#a.ts:A.gone']);
    expect(diff.nodes.changed).toEqual([]);
    expect(diff.nodes.moved).toEqual([]);
  });

  it('calls a node whose only delta is its line moved, never changed', () => {
    const base = graphOf({ nodes: [node('orders#a.ts:A.one', 'method', { line: 12 })] });
    const head = graphOf({ nodes: [node('orders#a.ts:A.one', 'method', { line: 17 })] });

    const diff = diffGraphs(base, head);

    expect(diff.nodes.moved).toEqual(['orders#a.ts:A.one']);
    expect(diff.nodes.changed).toEqual([]);
  });

  it('nor a service whose only delta is what was not followed of its messages, or where (R254)', () => {
    const service = (stats: object) => graphOf({ nodes: [node('repo:orders', 'repo', { meta: { stats: { files: 2, ...stats } } })] });
    const unread = (line: number) => ({ messageTransports: ['kafka'], messageCallsUnread: [{ end: 'publish', calls: 1, at: [{ file: 'a.ts', line, call: 'client.publish' }] }] });
    expect(diffGraphs(service(unread(4)), service(unread(9))).nodes.changed).toEqual([]);
    // A base published by a version that noted none of it.
    expect(diffGraphs(service({}), service(unread(9))).nodes.changed).toEqual([]);
    expect(diffGraphs(service(unread(4)), service({ ...unread(4), files: 3 })).nodes.changed).toHaveLength(1);
  });

  describe('a base that kept the values handed to a call (R264)', () => {
    const asked = (of: string): string => `this.db.collection(nameFor('${of}'))`;
    const query = (receiver: string) => graphOf({ nodes: [node('orders#a.ts:query', 'db_query', { meta: { receiver, table: null } })] });
    const tool = (name: string, handler = 'orders#a.ts:answer') => {
      const id = `entry:orders:rpc:mcp:tool:find_{${name}}`;
      return graphOf({
        nodes: [node(id, 'entry', { file: 'a.ts', label: `find_{${name}}` }), node(handler, 'function')],
        edges: [edge(id, handler, { type: 'handles' })],
        unresolved: [{ reason: 'handler-unread', service: 'orders', file: 'a.ts', line: 1, symbol: id }],
      });
    };
    const now = (code: string): string => quotedWithoutValues(code);
    const read = (base: ProjectGraph, head: ProjectGraph) => diffGraphs(ofEarlier(base), head);

    it('is the same where nothing changed', () => {
      expect(read(query(asked('hunter2')), query(now(asked('hunter2')))).nodes.changed).toEqual([]);
      const diff = read(tool("nameFor('hunter2')"), tool(now("nameFor('hunter2')")));
      expect([diff.nodes.added, diff.nodes.removed, diff.nodes.changed]).toEqual([[], [], []]);
      expect([diff.edges.added, diff.edges.removed, diff.edges.changed]).toEqual([[], [], []]);
      expect([diff.unresolved.added, diff.unresolved.removed]).toEqual([[], []]);
    });

    it('is another where the value is, or what is around it', () => {
      expect(read(query(asked('hunter2')), query(now(asked('hunter3')))).nodes.changed[0]?.fields).toEqual(['meta.receiver']);
      for (const name of ["nameFor('hunter3')", "nameOf('hunter2')"]) {
        const diff = read(tool("nameFor('hunter2')"), tool(now(name)));
        expect([diff.nodes.added.length, diff.nodes.removed.length], name).toEqual([1, 1]);
      }
    });

    it('and takes one id for one', () => {
      const [one, two] = [tool("nameFor('hunter2')"), tool("nameFor('other')")];
      const both = { ...one, nodes: [...one.nodes, two.nodes[0]!] };
      const head = tool(now("nameFor('other')"));
      expect(read(both, head).nodes.removed).toEqual([one.nodes[0]!.id]);
      // And no node of another file or type.
      const elsewhere = graphOf({ nodes: [node(one.nodes[0]!.id, 'entry', { file: 'b.ts' })] });
      expect(read(elsewhere, tool(now("nameFor('hunter2')"))).nodes.removed).toHaveLength(1);
    });

    it('is asked of the services it is said of, where a project holds both', () => {
      const [orders, shop] = ['orders', 'shop'].map((name) => ({ name, repo: `./${name}`, type: 'nestjs' as const, extractor: null, valuesLeftOut: true as const }));
      const of = (receiver: string) =>
        graphOf({ services: [orders!, shop!], nodes: ['orders', 'shop'].map((repo) => node(`${repo}#a.ts:query`, 'db_query', { repo, meta: { receiver } })) });
      const { valuesLeftOut: _said, ...before } = shop!;
      const base = { ...of(asked('hunter2')), services: [orders!, before] };
      expect(diffGraphs(base, of(now(asked('hunter2')))).nodes.changed.map(({ id }) => id)).toEqual(['orders#a.ts:query']);
    });
  });

  describe('two graphs of this version (R264)', () => {
    const publish = "redis.publish(topicsByRegion[region] ?? fallback.topic, v)";
    const at = (symbol: string) =>
      graphOf({
        nodes: [node('orders#a.ts:query', 'db_query', { meta: { receiver: symbol } })],
        unresolved: [{ service: 'orders', file: 'a.ts', line: 1, reason: 'channel-dynamic', symbol }],
      });
    const changes = (base: string, head: string): number[] => {
      const { nodes, unresolved } = diffGraphs(at(base), at(head));
      return [nodes.changed.length, unresolved.added.length, unresolved.removed.length];
    };

    it('say every change that can be seen, whatever the length of what is quoted', () => {
      expect(changes(quotedWithoutValues(publish), quotedWithoutValues(publish.replace('.topic', ".topic + nameFor('eu')")))).toEqual([1, 1, 1]);
      for (let length = 1; length < 130; length += 1) {
        const code = `${'k'.repeat(length)}`;
        expect([length, ...changes(code, `${code}.other`), ...changes(`${code}(`, `${code}(key)`)]).toEqual([length, 1, 1, 1, 1, 1, 1]);
      }
    });

    it('take no text with a value in it for one without', () => {
      expect(changes("nameFor('stock')", quotedWithoutValues("nameFor('stock')"))).toEqual([1, 1, 1]);
    });

    it('say it of every row a fixture has', () => {
      const fixtures = fileURLToPath(new URL('../../../../fixtures', import.meta.url));
      const rows = readdirSync(fixtures).flatMap((name) => {
        const path = join(fixtures, name, 'expected.project-graph.json');
        return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as ProjectGraph).unresolved : [];
      });
      const quoted = rows.filter(({ symbol = '', sites = 1, level = 'action' }) => sites === 1 && level === 'action' && /[()[\]'"`]/.test(symbol));
      expect(quoted.length).toBeGreaterThan(100);
      const silent = quoted.filter((row) => {
        const [text, mark] = markApart(row.symbol!);
        const other = { ...row, symbol: `${text} + nameFor('…')${mark === '' ? ' …#00' : mark}` };
        const { added, removed } = diffGraphs(graphOf({ unresolved: [row] }), graphOf({ unresolved: [other] })).unresolved;
        return added.length !== 1 || removed.length !== 1;
      });
      expect(silent.map(({ symbol }) => symbol)).toEqual([]);
    });
  });

  it('names which fields of a changed node differ, meta key by meta key', () => {
    const base = graphOf({
      nodes: [node('orders#a.ts:A.one', 'method', { line: 12, meta: { order: 1, note: 'x' } })],
    });
    const head = graphOf({
      nodes: [
        node('orders#a.ts:A.one', 'method', { line: 40, label: 'renamed', meta: { order: 2, note: 'x' } }),
      ],
    });

    const [changed] = diffGraphs(base, head).nodes.changed;

    expect(changed?.fields).toEqual(['label', 'meta.order']);
    // Moved as well as changed, and the line is deliberately not a field: a
    // reviewer reading `fields` is reading what the revision did.
    expect(changed?.fields).not.toContain('line');
    expect(diffGraphs(base, head).nodes.moved).toEqual([]);
  });

  it('keys an edge by from, type and to, so a moved call site is not a change', () => {
    const base = graphOf({
      edges: [edge('a', 'b', { file: 'src/a.ts', line: 3 })],
    });
    const head = graphOf({
      edges: [edge('a', 'b', { file: 'src/a.ts', line: 90 })],
    });

    const diff = diffGraphs(base, head);

    expect(diff.edges.added).toEqual([]);
    expect(diff.edges.removed).toEqual([]);
    expect(diff.edges.changed).toEqual([]);
  });

  it('reports a weakened edge as changed and names the field', () => {
    const base = graphOf({ edges: [edge('a', 'b', { confidence: 'static' })] });
    const head = graphOf({ edges: [edge('a', 'b', { confidence: 'heuristic' })] });

    const [changed] = diffGraphs(base, head).edges.changed;

    expect(changed?.key).toBe('a|calls|b');
    expect(changed?.fields).toEqual(['confidence']);
  });

  it('tells two edges between the same pair apart by their type', () => {
    const base = graphOf({ edges: [edge('a', 'b', { type: 'calls' })] });
    const head = graphOf({
      edges: [edge('a', 'b', { type: 'calls' }), edge('a', 'b', { type: 'injects' })],
    });

    const diff = diffGraphs(base, head);

    expect(diff.edges.added).toEqual([{ from: 'a', to: 'b', type: 'injects' }]);
    expect(diff.edges.removed).toEqual([]);
  });

  it('decides a type changed by its structural hash, not by its name', () => {
    const before = object('CreateOrderDto', [field('id', 'string')]);
    const after = object('CreateOrderDto', [field('id', 'string'), field('channel', 'string')]);
    const base = graphOf({ types: { 'type:orders#CreateOrderDto': before } });
    const head = graphOf({ types: { 'type:orders#CreateOrderDto': after } });

    const [changed] = diffGraphs(base, head).types.changed;

    expect(changed?.id).toBe('type:orders#CreateOrderDto');
    expect(changed?.baseHash).toBe(before.structuralHash);
    expect(changed?.headHash).toBe(after.structuralHash);
    expect(changed?.baseHash).not.toBe(changed?.headHash);
  });

  it('says a required field appeared, in the words a reviewer reads', () => {
    const base = graphOf({
      types: { 'type:orders#CreateOrderDto': object('CreateOrderDto', [field('id', 'string')]) },
    });
    const head = graphOf({
      types: {
        'type:orders#CreateOrderDto': object('CreateOrderDto', [
          field('id', 'string'),
          field('channel', 'string'),
        ]),
      },
    });

    const [changed] = diffGraphs(base, head).types.changed;

    expect(changed?.fieldDiff).toHaveLength(1);
    expect(changed?.fieldDiff[0]?.field).toBe('channel');
    expect(changed?.fieldDiff[0]?.change).toBe('added');
    expect(changed?.fieldDiff[0]?.optional).toBe(false);
    expect(changed?.fieldDiff[0]?.message).toContain('head declares `channel`');
  });

  it('says a field went away, without calling it a new one', () => {
    const base = graphOf({
      types: {
        'type:orders#CreateOrderDto': object('CreateOrderDto', [
          field('id', 'string'),
          field('legacy', 'string'),
        ]),
      },
    });
    const head = graphOf({
      types: { 'type:orders#CreateOrderDto': object('CreateOrderDto', [field('id', 'string')]) },
    });

    const [changed] = diffGraphs(base, head).types.changed;

    expect(changed?.fieldDiff.map((row) => [row.field, row.change])).toEqual([['legacy', 'removed']]);
  });

  it('lets the wire rules decide: a Date that became a string is not a field change', () => {
    // The hash differs — the declarations really are different — and the field
    // diff is empty, because JSON carries a Date as a string either way. This
    // is the one place `diff` and `contracts` must agree, and they agree by
    // using the same comparator.
    const base = graphOf({
      types: { 'type:orders#OrderDto': object('OrderDto', [field('at', 'Date')]) },
    });
    const head = graphOf({
      types: { 'type:orders#OrderDto': object('OrderDto', [field('at', 'string')]) },
    });

    const [changed] = diffGraphs(base, head).types.changed;

    expect(changed?.baseHash).not.toBe(changed?.headHash);
    expect(changed?.fieldDiff).toEqual([]);
  });

  it('takes a comparator of its own, for a caller with other rules', () => {
    const base = graphOf({
      types: { 'type:orders#OrderDto': object('OrderDto', [field('at', 'Date')]) },
    });
    const head = graphOf({
      types: { 'type:orders#OrderDto': object('OrderDto', [field('at', 'string')]) },
    });

    const diff = diffGraphs(base, head, { compareTypes: () => [] });

    expect(diff.types.changed).toHaveLength(1);
    expect(diff.types.changed[0]?.fieldDiff).toEqual([]);
  });

  it('names a type that appeared and one that went away', () => {
    const base = graphOf({ types: { 'type:orders#Gone': object('Gone', []) } });
    const head = graphOf({ types: { 'type:orders#New': object('New', []) } });

    const diff = diffGraphs(base, head);

    expect(diff.types.added).toEqual(['type:orders#New']);
    expect(diff.types.removed).toEqual(['type:orders#Gone']);
  });

  it('puts every list in a fixed order, whatever order the graphs were in', () => {
    const nodes = ['orders#c.ts:C.one', 'orders#a.ts:A.one', 'orders#b.ts:B.one'];
    const head = graphOf({
      nodes: nodes.map((id) => node(id)),
      edges: [edge('z', 'y'), edge('a', 'b'), edge('m', 'n')],
    });
    const shuffled = graphOf({
      nodes: [...nodes].reverse().map((id) => node(id)),
      edges: [edge('m', 'n'), edge('a', 'b'), edge('z', 'y')],
    });

    const one = diffGraphs(graphOf(), head);
    const two = diffGraphs(graphOf(), shuffled);

    expect(one.nodes.added).toEqual(['orders#a.ts:A.one', 'orders#b.ts:B.one', 'orders#c.ts:C.one']);
    expect(one.nodes.added).toEqual(two.nodes.added);
    expect(one.edges.added).toEqual(two.edges.added);
  });

  it('counts both sides, rows and sites apart, since a row can stand for many', () => {
    const base = graphOf({
      nodes: [node('a')],
      unresolved: [{ file: 'a.ts', line: 1, reason: 'call-dynamic-receiver', level: 'info', sites: 170 }],
    });
    const head = graphOf({
      nodes: [node('a'), node('b')],
      unresolved: [
        { file: 'a.ts', line: 1, reason: 'call-dynamic-receiver', level: 'info', sites: 171 },
        { file: 'b.ts', line: 2, reason: 'dynamic-http-url' },
      ],
    });

    const diff = diffGraphs(base, head);

    expect(diff.counts.base.unresolved).toEqual({ rows: 1, sites: 170 });
    expect(diff.counts.head.unresolved).toEqual({ rows: 2, sites: 172 });
    expect(diff.counts.head.nodes).toBe(2);
  });

  it('asks about what changed and what went, never about what appeared', () => {
    const base = graphOf({ nodes: [node('kept'), node('gone')] });
    const head = graphOf({
      nodes: [node('kept', 'method', { label: 'renamed' }), node('fresh')],
    });

    expect(impactedNodes(diffGraphs(base, head))).toEqual([
      { id: 'kept', side: 'head' },
      { id: 'gone', side: 'base' },
    ]);
  });
});

describe('gaps by gap id (P96)', () => {
  const METHOD = 'orders#src/refunds.ts:RefundsService.issue';
  const row = (over: Record<string, unknown>) => ({ service: 'orders', file: 'src/refunds.ts', line: 10, reason: 'call-dynamic-receiver', level: 'info', ...over }) as never;

  it('names each gap id the head has and the base does not, in the method its first row is in', () => {
    const base = graphOf({ nodes: [node(METHOD)], unresolved: [row({ reason: 'channel-dynamic', line: 4 })] });
    const head = graphOf({
      nodes: [node(METHOD)],
      unresolved: [
        row({ line: 12, symbol: `RefundsService.issue -> this.steps[kind]`, sites: 2 }),
        row({ line: 30, sites: 1 }),
      ],
    });

    const diff = diffGraphs(base, head);

    expect(diff.unresolved.added).toEqual([
      {
        id: 'gap:orders|src/refunds.ts|call-dynamic-receiver',
        kind: 'gap',
        service: 'orders',
        file: 'src/refunds.ts',
        line: 12,
        reason: 'call-dynamic-receiver',
        node: METHOD,
        sites: 3,
      },
    ]);
    expect(diff.unresolved.removed.map((ref) => ref.id)).toEqual(['gap:orders|src/refunds.ts|channel-dynamic']);
  });

  it('keeps findings apart from gaps and leaves notes and places with nothing to draw out', () => {
    const head = graphOf({
      unresolved: [
        row({ reason: 'query-in-loop' }),
        row({ reason: 'base-url-from-files', file: 'src/client.ts' }),
        row({ reason: 'call-dynamic-receiver', level: 'nothing', file: 'src/view.ts' }),
      ],
    });

    const added = diffGraphs(graphOf(), head).unresolved.added;

    expect(added.map((ref) => [ref.reason, ref.kind])).toEqual([['query-in-loop', 'finding']]);
  });

  it('says nothing about a gap id both sides have whose rows only moved', () => {
    const base = graphOf({ unresolved: [row({ line: 10, symbol: 'issue -> this.steps[kind]' }), row({ line: 14, sites: 3 })] });
    const head = graphOf({ unresolved: [row({ line: 90, symbol: 'issue -> this.steps[kind]' }), row({ line: 94, sites: 3 })] });

    expect(diffGraphs(base, head).unresolved).toEqual({ added: [], removed: [] });
  });
});

describe('sites under a gap id both sides have (P194)', () => {
  const FILE = 'src/clients/orders.client.ts';
  const ID = `gap:gateway|${FILE}|target-route-not-found`;
  const call = (line: number, route: string) => ({
    service: 'gateway',
    file: FILE,
    line,
    reason: 'target-route-not-found',
    message: `no configured service serves ${route}`,
    symbol: `http_out:gateway#${FILE}:${line}:12`,
  });
  const methodAt = (line: number) => node(`http_out:gateway#${FILE}:${line}:12`, 'http_out', { repo: 'gateway' });

  it('names a second unjoined request in a file that already had one, at its own line', () => {
    const base = graphOf({ nodes: [methodAt(20)], unresolved: [call(20, 'GET /refunds')] });
    // An import above moved the first one; the second is new.
    const head = graphOf({ nodes: [methodAt(22), methodAt(31)], unresolved: [call(22, 'GET /refunds'), call(31, 'POST /refunds')] });

    expect(diffGraphs(base, head).unresolved).toEqual({
      added: [
        {
          id: ID,
          kind: 'gap',
          service: 'gateway',
          file: FILE,
          line: 31,
          reason: 'target-route-not-found',
          node: `http_out:gateway#${FILE}:31:12`,
          sites: 1,
          kept: 1,
        },
      ],
      removed: [],
    });
  });

  // R264: an earlier version kept in a row what is handed to a call in the name of a channel.
  it.each<[string, (code: string) => { symbol: string; message?: string }]>([
    ['in the symbol', (code) => ({ symbol: `Orders.on -> ${code}` })],
    ['in the message', (code) => ({ symbol: `producer:gateway#${FILE}:20:3`, message: `Orders.place -> ${code}` })],
    ['in a sentence', (code) => ({ symbol: 'Orders.on', message: `Orders.on consumes the queue mails, which is bound on the exchange ${code}, which isn't read` })],
  ])('knows a site of an earlier version again, and another value is another site: %s', (_what, said) => {
    const at = (code: string) => graphOf({ unresolved: [{ service: 'gateway', file: FILE, line: 20, reason: 'channel-dynamic', ...said(code) }] });
    const sites = (base: string, head: string): number[] => {
      const { added, removed } = diffGraphs(ofEarlier(at(base)), at(head)).unresolved;
      return [added.length, removed.length];
    };
    const now = quotedWithoutValues("nameFor('stock')");
    expect(sites("nameFor('stock')", now)).toEqual([0, 0]);
    expect(sites("nameFor('prices')", now)).toEqual([1, 1]);
    expect(sites(quotedWithoutValues("nameFor('prices')"), now)).toEqual([1, 1]);
    // Where that one was cut, nothing says which value it had.
    const long = `nameFor({ of: '${'stock '.repeat(20)}' })`;
    if (_what !== 'in a sentence') expect(sites(long.slice(0, 60), quotedWithoutValues(long))).toEqual([0, 0]);
  });

  it('names the site a gap id lost, read off the base side, and one that replaced another under both lists', () => {
    const base = graphOf({ unresolved: [call(20, 'GET /refunds'), call(31, 'POST /refunds')] });
    const shrunk = graphOf({ unresolved: [call(20, 'GET /refunds')] });
    const swapped = graphOf({ unresolved: [call(20, 'GET /refunds'), call(31, 'PUT /refunds')] });

    expect(diffGraphs(base, shrunk).unresolved).toEqual({
      added: [],
      removed: [expect.objectContaining({ id: ID, line: 31, sites: 1, kept: 1 })],
    });
    const both = diffGraphs(base, swapped).unresolved;
    expect(both.added).toEqual([expect.objectContaining({ id: ID, line: 31, sites: 1, kept: 1 })]);
    expect(both.removed).toEqual([expect.objectContaining({ id: ID, line: 31, sites: 1, kept: 1 })]);
  });

  it('counts two identical requests twice, and a site folded on one side and alone on the other once', () => {
    const base = graphOf({ unresolved: [call(20, 'GET /refunds')] });
    const twice = graphOf({ unresolved: [call(20, 'GET /refunds'), call(26, 'GET /refunds')] });
    expect(diffGraphs(base, twice).unresolved.added).toEqual([expect.objectContaining({ line: 26, sites: 1, kept: 1 })]);

    const alone = graphOf({ unresolved: [{ ...call(20, 'GET /refunds'), level: 'info' }] });
    const folded = graphOf({ unresolved: [{ ...call(20, 'GET /refunds'), level: 'info', sites: 4 }] });
    expect(diffGraphs(alone, folded).unresolved).toEqual({
      added: [expect.objectContaining({ id: ID, line: 20, sites: 3, kept: 1 })],
      removed: [],
    });
    expect(diffGraphs(folded, alone).unresolved).toEqual({
      added: [],
      removed: [expect.objectContaining({ id: ID, sites: 3, kept: 1 })],
    });
  });

  it('writes kept into a diff.json every reader takes', () => {
    const base = graphOf({ unresolved: [call(20, 'GET /refunds')] });
    const head = graphOf({ unresolved: [call(20, 'GET /refunds'), call(31, 'POST /refunds')] });
    const [ref] = diffGraphs(base, head).unresolved.added;

    expect(ref?.kept).toBe(1);
    expect(graphDiffSchema.shape.unresolved.parse({ added: [ref], removed: [] }).added[0]?.kept).toBe(1);
    expect(graphDiffSchemaV2.shape.unresolved.parse({ added: [{ ...ref, kept: undefined }], removed: [] }).added).toHaveLength(1);
  });
});

describe('lostJoins (P96)', () => {
  const CALL = 'http_out:gateway#src/clients/orders.client.ts:26:12';
  const ROUTE = 'entry:orders:http:GET:/shipments/:param';
  const RENAMED = 'entry:orders:http:GET:/shipments/:param/status';
  const gateway = { repo: 'gateway' };

  it('names a request that joined a route and joins nothing now, with what the head side says instead', () => {
    const base = graphOf({
      nodes: [node(CALL, 'http_out', gateway), node(ROUTE, 'entry')],
      edges: [edge(CALL, ROUTE, { type: 'http_calls' })],
    });
    const head = graphOf({
      nodes: [node(CALL, 'http_out', gateway), node(RENAMED, 'entry')],
      unresolved: [{ service: 'gateway', file: 'src/clients/orders.client.ts', line: 26, reason: 'target-route-not-found', symbol: CALL }],
    });

    expect(lostJoins(base, head)).toEqual([
      {
        kind: 'target-gone',
        caller: CALL,
        target: ROUTE,
        edge: 'http_calls',
        service: 'gateway',
        targetService: 'orders',
        now: 'target-route-not-found',
        targetRemoved: true,
      },
    ]);
    expect(diffGraphs(base, head).joins.lost).toHaveLength(1);
  });

  it('is quiet about a request removed with its caller, and about one that joins another route now', () => {
    const base = graphOf({
      nodes: [node(CALL, 'http_out', gateway), node(ROUTE, 'entry')],
      edges: [edge(CALL, ROUTE, { type: 'http_calls' })],
    });
    expect(lostJoins(base, graphOf({ nodes: [node(ROUTE, 'entry')] }))).toEqual([]);
    const retargeted = graphOf({
      nodes: [node(CALL, 'http_out', gateway), node(RENAMED, 'entry')],
      edges: [edge(CALL, RENAMED, { type: 'http_calls' })],
    });
    expect(lostJoins(base, retargeted)).toEqual([]);
  });

  it('says no-edge where the head side wrote nothing about the caller', () => {
    const base = graphOf({
      nodes: [node(CALL, 'http_out', gateway), node(ROUTE, 'entry')],
      edges: [edge(CALL, ROUTE, { type: 'hits' })],
    });
    const head = graphOf({ nodes: [node(CALL, 'http_out', gateway), node(ROUTE, 'entry')] });

    expect(lostJoins(base, head)).toEqual([expect.objectContaining({ edge: 'hits', now: 'no-edge', targetRemoved: false })]);
  });

  it('names the consumers left on a channel that lost its last producer, and the producers left on one that lost its last consumer', () => {
    const channel = 'channel:order.created';
    const producer = 'producer:orders#src/orders.service.ts:20:5';
    const consumer = 'consumer:billing#src/invoices.consumer.ts:InvoicesConsumer.on';
    const both = graphOf({
      nodes: [node(channel, 'channel', { repo: '' }), node(producer, 'producer'), node(consumer, 'consumer', { repo: 'billing' })],
      edges: [edge(producer, channel, { type: 'emits' }), edge(channel, consumer, { type: 'consumes' })],
    });
    const noProducer = graphOf({
      nodes: [node(channel, 'channel', { repo: '' }), node(consumer, 'consumer', { repo: 'billing' })],
      edges: [edge(channel, consumer, { type: 'consumes' })],
    });
    const noConsumer = graphOf({
      nodes: [node(channel, 'channel', { repo: '' }), node(producer, 'producer')],
      edges: [edge(producer, channel, { type: 'emits' })],
    });

    expect(lostJoins(both, noProducer)).toEqual([
      expect.objectContaining({ kind: 'no-producer', caller: consumer, target: channel, service: 'billing', now: 'no-producer' }),
    ]);
    expect(lostJoins(both, noConsumer)).toEqual([
      expect.objectContaining({ kind: 'no-consumer', caller: producer, target: channel, service: 'orders' }),
    ]);
    // Gone whole: nobody is left to notice.
    expect(lostJoins(both, graphOf())).toEqual([]);
  });

  it('names a consumer the head side added to a channel nothing publishes, and only a new one (P117)', () => {
    const channel = 'channel:invoice.paid';
    const consumer = 'consumer:orders#src/orders/invoice-paid.consumer.ts:InvoicePaidConsumer.onPaid';
    const older = 'consumer:orders#src/orders/paid.consumer.ts:PaidConsumer.on';
    const producer = 'producer:billing#src/invoices.controller.ts:12:5';
    const before = graphOf({ nodes: [node(channel, 'channel', { repo: '' })] });
    const after = graphOf({
      nodes: [node(channel, 'channel', { repo: '' }), node(consumer, 'consumer', { repo: 'orders' })],
      edges: [edge(channel, consumer, { type: 'consumes' })],
    });

    expect(lostJoins(before, after)).toEqual([
      { kind: 'no-producer', caller: consumer, target: channel, edge: 'consumes', service: 'orders', targetService: null, now: NEVER_PRODUCED, targetRemoved: false },
    ]);
    // A consumer the base side already had is no change, whoever publishes.
    expect(lostJoins(after, after)).toEqual([]);
    const both = graphOf({
      nodes: [node(channel, 'channel', { repo: '' }), node(older, 'consumer', { repo: 'orders' })],
      edges: [edge(channel, older, { type: 'consumes' })],
    });
    expect(lostJoins(both, graphOf({ nodes: [...both.nodes, node(consumer, 'consumer', { repo: 'orders' })], edges: [...both.edges, edge(channel, consumer, { type: 'consumes' })] }))).toEqual([
      expect.objectContaining({ caller: consumer, now: NEVER_PRODUCED }),
    ]);
    // Something publishes it on the head side: the join is made.
    const fed = graphOf({
      nodes: [...after.nodes, node(producer, 'producer', { repo: 'billing' })],
      edges: [...after.edges, edge(producer, channel, { type: 'emits' })],
    });
    expect(lostJoins(before, fed)).toEqual([]);
  });
});

describe('diff.json formats (P96, P116, P114, P118)', () => {
  const formatOne = {
    diffFormatVersion: 1,
    schemaVersion: 1,
    generatedAt: '2026-01-01T00:00:00.000Z',
    base: { ref: 'main', services: {} },
    head: { ref: null, services: {} },
    nodes: { added: [], removed: [], changed: [], moved: [] },
    edges: { added: [], removed: [], changed: [] },
    types: { added: [], removed: [], changed: [] },
    counts: {
      base: { nodes: 0, edges: 0, types: 0, unresolved: { rows: 0, sites: 0 } },
      head: { nodes: 0, edges: 0, types: 0, unresolved: { rows: 0, sites: 0 } },
    },
    impact: [],
    contracts: { new: [], fixed: [], preexisting: [], ignored: [] },
    warnings: [],
    timing: { baseMs: 0, headMs: 0, diffMs: 0, totalMs: 0 },
  };

  const formatTwo = { ...formatOne, diffFormatVersion: 2, unresolved: { added: [], removed: [] }, joins: { lost: [] } };

  const formatThree = { ...formatTwo, diffFormatVersion: 3, flows: [] };
  const noRules = { new: [], fixed: [], existing: [], excused: [] };
  const formatFour = { ...formatThree, diffFormatVersion: 4, rules: noRules };

  it('writes format 5, with the API changes beside the rules (P118)', () => {
    expect(DIFF_FORMAT_VERSION).toBe(5);
    const current = { ...formatFour, diffFormatVersion: 5, spec: null };
    expect(graphDiffSchema.parse(current).diffFormatVersion).toBe(5);
    expect(() => graphDiffSchema.parse(formatOne)).toThrow();
    expect(() => graphDiffSchema.parse(formatTwo)).toThrow();
    expect(() => graphDiffSchema.parse(formatThree)).toThrow();
    expect(() => graphDiffSchema.parse(formatFour)).toThrow();
    expect(graphDiffSchemaV2.parse(formatTwo).diffFormatVersion).toBe(2);
    expect(graphDiffSchemaV3.parse(formatThree).diffFormatVersion).toBe(3);
    expect(graphDiffSchemaV4.parse(formatFour).diffFormatVersion).toBe(4);
  });

  it('is read without the secrets an earlier version saved in it (R249)', () => {
    const channel = 'channel:redis://shop:hush@bus.example.test/orders?token=hush';
    const violation = { rule: 'no-bus', shape: 'forbid', severity: 'error', key: `rule|no-bus|shop#a|${channel}`, from: 'shop#a', to: channel, fromService: 'shop', toService: null, via: 'emits', path: [], confidence: 'static', heuristic: false, message: `shop publishes to ${channel}` };
    const rules = { ...noRules, new: [violation] };
    const held = [formatFour, { ...formatFour, diffFormatVersion: 5, spec: null }].map((doc) => JSON.stringify(parseGraphDiff({ ...doc, rules }))).join('\n');
    expect(held.match(/"to":"channel:redis:\/\/bus\.example\.test\/orders\?token=…"/g)).toHaveLength(2);
    expect(held).not.toContain('hush');
  });

  it('still reads format 4, with the API changes not computed and said to be missing (P118)', () => {
    const read = parseGraphDiff(formatFour);
    expect(read.diffFormatVersion).toBe(4);
    expect(read.spec).toBeNull();
    expect(sectionsMissing(read)).toEqual(['spec']);
    // A format-4 document is checked as one: it cannot carry a section it predates.
    expect(() => parseGraphDiff({ ...formatFour, spec: null })).toThrow();
  });

  it('checks an API change field by field (P118)', () => {
    const change = {
      kind: 'request-property-added-required',
      level: 'error',
      document: 'orders',
      format: 'openapi',
      service: 'orders',
      operation: 'POST /orders',
      field: 'body.channel',
      base: null,
      head: 'string',
      message: 'POST /orders: head has `body.channel` as `string` and requires it; base did not',
      place: { side: 'base', file: 'src/orders/orders.controller.ts', line: 13 },
      callers: [{ id: 'http_out:gateway#src/a.ts:3:1', service: 'gateway', file: 'src/a.ts', line: 3, confidence: 'static', via: 'http_calls' }],
      public: null,
      note: null,
      confidence: 'static',
      key: 'request-property-added-required|orders|POST /orders|body.channel',
    };
    const spec = { specDiffFormatVersion: 2, documents: { base: 1, head: 1 }, changes: [change], summary: { errors: 1, warnings: 0, infos: 0, breaking: 1, uncalled: 0 } };
    const doc = { ...formatFour, diffFormatVersion: 5, spec };
    expect(parseGraphDiff(doc).spec?.changes).toEqual([change]);
    expect(() => parseGraphDiff({ ...doc, spec: { ...spec, changes: [{ ...change, kind: 'route-gone' }] } })).toThrow();
    expect(() => parseGraphDiff({ ...doc, spec: { ...spec, specDiffFormatVersion: 3 } })).toThrow();
    // A diff.json written before P390 holds a format 1 spec, without `use`.
    expect(parseGraphDiff({ ...doc, spec: { ...spec, specDiffFormatVersion: 1 } }).spec?.specDiffFormatVersion).toBe(1);
  });

  it('still reads format 3, with no rules and rules said to be missing (P114)', () => {
    const read = parseGraphDiff(formatThree);
    expect(read.diffFormatVersion).toBe(3);
    expect(read.rules).toEqual(noRules);
    expect(read.spec).toBeNull();
    expect(sectionsMissing(read)).toEqual(['rules', 'spec']);
    // A format-3 document is checked as one: it cannot carry rules it predates.
    expect(() => parseGraphDiff({ ...formatThree, rules: noRules })).toThrow();
  });

  it('checks a rule violation field by field', () => {
    const violation = {
      rule: 'web-not-billing',
      shape: 'forbid',
      severity: 'error',
      key: 'rule|web-not-billing|a|b',
      from: 'a',
      to: 'b',
      fromService: 'web',
      toService: 'billing',
      via: 'hits',
      path: [{ from: 'a', to: 'b', type: 'hits', confidence: 'static' }],
      at: { service: 'web', file: 'src/a.ts', line: 3 },
      confidence: 'static',
      heuristic: false,
      message: 'web requests billing POST /invoices',
    };
    const doc = { ...formatThree, diffFormatVersion: 4, rules: { ...noRules, new: [violation] } };
    expect(parseGraphDiff(doc).spec).toBeNull();
    expect(parseGraphDiff(doc).rules.new).toEqual([violation]);
    expect(() => parseGraphDiff({ ...doc, rules: { ...noRules, new: [{ ...violation, severity: 'fatal' }] } })).toThrow();
  });

  it('still reads format 1, its new sections empty and said to be missing', () => {
    const read = parseGraphDiff(formatOne);
    expect(read.diffFormatVersion).toBe(1);
    expect(read.unresolved).toEqual({ added: [], removed: [] });
    expect(read.joins).toEqual({ lost: [] });
    expect(read.flows).toEqual([]);
    expect(read.rules).toEqual(noRules);
    expect(read.spec).toBeNull();
    expect(sectionsMissing(read)).toEqual(['unresolved', 'joins', 'flows', 'rules', 'spec']);
    expect(sectionsMissing({ diffFormatVersion: 5 })).toEqual([]);
  });

  it('still reads format 2, with no flows and flows said to be missing (P116)', () => {
    const lost = { kind: 'target-gone', caller: 'a', target: 'b', edge: 'http_calls', service: 'x', targetService: 'y', now: 'no-edge', targetRemoved: false };
    const read = parseGraphDiff({ ...formatTwo, joins: { lost: [lost] } });
    expect(read.diffFormatVersion).toBe(2);
    expect(read.joins.lost).toEqual([lost]);
    expect(read.flows).toEqual([]);
    expect(sectionsMissing(read)).toEqual(['flows', 'rules', 'spec']);
    // A format-2 document is checked as one: it cannot carry flows it predates.
    expect(() => parseGraphDiff({ ...formatTwo, flows: [] })).toThrow();
  });

  it('checks a flow step by step', () => {
    const flow = {
      entry: 'entry:orders:http:POST:/orders',
      label: 'POST /orders',
      service: 'orders',
      side: 'both',
      reaches: 1,
      participants: [{ id: 'orders', label: 'orders', kind: 'service', service: 'orders' }],
      steps: [{ status: 'added', kind: 'emits', from: 'orders', to: 'channel:x', label: 'x', confidence: 'static', line: 3 }],
      counts: { same: 0, added: 1, removed: 0, changed: 0 },
    };
    expect(parseGraphDiff({ ...formatThree, flows: [flow] }).flows).toEqual([flow]);
    expect(() => parseGraphDiff({ ...formatThree, flows: [{ ...flow, steps: [{ ...flow.steps[0], status: 'moved' }] }] })).toThrow();
  });

  it('still reads a document of this format written before services could be folders (R235)', () => {
    // The reasons a warning had then, each as it was written.
    const reasons = ['ref-not-found', 'not-a-git-repo', 'node-modules-missing', 'node-modules-linked', 'base-extract-failed', 'dirty-working-tree', 'impact-truncated', 'flows-truncated', 'own-ref-used', 'service-absent', 'pulled-graph-used'];
    const warnings = reasons.map((reason) => ({ reason, service: 'orders', message: 'orders: said', hint: '' }));
    const doc = { ...formatThree, diffFormatVersion: 5, rules: noRules, spec: null, warnings };
    expect(parseGraphDiff(doc).warnings).toEqual(warnings);
    expect(sectionsMissing(parseGraphDiff(doc))).toEqual([]);
  });

  it('refuses a format from a newer flowatlas by name, and a document with no format', () => {
    expect(() => parseGraphDiff({ ...formatOne, diffFormatVersion: 9 })).toThrow(/format 9, written by a newer flowatlas; this one reads formats 1 to 5/);
    expect(() => parseGraphDiff({})).toThrow(/no diffFormatVersion/);
    // A format-1 document is still checked as one: a typo is an error, not a default.
    expect(() => parseGraphDiff({ ...formatOne, extra: true })).toThrow();
  });
});
