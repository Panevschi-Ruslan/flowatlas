import {
  SCHEMA_VERSION,
  parseConfig,
  type FlowatlasConfig,
  type GraphEdge,
  type GraphNode,
  type RepoGraph,
  type TypeEntry,
} from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { linkGraphs } from './link.js';
import type { TypeVersion } from './merge.js';

const FIXED = '2026-01-01T00:00:00.000Z';

const config = (over: Partial<Parameters<typeof parseConfig>[0]> = {}): FlowatlasConfig =>
  parseConfig({
    services: [
      { name: 'gateway', repo: './gateway', type: 'nestjs' },
      { name: 'orders', repo: './orders', type: 'nestjs', baseUrlEnv: ['ORDERS_URL'] },
    ],
    sharedPackages: ['@fx/contracts'],
    ...over,
  } as Parameters<typeof parseConfig>[0]);

const graph = (repo: string, over: Partial<RepoGraph> = {}): RepoGraph => ({
  schemaVersion: SCHEMA_VERSION,
  repo,
  generatedAt: FIXED,
  nodes: [],
  edges: [],
  types: {},
  unresolved: [],
  ...over,
});

const node = (id: string, repo: string, over: Partial<GraphNode> = {}): GraphNode => ({
  id,
  type: 'method',
  label: id,
  repo,
  ...over,
});

const route = (repo: string, method: string, path: string): GraphNode =>
  node(`entry:${repo}:http:${method}:${path}`, repo, {
    type: 'entry',
    kind: 'http',
    label: `${method} ${path}`,
    meta: { method, path },
  });

const call = (
  repo: string,
  id: string,
  meta: Record<string, unknown>,
): GraphNode => node(id, repo, { type: 'http_out', label: id, meta });

const edge = (from: string, to: string, type: GraphEdge['type']): GraphEdge => ({
  from,
  to,
  type,
  confidence: 'static',
});

const type = (over: Partial<TypeEntry> = {}): TypeEntry => ({
  name: 'OrderDto',
  kind: 'object',
  declaredIn: 'node_modules/@fx/contracts/index.d.ts',
  structuralHash: 'aaa',
  fields: [],
  ...over,
});

interface ServiceOf {
  name: string;
  repo: string;
  type: string;
}

const link = (graphs: RepoGraph[], cfg = config()) =>
  linkGraphs(graphs, cfg, { builtAt: FIXED });

/** A gateway that calls one route on `orders`, with the caller wired up. */
const callerGraph = (over: { meta?: Record<string, unknown>; markers?: unknown[] } = {}) =>
  graph('gateway', {
    nodes: [
      node('gateway#client.ts:Client.fetch', 'gateway', {
        ...(over.markers === undefined ? {} : { meta: { markers: over.markers } }),
      }),
      call('gateway', 'http_out:gateway#client.ts:10:1', {
        method: 'GET',
        path: '/orders/:param',
        baseUrlEnv: 'ORDERS_URL',
        ...over.meta,
      }),
    ],
    edges: [edge('gateway#client.ts:Client.fetch', 'http_out:gateway#client.ts:10:1', 'calls')],
  });

const ordersGraph = () =>
  graph('orders', { nodes: [route('orders', 'GET', '/orders/:param')] });

describe('merging', () => {
  it('keeps one channel node for every repository that touches it', () => {
    const channel = (repo: string, adapter: string): GraphNode =>
      node('channel:order.created', repo, {
        type: 'channel',
        label: 'order.created',
        meta: { channelKind: 'topic', adapters: [adapter] },
      });
    const { project } = link([
      graph('orders', { nodes: [channel('orders', 'kafka')] }),
      graph('billing', { nodes: [channel('billing', 'rabbitmq')] }),
    ]);

    const channels = project.nodes.filter((item) => item.type === 'channel');
    expect(channels).toHaveLength(1);
    expect(channels[0]?.meta?.['adapters']).toEqual(['kafka', 'rabbitmq']);
  });

  it('reports an id two repositories both produced', () => {
    const clash = (repo: string, file: string): GraphNode =>
      node('shared#thing', repo, { file });
    const { project } = link([
      graph('orders', { nodes: [clash('orders', 'a.ts')] }),
      graph('billing', { nodes: [clash('billing', 'b.ts')] }),
    ]);

    const row = project.unresolved.find((item) => item.reason === 'duplicate-node-id');
    expect(row?.message).toBe('shared#thing was produced by both orders and billing');
    expect(project.nodes.filter((item) => item.id === 'shared#thing')).toHaveLength(1);
  });

  it('tags every unresolved row with the repository it came from', () => {
    const { project } = link([
      graph('orders', {
        unresolved: [{ file: 'a.ts', line: 1, reason: 'channel-dynamic' }],
      }),
    ]);
    expect(project.unresolved[0]?.service).toBe('orders');
  });

  it('sorts nodes, edges and types whatever order the repositories arrive in', () => {
    const graphs = [
      graph('orders', {
        nodes: [node('orders#b', 'orders'), node('orders#a', 'orders')],
        edges: [edge('orders#b', 'orders#a', 'calls')],
        types: { 'type:orders#B': type({ name: 'B' }), 'type:orders#A': type({ name: 'A' }) },
      }),
      graph('billing', { nodes: [node('billing#a', 'billing')] }),
    ];
    const forward = link(graphs);
    const backward = link([...graphs].reverse());

    expect(forward.project.nodes.map((item) => item.id)).toEqual([
      'billing#a',
      'orders#a',
      'orders#b',
    ]);
    expect(JSON.stringify(forward.project)).toBe(JSON.stringify(backward.project));
  });
});

describe('types from a shared package', () => {
  it('merges them into one entry and marks where they came from', () => {
    const shared = { 'type:@fx/contracts#OrderDto': type() };
    const { project, report } = link([
      graph('gateway', { types: shared }),
      graph('orders', { types: shared }),
    ]);

    expect(Object.keys(project.types)).toEqual(['type:@fx/contracts#OrderDto']);
    expect(project.types['type:@fx/contracts#OrderDto']?.meta?.['sharedPackage']).toBe(
      '@fx/contracts',
    );
    expect(report.types).toEqual({ total: 1, sharedPackage: 1 });
  });

  it('keeps both readings when two repositories disagree about the shape', () => {
    const { project } = link([
      graph('gateway', { types: { 'type:@fx/contracts#OrderDto': type({ structuralHash: 'aaa' }) } }),
      graph('orders', { types: { 'type:@fx/contracts#OrderDto': type({ structuralHash: 'bbb' }) } }),
    ]);

    const versions = project.types['type:@fx/contracts#OrderDto']?.meta?.[
      'versions'
    ] as TypeVersion[];
    expect(versions.map((item) => item.structuralHash)).toEqual(['aaa', 'bbb']);
  });

  describe('of which one service reads the annotations (R235)', () => {
    const id = 'type:@fx/contracts#OrderDto';
    const fields = (isOptional: boolean): TypeEntry['fields'] => [{ name: 'coupon', type: 'string', optional: isOptional }];
    const annotated = type({ structuralHash: 'read', fields: fields(true), meta: { declared: { shape: 's', text: 't', annotated: true } } });
    const plain = type({ structuralHash: 'plain', fields: fields(false), meta: { declared: { shape: 's', text: 't' } } });
    const merged = (...entries: TypeEntry[]): TypeEntry | undefined => link(entries.map((entry, at) => graph(`service-${at}`, { types: { [id]: entry } }))).project.types[id];

    it('is what that one says, with what the others have beside it, in whichever order they come', () => {
      for (const [entries, others] of [
        [[annotated, plain], ['service-1']],
        [[plain, annotated], ['service-0']],
        [[plain, plain, annotated], ['service-0', 'service-1']],
      ] as const) {
        const found = merged(...entries);
        expect([found?.structuralHash, found?.fields]).toEqual(['read', fields(true)]);
        expect(found?.meta).toEqual({ sharedPackage: '@fx/contracts', plain: { in: others, fields: fields(false), structuralHash: 'plain' } });
      }
    });

    it('is the same as its declaration file', () => {
      const file = type({ structuralHash: 'plain', fields: fields(false), meta: { declared: { shape: 's' } } });
      expect(merged(annotated, file)?.meta?.['versions']).toBeUndefined();
    });

    it('is another copy where its text or its shape is another, or was not read to the end', () => {
      const text = type({ structuralHash: 'plain', fields: fields(false), meta: { declared: { shape: 's', text: 'other' } } });
      const file = type({ structuralHash: 'plain', fields: fields(false), meta: { declared: { shape: 'other' } } });
      const leads = type({ structuralHash: 'plain', fields: fields(false), meta: { declared: { shape: 'other', text: 't' } } });
      const open = type({ structuralHash: 'plain', fields: fields(false), meta: { declared: { shape: 's', text: 't', open: true } } });
      for (const other of [text, file, leads]) {
        for (const entries of [[annotated, other], [plain, annotated, other], [other, annotated]]) {
          expect(merged(...entries)?.meta?.['versions']).toHaveLength(2);
        }
      }
      expect(merged(annotated, open)?.meta?.['versions']).toHaveLength(2);
      // A declaration file that fits two copies does not make one of them.
      const fits = type({ structuralHash: 'plain', fields: fields(false), meta: { declared: { shape: 's' } } });
      expect(merged(fits, annotated, text)?.meta?.['versions']).toHaveLength(2);
    });
  });

  describe('that services read out of one file (R235)', () => {
    const id = 'type:@fx/contracts#OrderDto';
    const place = ['..', '..', 'packages/order.ts'].join('/');
    const away = ['..', '..', 'packages/money.ts'].join('/');
    const beside = ['..', '..', 'packages/beside.ts'].join('/');
    const [web, api, jobs] = ['web', 'api', 'jobs'].map((name) => ({ name, repo: `./apps/${name}`, type: 'nestjs' })) as [ServiceOf, ServiceOf, ServiceOf];
    /** `place` leads to every other file but those that say they are beside it. */
    const filesOf = (states: Record<string, string>): object => {
      const leads = Object.fromEntries(Object.keys(states).filter((each) => each !== place && each !== beside).map((each) => [each, each]));
      return Object.fromEntries(Object.entries(states).map(([each, state]) => [each, each === place ? [state, leads] : [state]]));
    };
    const readingOf = (service: ServiceOf, shape: string, declaredFiles: object, declared: object = {}): RepoGraph =>
      graph(service.name, { meta: { declaredFiles }, types: { [id]: type({ structuralHash: shape, meta: { declared: { shape, text: shape, file: place, ...declared } } }) } });
    const reading = (service: ServiceOf, shape: string, states: Record<string, string>, declared: object = {}): RepoGraph => readingOf(service, shape, filesOf(states), declared);
    const versions = (services: ServiceOf[], ...graphs: RepoGraph[]): unknown => linkGraphs(graphs, config({ services })).project.types[id]?.meta?.['versions'];

    it('is one type in one state, whatever each made of it', () => {
      expect(versions([web, api], reading(web, 'strict', { [place]: '1', [away]: '1' }), reading(api, 'loose', { [place]: '1', [away]: '1' }, { open: true, annotated: true }))).toBeUndefined();
      // A file only one of them could follow is no other state.
      expect(versions([web, api], reading(web, 'strict', { [place]: '1' }), reading(api, 'loose', { [place]: '1', [away]: '1' }))).toBeUndefined();
      // Nor is a file this one does not lead to.
      expect(versions([web, api], reading(web, 'strict', { [place]: '1', [beside]: '1' }), reading(api, 'loose', { [place]: '1', [beside]: '2' }))).toBeUndefined();
    });

    it('is two where the file, or one it leads to, had something else in it', () => {
      for (const states of [{ [place]: '2', [away]: '1' }, { [place]: '1', [away]: '2' }]) {
        expect(versions([web, api], reading(web, 'one', { [place]: '1', [away]: '1' }), reading(api, 'other', states))).toHaveLength(2);
      }
      expect(versions([web, api], reading(web, 'one', { [place]: '1' }), reading(api, 'other', {}))).toHaveLength(2);
    });

    it('is two where an import led each to another file or another version, and one where it led only one of them anywhere', () => {
      const found = (one: object, other: object): unknown => versions([web, api], readingOf(web, 'one', one), readingOf(api, 'other', other));
      const importing = (to: unknown, rest: object = {}): object => ({ [place]: ['1', { './line': beside, ...(to === undefined ? {} : { '@lib/money': to }) }], [beside]: ['1'], ...rest });
      const [first, second] = [importing(away, { [away]: ['1'] }), importing(`${away}x`, { [`${away}x`]: ['2'] })];
      expect(found(first, second)).toHaveLength(2);
      expect(found(first, first)).toBeUndefined();
      expect(found(first, importing(undefined))).toBeUndefined();
      expect(found(importing(['v1']), importing(['v2']))).toHaveLength(2);
      expect(found(importing(['v1']), first)).toHaveLength(2);
      // One version of a package, wherever each has it; its files are compared where both entered them.
      expect(found(importing(['v1', away], { [away]: ['1'] }), importing(['v1', `${away}x`], { [`${away}x`]: ['1'] }))).toBeUndefined();
      expect(found(importing(['v1', away], { [away]: ['1'] }), importing(['v1', away], { [away]: ['2'] }))).toHaveLength(2);
      // One place, from services at two depths.
      const deep = ['..', '..', '..', 'packages/order.ts'].join('/');
      const jobsAt = { ...jobs, repo: './apps/back/jobs' };
      const deeper = (to: string): RepoGraph => readingOf(jobsAt, 'other', { [deep]: ['1', { '@lib/money': `../${to}` }] }, { file: deep });
      expect(versions([web, jobsAt], readingOf(web, 'one', first), deeper(away))).toBeUndefined();
      expect(versions([web, jobsAt], readingOf(web, 'one', first), deeper(`${away}x`))).toHaveLength(2);
    });

    it('is two where both reached what differs, also each on a way of its own', () => {
      const [left, right] = [`${beside}l`, `${beside}r`];
      const through = (by: string, specifier: string, state: string, isJoined = true): object => ({ [place]: ['1', { [specifier]: by }], [by]: ['1', isJoined ? { './money': away } : {}], [away]: [state] });
      const found = (one: object, other: object): unknown => versions([web, api], readingOf(web, 'one', one), readingOf(api, 'other', other));
      expect(found(through(left, 'l', '1'), through(right, 'r', '2'))).toHaveLength(2);
      expect(found(through(left, 'l', '1'), through(right, 'r', '1'))).toBeUndefined();
      expect(found(through(left, 'l', '1'), through(right, 'r', '2', false))).toBeUndefined();
      // Each reached one file that differs, and neither the one the other did.
      const crossed = (mine: string, others: string, state: string): object => ({ [place]: ['1', { [mine]: mine }], [beside]: ['1', { [others]: others }], [mine]: [state], [others]: [state] });
      expect(found(crossed(left, right, '1'), crossed(right, left, '2'))).toBeUndefined();
      // Behind a circle of files.
      const circle = (state: string): object => ({ [place]: ['1', { l: left }], [left]: ['1', { o: place, m: away }], [away]: [state] });
      expect(found(circle('1'), circle('2'))).toHaveLength(2);
      expect(found(circle('1'), circle('1'))).toBeUndefined();
    });

    it('has a third service in the state it fits, and in one of its own where it fits none', () => {
      const states = (...each: Array<Record<string, string>>): unknown => versions([web, api, jobs], ...[web, api, jobs].map((service, at) => reading(service, `${at}`, each[at] as Record<string, string>)));
      const [one, two] = [{ [place]: '1', [away]: '1' }, { [place]: '1', [away]: '2' }];
      expect(states(one, two, two)).toHaveLength(2);
      expect(states(one, two, { [place]: '1', [away]: '3' })).toHaveLength(3);
      // The first could not follow what the other two differ in.
      expect(states({ [place]: '1' }, one, two)).toHaveLength(2);
    });

    it('is compared as before with one of a graph from before there were states', () => {
      const before = (service: ServiceOf, shape: string): RepoGraph => graph(service.name, { types: { [id]: type({ structuralHash: shape }) } });
      const now = (service: ServiceOf, shape: string): RepoGraph => reading(service, shape, { [place]: '1' });
      for (const [one, other] of [[before(web, 'a'), now(api, 'b')], [now(web, 'a'), before(api, 'b')], [before(web, 'a'), before(api, 'b')]] as const) {
        expect(versions([web, api], one, other)).toEqual([{ repo: 'web', structuralHash: 'a' }, { repo: 'api', structuralHash: 'b' }].map((each) => expect.objectContaining({ structuralHash: each.structuralHash })));
      }
      for (const [one, other] of [[before(web, 'a'), now(api, 'a')], [now(web, 'a'), before(api, 'a')]] as const) expect(versions([web, api], one, other)).toBeUndefined();
    });

    it('is two in two repositories that have the file at one place', () => {
      const apart = [{ ...web, repo: './one/apps/web' }, { ...api, repo: './two/apps/api' }];
      expect(versions(apart, reading(web, 'one', { [place]: '1' }), reading(api, 'other', { [place]: '1' }))).toHaveLength(2);
    });

    it('is a copy of what either reading of the file is a copy of', () => {
      const there = { ...jobs, repo: './other/apps/jobs' };
      const graphs = [reading(web, 'strict', { [place]: '1' }), reading(api, 'loose', { [place]: '1' }), reading(there, 'loose', { [place]: '1' })];
      expect(versions([web, api, there], ...graphs)).toBeUndefined();
      expect(versions([web, api, there], ...[...graphs].reverse())).toBeUndefined();
    });

    it('leaves no path in the joined graph', () => {
      const own = { 'type:web#Item': type({ name: 'Item', meta: { declared: { shape: 's', at: 'libs/item.ts', file: place } } }) };
      const { project } = linkGraphs([graph('web', { meta: { declaredFiles: { [place]: ['1'] } }, types: own })], config({ services: [web] }));
      expect(project.types['type:web#Item']?.meta?.['declared']).toEqual({ shape: 's', at: 'libs/item.ts', reading: expect.stringMatching(/^[0-9a-f]{16}$/) });
    });
  });

  it('leaves a type each repository declares for itself alone', () => {
    const { project, report } = link([
      graph('gateway', { types: { 'type:gateway#InvoiceDto': type({ name: 'InvoiceDto' }) } }),
      graph('orders', { types: { 'type:orders#InvoiceDto': type({ name: 'InvoiceDto' }) } }),
    ]);
    expect(Object.keys(project.types)).toHaveLength(2);
    expect(report.types.sharedPackage).toBe(0);
  });
});

describe('joining a call to a route', () => {
  it('follows the settings key the address is rooted at', () => {
    const { project, report } = link([callerGraph(), ordersGraph()]);
    const joined = project.edges.filter((item) => item.type === 'http_calls');

    expect(joined).toHaveLength(1);
    expect(joined[0]?.confidence).toBe('static');
    expect(joined[0]?.meta).toEqual({ via: 'baseUrlEnv', targetService: 'orders' });
    expect(report.httpOut.linked).toBe(1);
  });

  it('is no stronger than a route read from an application its type did not prove', () => {
    // R142 reads a route off an application recognised from what the source
    // states when its type is not installed, and marks the route `heuristic`.
    // A join that finds that route by a settings key it read in full is still
    // only as strong as the route it lands on.
    const guessed = route('orders', 'GET', '/orders/:param');
    guessed.meta = { ...guessed.meta, confidence: 'heuristic' };
    const { project } = link([callerGraph(), graph('orders', { nodes: [guessed] })]);
    const joined = project.edges.filter((item) => item.type === 'http_calls');

    expect(joined).toHaveLength(1);
    expect(joined[0]?.confidence).toBe('heuristic');
  });

  it('ignores a confidence a route claims that is not on the ladder', () => {
    const odd = route('orders', 'GET', '/orders/:param');
    odd.meta = { ...odd.meta, confidence: 'toString' };
    const { project } = link([callerGraph(), graph('orders', { nodes: [odd] })]);
    expect(project.edges.find((item) => item.type === 'http_calls')?.confidence).toBe('static');
  });

  it('says which service was meant when the route is gone', () => {
    const gone = callerGraph({ meta: { method: 'POST', path: '/orders/:param/cancel' } });
    const { project, report } = link([gone, ordersGraph()]);

    expect(project.edges.filter((item) => item.type === 'http_calls')).toHaveLength(0);
    expect(report.httpOut.noRoute).toBe(1);
    expect(report.unresolved[0]?.reason).toBe('target-route-not-found');
    expect(report.unresolved[0]?.message).toBe(
      'target service orders has no route POST /orders/:param/cancel',
    );
  });

  it('names the verbs a path does answer when only the verb is wrong', () => {
    const wrongVerb = callerGraph({ meta: { method: 'DELETE' } });
    const { report } = link([wrongVerb, ordersGraph()]);
    expect(report.unresolved[0]?.hint).toContain('That path answers GET.');
  });

  it('refuses to guess when a settings key names no service', () => {
    const unknown = callerGraph({ meta: { baseUrlEnv: 'PAYMENTS_URL' } });
    const { report } = link([unknown, ordersGraph()]);

    expect(report.httpOut.unknownEnv).toBe(1);
    expect(report.unresolved[0]?.message).toBe('no service declares PAYMENTS_URL');
  });

  it('asks each service claiming the same settings key, and refuses to guess where none serves the request', () => {
    const both = parseConfig({
      services: [
        { name: 'gateway', repo: './gateway', type: 'nestjs' },
        { name: 'orders', repo: './orders', type: 'nestjs', baseUrlEnv: ['ORDERS_URL'] },
        { name: 'legacy', repo: './legacy', type: 'nestjs', baseUrlEnv: ['ORDERS_URL'] },
      ],
      sharedPackages: [],
    });
    // The one claimant serving it is the join, a guess (P319).
    const served = link([callerGraph(), ordersGraph()], both);
    expect(served.project.edges.filter((item) => item.type === 'http_calls').map((item) => [item.to, item.confidence])).toEqual([['entry:orders:http:GET:/orders/:param', 'heuristic']]);

    const { report } = link([callerGraph({ meta: { path: '/missing' } }), ordersGraph()], both);
    expect(report.httpOut.unknownEnv).toBe(1);
    expect(report.unresolved[0]?.message).toBe('ORDERS_URL is declared on services orders and legacy');
  });

  it('refuses to choose between two routes that answer equally', () => {
    const ambiguous = callerGraph({ meta: { path: '/a/x/x' } });
    const twoWays = graph('orders', {
      nodes: [route('orders', 'GET', '/a/:param/x'), route('orders', 'GET', '/a/x/:param')],
    });
    const { project, report } = link([ambiguous, twoWays]);

    expect(project.edges.filter((item) => item.type === 'http_calls')).toHaveLength(0);
    expect(report.httpOut.ambiguous).toBe(1);
    expect(report.unresolved[0]?.reason).toBe('ambiguous-route');
  });

  /**
   * Two applications of one service both serving the address is not a route
   * claimed twice (R119).
   *
   * The call still cannot be placed — which of them answers a request from
   * outside is decided by how they are deployed and written in no source — but the
   * row says a different thing, because a reader told to make the path more
   * specific when nothing is wrong with the path spends the afternoon on it.
   */
  it('says which applications answer, rather than blaming the route', () => {
    const inApplication = (application: string, path: string): GraphNode =>
      node(`entry:orders@${application}:http:GET:${path}`, 'orders', {
        type: 'entry',
        kind: 'http',
        label: `GET ${path} (${application})`,
        meta: { method: 'GET', path, application },
      });
    const asking = callerGraph({ meta: { path: '/health' } });
    const twoApplications = graph('orders', {
      nodes: [inApplication('ApiModule', '/health'), inApplication('WorkerModule', '/health')],
    });
    const { project, report } = link([asking, twoApplications]);

    expect(project.edges.filter((item) => item.type === 'http_calls')).toHaveLength(0);
    expect(report.httpOut.ambiguous).toBe(1);
    expect(report.unresolved[0]?.reason).toBe('ambiguous-route-application');
    expect(report.unresolved[0]?.message).toContain('ApiModule, WorkerModule');
  });

  it('takes the spelled-out route over the one with a hole, and says so', () => {
    const literal = callerGraph({ meta: { path: '/orders/latest' } });
    const both = graph('orders', {
      nodes: [route('orders', 'GET', '/orders/:param'), route('orders', 'GET', '/orders/latest')],
    });
    const { project } = link([literal, both]);
    const joined = project.edges.find((item) => item.type === 'http_calls');

    expect(joined?.to).toBe('entry:orders:http:GET:/orders/latest');
    expect(String(joined?.meta?.['note'])).toContain('entry:orders:http:GET:/orders/:param');
  });

  it('counts a call to a third party as such and joins nothing', () => {
    const third = callerGraph({ meta: { baseUrlEnv: undefined, host: 'api.stripe.com' } });
    const { report } = link([third, ordersGraph()]);
    expect(report.httpOut).toMatchObject({ total: 1, external: 1, linked: 0 });
  });

  it('counts a call whose address is built at run time as dynamic', () => {
    const dynamic = callerGraph({ meta: { baseUrlEnv: undefined, path: undefined } });
    const { report } = link([dynamic, ordersGraph()]);
    expect(report.httpOut).toMatchObject({ total: 1, dynamic: 1, linked: 0 });
  });
});

describe('an annotation that says where a call goes', () => {
  const marker = (service: string, route: string) => [{ name: 'CallsService', args: [service, route] }];

  it('joins a call no address could be read from', () => {
    const annotated = callerGraph({
      meta: { baseUrlEnv: undefined, path: undefined },
      markers: marker('orders', 'GET /orders/:param'),
    });
    const { project, report } = link([annotated, ordersGraph()]);
    const joined = project.edges.filter((item) => item.type === 'http_calls');

    expect(joined).toHaveLength(1);
    expect(joined[0]?.confidence).toBe('marker');
    expect(joined[0]?.meta?.['via']).toBe('marker');
    expect(report.httpOut).toMatchObject({ linked: 1, byMarker: 1, dynamic: 0 });
  });

  it('wins over what the settings key would have said, and adds no second edge', () => {
    const disagreeing = callerGraph({ markers: marker('orders', 'POST /orders') });
    const orders = graph('orders', {
      nodes: [route('orders', 'GET', '/orders/:param'), route('orders', 'POST', '/orders')],
    });
    const { project } = link([disagreeing, orders]);
    const joined = project.edges.filter((item) => item.type === 'http_calls');

    expect(joined).toHaveLength(1);
    expect(joined[0]?.to).toBe('entry:orders:http:POST:/orders');
  });

  it('falls back to the settings key when it names a service nobody configured', () => {
    const wrong = callerGraph({ markers: marker('nope', 'GET /orders/:param') });
    const { project, report } = link([wrong, ordersGraph()]);

    expect(project.edges.filter((item) => item.type === 'http_calls')).toHaveLength(1);
    expect(report.httpOut).toMatchObject({ linked: 1, byMarker: 0 });
    expect(report.unresolved.map((item) => item.reason)).toContain('marker-service-unknown');
  });

  it('falls back to the settings key when it names a route that is gone', () => {
    const wrong = callerGraph({ markers: marker('orders', 'GET /gone') });
    const { project, report } = link([wrong, ordersGraph()]);

    expect(project.edges.filter((item) => item.type === 'http_calls')).toHaveLength(1);
    expect(report.unresolved.map((item) => item.reason)).toContain('marker-route-not-found');
  });
});

describe('the report', () => {
  it('puts every outgoing call in exactly one bucket', () => {
    const gateway = graph('gateway', {
      nodes: [
        call('gateway', 'http_out:gateway#a', {
          method: 'GET',
          path: '/orders/:param',
          baseUrlEnv: 'ORDERS_URL',
        }),
        call('gateway', 'http_out:gateway#b', {
          method: 'POST',
          path: '/gone',
          baseUrlEnv: 'ORDERS_URL',
        }),
        call('gateway', 'http_out:gateway#c', { method: 'GET', path: '/x', baseUrlEnv: 'NOPE_URL' }),
        call('gateway', 'http_out:gateway#d', { method: 'GET', host: 'api.stripe.com' }),
        call('gateway', 'http_out:gateway#e', { method: 'GET' }),
      ],
    });
    const { httpOut } = link([gateway, ordersGraph()]).report;

    expect(httpOut.total).toBe(5);
    expect(
      httpOut.linked +
        httpOut.unknownEnv +
        httpOut.noRoute +
        httpOut.ambiguous +
        httpOut.external +
        httpOut.dynamic,
    ).toBe(httpOut.total);
    expect(httpOut.byMarker).toBeLessThanOrEqual(httpOut.linked);
  });

  it('accounts for every channel exactly once', () => {
    const channel = (repo: string, name: string): GraphNode =>
      node(`channel:${name}`, repo, { type: 'channel', label: name });
    const producer = node('orders#pub', 'orders', { type: 'producer' });
    const consumer = node('billing#sub', 'billing', { type: 'consumer' });
    const { report, project } = link([
      graph('orders', {
        nodes: [channel('orders', 'order.created'), channel('orders', 'order.archived'), producer],
        edges: [
          edge('orders#pub', 'channel:order.created', 'emits'),
          edge('orders#pub', 'channel:order.archived', 'emits'),
        ],
      }),
      graph('billing', {
        nodes: [channel('billing', 'order.created'), channel('billing', 'invoice.requested'), consumer],
        edges: [
          edge('channel:order.created', 'billing#sub', 'consumes'),
          edge('channel:invoice.requested', 'billing#sub', 'consumes'),
        ],
      }),
    ]);

    expect(report.channels.total).toBe(3);
    expect(report.channels.linked).toBe(1);
    expect(report.channels.noConsumers).toEqual(['channel:order.archived']);
    expect(report.channels.noProducers).toEqual(['channel:invoice.requested']);
    expect(
      report.channels.linked + report.channels.noConsumers.length + report.channels.noProducers.length,
    ).toBe(report.channels.total);
    expect(project.nodes.find((item) => item.id === 'channel:order.created')?.meta).toMatchObject({
      producers: 1,
      consumers: 1,
    });
  });

  it('lists the routes nothing reaches', () => {
    const { report } = link([
      callerGraph(),
      graph('orders', {
        nodes: [route('orders', 'GET', '/orders/:param'), route('orders', 'GET', '/quiet')],
      }),
    ]);
    expect(report.routes).toMatchObject({ total: 2, called: 1, uncalled: ['entry:orders:http:GET:/quiet'] });
  });

  it('lists a route two handlers claim', () => {
    const claimed = graph('orders', {
      nodes: [
        route('orders', 'GET', '/a/:param'),
        node('orders#one', 'orders'),
        node('orders#two', 'orders'),
      ],
      edges: [
        edge('entry:orders:http:GET:/a/:param', 'orders#one', 'handles'),
        edge('entry:orders:http:GET:/a/:param', 'orders#two', 'handles'),
      ],
    });
    expect(link([claimed]).report.routes.duplicated).toEqual(['entry:orders:http:GET:/a/:param']);
  });

  it('carries the services the configuration named, read or not', () => {
    const { project } = linkGraphs([ordersGraph()], config(), {
      builtAt: FIXED,
      services: [
        {
          name: 'gateway',
          repo: './gateway',
          type: 'angular',
          extractor: null,
          skipped: 'no-extractor',
          nodes: 0,
          edges: 0,
          types: 0,
          unresolved: 0,
          durationMs: 0,
        },
      ],
    });
    expect(project.services.find((item) => item.name === 'gateway')?.skipped).toBe('no-extractor');
  });

  it('says of each service whether the values are out of the code it quotes, as its own graph does (R264)', () => {
    const said = (...graphs: RepoGraph[]) => linkGraphs(graphs, config()).project.services.map(({ name, valuesLeftOut }) => [name, valuesLeftOut]);
    expect(said(graph('gateway', { valuesLeftOut: true }), graph('orders'))).toEqual([['gateway', true], ['orders', undefined]]);
    // One with no graph quotes nothing.
    expect(said(graph('orders', { valuesLeftOut: true }))).toEqual([['gateway', true], ['orders', true]]);
  });
});

describe('a graph from an older version of the tool', () => {
  it('is refused rather than half read', () => {
    const stale = { ...graph('orders'), schemaVersion: SCHEMA_VERSION - 1 };
    expect(() => link([stale])).toThrow(
      `graph.json of orders: the graph was built by an older flowatlas (schema ${SCHEMA_VERSION - 1}); this one reads schema ${SCHEMA_VERSION}`,
    );
  });
});

/**
 * A repository's graph an earlier version wrote, pulled or left where its
 * repository could not be read again, holds what that version kept of an
 * address (R247).
 */
describe('an address with a user name and a password in a graph an earlier version wrote (R247)', () => {
  const ADDRESS = 'http://user:secret@orders.example.test/orders/7';
  const old = () => {
    const gateway = callerGraph({ meta: { url: ADDRESS, host: 'user:secret@orders.example.test', baseUrlDefault: ADDRESS } });
    return {
      ...gateway,
      nodes: [...gateway.nodes, call('gateway', 'http_out:gateway#client.ts:20:1', { method: 'GET', url: 'http://user:secret@away.example.test/x', path: '/x', host: 'user:secret@away.example.test', baseUrlEnv: null }), node('external_api:user:secret@away.example.test', 'gateway', { type: 'external_api', label: 'user:secret@away.example.test' }), node('channel:redis:redis://user:secret@cache.example.test/orders', 'gateway', { type: 'channel', label: 'redis://user:secret@cache.example.test/orders' })],
      edges: [...gateway.edges, edge('gateway#client.ts:Client.fetch', 'http_out:gateway#client.ts:20:1', 'calls'), edge('http_out:gateway#client.ts:20:1', 'external_api:user:secret@away.example.test', 'calls'), edge('gateway#client.ts:Client.fetch', 'channel:redis:redis://user:secret@cache.example.test/orders', 'emits')],
      unresolved: [{ file: 'client.ts', line: 30, reason: 'dynamic-http-url' as const, symbol: `fetch(pick('${ADDRESS}'))`, message: `not read: ${ADDRESS}` }],
    };
  };

  it('is in neither the project graph nor the report', () => {
    const linked = link([old(), ordersGraph()]);
    expect(JSON.stringify(linked.project)).toContain('orders.example.test/orders/7');
    expect(JSON.stringify(linked.report)).toContain('redis://cache.example.test/orders');
    expect(JSON.stringify(linked)).not.toMatch(/user|secret/);
  });

  it('joins what the same graph without them joins, and names the same third party', () => {
    const plain = JSON.parse(JSON.stringify(old()).replaceAll('user:secret@', '')) as RepoGraph;
    const { project, report } = link([old(), ordersGraph()]);
    expect(project.edges.filter((item) => item.type === 'http_calls')).toHaveLength(1);
    expect(project.nodes.map((item) => item.id)).toContain('external_api:away.example.test');
    expect({ project, report }).toEqual(link([plain, ordersGraph()]));
  });
});

describe('a graph from a newer version of the tool (P370)', () => {
  it('is refused, saying a newer flowatlas reads it rather than to rebuild', () => {
    const newer = { ...graph('orders'), schemaVersion: SCHEMA_VERSION + 1 };
    expect(() => link([newer])).toThrow(`built by a newer flowatlas (schema ${SCHEMA_VERSION + 1}); this one reads schema ${SCHEMA_VERSION}`);
  });
});

describe('a request only a catch-all answers', () => {
  it('is joined, and reported, when the service spells its other routes out', () => {
    const { project } = link([
      callerGraph({ meta: { method: 'POST', path: '/api/orders/:param/delete' } }),
      graph('orders', {
        nodes: [route('orders', 'GET', '/api/orders/:param'), route('orders', 'ALL', '/api/*')],
      }),
    ]);
    expect(project.edges.some((item) => item.to === 'entry:orders:http:ALL:/api/*')).toBe(true);
    const row = project.unresolved.find((item) => item.reason === 'route-wildcard-only');
    expect(row?.message).toBe('only the catch-all ALL /api/* in orders answers POST /api/orders/:param/delete');
  });

  it('says nothing when the route is spelled out, or the catch-all is all there is', () => {
    const spelled = link([
      callerGraph({ meta: { path: '/api/orders/:param' } }),
      graph('orders', {
        nodes: [route('orders', 'GET', '/api/orders/:param'), route('orders', 'ALL', '/api/*')],
      }),
    ]);
    const alone = link([
      callerGraph({ meta: { path: '/api/orders/:param' } }),
      graph('orders', { nodes: [route('orders', 'ALL', '/api/*')] }),
    ]);
    for (const { project } of [spelled, alone]) {
      expect(project.unresolved.some((item) => item.reason === 'route-wildcard-only')).toBe(false);
    }
  });
});

describe('annotations that name where a call goes', () => {
  const marked = (markers: unknown[]) =>
    callerGraph({ meta: { baseUrlEnv: undefined, path: undefined }, markers });

  it('draws one edge per @CallsService on a method that fans out', () => {
    const { project } = link(
      [
        marked([
          { name: 'CallsService', args: ['orders', 'GET /orders/:id'] },
          { name: 'CallsService', args: ['billing', 'POST /events/orders'] },
        ]),
        ordersGraph(),
        graph('billing', { nodes: [route('billing', 'POST', '/events/orders')] }),
      ],
      config({
        services: [
          { name: 'gateway', repo: './gateway', type: 'nestjs' },
          { name: 'orders', repo: './orders', type: 'nestjs', baseUrlEnv: ['ORDERS_URL'] },
          { name: 'billing', repo: './billing', type: 'nestjs' },
        ],
      }),
    );
    const reached = project.edges
      .filter((item) => item.type === 'http_calls')
      .map((item) => `${item.to} ${item.confidence}`)
      .sort();
    expect(reached).toEqual([
      'entry:billing:http:POST:/events/orders marker',
      'entry:orders:http:GET:/orders/:param marker',
    ]);
  });

  it('finds a marked route under the prefix its service adds to every route', () => {
    const prefixed = graph('orders', {
      nodes: [
        node('entry:orders:http:GET:/api/orders/:param', 'orders', {
          type: 'entry',
          kind: 'http',
          label: 'GET /api/orders/:param',
          meta: { method: 'GET', path: '/api/orders/:param', globalPrefix: 'api' },
        }),
      ],
    });
    const { project } = link([marked([{ name: 'CallsService', args: ['orders', 'GET /orders/:id'] }]), prefixed]);
    expect(project.edges.some((item) => item.to === 'entry:orders:http:GET:/api/orders/:param')).toBe(true);
    expect(project.unresolved.some((item) => item.reason === 'marker-route-not-found')).toBe(false);
  });
});

/**
 * A call between services to a route whose address opens with a mount read from
 * settings (R144). A notification service's shape: every route is recorded as `/${…}v1/…`.
 */
describe('a call to a route behind a mount read from settings', () => {
  const mountedGraph = (setIn: string[]) => {
    const entry = route('orders', 'GET', '/${…}v1/orders/:param');
    entry.meta = { ...entry.meta, mount: { settings: ['API_CONTEXT_PATH'], setIn, envFiles: 2 } };
    return graph('orders', { nodes: [entry] });
  };
  const asking = () => callerGraph({ meta: { path: '/v1/orders/:param' } });

  it('joins where every environment file leaves the setting empty, weaker, with a row naming it', () => {
    const { project, report } = link([asking(), mountedGraph([])]);
    const joined = project.edges.filter((item) => item.type === 'http_calls');

    expect(joined).toHaveLength(1);
    expect(joined[0]?.confidence).toBe('heuristic');
    expect(joined[0]?.meta).toMatchObject({ mountAssumedEmpty: ['API_CONTEXT_PATH'] });
    expect(report.httpOut.linked).toBe(1);
    const row = report.unresolved.find((item) => item.reason === 'route-mount-assumed-empty');
    expect(row?.level).toBe('info');
    expect(row?.message).toBe(
      'GET /v1/orders/:param is joined to orders GET /${…}v1/orders/:param by taking the part of its ' +
        'address read from API_CONTEXT_PATH as empty, as every committed environment file of orders leaves it',
    );
  });

  it('does not join where an environment file sets it, and names the route rather than denying it', () => {
    const { project, report } = link([asking(), mountedGraph(['src/.env.production'])]);

    expect(project.edges.filter((item) => item.type === 'http_calls')).toHaveLength(0);
    expect(report.httpOut.noRoute).toBe(1);
    expect(report.unresolved[0]?.reason).toBe('target-route-not-found');
    expect(report.unresolved[0]?.message).toBe(
      'target service orders has no route GET /v1/orders/:param at an address read in full, though ' +
        'orders GET /${…}v1/orders/:param answers it if the part of its address nobody read is left open',
    );
  });
});
