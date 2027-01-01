import type { GraphEdge, GraphNode } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { deadChannels, deadEntries, deadJudge, deadJudgedCounts, deadMethods, deadProviders, deadVerdict, JUDGED_TYPES, unresolvedInjectCount } from './dead.js';
import { surveyRoutes } from '../survey.js';
import { buildTestDb, edge, node } from './__fixtures__/test-db.js';

const route = (id: string, over = {}) =>
  node(id, { type: 'entry', kind: 'http', file: 'src/x.ts', line: 1, ...over });

describe('entries nothing reaches', () => {
  it('reads the routes the build already found nobody calls', () => {
    const db = buildTestDb({
      nodes: [route('entry:orders:http:GET:/a'), route('entry:orders:http:GET:/b')],
      edges: [],
      report: { routes: { total: 2, called: 1, uncalled: ['entry:orders:http:GET:/b'], duplicated: [] } },
    });

    const rows = deadEntries(db, db.report());
    db.close();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'entry:orders:http:GET:/b',
      key: 'GET:/b',
      service: 'orders',
    });
    expect(rows[0]!.reason).toContain('may be a public API');
  });

  it('says which kind of row it is, rather than one sentence for four', () => {
    const uncalled = [
      'entry:orders:http:GET:/health',
      'entry:orders:http:GET:/api/_db-status',
      'entry:orders:http:GET:/api/orders/:param/stream',
      'entry:orders:http:GET:/api/tos',
      'entry:orders:http:GET:/api/orders/:param',
    ];
    const db = buildTestDb({
      nodes: uncalled.map((id) => route(id)),
      edges: [],
      report: { routes: { total: 5, called: 0, uncalled, duplicated: [] } },
    });

    const rows = deadEntries(db, db.report(), { publicRoutes: ['GET /api/tos'] });
    db.close();
    const reasonFor = (key: string) => rows.find((row) => row.key === key)?.reason ?? '';
    // The rows the command is for come first, so reading the top of the list
    // and stopping there is reading the findings and stopping there.
    expect(rows.map((row) => row.key)).toEqual([
      'GET:/api/orders/:param',
      'GET:/api/orders/:param/stream',
      'GET:/api/_db-status',
      'GET:/health',
      'GET:/api/tos',
    ]);
    expect(reasonFor('GET:/health')).toContain('probe');
    expect(reasonFor('GET:/api/_db-status')).toContain('probe');
    expect(reasonFor('GET:/api/orders/:param/stream')).toContain('event stream');
    expect(reasonFor('GET:/api/tos')).toContain('declared public');
    // Everything the four do not explain keeps the sentence it always had.
    expect(reasonFor('GET:/api/orders/:param')).toContain('may be a public API');
  });

  it('keeps an ordinary noun from reading as a probe deep in a path', () => {
    // `status` and `metrics` are words a business API uses. Near the root they
    // are a probe; three segments in they are a route somebody wrote.
    const uncalled = [
      'entry:orders:http:GET:/api/orders/:param/status',
      'entry:orders:http:GET:/api/stores/:param/metrics',
      'entry:orders:http:GET:/api/events',
    ];
    const db = buildTestDb({
      nodes: uncalled.map((id) => route(id)),
      edges: [],
      report: { routes: { total: 3, called: 0, uncalled, duplicated: [] } },
    });

    const rows = deadEntries(db, db.report());
    db.close();
    for (const row of rows) expect(row.reason).toContain('may be a public API');
  });

  it('reads a `-status` ending the way it reads a bare `status`', () => {
    // `payment-status` is a noun a real route uses; `_db-status` is not a name
    // anything but a probe wears, so it answers at any depth.
    const uncalled = [
      'entry:orders:http:GET:/api/orders/:param/payment-status',
      'entry:orders:http:GET:/api/_db-status',
    ];
    const db = buildTestDb({
      nodes: uncalled.map((id) => route(id)),
      edges: [],
      report: { routes: { total: 2, called: 0, uncalled, duplicated: [] } },
    });

    const rows = deadEntries(db, db.report());
    db.close();
    const reasonFor = (key: string) => rows.find((row) => row.key === key)?.reason ?? '';
    expect(reasonFor('GET:/api/orders/:param/payment-status')).toContain('may be a public API');
    expect(reasonFor('GET:/api/_db-status')).toContain('probe');
  });

  it('reads only the last segment, so a route below a probe is a route', () => {
    const uncalled = ['entry:orders:http:GET:/api/health/reports/:param'];
    const db = buildTestDb({
      nodes: uncalled.map((id) => route(id)),
      edges: [],
      report: { routes: { total: 1, called: 0, uncalled, duplicated: [] } },
    });

    const rows = deadEntries(db, db.report());
    db.close();
    expect(rows[0]!.reason).toContain('may be a public API');
  });

  it('never reports an entry something outside the graph triggers', () => {
    const db = buildTestDb({
      nodes: [
        node('entry:admin:cron:Job.hourly', { type: 'entry', kind: 'cron', repo: 'admin' }),
        node('entry:bot:bot_command:start', { type: 'entry', kind: 'bot_command', repo: 'bot' }),
      ],
      edges: [],
      report: {
        routes: {
          total: 0,
          called: 0,
          // The build lists only http routes. Handing them over anyway proves
          // the exclusion is this function's own and not something it inherits.
          uncalled: ['entry:admin:cron:Job.hourly', 'entry:bot:bot_command:start'],
          duplicated: [],
        },
      },
    });

    const rows = deadEntries(db, db.report());
    db.close();
    expect(rows).toEqual([]);
  });

  it('reports a handler whose channel nothing publishes to', () => {
    const db = buildTestDb({
      nodes: [
        node('channel:orphan.in', { type: 'channel', label: 'orphan.in' }),
        node('consumer:orders#c:C.on', {
          type: 'consumer',
          meta: { entryId: 'entry:orders:event:orphan.in' },
        }),
        node('entry:orders:event:orphan.in', { type: 'entry', kind: 'event', file: 'src/c.ts', line: 3 }),
      ],
      edges: [edge('channel:orphan.in', 'consumer:orders#c:C.on', { type: 'consumes' })],
      report: {
        channels: { total: 1, linked: 0, noConsumers: [], noProducers: ['channel:orphan.in'] },
      },
    });

    const rows = deadEntries(db, db.report());
    db.close();
    expect(rows.map((row) => row.id)).toEqual(['entry:orders:event:orphan.in']);
    expect(rows[0]!.reason).toBe('channel:orphan.in has no publisher in any repo');
  });

  describe('a handler of several channels, judged over all of them (R254)', () => {
    const ENTRY = 'entry:orders:event:a';
    const HANDLER = 'consumer:orders#c:C.on';
    type Channels = Readonly<Record<string, 'published' | 'silent' | 'apart' | 'unjudged'>>;
    const judged = (channels: Channels, more: { nodes?: GraphNode[]; edges?: GraphEdge[] } = {}) => {
      const names = Object.keys(channels);
      const of = (state: string): string[] => names.filter((name) => channels[name] === state);
      const db = buildTestDb({
        nodes: [
          ...names.map((name) => node(`channel:${name}`, { type: 'channel', label: name })),
          ...[...of('published'), ...of('apart')].map((name) => node(`producer:shop#p:${name}`, { type: 'producer', repo: 'shop' })),
          node(HANDLER, { type: 'consumer', meta: { entryId: ENTRY } }),
          node(ENTRY, { type: 'entry', kind: 'event', file: 'src/c.ts', line: 3 }),
          ...(more.nodes ?? []),
        ],
        edges: [
          ...names.map((name) => edge(`channel:${name}`, HANDLER, { type: 'consumes', ...(channels[name] === 'apart' ? { meta: { notReached: [`producer:shop#p:${name}`] } } : {}) })),
          ...of('published').map((name) => edge(`producer:shop#p:${name}`, `channel:${name}`, { type: 'emits' })),
          ...of('apart').map((name) => edge(`producer:shop#p:${name}`, `channel:${name}`, { type: 'emits', meta: { notReached: [HANDLER] } })),
          edge(HANDLER, ENTRY, { type: 'triggers' }),
          ...(more.edges ?? []),
        ],
        report: { channels: { total: names.length, linked: of('published').length, noConsumers: [], noProducers: [...of('silent'), ...of('apart')].map((name) => `channel:${name}`).sort() } },
      });
      const rows = deadEntries(db, db.report());
      const answers = { entry: deadVerdict(db, db.report(), ENTRY)!, consumer: deadVerdict(db, db.report(), HANDLER)! };
      db.close();
      return { rows, ...answers };
    };

    it('is alive where one is published, whichever of them that is', () => {
      for (const channels of [{ a: 'silent', b: 'published' }, { a: 'published', b: 'silent' }, { a: 'apart', b: 'published' }] as const) {
        const { rows, entry, consumer } = judged(channels);
        expect(rows).toEqual([]);
        expect([entry.verdict, consumer.verdict]).toEqual(['alive', 'alive']);
        expect(entry.evidence.via).toBe(`channel:${Object.entries(channels).find(([, state]) => state === 'published')![0]}`);
      }
    });

    it('is one row where none reaches it, with what is wrong of each, and the answer about it says the same', () => {
      const { rows, entry, consumer } = judged({ a: 'silent', b: 'apart', c: 'silent' });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: ENTRY, verdict: 'dead', evidence: { missing: 'producer', via: 'channel:a' } });
      expect(rows[0]!.reason).toBe('none of the 3 channels it takes brings it a message: channel:a, channel:c have no publisher in any repo; channel:b has publishers, and none of them reaches it: they are on another transport, or no binding leads from their key to its queue');
      for (const answer of [entry, consumer]) expect(answer).toMatchObject({ verdict: 'dead', reason: rows[0]!.reason, evidence: rows[0]!.evidence });
    });

    it('is not known where the build says nothing of one of them', () => {
      const { rows, entry, consumer } = judged({ a: 'silent', b: 'unjudged' });
      expect(rows).toEqual([]);
      expect([entry.verdict, consumer.verdict]).toEqual(['unknown', 'unknown']);
      expect(entry.reason).toContain('channel:b');
    });

    it('is alive where something else runs it, in the list as in the answer', () => {
      const { rows, entry } = judged({ a: 'silent' }, { nodes: [node('shop#src/s.ts:start', { type: 'function', repo: 'shop' })], edges: [edge('shop#src/s.ts:start', ENTRY, { type: 'calls' })] });
      expect(rows).toEqual([]);
      expect(entry).toMatchObject({ verdict: 'alive', reason: 'reached', evidence: { callers: 1 } });
    });
  });

  it('is not known of a handler that takes a channel whose name was not read beside a silent one (R254)', () => {
    const judged = (meta: Record<string, unknown>) => {
      const db = buildTestDb({
        nodes: [node('channel:quiet', { type: 'channel' }), node('consumer:orders#c', { type: 'consumer', meta: { entryId: 'entry:orders:event:quiet', ...meta } }), node('entry:orders:event:quiet', { type: 'entry', kind: 'event' })],
        edges: [edge('channel:quiet', 'consumer:orders#c', { type: 'consumes' }), edge('consumer:orders#c', 'entry:orders:event:quiet', { type: 'triggers' })],
        report: { channels: { total: 1, linked: 0, noConsumers: [], noProducers: ['channel:quiet'] } },
      });
      const said = { listed: deadEntries(db, db.report()).length, answers: ['entry:orders:event:quiet', 'consumer:orders#c'].map((id) => deadVerdict(db, db.report(), id)!) };
      db.close();
      return said;
    };
    expect(judged({})).toMatchObject({ listed: 1, answers: [{ verdict: 'dead' }, { verdict: 'dead' }] });
    const { listed, answers } = judged({ takesUnread: true });
    expect(listed).toBe(0);
    for (const answer of answers) expect(answer).toMatchObject({ verdict: 'unknown', reason: 'it also takes a channel whose name was not read, beside channel:quiet' });
  });

  it('lists a handler no publish reaches without a report too, as it answers of it (R254)', () => {
    const db = buildTestDb({
      nodes: [node('channel:stock', { type: 'channel' }), node('producer:shop#p', { type: 'producer', repo: 'shop' }), node('consumer:orders#c', { type: 'consumer', meta: { entryId: 'entry:orders:event:stock' } }), node('entry:orders:event:stock', { type: 'entry', kind: 'event' })],
      edges: [edge('producer:shop#p', 'channel:stock', { type: 'emits', meta: { notReached: ['consumer:orders#c'] } }), edge('channel:stock', 'consumer:orders#c', { type: 'consumes', meta: { notReached: ['producer:shop#p'] } })],
    });
    const [listed, answer] = [deadEntries(db, undefined), deadVerdict(db, undefined, 'entry:orders:event:stock')!];
    db.close();
    expect(listed.map(({ id, reason }) => [id, reason])).toEqual([['entry:orders:event:stock', answer.reason]]);
    expect(answer.verdict).toBe('dead');
  });

  it('answers a route by the procedure it answers for, as the build lists it (P58)', () => {
    const procedure = (key: string) => node(`entry:orders:rpc:${key}`, { type: 'entry', kind: 'rpc', file: 'src/router.ts', meta: { key, call: 'query', served: ['src/mount.ts'] } });
    const nodes = [
      procedure('order.byId'),
      procedure('order.old'),
      route('entry:orders:http:GET:/order.byId', { meta: { procedure: 'order.byId' } }),
      route('entry:orders:http:GET:/order.old', { meta: { procedure: 'order.old' } }),
      route('entry:orders:http:GET:/rpc/*', { file: 'src/mount.ts', meta: { path: '/rpc/*' } }),
      node('ui_api_call:web#1', { type: 'ui_api_call', repo: 'web' }),
    ];
    const edges = [edge('ui_api_call:web#1', 'entry:orders:rpc:order.byId', { type: 'hits' })];
    const db = buildTestDb({ nodes, edges, report: { routes: surveyRoutes(nodes, edges) } });
    for (const report of [db.report(), undefined]) {
      expect(deadEntries(db, report).map(({ id }) => id)).toEqual(['entry:orders:http:GET:/order.old']);
      for (const id of ['entry:orders:http:GET:/order.byId', 'entry:orders:http:GET:/rpc/*']) expect(deadVerdict(db, report, id)).toMatchObject({ verdict: 'alive', evidence: { callers: 1, caller: 'ui_api_call:web#1', via: 'entry:orders:rpc:order.byId' } });
      expect(deadVerdict(db, report, 'entry:orders:http:GET:/order.old')).toMatchObject({ verdict: 'dead' });
    }
    db.close();
  });

  it('does not call a pattern dead whose publishers are at the channels it selects', () => {
    const pattern = (selects: string[]) => node('channel:orders/#', { type: 'channel', meta: { subscribedPattern: { text: 'orders/#' }, patternSelects: selects } });
    const verdict = (selects: string[]) => {
      const db = buildTestDb({
        nodes: [pattern(selects), node('channel:orders/new', { type: 'channel' }), node('producer:shop#p', { type: 'producer', repo: 'shop' }), node('consumer:orders#c', { type: 'consumer' })],
        edges: [edge('producer:shop#p', 'channel:orders/new', { type: 'emits' }), edge('channel:orders/#', 'consumer:orders#c', { type: 'consumes' })],
      });
      const answer = deadVerdict(db, db.report(), 'channel:orders/#')!;
      db.close();
      return answer;
    };
    expect(verdict(['channel:orders/new'])).toMatchObject({ verdict: 'alive', evidence: { callers: 1, caller: 'producer:shop#p' } });
    expect(verdict([]).verdict).toBe('dead');
  });

  it('answers a GraphQL field by the rule it is listed by', () => {
    const field = (id: string, meta: Record<string, unknown>) => node(`entry:orders:graphql:${id}`, { type: 'entry', kind: 'graphql', meta });
    const fields = [field('Query.order', { returns: 'Order' }), field('Order.lines', { field: true, type: 'Order' }), field('Query.old', { returns: 'Old' }), field('Old.lines', { field: true, type: 'Old' })];
    const db = buildTestDb({
      nodes: [...fields, node('http_out:web#1', { type: 'http_out', repo: 'web' })],
      edges: [edge('http_out:web#1', fields[0]!.id, { type: 'http_calls' })],
    });
    const listed = deadEntries(db, db.report());
    const answers = fields.map(({ id }) => deadVerdict(db, db.report(), id)!);
    db.close();
    expect(listed.map((row) => row.key).sort()).toEqual(['Old.lines', 'Query.old']);
    expect(answers.map(({ verdict }) => verdict)).toEqual(['alive', 'alive', ...listed.map((row) => row.verdict)]);
  });

  it('narrows to one service when asked', () => {
    const db = buildTestDb({
      nodes: [route('entry:orders:http:GET:/a'), route('entry:gateway:http:GET:/b', { repo: 'gateway' })],
      edges: [],
      report: {
        routes: {
          total: 2,
          called: 0,
          uncalled: ['entry:orders:http:GET:/a', 'entry:gateway:http:GET:/b'],
          duplicated: [],
        },
      },
    });

    const rows = deadEntries(db, db.report(), { service: 'gateway' });
    db.close();
    expect(rows.map((row) => row.id)).toEqual(['entry:gateway:http:GET:/b']);
  });
});

describe('channels missing an end', () => {
  it('names the services on the side that exists', () => {
    const db = buildTestDb({
      nodes: [
        node('channel:audit.log', { type: 'channel', label: 'audit.log' }),
        node('producer:orders#a:1:1', { type: 'producer' }),
        node('channel:orphan.in', { type: 'channel', label: 'orphan.in' }),
        node('consumer:billing#b:B.on', { type: 'consumer', repo: 'billing' }),
      ],
      edges: [
        edge('producer:orders#a:1:1', 'channel:audit.log', { type: 'emits' }),
        edge('channel:orphan.in', 'consumer:billing#b:B.on', { type: 'consumes' }),
      ],
      report: {
        channels: {
          total: 2,
          linked: 0,
          noConsumers: ['channel:audit.log'],
          noProducers: ['channel:orphan.in'],
        },
      },
    });

    const rows = deadChannels(db, db.report());
    db.close();
    expect(rows).toEqual([
      {
        id: 'channel:audit.log',
        producers: ['orders'],
        consumers: [],
        reason: 'no consumer in any repo',
        verdict: 'dead',
        evidence: { missing: 'consumer' },
      },
      {
        id: 'channel:orphan.in',
        producers: [],
        consumers: ['billing'],
        reason: 'no producer in any repo',
        verdict: 'dead',
        evidence: { missing: 'producer' },
      },
    ]);
  });

  it('says both things about a channel with neither end', () => {
    const db = buildTestDb({
      nodes: [node('channel:silent', { type: 'channel', label: 'silent' })],
      edges: [],
      report: {
        channels: { total: 1, linked: 0, noConsumers: ['channel:silent'], noProducers: ['channel:silent'] },
      },
    });

    const rows = deadChannels(db, db.report());
    db.close();
    expect(rows[0]!.reason).toBe('no consumer in any repo; no producer in any repo');
    expect(rows[0]!.evidence).toEqual({ missing: 'both' });
  });

  it('says when the consumer it could not read is a browser holding a stream', () => {
    // The service publishes and also answers a subscription. "No consumer in
    // any repo" there reads as "delete the publisher", and the screens that
    // consume it go dark (R22).
    const db = buildTestDb({
      nodes: [
        node('channel:order:*:created', { type: 'channel', label: 'order:*:created' }),
        node('producer:orders#a:1:1', { type: 'producer', repo: 'orders' }),
        node('entry:orders:http:GET:/orders/:param/stream', {
          type: 'entry',
          kind: 'http',
          repo: 'orders',
        }),
        node('ui_api_call:web#s.ts:1:1', { type: 'ui_api_call', kind: 'sse', repo: 'web' }),
      ],
      edges: [
        edge('producer:orders#a:1:1', 'channel:order:*:created', { type: 'emits' }),
        edge('ui_api_call:web#s.ts:1:1', 'entry:orders:http:GET:/orders/:param/stream', {
          type: 'hits',
        }),
      ],
      report: {
        channels: { total: 1, linked: 0, noConsumers: ['channel:order:*:created'], noProducers: [] },
      },
    });

    const rows = deadChannels(db, db.report());
    db.close();
    expect(rows[0]?.reason).toBe(
      'no consumer in any repo; orders serves 1 event stream, whose consumers are not read yet',
    );
    // Its consumer may be a browser holding the stream open: the graph's silence says nothing (P95).
    expect(rows[0]).toMatchObject({ verdict: 'unknown', evidence: { missing: 'consumer', outside: 'stream' } });
  });

  it('counts the routes held open, not the screens holding them', () => {
    // Two screens subscribing to one stream are one route. Counting the
    // subscriptions would say a service serves more streams than it declares.
    const db = buildTestDb({
      nodes: [
        node('channel:order:*:created', { type: 'channel', label: 'order:*:created' }),
        node('producer:orders#a:1:1', { type: 'producer', repo: 'orders' }),
        node('entry:orders:http:GET:/orders/:param/stream', {
          type: 'entry',
          kind: 'http',
          repo: 'orders',
        }),
        node('ui_api_call:web#a.ts:1:1', { type: 'ui_api_call', kind: 'sse', repo: 'web' }),
        node('ui_api_call:web#b.ts:1:1', { type: 'ui_api_call', kind: 'sse', repo: 'web' }),
      ],
      edges: [
        edge('producer:orders#a:1:1', 'channel:order:*:created', { type: 'emits' }),
        edge('ui_api_call:web#a.ts:1:1', 'entry:orders:http:GET:/orders/:param/stream', {
          type: 'hits',
        }),
        edge('ui_api_call:web#b.ts:1:1', 'entry:orders:http:GET:/orders/:param/stream', {
          type: 'hits',
        }),
      ],
      report: {
        channels: { total: 1, linked: 0, noConsumers: ['channel:order:*:created'], noProducers: [] },
      },
    });

    const rows = deadChannels(db, db.report());
    db.close();
    expect(rows[0]?.reason).toBe(
      'no consumer in any repo; orders serves 1 event stream, whose consumers are not read yet',
    );
  });
});

describe('providers nothing injects', () => {
  const provider = (id: string, over = {}) =>
    node(id, { type: 'provider', kind: 'injectable', file: 'src/p.ts', line: 1, ...over });

  it('reports one nothing injects and nothing calls into', () => {
    const db = buildTestDb({
      nodes: [
        provider('orders#src/p.ts:Unused'),
        provider('orders#src/p.ts:Used'),
        node('orders#src/p.ts:Used.run'),
        provider('orders#src/p.ts:Caller'),
      ],
      edges: [edge('orders#src/p.ts:Caller', 'orders#src/p.ts:Used', { type: 'injects' })],
    });

    const rows = deadProviders(db);
    db.close();
    expect(rows.map((row) => row.id)).toEqual(['orders#src/p.ts:Caller', 'orders#src/p.ts:Unused']);
  });

  it('never reports a controller or a class from a library', () => {
    const db = buildTestDb({
      nodes: [
        provider('orders#src/c.ts:OrdersController', { kind: 'controller' }),
        provider('orders#node_modules/@nestjs/config:ConfigService', { kind: 'external' }),
      ],
      edges: [],
    });

    const rows = deadProviders(db);
    db.close();
    expect(rows).toEqual([]);
  });

  it('never reports a provider its module exports', () => {
    const db = buildTestDb({
      nodes: [
        provider('orders#src/p.ts:Shared', { label: 'Shared' }),
        node('orders#src/app.module.ts:AppModule', {
          type: 'module',
          meta: { exports: ['Shared'] },
        }),
      ],
      edges: [],
    });

    const rows = deadProviders(db);
    db.close();
    expect(rows).toEqual([]);
  });

  it('never reports a class a route hands work to', () => {
    const db = buildTestDb({
      nodes: [
        provider('orders#src/p.ts:Handler'),
        node('orders#src/p.ts:Handler.run'),
        node('entry:orders:http:GET:/a', { type: 'entry', kind: 'http' }),
      ],
      edges: [edge('entry:orders:http:GET:/a', 'orders#src/p.ts:Handler.run', { type: 'handles' })],
    });

    const rows = deadProviders(db);
    db.close();
    expect(rows).toEqual([]);
  });

  it('points at the bootstrap file when no module registers the class at all', () => {
    const db = buildTestDb({
      nodes: [
        provider('orders#src/f.ts:Filter', { label: 'Filter' }),
        provider('orders#src/p.ts:Listed', { label: 'Listed' }),
        node('orders#src/app.module.ts:AppModule', {
          type: 'module',
          meta: { providers: ['Listed'] },
        }),
      ],
      edges: [],
    });

    const rows = deadProviders(db);
    db.close();
    // The container never builds the first one, so whatever wires it does so
    // somewhere this graph does not reach.
    expect(rows[0]!.reason).toContain('no module registers it either');
    expect(rows[1]!.reason).not.toContain('no module registers it');
  });

  it('says how many injects the service could not resolve, so a row can be doubted', () => {
    const db = buildTestDb({
      nodes: [node('orders#src/p.ts:Unused', { type: 'provider', kind: 'injectable' })],
      edges: [],
      unresolved: [
        { reason: 'di-token-unknown', file: 'src/x.ts', line: 1, service: 'orders' },
        { reason: 'dynamic-config-key', file: 'src/y.ts', line: 2, service: 'orders' },
      ],
    });

    const rows = deadProviders(db);
    const count = unresolvedInjectCount(db);
    db.close();
    expect(rows[0]!.reason).toContain('orders has 1 unresolved injects');
    expect(count).toBe(1);
  });
});

/**
 * Routes something outside the project calls, told from the routes nobody
 * calls (P91): each rule, what the configuration adds, and what it takes away.
 */
describe('routes called from outside the project', () => {
  const uncalledIn = (nodes: ReturnType<typeof route>[], edges: ReturnType<typeof edge>[] = [], nearMissed?: Record<string, string[]>) =>
    buildTestDb({
      nodes,
      edges,
      report: {
        routes: {
          total: nodes.length,
          called: 0,
          uncalled: nodes.filter((each) => each.type === 'entry').map((each) => each.id),
          duplicated: [],
          ...(nearMissed === undefined ? {} : { nearMissed }),
        },
      },
    });
  const handled = (id: string, handler: string) => edge(id, handler, { type: 'handles' });

  it('reads a probe, a webhook, a callback and a well-known address by their path', () => {
    const db = uncalledIn([
      route('entry:orders:http:GET:/healthz'),
      route('entry:orders:http:POST:/webhooks/payments'),
      route('entry:orders:http:GET:/oauth/callback'),
      route('entry:orders:http:GET:/.well-known/openid-configuration'),
      route('entry:orders:http:POST:/payments/notify'),
    ]);
    const rows = deadEntries(db, db.report());
    db.close();
    expect(rows.map((row) => `${row.key} ${row.class} ${row.role ?? ''} ${row.why}`)).toEqual([
      'GET:/.well-known/openid-configuration infrastructure discovery path /.well-known/openid-configuration',
      'GET:/healthz infrastructure probe path /healthz',
      'GET:/oauth/callback infrastructure callback path /oauth/callback',
      'POST:/payments/notify infrastructure webhook path /payments/notify',
      'POST:/webhooks/payments infrastructure webhook path /webhooks/payments',
    ]);
  });

  it('keeps a list a screen reads as a route, whatever it is called', () => {
    const db = uncalledIn([route('entry:orders:http:GET:/users/:param/notifications')]);
    const rows = deadEntries(db, db.report());
    db.close();
    expect(rows.map((row) => row.class)).toEqual(['actionable']);
  });

  it('reads a probe decorator, and a handler or controller named for what it answers', () => {
    const db = uncalledIn(
      [
        route('entry:orders:http:GET:/ready', { meta: { method: 'GET', path: '/ready', decorators: [{ name: 'HealthCheck', args: [] }] } }),
        route('entry:orders:http:POST:/stripe', { meta: { method: 'POST', path: '/stripe', controller: 'PaymentsController' } }),
        route('entry:orders:http:GET:/up', { meta: { method: 'GET', path: '/up', controller: 'HealthController' } }),
        route('entry:orders:http:GET:/settings/hooks-list', { meta: { method: 'GET', path: '/settings/hooks-list', controller: 'SettingsController' } }),
        node('orders#src/p.ts:PaymentsController.stripeWebhook', { label: 'PaymentsController.stripeWebhook' }),
        node('orders#src/s.ts:SettingsController.fetchWebhookSettings', { label: 'SettingsController.fetchWebhookSettings' }),
      ],
      [
        handled('entry:orders:http:POST:/stripe', 'orders#src/p.ts:PaymentsController.stripeWebhook'),
        handled('entry:orders:http:GET:/settings/hooks-list', 'orders#src/s.ts:SettingsController.fetchWebhookSettings'),
      ],
    );
    const rows = deadEntries(db, db.report());
    db.close();
    expect(rows.map((row) => `${row.key} ${row.class} ${row.why}`)).toEqual([
      'GET:/settings/hooks-list actionable no caller read',
      'GET:/ready infrastructure decorator @HealthCheck',
      'GET:/up infrastructure name HealthController',
      'POST:/stripe infrastructure name stripeWebhook',
    ]);
  });

  it('adds what the configuration names, and drops the built-in rules when told to', () => {
    const nodes = [
      route('entry:orders:http:POST:/inbound/sms'),
      route('entry:orders:http:GET:/ping'),
      route('entry:orders:http:GET:/admin/sync', { meta: { method: 'GET', path: '/admin/sync', decorators: [{ name: 'Scheduled', args: [] }] } }),
      route('entry:orders:http:GET:/admin/flush', { meta: { method: 'GET', path: '/admin/flush', controller: 'OpsController' } }),
    ];
    const infrastructure = { paths: ['POST /inbound/*'], decorators: ['Scheduled'], names: ['OpsController'], builtIn: true };
    const db = uncalledIn(nodes);
    const configured = deadEntries(db, db.report(), { infrastructure });
    const plain = deadEntries(db, db.report(), { infrastructure: { ...infrastructure, builtIn: false } });
    db.close();
    expect(configured.map((row) => `${row.key} ${row.role ?? row.class} ${row.why}`)).toEqual([
      'GET:/admin/flush configured dead.infrastructure.names OpsController',
      'GET:/admin/sync configured dead.infrastructure.decorators @Scheduled',
      'GET:/ping probe path /ping',
      'POST:/inbound/sms configured dead.infrastructure.paths POST /inbound/*',
    ]);
    expect(plain.find((row) => row.key === 'GET:/ping')?.class).toBe('actionable');
    expect(plain.filter((row) => row.role === 'configured')).toHaveLength(3);
  });

  it('reads a route the code declares public as declared, never as dead evidence', () => {
    const db = uncalledIn([
      route('entry:orders:http:GET:/terms', { meta: { method: 'GET', path: '/terms', publicNote: 'shown before sign-in' } }),
    ]);
    const rows = deadEntries(db, db.report());
    db.close();
    expect(rows.map((row) => `${row.class} ${row.why}`)).toEqual(['declared @flowatlas-public shown before sign-in']);
  });

  it('calls a route a partly read request could reach likely-dead, names the request, and ranks it after the dead', () => {
    const db = uncalledIn(
      [
        route('entry:orders:http:GET:/items/:param/price'),
        route('entry:orders:http:GET:/items/export'),
        route('entry:orders:http:GET:/healthz'),
        node('ui_api_call:web#src/a.ts:9:3', { type: 'ui_api_call', repo: 'web', file: 'src/a.ts', line: 9, meta: { path: '/items/:param/${…}' } }),
      ],
      [],
      { 'entry:orders:http:GET:/items/:param/price': ['ui_api_call:web#src/a.ts:9:3'] },
    );
    const rows = deadEntries(db, db.report());
    const onlyActionable = deadEntries(db, db.report(), { class: 'actionable' });
    db.close();
    expect(rows.map((row) => `${row.key} ${row.confidence}`)).toEqual([
      'GET:/items/export dead',
      'GET:/items/:param/price likely-dead',
      'GET:/healthz dead',
    ]);
    expect(rows[1]?.evidence?.couldHit).toEqual([{ call: 'ui_api_call:web#src/a.ts:9:3', path: '/items/:param/${…}', file: 'src/a.ts', line: 9 }]);
    expect(onlyActionable.map((row) => row.key)).toEqual(['GET:/items/export', 'GET:/items/:param/price']);
  });
});

/**
 * A verdict with its evidence (P95): what `dead` claims about one node, and
 * what could make the claim wrong.
 */
describe('verdicts', () => {
  const report = (uncalled: string[], extra: Record<string, unknown> = {}) => ({
    routes: { total: uncalled.length, called: 0, uncalled, duplicated: [], ...extra },
  });

  it('says dead where nothing reaches a route and nothing that could is unread', () => {
    const db = buildTestDb({ nodes: [route('entry:orders:http:GET:/export')], edges: [], report: report(['entry:orders:http:GET:/export']) });
    const answer = deadVerdict(db, db.report(), 'entry:orders:http:GET:/export');
    db.close();
    expect(answer).toMatchObject({ verdict: 'dead', class: 'actionable', evidence: {} });
  });

  it('says likely-dead with the call that could hit it, read off the report rather than matched again', () => {
    const db = buildTestDb({
      nodes: [
        route('entry:orders:http:GET:/items/:param/price'),
        node('ui_api_call:web#src/a.ts:9:3', { type: 'ui_api_call', repo: 'web', file: 'src/a.ts', line: 9, meta: { path: '/items/:param/${…}' } }),
      ],
      edges: [],
      report: report(['entry:orders:http:GET:/items/:param/price'], {
        nearMissed: { 'entry:orders:http:GET:/items/:param/price': ['ui_api_call:web#src/a.ts:9:3'] },
      }),
    });
    const answer = deadVerdict(db, db.report(), 'entry:orders:http:GET:/items/:param/price');
    db.close();
    expect(answer?.verdict).toBe('likely-dead');
    expect(answer?.evidence.couldHit).toEqual([{ call: 'ui_api_call:web#src/a.ts:9:3', path: '/items/:param/${…}', file: 'src/a.ts', line: 9 }]);
  });

  it('says unknown where a call that found no route is one segment off it, and names the difference', () => {
    const shipped = route('entry:orders:http:POST:/orders/:param/ship', { meta: { method: 'POST', path: '/orders/:param/ship' } });
    const archived = route('entry:orders:http:POST:/orders/:param/archive', { meta: { method: 'POST', path: '/orders/:param/archive' } });
    const db = buildTestDb({
      nodes: [
        shipped,
        archived,
        node('http_out:gateway#src/c.ts:4:1', { type: 'http_out', repo: 'gateway', file: 'src/c.ts', line: 4, meta: { method: 'POST', path: '/orders/ship', targetService: 'orders' } }),
        node('http_out:gateway#src/c.ts:9:1', { type: 'http_out', repo: 'gateway', file: 'src/c.ts', line: 9, meta: { method: 'POST', path: '/orders/:param/cancel' } }),
      ],
      edges: [],
      unresolved: [
        { service: 'gateway', file: 'src/c.ts', line: 4, reason: 'target-route-not-found', message: 'target service orders has no route POST /orders/ship', symbol: 'http_out:gateway#src/c.ts:4:1' },
        { service: 'gateway', file: 'src/c.ts', line: 9, reason: 'target-route-not-found', message: 'target service orders has no route POST /orders/:param/cancel', symbol: 'http_out:gateway#src/c.ts:9:1' },
      ],
      report: report([shipped.id, archived.id]),
    });
    const ship = deadVerdict(db, db.report(), shipped.id);
    const rows = deadEntries(db, db.report());
    db.close();
    expect(ship?.verdict).toBe('unknown');
    // Both calls are one segment off it: the one that leaves the value out, and the one that names another verb.
    expect(ship?.evidence.oneOff).toEqual([
      { call: 'http_out:gateway#src/c.ts:4:1', asks: 'POST /orders/ship', differs: ':param left out', file: 'src/c.ts', line: 4 },
      { call: 'http_out:gateway#src/c.ts:9:1', asks: 'POST /orders/:param/cancel', differs: 'cancel for ship', file: 'src/c.ts', line: 9 },
    ]);
    // The list says the same, and ranks the calls one segment off after the dead.
    expect(rows.map((row) => `${row.key} ${row.verdict} ${row.evidence?.oneOff?.[0]?.differs ?? ''}`)).toEqual([
      'POST:/orders/:param/archive unknown cancel for archive',
      'POST:/orders/:param/ship unknown :param left out',
    ]);
  });

  it('says unknown, outside, for a way in something outside the graph triggers and for infrastructure', () => {
    const db = buildTestDb({
      nodes: [node('entry:orders:cron:nightly', { type: 'entry', kind: 'cron' }), route('entry:orders:http:GET:/healthz')],
      edges: [],
      report: report(['entry:orders:http:GET:/healthz']),
    });
    const cron = deadVerdict(db, db.report(), 'entry:orders:cron:nightly');
    const probe = deadVerdict(db, db.report(), 'entry:orders:http:GET:/healthz');
    db.close();
    expect(cron).toMatchObject({ verdict: 'unknown', evidence: { outside: 'cron' } });
    expect(probe).toMatchObject({ verdict: 'unknown', class: 'infrastructure', evidence: { outside: 'probe' } });
  });

  it('says alive with one caller, and how many, for a route, a class and a method something reaches', () => {
    const db = buildTestDb({
      nodes: [
        route('entry:orders:http:GET:/a'),
        node('orders#src/s.ts:Svc', { type: 'provider', kind: 'injectable', label: 'Svc', file: 'src/s.ts', line: 1 }),
        node('orders#src/s.ts:Svc.used'),
        node('orders#src/s.ts:Svc.unused'),
        node('orders#src/c.ts:Ctl.list'),
        node('http_out:web#1', { type: 'http_out', repo: 'web' }),
      ],
      edges: [
        edge('http_out:web#1', 'entry:orders:http:GET:/a', { type: 'http_calls' }),
        edge('entry:orders:http:GET:/a', 'orders#src/c.ts:Ctl.list', { type: 'handles' }),
        edge('orders#src/c.ts:Ctl.list', 'orders#src/s.ts:Svc.used'),
      ],
      report: report([]),
    });
    const routeAnswer = deadVerdict(db, db.report(), 'entry:orders:http:GET:/a');
    const svc = deadVerdict(db, db.report(), 'orders#src/s.ts:Svc');
    const unused = deadVerdict(db, db.report(), 'orders#src/s.ts:Svc.unused');
    const providers = deadProviders(db);
    const methods = deadMethods(db);
    db.close();
    expect(routeAnswer).toMatchObject({ verdict: 'alive', evidence: { callers: 1, caller: 'http_out:web#1' } });
    expect(svc).toMatchObject({ verdict: 'alive', evidence: { callers: 1, caller: 'orders#src/c.ts:Ctl.list' } });
    // Not listed among the dead classes, since a method of it is reached.
    expect(providers).toEqual([]);
    // A method nothing calls on a class that is used: a call the reading could not type may reach it (I3).
    expect(unused).toMatchObject({ verdict: 'likely-dead', evidence: { classReached: true } });
    expect(methods.map((row) => `${row.id} ${row.verdict}`)).toEqual(['orders#src/s.ts:Svc.unused likely-dead']);
  });

  it('judges many nodes with one judge exactly as one at a time (P364)', () => {
    const db = buildTestDb({
      nodes: [
        route('entry:orders:http:GET:/a'),
        route('entry:orders:http:GET:/b'),
        node('orders#src/s.ts:Svc', { type: 'provider', kind: 'injectable', label: 'Svc', file: 'src/s.ts', line: 1 }),
        node('orders#src/s.ts:Svc.used'),
        node('orders#src/s.ts:Svc.unused'),
        node('orders#src/c.ts:Ctl.list'),
        node('channel:order.created', { type: 'channel', label: 'order.created' }),
        node('http_out:web#1', { type: 'http_out', repo: 'web' }),
        node('orders#src/t.ts:table', { type: 'table' }),
      ],
      edges: [
        edge('http_out:web#1', 'entry:orders:http:GET:/a', { type: 'http_calls' }),
        edge('entry:orders:http:GET:/a', 'orders#src/c.ts:Ctl.list', { type: 'handles' }),
        edge('orders#src/c.ts:Ctl.list', 'orders#src/s.ts:Svc.used'),
      ],
      report: report(['entry:orders:http:GET:/b']),
    });
    const ids = ['entry:orders:http:GET:/a', 'entry:orders:http:GET:/b', 'orders#src/s.ts:Svc', 'orders#src/s.ts:Svc.unused', 'channel:order.created', 'orders#src/t.ts:table', 'missing'];
    const judge = deadJudge(db, db.report());
    const together = ids.map((id) => judge(id));
    const alone = ids.map((id) => deadVerdict(db, db.report(), id));
    db.close();
    expect(together).toEqual(alone);
    expect(together.map((answer) => answer?.verdict)).toEqual(['alive', 'dead', 'alive', 'likely-dead', 'dead', 'unknown', undefined]);
    expect(JUDGED_TYPES).not.toContain('table');
  });

  it('says dead for a method on a class nothing reaches, and likely-dead where injects did not resolve', () => {
    const db = buildTestDb({
      nodes: [
        node('orders#src/s.ts:Lost', { type: 'provider', kind: 'injectable', label: 'Lost' }),
        node('orders#src/s.ts:Lost.run'),
      ],
      edges: [],
    });
    const run = deadVerdict(db, db.report(), 'orders#src/s.ts:Lost.run');
    db.close();
    expect(run?.verdict).toBe('dead');

    const doubted = buildTestDb({
      nodes: [node('orders#src/s.ts:Lost', { type: 'provider', kind: 'injectable', label: 'Lost' })],
      edges: [],
      unresolved: [{ service: 'orders', file: 'src/m.ts', line: 1, reason: 'di-token-unknown', message: 'unknown token' }],
    });
    const lost = deadVerdict(doubted, doubted.report(), 'orders#src/s.ts:Lost');
    const listed = deadProviders(doubted);
    doubted.close();
    expect(lost).toMatchObject({ verdict: 'likely-dead', evidence: { unresolvedInjects: 1 } });
    expect(listed.map((row) => row.verdict)).toEqual(['likely-dead']);
  });

  it('answers a controller by its routes, and a channel by its ends', () => {
    const db = buildTestDb({
      nodes: [
        node('orders#src/c.ts:Ctl', { type: 'provider', kind: 'controller', label: 'Ctl' }),
        node('orders#src/c.ts:Ctl.list'),
        route('entry:orders:http:GET:/list'),
        node('channel:order.archived', { type: 'channel', label: 'order.archived' }),
        node('producer:orders#a:1:1', { type: 'producer' }),
      ],
      edges: [
        edge('entry:orders:http:GET:/list', 'orders#src/c.ts:Ctl.list', { type: 'handles' }),
        edge('producer:orders#a:1:1', 'channel:order.archived', { type: 'emits' }),
      ],
      report: {
        ...report(['entry:orders:http:GET:/list']),
        channels: { total: 1, linked: 0, noConsumers: ['channel:order.archived'], noProducers: [] },
      },
    });
    const controller = deadVerdict(db, db.report(), 'orders#src/c.ts:Ctl');
    const channel = deadVerdict(db, db.report(), 'channel:order.archived');
    const missing = deadVerdict(db, db.report(), 'nothing:here');
    db.close();
    expect(controller).toMatchObject({ verdict: 'dead', evidence: { via: 'entry:orders:http:GET:/list' } });
    expect(channel).toMatchObject({ verdict: 'dead', evidence: { missing: 'consumer' } });
    expect(missing).toBeUndefined();
  });
});

describe('a screen the router registers (P363)', () => {
  const nodes = [
    node('entry:web:screen:/map', { type: 'entry', kind: 'screen', label: '/map' }),
    node('entry:web:screen:/archive', { type: 'entry', kind: 'screen', label: '/archive' }),
    node('web#src/map.ts:MapComponent', { type: 'ui_component', label: 'MapComponent' }),
    node('web#src/archive.ts:ArchiveComponent', { type: 'ui_component', label: 'ArchiveComponent' }),
    node('web#src/badge.ts:BadgeComponent', { type: 'ui_component', label: 'BadgeComponent' }),
    node('web#src/linked.ts:LinkedComponent', { type: 'ui_component', label: 'LinkedComponent' }),
    node('web#src/page.tsx:Page', { type: 'function', label: 'Page' }),
    node('ui_action:web#src/side.html:3:8', { type: 'ui_action', kind: 'route' }),
  ];
  const edges = [
    edge('entry:web:screen:/map', 'web#src/map.ts:MapComponent', { type: 'handles' }),
    edge('entry:web:screen:/map', 'web#src/page.tsx:Page', { type: 'handles' }),
    edge('entry:web:screen:/archive', 'web#src/archive.ts:ArchiveComponent', { type: 'handles' }),
    edge('ui_action:web#src/side.html:3:8', 'web#src/map.ts:MapComponent', { type: 'triggers' }),
    edge('ui_action:web#src/side.html:3:8', 'web#src/linked.ts:LinkedComponent', { type: 'triggers' }),
  ];

  it('answers a routed component alive at its address, saying whether a link to it was read', () => {
    const db = buildTestDb({ nodes, edges });
    const map = deadVerdict(db, db.report(), 'web#src/map.ts:MapComponent');
    const archive = deadVerdict(db, db.report(), 'web#src/archive.ts:ArchiveComponent');
    const page = deadVerdict(db, db.report(), 'web#src/page.tsx:Page');
    const linked = deadVerdict(db, db.report(), 'web#src/linked.ts:LinkedComponent');
    const badge = deadVerdict(db, db.report(), 'web#src/badge.ts:BadgeComponent');
    const entry = deadVerdict(db, db.report(), 'entry:web:screen:/archive');
    const listed = deadEntries(db, db.report());
    db.close();
    expect(map).toMatchObject({ verdict: 'alive', reason: 'routed at /map; 1 link read lands on it', evidence: { routedAt: ['/map'], links: 1 } });
    expect(archive).toMatchObject({ verdict: 'alive', reason: 'routed at /archive; no link to it was read', evidence: { via: 'entry:web:screen:/archive', links: 0 } });
    expect(page).toMatchObject({ verdict: 'alive', evidence: { routedAt: ['/map'] } });
    expect(linked).toMatchObject({ verdict: 'alive', evidence: { callers: 1 } });
    // No route, link or template that renders it by its tag (P370): code handing it on as a value still may.
    expect(badge).toMatchObject({ verdict: 'likely-dead', evidence: {} });
    expect(entry).toMatchObject({ verdict: 'unknown', reason: 'a screen is opened at its address from outside the graph; no link to it was read' });
    // A screen is never a route nobody calls.
    expect(listed).toEqual([]);
  });

  it('says a component a template renders by its tag is reached through the one that renders it (P370)', () => {
    const rendered = [
      ...edges,
      edge('web#src/map.ts:MapComponent', 'web#src/badge.ts:BadgeComponent', { type: 'calls', meta: { renders: 'app-badge' } }),
    ];
    const db = buildTestDb({ nodes, edges: rendered });
    const badge = deadVerdict(db, db.report(), 'web#src/badge.ts:BadgeComponent');
    db.close();
    expect(badge).toMatchObject({ verdict: 'alive', reason: 'a link, a navigation or a parent reaches it' });
  });

  it('says unreferenced of a component and a method whose name the repository writes nowhere else (P370)', () => {
    const marked = [
      ...nodes.filter((item) => item.id !== 'web#src/badge.ts:BadgeComponent'),
      node('web#src/badge.ts:BadgeComponent', { type: 'ui_component', label: 'BadgeComponent', meta: { unreferenced: true } }),
      node('web#src/api.ts:ApiService', { type: 'provider', label: 'ApiService' }),
      node('web#src/api.ts:ApiService.one', { type: 'method', label: 'ApiService.one' }),
      node('web#src/api.ts:ApiService.legacy', { type: 'method', label: 'ApiService.legacy', meta: { unreferenced: true } }),
      node('web#src/api.ts:ApiService.spare', { type: 'method', label: 'ApiService.spare' }),
    ];
    const used = [...edges, edge('web#src/map.ts:MapComponent', 'web#src/api.ts:ApiService', { type: 'injects' })];
    const db = buildTestDb({ nodes: marked, edges: used });
    const badge = deadVerdict(db, db.report(), 'web#src/badge.ts:BadgeComponent');
    const legacy = deadVerdict(db, db.report(), 'web#src/api.ts:ApiService.legacy');
    const spare = deadVerdict(db, db.report(), 'web#src/api.ts:ApiService.spare');
    db.close();
    expect(badge).toMatchObject({ verdict: 'likely-dead', evidence: { unreferenced: true } });
    expect(legacy).toMatchObject({ verdict: 'likely-dead', evidence: { classReached: true, unreferenced: true } });
    expect(legacy?.reason).toContain('written nowhere else');
    // A name written somewhere: a call through a receiver the reading could not type may be the one.
    expect(spare).toMatchObject({ verdict: 'likely-dead', evidence: { classReached: true } });
    expect(spare?.evidence.unreferenced).toBeUndefined();
  });
});

describe("a route nothing calls that hands its request to a bot's code (P400)", () => {
  const bot = (verb: string) =>
    buildTestDb({
      nodes: [
        route(`entry:shop:http:${verb}:/tg/:param`, { repo: 'shop', label: `${verb} /tg/:param`, meta: { method: verb, path: '/tg/:param', controller: 'ChatHookController' } }),
        node('shop#src/hook.ts:ChatHookController.receive', { repo: 'shop', type: 'method', label: 'ChatHookController.receive', file: 'src/hook.ts' }),
        node('shop#src/bot.ts:ChatBot.handleUpdate', { repo: 'shop', type: 'method', label: 'ChatBot.handleUpdate', file: 'src/bot.ts' }),
        node('shop#src/bot.ts:ChatBot.reply', { repo: 'shop', type: 'method', label: 'ChatBot.reply', file: 'src/bot.ts' }),
        node('entry:shop:bot_command:stock', { repo: 'shop', type: 'entry', kind: 'bot_command', file: 'src/bot.ts', line: 9 }),
      ],
      edges: [
        edge(`entry:shop:http:${verb}:/tg/:param`, 'shop#src/hook.ts:ChatHookController.receive', { type: 'handles' }),
        edge('shop#src/hook.ts:ChatHookController.receive', 'shop#src/bot.ts:ChatBot.handleUpdate'),
        edge('entry:shop:bot_command:stock', 'shop#src/bot.ts:ChatBot.reply', { type: 'handles' }),
      ],
      report: { routes: { total: 1, called: 0, uncalled: [`entry:shop:http:${verb}:/tg/:param`], duplicated: [] } },
    });

  it("is the bot's way in, reached from outside: infrastructure, its verdict unknown, as impact counts it a bot", () => {
    const db = bot('POST');
    const [row] = deadEntries(db, db.report());
    db.close();
    expect(row).toMatchObject({ class: 'infrastructure', role: 'bot', verdict: 'unknown', why: 'hands its request to ChatBot.handleUpdate (src/bot.ts)', evidence: { outside: 'bot' } });
    expect(row?.reason).toContain("the bot's webhook");
  });

  it('stays dead where the route only reads: a bot platform posts its updates', () => {
    const db = bot('GET');
    const [row] = deadEntries(db, db.report());
    db.close();
    expect(row).toMatchObject({ class: 'actionable', verdict: 'dead' });
  });
});

describe('how many each list judged (P419)', () => {
  it('counts the routes, fields and handlers the entries list reads, by kind, in the service, and none an outside trigger pulls', () => {
    const db = buildTestDb({
      nodes: [
        route('entry:orders:http:GET:/a'),
        route('entry:orders:http:GET:/b'),
        node('entry:orders:graphql:Query.orders', { type: 'entry', kind: 'graphql' }),
        node('entry:orders:cron:Job.hourly', { type: 'entry', kind: 'cron' }),
        node('entry:orders:ws:prices', { type: 'entry', kind: 'ws' }),
        route('entry:gateway:http:GET:/c', { repo: 'gateway' }),
        node('channel:orders.in', { type: 'channel', label: 'orders.in' }),
        node('consumer:orders#c:C.on', { type: 'consumer', meta: { entryId: 'entry:orders:event:orders.in' } }),
        node('entry:orders:event:orders.in', { type: 'entry', kind: 'event' }),
      ],
      edges: [edge('channel:orders.in', 'consumer:orders#c:C.on', { type: 'consumes' })],
      report: { routes: { total: 3, called: 2, uncalled: ['entry:orders:http:GET:/b'], duplicated: [] } },
    });
    // Two routes, the field and the handler, each by its kind; the cron job and a socket message are never judged.
    expect(deadJudgedCounts(db, db.report(), 'entries', { service: 'orders' })).toEqual({ http: 2, graphql: 1, event: 1 });
    expect(deadJudgedCounts(db, db.report(), 'entries')).toEqual({ http: 3, graphql: 1, event: 1 });
    // Without a report no handler is judged, as the list reads none.
    expect(deadJudgedCounts(db, undefined, 'entries', { service: 'orders' })).toEqual({ http: 2, graphql: 1 });
    db.close();
  });

  it('counts the channels with an end in the service, and the classes but the controllers', () => {
    const db = buildTestDb({
      nodes: [
        node('channel:audit.log', { type: 'channel', label: 'audit.log' }),
        node('producer:orders#a:1:1', { type: 'producer' }),
        node('channel:billing.in', { type: 'channel', label: 'billing.in' }),
        node('consumer:billing#b:B.on', { type: 'consumer', repo: 'billing' }),
        node('orders#src/p.ts:Used', { type: 'provider', kind: 'injectable' }),
        node('orders#src/c.ts:OrdersController', { type: 'provider', kind: 'controller' }),
        node('orders#src/p.ts:Used.run'),
      ],
      edges: [
        edge('producer:orders#a:1:1', 'channel:audit.log', { type: 'emits' }),
        edge('channel:billing.in', 'consumer:billing#b:B.on', { type: 'consumes' }),
      ],
      report: { channels: { total: 2, linked: 0, noConsumers: ['channel:audit.log'], noProducers: ['channel:billing.in'] } },
    });
    expect(deadJudgedCounts(db, db.report(), 'channels', { service: 'orders' })).toEqual({ channels: 1 });
    expect(deadJudgedCounts(db, db.report(), 'channels')).toEqual({ channels: 2 });
    expect(deadJudgedCounts(db, undefined, 'channels')).toEqual({ channels: 0 });
    expect(deadJudgedCounts(db, db.report(), 'providers', { service: 'orders' })).toEqual({ providers: 1 });
    expect(deadJudgedCounts(db, db.report(), 'methods', { service: 'orders' })).toEqual({ methods: 1 });
    db.close();
  });
});
