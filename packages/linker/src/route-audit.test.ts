import type { GraphEdge, GraphNode } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { auditRoutes, matchesRoutePattern } from './route-audit.js';

const node = (id: string, type: GraphNode['type'], extra: Partial<GraphNode> = {}): GraphNode => ({
  id,
  type,
  label: id,
  repo: 'api',
  ...extra,
});

const edge = (from: string, type: GraphEdge['type'], to: string, extra: Partial<GraphEdge> = {}): GraphEdge => ({
  from,
  to,
  type,
  confidence: 'static',
  ...extra,
});

const OPTIONS = { publicDecorators: ['Public'], publicRoutes: [] as string[] };

/** One route, its handler, and a query two calls away. */
const graph = (route: {
  meta?: Record<string, unknown>;
  guard?: boolean;
  data?: boolean;
  /** Middleware in front of the route, in the order it runs. */
  middleware?: readonly string[];
}) => {
  const entry = node('entry:api:http:GET:/orders', 'entry', {
    kind: 'http',
    file: 'src/orders.controller.ts',
    line: 10,
    meta: { method: 'GET', path: '/orders', ...route.meta },
  });
  const nodes = [
    entry,
    node('api#OrdersController.list', 'method', { label: 'OrdersController.list' }),
    node('api#OrdersService.list', 'method'),
    node('db_query:api#1', 'db_query'),
    node('table:api#Order', 'table', { label: 'Order' }),
    node('api#JwtGuard', 'provider', { label: 'JwtGuard' }),
    ...(route.middleware ?? []).map((name) => node(`api#app.ts:${name}`, 'middleware', { label: name })),
  ];
  const edges = [
    edge(entry.id, 'handles', 'api#OrdersController.list'),
    edge('api#OrdersController.list', 'calls', 'api#OrdersService.list'),
    ...(route.data === false ? [] : [edge('api#OrdersService.list', 'calls', 'db_query:api#1')]),
    edge('db_query:api#1', 'queries', 'table:api#Order'),
    ...(route.guard === true ? [edge(entry.id, 'guarded_by', 'api#JwtGuard', { meta: { layer: 'guard' } })] : []),
    // Reversed on purpose: an edge list has no order of its own, so the only
    // thing that says which middleware runs first is `meta.order`, and a reader
    // that trusted the list would print the chain backwards.
    ...(route.middleware ?? [])
      .map((name, order) => edge(entry.id, 'guarded_by', `api#app.ts:${name}`, { meta: { order, layer: 'middleware' } }))
      .reverse(),
  ];
  return { nodes: new Map(nodes.map((item) => [item.id, item])), edges };
};

describe('a route nothing guards', () => {
  it('is reported when it reaches stored data, naming the data', () => {
    const { nodes, edges } = graph({});
    const [row] = auditRoutes(nodes, edges, OPTIONS);
    expect(row).toMatchObject({ reason: 'route-unguarded', file: 'src/orders.controller.ts', line: 10 });
    expect(row?.message).toBe('GET /orders has no guard in front of it and reaches Order.');
  });

  it('is left alone when a guard, a public decorator, a configured pattern or no data settles it', () => {
    const cases = [
      graph({ guard: true }),
      graph({ meta: { decorators: [{ name: 'Public', args: [] }] } }),
      graph({ data: false }),
    ];
    for (const { nodes, edges } of cases) expect(auditRoutes(nodes, edges, OPTIONS)).toEqual([]);
    const { nodes, edges } = graph({});
    expect(auditRoutes(nodes, edges, { ...OPTIONS, publicRoutes: ['GET /ord*'] })).toEqual([]);
  });

  it('does not count a rate limiter as a guard', () => {
    const { nodes, edges } = graph({ guard: true });
    (nodes.get('api#JwtGuard') as GraphNode).label = 'ThrottlerGuard';
    expect(auditRoutes(nodes, edges, { ...OPTIONS, nonGateWrappers: ['ThrottlerGuard'] }).map((row) => row.reason)).toEqual([
      'route-unguarded',
    ]);
  });

  it('audits a route whose decorator switches its guard off as if the guard were not there', () => {
    const skip = { skipGuardDecorators: { SkipAuth: ['JwtGuard'] } };
    const skipped = graph({ guard: true, meta: { decorators: [{ name: 'SkipAuth', args: [] }] } });
    const [row] = auditRoutes(skipped.nodes, skipped.edges, { ...OPTIONS, ...skip });
    // Somebody decided this, in writing, on the handler — a different finding
    // from a route nobody put anything in front of, and not one to act on (R33).
    expect(row).toMatchObject({ reason: 'route-guard-skipped', level: 'info' });
    expect(row?.message).toBe('GET /orders reaches Order with no guard in front of it, because JwtGuard (skipped by @SkipAuth).');
    expect(row?.hint).not.toContain('publicRoutes');

    // Another guard it does not name still stands, and so does the same guard
    // on a route without the decorator.
    const other = graph({ guard: true, meta: { decorators: [{ name: 'SkipAuth', args: [] }] } });
    expect(auditRoutes(other.nodes, other.edges, { ...OPTIONS, skipGuardDecorators: { SkipAuth: ['ApiKeyGuard'] } })).toEqual([]);
    const plain = graph({ guard: true });
    expect(auditRoutes(plain.nodes, plain.edges, { ...OPTIONS, ...skip })).toEqual([]);

    // An empty list switches off every guard.
    const every = graph({ guard: true, meta: { decorators: [{ name: 'SkipAuth', args: [] }] } });
    expect(auditRoutes(every.nodes, every.edges, { ...OPTIONS, skipGuardDecorators: { SkipAuth: [] } })).toHaveLength(1);
  });

  it('tells three kinds of route apart: guarded, unguarded, and unguarded on purpose', () => {
    const skip = { ...OPTIONS, skipGuardDecorators: { SkipAuth: ['JwtGuard'] } };
    const guarded = graph({ guard: true });
    const bare = graph({});
    const decided = graph({ guard: true, meta: { decorators: [{ name: 'SkipAuth', args: [] }] } });
    expect(auditRoutes(guarded.nodes, guarded.edges, skip).map((row) => row.reason)).toEqual([]);
    expect(auditRoutes(bare.nodes, bare.edges, skip).map((row) => row.reason)).toEqual(['route-unguarded']);
    expect(auditRoutes(decided.nodes, decided.edges, skip).map((row) => row.reason)).toEqual([
      'route-guard-skipped',
    ]);
  });

  it('moves a route back to unguarded when its skip decorator is taken off', () => {
    // The guard goes with the decorator in the real edit, so the route that is
    // left is a bare one, and it is a finding again.
    const skip = { ...OPTIONS, skipGuardDecorators: { SkipAuth: ['JwtGuard'] } };
    const decided = graph({ guard: true, meta: { decorators: [{ name: 'SkipAuth', args: [] }] } });
    expect(auditRoutes(decided.nodes, decided.edges, skip)[0]).toMatchObject({
      reason: 'route-guard-skipped',
    });
    const bare = graph({ meta: { decorators: [] } });
    const [back] = auditRoutes(bare.nodes, bare.edges, skip);
    expect(back).toMatchObject({ reason: 'route-unguarded' });
    expect(back).not.toHaveProperty('level');
  });

  it('lists a handler that says it checks the request itself, and asks nothing of it', () => {
    // A marker claim: unverifiable, and worth exactly what whoever wrote it is.
    // Listed all the same — every other decision this audit takes on trust is
    // listed, and a claim nobody can check is the last one to hide.
    const { nodes, edges } = graph({ meta: { authNote: 'a signed header overrides the client claim' } });
    const [row] = auditRoutes(nodes, edges, OPTIONS);
    expect(row).toMatchObject({ reason: 'route-guard-skipped', level: 'info' });
    expect(row?.message).toContain('a signed header overrides the client claim');
    expect(row?.hint).toContain('cannot verify');
    const empty = graph({ meta: { authNote: '' } });
    expect(auditRoutes(empty.nodes, empty.edges, OPTIONS).map((row) => row.reason)).toEqual([
      'route-unguarded',
    ]);
  });

  it('lists a route as something to look at only where the reader says it read no installs', () => {
    const unread = graph({ meta: { registration: 'app.get', middlewareRead: false } });
    const [caution] = auditRoutes(unread.nodes, unread.edges, OPTIONS);
    expect(caution).toMatchObject({ reason: 'route-unguarded', level: 'info' });
    expect(caution?.message).toContain('not read');
  });

  it('reports a route whose reader did read the installs as the ordinary finding', () => {
    // The sentence this replaces. It was asked of the shape of the route — a
    // registration with no controller — and every route read by Express,
    // Fastify or Koa has that shape, whether or not anything was read about the
    // middleware in front of it. Three readers that do read it were told they
    // had not, and a route with a real hole was reported as a caution.
    const { nodes, edges } = graph({ meta: { registration: 'app.get', middlewareRead: true } });
    const [row] = auditRoutes(nodes, edges, OPTIONS);
    expect(row).toMatchObject({ reason: 'route-unguarded' });
    expect(row).not.toHaveProperty('level');
    expect(row?.message).toBe('GET /orders has no guard in front of it and reaches Order.');
  });

  it('says nothing new about a reader that makes no claim either way', () => {
    // Silence is not doubt. The NestJS reader records what stands in front of a
    // route as edges and never writes this flag, and reading its silence as
    // "not read" would turn every finding this audit has into a caution.
    const { nodes, edges } = graph({ meta: { registration: 'app.get' } });
    const [row] = auditRoutes(nodes, edges, OPTIONS);
    expect(row).toMatchObject({ reason: 'route-unguarded' });
    expect(row).not.toHaveProperty('level');
  });

  it('is left alone when middleware stands in front of it', () => {
    // The defect R109 closes, from the audit's side. Middleware is a
    // `guarded_by` edge with `layer: middleware` whoever read it, so this asks
    // one question and asks it of the graph. While it was a list on the entry,
    // the audit was the only reader in the project that could see it at all.
    const { nodes, edges } = graph({
      middleware: ['express.json()', 'authenticate'],
      meta: { registration: 'app.get', middlewareRead: true },
    });
    expect(auditRoutes(nodes, edges, OPTIONS)).toEqual([]);
  });

  it('matches a configured route by verb and pattern', () => {
    expect(matchesRoutePattern('* /api/health', 'GET', '/api/health')).toBe(true);
    expect(matchesRoutePattern('POST /api/*', 'GET', '/api/x')).toBe(false);
    expect(matchesRoutePattern('GET /api/:param/catalog', 'GET', '/api/:param/catalog')).toBe(true);
  });
});

describe('a worker route in front of an application route', () => {
  it('names both handlers and the guards that never run', () => {
    const { nodes, edges } = graph({ guard: true, meta: { controller: 'OrdersController', registration: 'app.get' } });
    nodes.set('api#worker.ts:listOrders', node('api#worker.ts:listOrders', 'function', { label: 'listOrders' }));
    edges.push(edge('entry:api:http:GET:/orders', 'handles', 'api#worker.ts:listOrders', { file: 'src/worker.ts', line: 40 }));
    const rows = auditRoutes(nodes, edges, OPTIONS);
    expect(rows.map((row) => row.reason)).toEqual(['route-shadowed']);
    expect(rows[0]).toMatchObject({ file: 'src/worker.ts', line: 40 });
    expect(rows[0]?.message).toBe(
      "GET /orders is answered by listOrders before OrdersController.list is reached; the application route's guards (JwtGuard) never run, and the worker route has no middleware.",
    );
  });

  it('names the middleware the worker route does have, in the order it runs', () => {
    const { nodes, edges } = graph({
      guard: true,
      middleware: ['requestLogger', 'withNest'],
      meta: { controller: 'OrdersController', registration: 'app.post' },
    });
    nodes.set('api#worker.ts:listOrders', node('api#worker.ts:listOrders', 'function', { label: 'listOrders' }));
    edges.push(edge('entry:api:http:GET:/orders', 'handles', 'api#worker.ts:listOrders', { file: 'src/worker.ts', line: 40 }));
    const rows = auditRoutes(nodes, edges, OPTIONS);
    expect(rows.map((row) => row.reason)).toEqual(['route-shadowed']);
    expect(rows[0]?.message).toContain('the worker route has middleware requestLogger, withNest.');
  });
});

describe('what the reader of the framework read in front of a route (P76)', () => {
  const access = (extra: Record<string, unknown>) => ({ access: { guards: [], ...extra } });
  const jwt = { id: 'api#JwtGuard', name: 'JwtGuard', layer: 'guard', where: 'global', via: 'APP_GUARD in AuthModule' };

  it('treats a guard the handler switches off by a flag the guard reads as not there', () => {
    const { nodes, edges } = graph({ guard: true, meta: access({ guards: [{ ...jwt, skippedBy: 'SkipTenant' }] }) });
    const [row] = auditRoutes(nodes, edges, OPTIONS);
    expect(row).toMatchObject({ reason: 'route-guard-skipped', level: 'info' });
    expect(row?.message).toContain('JwtGuard (skipped by @SkipTenant)');
  });

  it('reads an opt-out that says it is open on purpose as public, on the handler or its class', () => {
    for (const where of ['route', 'controller']) {
      const optOuts = [{ decorator: 'AllowGuest', key: 'isPublic', public: true, skips: ['JwtGuard'], where }];
      const { nodes, edges } = graph({ guard: true, meta: access({ guards: [{ ...jwt, skippedBy: 'AllowGuest' }], optOuts }) });
      expect(auditRoutes(nodes, edges, OPTIONS)).toEqual([]);
    }
    // A decorator configured as public counts the same, whatever its flag is called.
    const optOuts = [{ decorator: 'Public', key: 'k', public: false, skips: [], where: 'controller' }];
    const { nodes, edges } = graph({ meta: access({ optOuts }) });
    expect(auditRoutes(nodes, edges, OPTIONS)).toEqual([]);
  });

  it('keeps a route guarded when its opt-out is read by no check in front of it', () => {
    const optOuts = [{ decorator: 'Public', key: 'isPublic', public: true, skips: [], where: 'route' }];
    const { nodes, edges } = graph({ guard: true, meta: access({ guards: [jwt], optOuts }) });
    expect(auditRoutes(nodes, edges, OPTIONS)).toEqual([]);
  });

  it('lists a route that refuses a request in its own code at info, naming the throw', () => {
    const fails = [
      { status: 404, exception: 'NotFoundException', at: 'api#OrdersService.list', source: 'throw' },
      { status: 401, exception: 'UnauthorizedException', at: 'api#OrdersController.list', file: 'src/orders.controller.ts', line: 14, source: 'throw' },
    ];
    const { nodes, edges } = graph({ meta: { fails } });
    const [row] = auditRoutes(nodes, edges, OPTIONS);
    expect(row).toMatchObject({ reason: 'route-checked-in-body', level: 'info', symbol: 'GET /orders' });
    expect(row?.message).toBe(
      'GET /orders reaches Order with no guard in front of it, and refuses a request in its own code: ' +
        'UnauthorizedException (401) in OrdersController.list, src/orders.controller.ts:14.',
    );
  });

  it('does not take a refusal by a check, or a failure that is not one, for a check in the body', () => {
    const byGuard = graph({ meta: { fails: [{ status: 403, exception: 'ForbiddenException', at: 'api#X', source: 'guard' }] } });
    const notFound = graph({ meta: { fails: [{ status: 404, exception: 'NotFoundException', at: 'api#X', source: 'throw' }] } });
    for (const { nodes, edges } of [byGuard, notFound]) {
      expect(auditRoutes(nodes, edges, OPTIONS).map((row) => row.reason)).toEqual(['route-unguarded']);
    }
  });

  it('says how to accept the routes public by decision together', () => {
    const { nodes, edges } = graph({});
    expect(auditRoutes(nodes, edges, OPTIONS)[0]?.hint).toContain('flowatlas accept route-unguarded --service');
  });
});


describe('a check thrown through a helper, and a route public by marker only (P90)', () => {
  const helper = (extra: Record<string, unknown>) => ({
    exception: 'toHttpError',
    at: 'api#OrdersController.list',
    file: 'src/orders.controller.ts',
    line: 14,
    source: 'throw',
    via: 'helper',
    ...extra,
  });
  const reasons = (meta: Record<string, unknown>) => {
    const { nodes, edges } = graph({ meta });
    return auditRoutes(nodes, edges, OPTIONS);
  };

  it('reads a helper that can choose a 401 or a 403 as a check in the body, naming it and what it can give', () => {
    const chosenFrom = [
      { exception: 'UnauthorizedException', status: 401 },
      { exception: 'ForbiddenException', status: 403 },
      { exception: 'LockedAccountError', status: 423 },
    ];
    const [row] = reasons({ fails: [helper({ chosenFrom })] });
    expect(row).toMatchObject({ reason: 'route-checked-in-body', level: 'info' });
    expect(row?.message).toBe(
      'GET /orders reaches Order with no guard in front of it, and refuses a request in its own code through ' +
        'toHttpError(…) (401, 403 or 423, chosen at run time) in OrdersController.list, src/orders.controller.ts:14.',
    );
    expect(row?.hint).toContain('chosen at run time');
  });

  it('keeps a helper whose table gives only 404 and 410 unguarded', () => {
    const chosenFrom = [
      { exception: 'NotFoundException', status: 404 },
      { exception: 'GoneException', status: 410 },
    ];
    expect(reasons({ fails: [helper({ chosenFrom })] }).map((row) => row.reason)).toEqual(['route-unguarded']);
  });

  it('reads a helper it could not read as a check only under a check of who is asking', () => {
    const [auth] = reasons({ fails: [helper({ family: 'auth' })] });
    expect(auth).toMatchObject({ reason: 'route-checked-in-body' });
    expect(auth?.message).toContain('through toHttpError(…) after a check of who is asking (the status it gives was not read) in');
    expect(reasons({ fails: [helper({})] }).map((row) => row.reason)).toEqual(['route-unguarded']);
  });

  it('lists a route marked @flowatlas-public at info with its reason, and an empty marker as one without', () => {
    const [declared] = reasons({ publicNote: 'opening hours are shown to anyone' });
    expect(declared).toMatchObject({ reason: 'route-public-declared', level: 'info' });
    expect(declared?.message).toBe(
      'GET /orders has no guard in front of it and reaches Order, and is declared public: opening hours are shown to anyone.',
    );
    expect(reasons({ publicNote: '' }).map((row) => [row.reason, row.level])).toEqual([['marker-reason-missing', 'info']]);
  });

  it('calls no route public by its verb, its path or its name', () => {
    const entry = node('entry:api:http:GET:/catalogue/items', 'entry', {
      kind: 'http',
      label: 'GET /catalogue/items',
      file: 'src/public-catalogue.controller.ts',
      line: 3,
      meta: { method: 'GET', path: '/catalogue/items', controller: 'PublicCatalogueController' },
    });
    const nodes = new Map<string, GraphNode>([
      [entry.id, entry],
      ['api#PublicCatalogueController.items', node('api#PublicCatalogueController.items', 'method')],
      ['db_query:api#2', node('db_query:api#2', 'db_query')],
      ['table:api#Item', node('table:api#Item', 'table', { label: 'Item' })],
    ]);
    const edges = [
      edge(entry.id, 'handles', 'api#PublicCatalogueController.items'),
      edge('api#PublicCatalogueController.items', 'calls', 'db_query:api#2'),
      edge('db_query:api#2', 'queries', 'table:api#Item'),
    ];
    expect(auditRoutes(nodes, edges, OPTIONS).map((row) => [row.reason, row.level])).toEqual([['route-unguarded', undefined]]);
  });
});

describe('a route a router trying routes in order never reaches (P385)', () => {
  const route = (path: string, line: number, extra: Record<string, unknown> = {}, file = 'src/orders.controller.ts'): GraphNode =>
    node(`entry:api:http:GET:${path}`, 'entry', {
      kind: 'http',
      file,
      line,
      meta: { method: 'GET', path, adapter: 'nestjs-http', controller: 'OrdersController', ...extra },
    });

  const audit = (routes: GraphNode[], edges: GraphEdge[] = [], extra: GraphNode[] = []) =>
    auditRoutes(new Map([...routes, ...extra].map((item) => [item.id, item])), edges, OPTIONS);

  it('finds a spelled-out route registered after a parameter route, naming both lines and the callers it lost', () => {
    const param = route('/orders/:param', 14);
    const latest = route('/orders/latest', 20);
    const caller = node('web#OrdersApi.latest', 'method', { label: 'OrdersApi.latest', repo: 'web' });
    const request = node('ui_api_call:web#src/orders-api.ts:24:12', 'ui_api_call', { repo: 'web' });
    const rows = audit(
      [param, latest],
      [edge(caller.id, 'calls', request.id), edge(request.id, 'hits', param.id, { meta: { shadows: [latest.id] } })],
      [caller, request],
    );
    expect(rows.map((row) => row.reason)).toEqual(['route-shadowed-by-earlier']);
    expect(rows[0]?.line).toBe(20);
    expect(rows[0]?.message).toContain('GET /orders/:param (src/orders.controller.ts:14), registered before it on OrdersController');
    expect(rows[0]?.message).toContain('1 caller asking for it lands on GET /orders/:param: OrdersApi.latest.');
    expect(latest.meta?.['shadowedBy']).toBe(param.id);
  });

  it('says nothing where the spelled-out route comes first, or the router ranks by specificity', () => {
    expect(audit([route('/orders/latest', 10), route('/orders/:param', 20)])).toEqual([]);
    expect(audit([route('/orders/:param', 10, { routeOrder: 'specificity' }), route('/orders/latest', 20, { routeOrder: 'specificity' })])).toEqual([]);
  });

  it('notes two routers whose order was not read, at info', () => {
    const rows = audit([
      route('/orders/:param', 10),
      route('/orders/export', 5, { controller: 'ExportsController' }, 'src/exports.controller.ts'),
    ]);
    expect(rows.map((row) => [row.reason, row.level])).toEqual([['route-order-unread', 'info']]);
  });
});

describe('the one write of its router left open among guarded ones (P401)', () => {
  /** A controller's routes: each `[method, path, guarded, decorators?]`, none reaching stored data. */
  const controller = (routes: ReadonlyArray<readonly [string, string, boolean, string[]?]>) => {
    const nodes: GraphNode[] = [node('api#StaffGuard', 'provider', { label: 'StaffGuard' })];
    const edges: GraphEdge[] = [];
    routes.forEach(([method, path, guarded, decorators = []], index) => {
      const id = `entry:api:http:${method}:${path}`;
      nodes.push(
        node(id, 'entry', {
          kind: 'http',
          file: 'src/claims.controller.ts',
          line: 10 + index * 5,
          meta: { method, path, controller: 'ClaimsController', decorators: decorators.map((name) => ({ name, args: [] })) },
        }),
      );
      if (guarded) edges.push(edge(id, 'guarded_by', 'api#StaffGuard', { meta: { layer: 'guard' } }));
    });
    return { nodes: new Map(nodes.map((item) => [item.id, item])), edges };
  };

  it('names the open delete beside two guarded writes, though it reaches no stored data, and never the open read', () => {
    const claims = controller([
      ['GET', '/claims', false],
      ['POST', '/claims', true],
      ['POST', '/claims/:param/notes', true],
      ['DELETE', '/claims/:param', false],
    ]);
    const rows = auditRoutes(claims.nodes, claims.edges, OPTIONS);
    expect(rows.map((row) => [row.reason, row.symbol])).toEqual([['route-unguarded-among-guarded', 'DELETE /claims/:param']]);
    expect(rows[0]?.message).toBe('DELETE /claims/:param has no guard in front of it, while the 2 other writes of ClaimsController have StaffGuard in front.');
    expect(rows[0]).not.toHaveProperty('level');
  });

  it('says of a guard its siblings have that it is only probable, where it is (P437)', () => {
    const claims = controller([
      ['POST', '/claims', true],
      ['PUT', '/claims/:param', true],
      ['DELETE', '/claims/:param', false],
    ]);
    const edges = claims.edges.map((each) => ({ ...each, confidence: 'heuristic' as const }));
    expect(auditRoutes(claims.nodes, edges, OPTIONS)[0]?.message).toContain('have StaffGuard (probable) in front.');
  });

  it('names a write whose guard a decorator switches off with no word that it is public, never one marked public', () => {
    const skip = { ...OPTIONS, skipGuardDecorators: { SkipStaffCheck: ['StaffGuard'] } };
    const skipped = controller([
      ['POST', '/claims', true],
      ['PUT', '/claims/:param', true],
      ['DELETE', '/claims/:param', true, ['SkipStaffCheck']],
    ]);
    const [row] = auditRoutes(skipped.nodes, skipped.edges, skip);
    expect(row).toMatchObject({ reason: 'route-unguarded-among-guarded', symbol: 'DELETE /claims/:param' });
    expect(row?.message).toContain('because StaffGuard (skipped by @SkipStaffCheck)');
    const marked = controller([
      ['POST', '/claims', true],
      ['PUT', '/claims/:param', true],
      ['DELETE', '/claims/:param', false, ['Public']],
    ]);
    expect(auditRoutes(marked.nodes, marked.edges, OPTIONS)).toEqual([]);
  });

  it('names nobody where two writes are open, every write is guarded, or fewer than two other writes are', () => {
    const one = controller([
      ['PATCH', '/claims/:param', true],
      ['DELETE', '/claims/:param', false],
    ]);
    expect(auditRoutes(one.nodes, one.edges, OPTIONS)).toEqual([]);
    const two = controller([
      ['POST', '/claims', false],
      ['DELETE', '/claims/:param', false],
      ['PATCH', '/claims/:param', true],
    ]);
    expect(auditRoutes(two.nodes, two.edges, OPTIONS)).toEqual([]);
    const all = controller([
      ['POST', '/claims', true],
      ['DELETE', '/claims/:param', true],
    ]);
    expect(auditRoutes(all.nodes, all.edges, OPTIONS)).toEqual([]);
    const alone = controller([
      ['GET', '/claims', true],
      ['DELETE', '/claims/:param', false],
    ]);
    expect(auditRoutes(alone.nodes, alone.edges, OPTIONS)).toEqual([]);
  });
});
