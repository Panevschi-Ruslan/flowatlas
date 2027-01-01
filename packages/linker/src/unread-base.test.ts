import { parseConfig, SCHEMA_VERSION, type FlowatlasConfig, type GraphNode, type RepoGraph, type RepoSettings, type Unresolved } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { linkGraphs } from './link.js';
import type { ServiceReport } from './report.js';

const configured = (orders: Record<string, unknown> = {}): FlowatlasConfig =>
  parseConfig({
    services: [
      { name: 'orders', repo: './orders', type: 'nestjs', ...orders },
      { name: 'stores', repo: './stores', type: 'nestjs' },
      { name: 'shop', repo: './shop', type: 'nestjs' },
    ],
  } as Parameters<typeof parseConfig>[0]);

const graph = (repo: string, nodes: GraphNode[], unresolved: Unresolved[] = []): RepoGraph => ({
  schemaVersion: SCHEMA_VERSION,
  repo,
  generatedAt: '2026-01-01T00:00:00.000Z',
  nodes,
  edges: [],
  types: {},
  unresolved,
});

const route = (repo: string, method: string, path: string): GraphNode => ({
  id: `entry:${repo}:http:${method}:${path}`,
  type: 'entry',
  kind: 'http',
  label: `${method} ${path}`,
  repo,
  meta: { method, path },
});

const FILE = 'src/ask.ts';
const asking = (meta: Record<string, unknown>, type: 'http_out' | 'ui_api_call' = 'http_out'): GraphNode => ({
  id: `${type}:shop#${FILE}:4:9`,
  type,
  kind: 'http',
  label: 'a request',
  repo: 'shop',
  file: FILE,
  line: 4,
  meta: { method: 'POST', baseUrlEnv: null, ...meta },
});

interface Asked {
  readonly routes: readonly GraphNode[];
  readonly call?: GraphNode;
  readonly calls?: readonly GraphNode[];
  readonly orders?: Record<string, unknown>;
  readonly settings?: Record<string, RepoSettings>;
  readonly rows?: Unresolved[];
  readonly services?: readonly Record<string, unknown>[];
}

const link = ({ routes, call, calls = call === undefined ? [] : [call], orders, settings, rows = [], services }: Asked) => {
  const { project } = linkGraphs(
    ['orders', 'stores'].map((repo) => graph(repo, routes.filter((each) => each.repo === repo))).concat(graph('shop', [...calls], rows)),
    configured(orders),
    { ...(settings === undefined ? {} : { settings }), ...(services === undefined ? {} : { services: services as unknown as ServiceReport[] }) },
  );
  return {
    places: project.unresolved.filter(({ reason }) => reason === 'base-url-at-unmatched'),
    joins: project.edges.filter(({ type }) => type === 'http_calls' || type === 'hits').map(({ to, confidence, meta }) => `${to} ${confidence} ${String(meta?.['via'])}`),
    rows: project.unresolved.filter(({ service, reason }) => service === 'shop' && (reason === 'dynamic-http-url' || reason === 'api-path-dynamic')),
    all: project.unresolved.map(({ reason }) => reason),
  };
};

/** The values a setting of the shop has, one for each environment written down. */
const settingsOf = (...values: string[]): Record<string, RepoSettings> => ({
  shop: { hosts: [], namedOnly: {}, values: { ORDERS_URL: values.map((value, i) => ({ value, file: `.env.${i}` })) } } as unknown as RepoSettings,
});

describe('a request whose path takes the place of the path of its base (R248)', () => {
  const ROUTES = [route('orders', 'POST', '/items'), route('orders', 'POST', '/api/items'), route('orders', 'POST', '/api/v1/items')];
  const reached = (dropped: string | undefined, ...values: string[]) =>
    link({ routes: ROUTES, call: asking({ path: '/items', baseUrlEnv: 'ORDERS_URL', ...(dropped === undefined ? {} : { basePathDropped: dropped }) }), settings: settingsOf(...values) }).joins;

  it.each<[string, string | undefined, readonly string[], string]>([
    ['no path', 'all', ['http://orders'], '/items'],
    ['a path', 'all', ['http://orders/api/v1'], '/items'],
    ['a path and a slash', 'all', ['http://orders/api/v1/'], '/items'],
    ['two values', 'all', ['http://orders/api', 'http://orders/api/v1'], '/items'],
    ['a path, its last part dropped', 'last', ['http://orders/api/v1'], '/api/items'],
    ['a path and a slash, nothing dropped of it', 'last', ['http://orders/api/v1/'], '/api/v1/items'],
    ['a path, by a graph that says nothing', undefined, ['http://orders/api/v1'], '/api/v1/items'],
  ])('joins it where the setting holds %s', (_, dropped, values, path) => {
    expect(reached(dropped, ...values)).toEqual([`entry:orders:http:POST:${path} heuristic baseUrlValue`]);
  });

  it('is as sure as another where all of the path is dropped, and not where its last part is and no value says which', () => {
    const claimed = (dropped: string) => link({ routes: ROUTES, call: asking({ path: '/items', baseUrlEnv: 'ORDERS_URL', basePathDropped: dropped }), orders: { baseUrlEnv: ['ORDERS_URL'] } }).joins;
    expect(claimed('all')).toEqual(['entry:orders:http:POST:/items static baseUrlEnv']);
    expect(claimed('last')).toEqual(['entry:orders:http:POST:/items heuristic baseUrlEnv']);
  });

  it('drops it for a request of a browser too', () => {
    const call = asking({ path: '/items', baseUrlEnv: 'ORDERS_URL', basePathDropped: 'all' }, 'ui_api_call');
    expect(link({ routes: ROUTES, call, settings: settingsOf('http://orders/api/v1') }).joins).toEqual(['entry:orders:http:POST:/items heuristic base-url-value']);
  });
});

describe('a request with its path under a base nobody read (R245)', () => {
  const call = asking({ path: '/${…}/predict', url: '${…}/predict', baseUnread: 'url' });
  const one = [route('orders', 'POST', '/predict'), route('stores', 'GET', '/predict')];

  it('names the one service that has the route, and joins nothing', () => {
    const { joins, rows } = link({ routes: one, call });
    expect(joins).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.message).toContain('orders alone serves POST /predict and may be what it asks');
    expect(rows[0]?.hint).toContain(`{"service":"shop","file":"${FILE}","variable":"url"}`);
  });

  it('names both of two, and says it of none', () => {
    const message = (routes: readonly GraphNode[]) => link({ routes, call }).rows.map((row) => row.message).join();
    expect(message([...one, route('stores', 'POST', '/predict')])).toContain('orders and stores each serve POST /predict');
    expect(message([route('orders', 'POST', '/items')])).toContain('no service read here serves POST /predict');
  });

  it('says it in the row of the reader, where there is one, and not in a second', () => {
    const { rows } = link({ routes: one, call, rows: [{ service: 'shop', file: FILE, line: 4, reason: 'dynamic-http-url', message: 'The address was not read.', hint: 'Write it.', symbol: 'post(…)', meta: { request: call.id } }] });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.message).toMatch(/^The address was not read\. .*orders alone serves POST \/predict/);
  });

  it.each<[string, readonly Record<string, string>[]]>([
    ['a variable', [{ variable: 'url' }]],
    ['a file', [{ file: 'src/**' }]],
    ['a file of a service and a variable', [{ service: 'shop', file: FILE, variable: 'url' }]],
  ])('joins it, as declared, where the configuration says whose %s is', (_, baseUrlAt) => {
    for (const type of ['http_out', 'ui_api_call'] as const) {
      const { joins, rows } = link({ routes: one, call: asking({ ...call.meta }, type), orders: { baseUrlAt } });
      expect(joins).toEqual([`entry:orders:http:POST:/predict marker ${type === 'http_out' ? 'declaredBase' : 'declared-base'}`]);
      expect(rows).toEqual([]);
    }
  });

  it('takes back the row its reader wrote, once the configuration says whose it is', () => {
    const call = asking({ path: '/${…}/predict', baseUnread: 'url' }, 'http_out');
    const rows: Unresolved[] = [{ service: 'shop', file: call.file!, line: call.line!, reason: 'dynamic-http-url', message: 'The address was not read.', meta: { request: call.id } }];
    expect(link({ routes: one, call, rows: [...rows] }).rows).toHaveLength(1);
    expect(link({ routes: one, call, rows: [...rows], orders: { baseUrlAt: [{ variable: 'url' }] } }).rows).toEqual([]);
  });

  describe('beside another request on its line', () => {
    const second = { ...asking({ path: '/${…}/items', url: '${…}/items', baseUnread: 'other' }), id: `http_out:shop#${FILE}:4:40` };
    const rowOf = (message: string, request?: string): Unresolved => ({ service: 'shop', file: FILE, line: 4, reason: 'dynamic-http-url', message, ...(request === undefined ? {} : { meta: { request } }) });
    const messages = (rows: Unresolved[], orders: Record<string, unknown> = {}) =>
      link({ routes: [...one, route('orders', 'POST', '/items')], calls: [call, second], rows, orders }).rows.map(({ message = '' }) => message);

    it('leaves the row of a request nothing was read of as it is, and has one of its own', () => {
      const told = messages([rowOf('Nothing of it was read.')]);
      expect(told).toHaveLength(3);
      expect(told).toContain('Nothing of it was read.');
      expect(messages([rowOf('Nothing of it was read.')], { baseUrlAt: [{ file: '**' }] })).toEqual(['Nothing of it was read.']);
    });

    it('says of each, in its own row, who may be asked', () => {
      const rows = [rowOf('The second.', second.id), rowOf('The first.', call.id)];
      const told = messages(rows);
      expect(told).toHaveLength(2);
      expect(told.find((message) => message.startsWith('The first.'))).toMatch(/^The first\. (?:(?!POST \/items).)*POST \/predict(?:(?!POST \/items).)*$/);
      expect(told.find((message) => message.startsWith('The second.'))).toMatch(/^The second\. (?:(?!POST \/predict).)*POST \/items(?:(?!POST \/predict).)*$/);
      expect(messages(rows, { baseUrlAt: [{ variable: 'url' }] })).toEqual([expect.stringMatching(/^The second\./)]);
    });
  });

  it('names an entry of the configuration that no such request is at, and no other', () => {
    const unused = (baseUrlAt: readonly Record<string, string>[], services?: readonly Record<string, unknown>[]) =>
      link({ routes: one, call, orders: { baseUrlAt }, ...(services === undefined ? {} : { services }) }).places;
    expect(unused([{ variable: 'url' }])).toEqual([]);
    expect(unused([{ variable: 'url' }, { service: 'shop', variable: 'elsewhere' }])).toMatchObject([
      { reason: 'base-url-at-unmatched', level: 'info', service: 'orders', message: expect.stringContaining('{"service":"shop","variable":"elsewhere"}') },
    ]);
    // A service nobody read this time may hold the request it names.
    const skipped = [{ name: 'shop', extractor: null, skipped: 'its directory is not here' }];
    expect(unused([{ service: 'shop', variable: 'elsewhere' }], skipped)).toEqual([]);
    expect(unused([{ variable: 'elsewhere' }], skipped)).toEqual([]);
    expect(unused([{ service: 'stores', variable: 'elsewhere' }], skipped)).toHaveLength(1);
  });

  it('says nothing of an entry whose request may be in a file that could not be parsed', () => {
    const unread = (reason: string, file: string): Unresolved => ({ service: 'shop', file, line: 1, reason, level: 'info', message: 'It was not read.' });
    const unused = (entry: Record<string, string>, row: Unresolved) => link({ routes: one, rows: [row], orders: { baseUrlAt: [entry] } }).places;
    const broken = unread('file-not-parsed', 'src/scores.ts');
    const entries: Record<string, string>[] = [{ file: 'src/scores.ts' }, { file: 'src/**', variable: 'url' }, { service: 'shop', variable: 'url' }, { variable: 'url' }];
    for (const entry of entries) expect(unused(entry, broken)).toEqual([]);
    expect(unused({ file: 'src/other.ts' }, broken)).toHaveLength(1);
    expect(unused({ service: 'stores', variable: 'url' }, broken)).toHaveLength(1);
    // Where nothing of a service was read, that is so of every file of it.
    expect(unused({ service: 'shop', file: 'src/other.ts' }, unread('service-read-nothing', ''))).toEqual([]);
    expect(unused({ file: 'src/scores.ts' }, unread('dynamic-http-url', 'src/scores.ts'))).toHaveLength(1);
  });

  it('joins nothing for another place, and never overrules an address that was read', () => {
    expect(link({ routes: one, call, orders: { baseUrlAt: [{ variable: 'other' }, { service: 'stores', file: '**' }] } }).joins).toEqual([]);
    const read = asking({ path: '/predict', host: 'elsewhere.example.test', url: 'http://elsewhere.example.test/predict' });
    expect(link({ routes: one, call: read, orders: { baseUrlAt: [{ file: '**' }] } }).joins).toEqual([]);
  });

  it('is a row, and no missing route, where the service it is said to be has no such route', () => {
    const { joins, rows, all } = link({ routes: [route('orders', 'POST', '/api/predict')], call, orders: { baseUrlAt: [{ variable: 'url' }] } });
    expect(joins).toEqual([]);
    expect(all).not.toContain('target-route-not-found');
    expect(rows[0]?.message).toContain('says its base is orders, which serves no POST /predict');
  });
});

it('takes another name of a service for the service, with a glob over its files', () => {
  const config = parseConfig({
    services: [
      { name: 'orders', repo: './orders', type: 'nestjs', baseUrlAt: [{ service: 'till', file: 'src/**/*.ts' }] },
      { name: 'shop', repo: './shop', type: 'nestjs', aliases: ['till'] },
    ],
  } as Parameters<typeof parseConfig>[0]);
  const call = asking({ path: '/${…}/predict', url: '${…}/predict', baseUnread: 'url' });
  const { project } = linkGraphs([graph('orders', [route('orders', 'POST', '/predict')]), graph('shop', [call])], config, {});
  expect(project.edges.filter(({ type }) => type === 'http_calls').map(({ to, confidence }) => [to, confidence])).toEqual([['entry:orders:http:POST:/predict', 'marker']]);
  expect(project.unresolved.filter(({ reason }) => reason === 'base-url-at-unmatched')).toEqual([]);
});

it('refuses an entry that names no place, and a service that is not configured', () => {
  expect(() => configured({ baseUrlAt: [{ service: 'shop' }] })).toThrow(/Name the file, the variable, or both/);
  expect(() => configured({ baseUrlAt: [{ service: 'nobody', file: 'a.ts' }] })).toThrow(/not a configured service/);
});
