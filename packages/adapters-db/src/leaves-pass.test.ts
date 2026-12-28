import { resolve } from 'node:path';
import { AdapterRegistry, operationOf, type GraphNode, type RepoGraph } from '@flowatlas/core';
import { registerEntryAdapters } from '@flowatlas/adapters-entry';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { describe, expect, it } from 'vitest';
import { dbAdapters, registerDbAdapters } from './index.js';
import { explainedByEdge, leavesPass } from './leaves-pass.js';

const FIXTURES = resolve(import.meta.dirname, '../../../fixtures');

const graphOf = async (fixture: string): Promise<RepoGraph> =>
  extractRepo({
    rootDir: resolve(FIXTURES, fixture),
    repo: fixture,
    registry: registerDbAdapters(new AdapterRegistry()),
    extraPasses: [leavesPass],
  });

const queriesIn = (graph: RepoGraph, file: string): GraphNode[] =>
  graph.nodes
    .filter((node) => node.type === 'db_query' && node.file === file)
    .sort((left, right) => (left.line ?? 0) - (right.line ?? 0));

/**
 * What the reader recorded about a query, without where it was written.
 *
 * The receiver text is left out for the same reason: `this.orders` and `orders`
 * are the same repository reached from a method and from a function, and a
 * comparison that included the text would be comparing the spelling rather than
 * what was read.
 */
const facts = (node: GraphNode): Record<string, unknown> => {
  const { receiver: _spelling, entityTypeId, ...rest } = node.meta ?? {};
  return { ...rest, ...(entityTypeId === undefined ? {} : { entityTypeId: 'a document' }) };
};

describe('a statement that writes one table and reads another (R253)', () => {
  const REPORTS = 'multi-repo-tables-read-by-writes/reports';
  /** `<place in the file> <what it says>`, with the tables its edges name. */
  const drawn = (graph: RepoGraph, file: string): string[] =>
    queriesIn(graph, file).map((node) => {
      const tables = graph.edges.filter((edge) => edge.from === node.id).map((edge) => graph.nodes.find((each) => each.id === edge.to)?.label);
      return `${node.id.slice(node.id.indexOf(file) + file.length + 1)} ${node.meta?.['op']} ${tables.join(',')}`;
    });

  it('is a query for each, the second under the first one’s id with @2 after it', async () => {
    const graph = await graphOf(REPORTS);
    const said = drawn(graph, 'src/archive/archive.service.ts');
    // One that only reads, one that only writes: the id each always had.
    expect(said.slice(0, 2)).toEqual(['10:12 read orders', '14:12 write archive']);
    expect(said).toEqual(expect.arrayContaining(['18:12 write archive', '18:12@2 read orders']));
    expect(said).toEqual(expect.arrayContaining(['76:12 write archive', '76:12@2 read archive']));
    expect(said).toEqual(expect.arrayContaining(['80:12 delete archive', '80:12@2 write archive_copy', '80:12@3 read orders']));
    expect(said.filter((each) => /(?:write|delete) .*orders/.test(each))).toEqual([]);
  });

  it('is told to its loop once: one statement is sent for each turn', async () => {
    const graph = await graphOf(REPORTS);
    const marked = graph.edges.filter((edge) => edge.type === 'calls' && edge.to.startsWith('db_query:') && edge.meta?.['inLoop'] !== undefined);
    expect(marked.map((edge) => edge.to.slice(-5))).toEqual(['24:13']);
  });

  it('is two calls to a query builder, and the write of each names the table it writes', async () => {
    const graph = await graphOf(REPORTS);
    expect(drawn(graph, 'src/archive/builders.service.ts')).toEqual([
      '23:12 write archive',
      '23:40 read orders',
      '27:12 write archive',
      '30:27 read orders',
      '35:12 write archive',
      '35:48 read orders',
      '39:12 write archive',
      '44:12 write ',
    ]);
  });
});

describe('a data layer written as a module of functions', () => {
  it('records the same queries as the same data layer written as a class', async () => {
    const graph = await graphOf('fn-data-layer');
    const asFunctions = queriesIn(graph, 'src/orders/orders.repository.ts');
    const asClass = queriesIn(graph, 'src/orders/orders.class.ts');

    // Four queries each, in the same order, saying the same things. Before R52
    // the first list was empty: the walk read the methods of the indexed
    // classes and nothing else, so a query in a module-level function produced
    // no node at all — not an unresolved row, not a dynamic-table report.
    expect(asFunctions).toHaveLength(4);
    expect(asFunctions.map(facts)).toEqual(asClass.map(facts));
  });

  it('gives each function that holds a query a node of its own to hang it off', async () => {
    const graph = await graphOf('fn-data-layer');
    const holders = graph.edges
      .filter((edge) => edge.type === 'calls' && edge.to.includes('orders.repository.ts'))
      .map((edge) => edge.from);

    // A query belongs to the function it is written in, whatever that function
    // is called and whether or not anything calls it: the arrow on a const and
    // the declared function are both bodies of this repository.
    expect(new Set(holders)).toEqual(
      new Set([
        'fn-data-layer#src/orders/orders.repository.ts:listOrders',
        'fn-data-layer#src/orders/orders.repository.ts:saveOrder',
        // The query is one body further in, inside an arrow the exported
        // function keeps to itself, and belongs to the exported function.
        'fn-data-layer#src/orders/orders.repository.ts:archiveOrder',
        'fn-data-layer#src/orders/orders.repository.ts:saveInvoice',
      ]),
    );
  });
});

describe('the shapes a module of functions is written in', () => {
  it('reads a module of functions spelled as an object', async () => {
    const graph = await graphOf('fn-data-layer');
    const holders = graph.edges
      .filter((edge) => edge.type === 'calls' && edge.to.includes('orders.object.ts'))
      .map((edge) => edge.from);

    expect(holders).toEqual(['fn-data-layer#src/orders/orders.object.ts:orderQueries.list']);
  });

  it('says so about the one query it still cannot attribute', async () => {
    const graph = await graphOf('fn-data-layer');
    const rows = graph.unresolved.filter((row) => row.reason === 'db-call-at-module-level');

    // A query at the top level of a module runs at import and belongs to no
    // function anybody can name. There is nothing to hang it off, so it is
    // reported rather than dropped — which is what every query in a module of
    // functions used to be (R52).
    expect(rows).toHaveLength(1);
    expect(rows[0]?.file).toBe('src/orders/orders.object.ts');
    expect(rows[0]?.symbol).toBe('orders.find');
  });
});

describe('the document a write stores', () => {
  it('is recorded for both spellings of the same entity', async () => {
    const graph = await graphOf('fn-data-layer');
    const writes = graph.nodes.filter(
      (node) => node.type === 'db_query' && node.meta?.['op'] === 'write',
    );

    // `Repository<Order>` and `Repository<InvoiceEntity>` are one fact written
    // two ways. Recording the document only for the second — the only one with
    // a wrapper suffix to strip — is what left a project that does not suffix
    // its entities with no answer at all about what its writes store (R48).
    expect(writes).toHaveLength(4);
    for (const write of writes) expect(write.meta?.['entityTypeId']).toBeTypeOf('string');

    const documents = new Set(writes.map((write) => write.meta?.['entityTypeId']));
    expect(documents).toEqual(
      new Set(['type:fn-data-layer#Order', 'type:fn-data-layer#InvoiceEntity']),
    );

    // The declared name is still reported only when it differed from the table,
    // which is the one thing `entityType` was ever about. Both classes state
    // their table with `@Entity(...)`, and the table is what they state (P88
    // D1), so both declared names differ from it now.
    const named = writes.filter((write) => write.meta?.['entityType'] !== undefined);
    expect(named.map((write) => [write.meta?.['table'], write.meta?.['entityType']]).sort()).toEqual([
      ['invoices', 'InvoiceEntity'],
      ['invoices', 'InvoiceEntity'],
      ['orders', 'Order'],
      ['orders', 'Order'],
    ]);
  });
});

describe('a chain that carries two operations', () => {
  it('is one query, recorded as the call that runs it', async () => {
    const graph = await graphOf('nest-knex');
    // `this.db.select('id').from('users').whereRaw(…).first()` — `select` and
    // `first` are both operations of the knex descriptor and every link of the
    // chain starts at the same position, so both used to be emitted for one
    // visit to the database (R49).
    const chain = queriesIn(graph, 'src/users/users.service.ts').filter(
      (node) => node.line === 33,
    );
    expect(chain).toHaveLength(1);
    expect(chain[0]?.meta?.['method']).toBe('first');
    expect(chain[0]?.meta?.['table']).toBe('users');
  });

  it('leaves one node per position, which is what the pass now counts', async () => {
    const graph = await graphOf('nest-knex');
    const queries = graph.nodes.filter((node) => node.type === 'db_query');

    // The count of queries is what decides whether to report a repository whose
    // data layer nobody could read, and it used to be a tally of emissions
    // rather than of nodes. Two chains here carry two operations each, so the
    // tally was two higher than the graph it was meant to describe. The pass
    // now counts the set of leaf ids it recorded, which is this set, so the two
    // cannot drift apart.
    expect(queries).toHaveLength(10);
    expect(new Set(queries.map((node) => node.id)).size).toBe(queries.length);
    expect(graph.unresolved.filter((row) => row.reason === 'db-package-unread')).toEqual([]);
  });
});

/**
 * The tables are asked about words from the source, so they are asked about
 * every word - including the four the language puts on every object whether a
 * program wrote them or not. A lookup written as an object literal answers for
 * those, and one did: `value.toString()` on a receiver of a described package
 * found `Object.prototype.toString`, and two `db_query` nodes labelled
 * `function toString() { [native code] }` went into a notification service's graph (R122).
 *
 * Asserted as "no node anywhere names this file" rather than as "no `db_query`
 * for this call", because the failure is a node minted from a value nobody read
 * and there is no reason to assume the next one will have the type the last one
 * had. Both fixture files hold module-level functions only, so a body there
 * earns a node exactly when a leaf is found in it and nothing else can make the
 * file appear.
 */
describe('a method every object has', () => {
  const NAMED_BY_NOBODY = [
    ['fn-data-layer', 'src/orders/prototype-names.ts'],
    ['nest-leaves', 'src/orders/prototype-names.ts'],
  ] as const;

  for (const [fixture, file] of NAMED_BY_NOBODY) {
    it(`produces no node anywhere in ${fixture}'s graph`, async () => {
      const graph = await graphOf(fixture);
      expect(graph.nodes.filter((node) => node.file === file)).toEqual([]);
    });
  }
});

/**
 * `knex.raw(sql)` is a statement when it runs on its own and a fragment of
 * another query when a builder takes it (R155).
 *
 * Before R155 every one of these calls was counted and nothing else: `raw` is
 * not an operation of the knex descriptor, so its SQL was never read. The text
 * is read with the reader the `pg` descriptor already uses, and where the call
 * sits decides whether it is a query at all.
 */
describe('the SQL handed to knex.raw', () => {
  const FILE = 'src/reports/reports.service.ts';

  it('reads each statement on its own, and each builder query once', async () => {
    const graph = await graphOf('nest-knex-raw');
    const read = queriesIn(graph, FILE).map((node) => [
      node.line,
      node.label,
      node.meta?.['tables'],
    ]);
    expect(read).toEqual([
      [14, 'read orders', ['orders']],
      [20, 'delete order_events', ['order_events']],
      [27, 'read orders', ['orders', 'customers']],
      [36, 'read orders', ['orders']],
      [44, 'read orders', ['orders']],
      [45, 'read refunds', ['refunds']],
      [52, 'access ?', []],
      [67, 'read orders', ['orders']],
      [78, 'read customers', ['customers']],
      [86, 'write orders', ['orders']],
      [98, 'read orders', ['orders', 'refunds']],
    ]);
  });

  it('says a statement whose table is computed could not be read, and nothing else', async () => {
    const graph = await graphOf('nest-knex-raw');
    // The call graph's own rows about the builder chain are another reader's.
    const rows = graph.unresolved
      .filter((row) => row.file === FILE && row.reason !== 'call-dynamic-receiver')
      .map((row) => [row.line, row.reason]);
    expect(rows).toEqual([[52, 'sql-parse-failed']]);
  });
});

/**
 * A statement read in full that names no table is counted, and is not a
 * failure, whichever driver takes it (R162).
 *
 * `knex.raw('SELECT 1')` was counted after R155, while `pool.query('SELECT 1')`,
 * `pool.query('BEGIN')` and `pool.query('COMMIT')` each wrote
 * `sql-parse-failed`, whose hint says the text "is not a literal". Only the
 * statement whose table is computed is one the reader could not read.
 */
describe('a pg statement that names no table', () => {
  const FILE = 'src/orders/orders.service.ts';

  it('draws the statements that name a table, and nothing for the rest', async () => {
    const graph = await graphOf('pg-no-table');
    const read = queriesIn(graph, FILE).map((node) => [node.line, node.label]);
    expect(read).toEqual([
      [10, 'read orders'],
      [24, 'write orders'],
      [31, 'access ?'],
    ]);
  });

  it('writes a row only for the statement whose table is computed', async () => {
    const graph = await graphOf('pg-no-table');
    const rows = graph.unresolved
      .filter((row) => row.file === FILE)
      .map((row) => [row.line, row.reason]);
    expect(rows).toEqual([[31, 'sql-parse-failed']]);
  });
});

/**
 * A driver whose every query is a statement in its text (R215): what manages
 * the connection - `pool.connect()`, `client.release()`, `pool.end()`,
 * `pool.on('error', …)` - is not a query, where it was a `pg` call with no
 * statement (`access ?`, `sql-parse-failed`).
 */
describe('a pg pool managing its connections', () => {
  const FILE = 'src/store.ts';

  it('draws the queries and nothing for connect, release, end or on', async () => {
    const graph = await graphOf('settings-topics-handed-queries');
    expect(queriesIn(graph, FILE).map((node) => [node.line, node.label, node.meta?.['method']])).toEqual([
      [10, 'read orders', 'query'],
      [17, 'read carts', 'find'],
      [23, 'write items', 'insertOne'],
    ]);
    expect(graph.unresolved.filter((row) => row.file === FILE && row.reason === 'sql-parse-failed')).toEqual([]);
  });

  it('leaves the other SQL libraries as they were: none lists a connection call, and none reads every call as a statement', () => {
    const managing = ['connect', 'end', 'release', 'on', 'close', 'destroy', 'initialize', 'authenticate'];
    for (const { descriptor } of dbAdapters) {
      if (descriptor.package === 'pg' || descriptor.package === 'local') continue;
      expect(descriptor.tableOverride?.kind, descriptor.package).not.toBe('sql-parse');
      // A model's `destroy` deletes its rows, and is the one listed.
      const listed = managing.filter((method) => operationOf(descriptor, method) !== null);
      expect(listed, descriptor.package).toEqual(descriptor.package === 'sequelize' ? ['destroy'] : []);
    }
  });
});

/**
 * A call written against a method's name belongs to the method it dispatches
 * to (R158).
 *
 * Two providers implement one interface, each builds its address from `uid`,
 * and each calls itself through `this`. The compiler's references of one
 * provider's `deleteEvent` take in the interface member and, through it, the
 * other provider's calls, so basecamp's request was forwarded to zoho's
 * `this.deleteEvent('stale')` and to the manager's call through the interface,
 * and basecamp's own request went missing. On a scheduling app that was seven `GET ?`
 * rows at the wrong calendars and no `PUT .../trashed.json` at all.
 */
describe('a parameter forwarded through an interface method', () => {
  const requests = async (): Promise<string[]> => {
    const graph = await graphOf('nest-interface-dispatch');
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    return graph.edges
      .filter((edge) => edge.type === 'calls' && byId.get(edge.to)?.type === 'http_out')
      .map((edge) => `${edge.from.split(':').pop()} -> ${byId.get(edge.to)?.label}`)
      .sort();
  };

  it('reaches only the callers that run this implementation, and keeps its own request', async () => {
    expect(await requests()).toEqual(
      [
        // Called through the interface: either provider may run, so each keeps
        // the request it writes, with the hole where `uid` goes.
        'BasecampCalendarService.deleteEvent -> PUT /schedule_entries/:param/trashed.json',
        'ZohoCalendarService.deleteEvent -> DELETE /events/:param',
        // Called through `this`: the class's own implementation, and only it.
        'BasecampCalendarService.updateEvent -> PUT /schedule_entries/draft/trashed.json',
        'ZohoCalendarService.updateEvent -> DELETE /events/stale',
        // Called through the concrete class from elsewhere.
        'CalendarManagerService.archive -> PUT /schedule_entries/archived/trashed.json',
      ].sort(),
    );
  });
});

/**
 * A request credited to the caller that fills in its address keeps the verb
 * and the host it states itself (R161).
 *
 * Only the address used to be rebuilt at the caller. The verb came from the
 * caller's call - its name, or GET - so `fetch(url, { method: 'PUT' })` read as
 * GET, and a caller of a client method named `get` turned `axios.delete` into
 * GET. The host was read as the first segment of a path, `/https:/host/…`.
 */
describe('a request forwarded to its callers', () => {
  const requests = async (): Promise<string[]> => {
    const graph = await graphOf('nest-forwarded-verb');
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    return graph.edges
      .filter((edge) => edge.type === 'calls' && byId.get(edge.from)?.type === 'http_out')
      .map((edge) => {
        const request = byId.get(edge.from);
        const caller = graph.edges.find((item) => item.to === edge.from)?.from.split(':').pop();
        return `${caller} -> ${request?.label} @ ${byId.get(edge.to)?.label}`;
      })
      .sort();
  };

  it('keeps the verb and the host the request states', async () => {
    expect(await requests()).toEqual(
      [
        'ItemsService.restore -> PUT /items/featured @ api.example.com',
        'StockService.refill -> PUT /items/restocked @ api.example.com',
        // Through a client method named `get`: the request says DELETE.
        'ItemsService.purge -> DELETE /items/expired @ api.example.com',
        'StockService.retire -> DELETE /items/retired @ api.example.com',
        // `{ method: 'GET', ...init }` is a default the caller's settings
        // replace, so the caller's verb is the one sent.
        'StockService.archive -> POST /items/archive @ api.example.com',
        // Handed the verb by the caller (P91): the one it hands in, and none
        // where nothing can read what it hands in.
        'Restocker.restock -> PATCH /items/:param/stock @ api.example.com',
        'Restocker.reserve -> POST /items/reservations @ api.example.com',
        'Restocker.settle -> ? /items/settlement @ api.example.com',
        // A member of the options the caller hands in, or the default where
        // it hands none (R179).
        'Ordering.place -> POST /orders @ api.example.com',
        'Ordering.cancel -> DELETE /orders/:param @ api.example.com',
      ].sort(),
    );
  });

  it('reads no body from a caller whose request carries its own settings', async () => {
    const graph = await graphOf('nest-forwarded-verb');
    const bodies = graph.nodes
      .filter((node) => node.type === 'http_out' && node.meta?.path !== '/items/reservations')
      .map((node) => node.meta?.bodyType ?? null);
    // The caller's second argument is `reason`, or the settings it hands
    // over, or the path beside the verb it hands in, or the options it hands
    // in; none is a body.
    expect(bodies).toEqual([null, null, null, null, null, null, null, null, null]);
  });

  it('reads the body a wrapper is handed at the caller that hands it (P128)', async () => {
    const graph = await graphOf('nest-forwarded-verb');
    const reserve = graph.nodes.find((node) => node.type === 'http_out' && node.meta?.path === '/items/reservations');
    expect(reserve?.meta).toMatchObject({ method: 'POST', bodyFrom: 'literal', bodyKeys: ['count', 'id'] });
  });
});

/**
 * A body handed through a verb wrapper (P128): `req(method, path, body)` sets
 * `init.body = JSON.stringify(body)`, and the caller's `invoice` is what is
 * sent - not its second argument, which is the path.
 */
describe('a body handed through a verb wrapper', () => {
  const request = async (path: string): Promise<GraphNode | undefined> =>
    (await graphOf('nest-client-wrapper')).nodes.find((node) => node.type === 'http_out' && node.meta?.path === path && node.meta?.method !== 'GET');

  it('carries the type the caller hands in', async () => {
    expect((await request('/invoices'))?.meta).toMatchObject({
      method: 'POST',
      bodyType: 'type:nest-client-wrapper#Invoice',
      bodyFrom: 'value',
    });
  });

  it('reads the body a request writes in its own settings, where it is made (P131)', async () => {
    const graph = await graphOf('nest-client-wrapper');
    const sent = graph.nodes.find((node) => node.type === 'http_out' && String(node.meta?.path).endsWith('/sendMessage'));
    expect(sent?.meta).toMatchObject({ method: 'POST', bodyType: '{text:string}', bodyFrom: 'literal', bodyKeys: ['text'] });
  });

  it('leaves a wrapper that settles the verb on the way out as it was', async () => {
    expect((await request('/orders'))?.meta).toMatchObject({ bodyType: 'type:nest-client-wrapper#Order', bodyFrom: 'value' });
    expect((await request('/orders/:param/cancel'))?.meta).toMatchObject({ bodyFrom: 'literal', bodyKeys: ['reason'] });
  });
});

describe('the query a request writes in its options (P256)', () => {
  it("records the keys of a GET's params written in place", async () => {
    const graph = await graphOf('rpc-shared-types/apps/worker');
    const teas = graph.nodes.find((node) => node.type === 'http_out' && node.meta?.path === '/api/products');
    expect(teas?.meta).toMatchObject({ method: 'GET', queryKeys: ['category'], queryType: '{category:string}' });
  });

  it("records a wrapper's own query keys beside the ones its caller hands it (P258)", async () => {
    const graph = await graphOf('rpc-shared-types/apps/worker');
    const search = graph.nodes.find((node) => node.type === 'http_out' && node.meta?.path === '/api/search');
    expect(search?.meta).toMatchObject({ method: 'GET', queryKeys: ['limit', 'q'] });
    expect(graph.edges.some((edge) => edge.type === 'calls' && edge.to === search?.id && edge.from.endsWith(':CatalogSearch.tea'))).toBe(true);
  });

  it('reads an address built with `+` after its `?`, keys held in constants, and says headers handed by a name (P262)', async () => {
    const graph = await graphOf('rpc-shared-types/apps/worker');
    const requests = graph.nodes.filter((node) => node.type === 'http_out');
    expect(requests.find((node) => node.meta?.['url'] === '${CATALOG_URL}/api/search?${…}')?.meta).toMatchObject({ path: '/api/search', queryKeys: ['limit', 'q'], queryInAddress: true });
    const browse = requests.find((node) => node.meta?.['path'] === '/api/browse');
    expect(browse?.meta).toMatchObject({ queryKeys: ['category', 'page'], headersUnread: true });
    expect(browse?.meta).not.toHaveProperty('headerKeys');
  });

  it("reads the headers a server's client adds - an instance's interceptor, the framework's module - and the ones read off the answer (P265)", async () => {
    const graph = await graphOf('rpc-shared-types/apps/worker');
    const from = (method: string) => {
      const call = graph.edges.find((edge) => edge.type === 'calls' && edge.from.endsWith(`:CatalogTenant.${method}`) && edge.to.startsWith('http_out'));
      return graph.nodes.find((node) => node.id === call?.to)?.meta ?? {};
    };
    expect(from('browse')).toMatchObject({ path: '/api/browse', headerKeys: ['x-tenant'] });
    expect(from('browse')).not.toHaveProperty('headersUnread');
    expect(from('browseShared')).toMatchObject({ path: '/api/browse', headerKeys: ['x-tenant'] });
    expect(from('total')).toMatchObject({ path: '/api/page', headerKeys: ['x-tenant'], responseHeaderKeys: ['x-total'] });
  });
});

describe('a route whose work is behind an object a factory hands back, and the wrapper in front of it (P276)', () => {
  const shop = (): Promise<RepoGraph> =>
    extractRepo({
      rootDir: resolve(FIXTURES, 'front-end-navigations/shop'),
      repo: 'shop',
      service: { name: 'shop', repo: resolve(FIXTURES, 'front-end-navigations/shop'), type: 'nextjs' },
      registry: registerEntryAdapters(registerDbAdapters(new AdapterRegistry())),
      extraPasses: [leavesPass],
    });
  const calls = (graph: RepoGraph): string[] =>
    graph.edges
      .filter((edge) => edge.type === 'calls')
      .map((edge) => `${edge.from.split('#')[1]} -> ${edge.to.split('#')[1]?.replace(/:\d+:\d+$/, '') ?? edge.to}`)
      .sort();

  it("follows a call through the object to the member it lands on, `this` of a member included, and walks the wrapper's body", async () => {
    const graph = await shop();
    const drawn = calls(graph);
    expect(drawn).toEqual(
      expect.arrayContaining([
        'pages/api/orders.ts:handler -> gateways/orders.gateway.ts:OrdersGateway.list',
        'pages/api/orders.ts:handler -> gateways/orders.gateway.ts:OrdersGateway.latest',
        'pages/api/orders.ts:handler -> gateways/orders.gateway.ts:OrdersGateway.remove',
        'gateways/orders.gateway.ts:OrdersGateway.latest -> gateways/orders.gateway.ts:OrdersGateway.list',
        'pages/api/orders.ts:withAudit -> lib/with-audit.ts:withAudit',
        'lib/with-audit.ts:withAudit -> lib/audit.ts:recordVisit',
      ]),
    );
    // The factory that only hands the object back holds nothing of its own.
    expect(graph.nodes.some((node) => node.id.endsWith(':OrdersGateway'))).toBe(false);
    expect(graph.unresolved.flatMap((row) => (row.meta?.['causes'] as Array<{ cause: string }> | undefined) ?? [{ cause: String(row.meta?.['cause']) }]).some((cause) => cause.cause === 'object-literal')).toBe(false);
  });

  it("puts the members' requests on them, with the header written to the client's defaults", async () => {
    const graph = await shop();
    const request = (holder: string) => {
      const edge = graph.edges.find((each) => each.type === 'calls' && each.from.endsWith(`:${holder}`) && each.to.startsWith('http_out'));
      return graph.nodes.find((node) => node.id === edge?.to)?.meta ?? {};
    };
    expect(request('OrdersGateway.list')).toMatchObject({ method: 'GET', path: '/orders', headerKeys: ['x-shop'] });
    expect(request('OrdersGateway.remove')).toMatchObject({ method: 'DELETE', headerKeys: ['x-shop'] });
    expect(request('recordVisit')).toMatchObject({ method: 'POST', path: '/visits' });
  });
});

describe('a factory that does more than hand back its object (P288)', () => {
  it("holds a member's request once, by the member, and keeps the factory's own body", async () => {
    const graph = await extractRepo({
      rootDir: resolve(FIXTURES, 'front-end-route-helpers/catalog'),
      repo: 'catalog',
      service: { name: 'catalog', repo: resolve(FIXTURES, 'front-end-route-helpers/catalog'), type: 'nextjs' },
      registry: registerEntryAdapters(registerDbAdapters(new AdapterRegistry())),
      extraPasses: [leavesPass],
    });
    const holders = graph.edges
      .filter((edge) => edge.type === 'calls' && edge.to.startsWith('http_out'))
      .map((edge) => edge.from.split('#')[1])
      .sort();
    // `client.get('/products')` is written in `list`, inside the factory's body: the member holds it, the factory does not.
    expect(holders).toEqual(['gateways/products.gateway.ts:ProductsGateway.list']);
    expect(graph.edges.some((edge) => edge.type === 'calls' && edge.from.endsWith(':handler') && edge.to.endsWith(':ProductsGateway.list'))).toBe(true);
  });
});

describe('tables named where they are set (P88)', () => {
  const recipes = (): Promise<RepoGraph> => graphOf('tables-set-elsewhere/recipes-api');
  const ratings = (): Promise<RepoGraph> => graphOf('tables-set-elsewhere/ratings-api');

  /** The query a method holds, by the method's label. */
  const queryOf = (graph: RepoGraph, holder: string): GraphNode | undefined => {
    const edge = graph.edges.find(
      (each) => each.type === 'calls' && each.from.endsWith(`:${holder}`) && each.to.startsWith('db_query:'),
    );
    return edge === undefined ? undefined : graph.nodes.find((node) => node.id === edge.to);
  };
  const confidenceInto = (graph: RepoGraph, query: GraphNode | undefined): string | undefined =>
    graph.edges.find((edge) => edge.to === query?.id && edge.type === 'calls')?.confidence;
  const rowsAt = (graph: RepoGraph, file: string, reason: string) =>
    graph.unresolved.filter((row) => row.file === file && row.reason === reason);
  const statsOf = (graph: RepoGraph): Record<string, unknown> =>
    (graph.nodes.find((node) => node.type === 'repo')?.meta?.['stats'] ?? {}) as Record<string, unknown>;

  it('lists no name-only row at a call drawn as a static edge into a repository method, and counts it', async () => {
    const graph = await recipes();
    expect(rowsAt(graph, 'src/recipes/recipes.service.ts', 'db-receiver-name-only')).toEqual([]);
    expect(statsOf(graph)['receiversExplainedByEdge']).toBe(1);
  });

  it('keeps the row where no edge explains the call', async () => {
    const graph = await ratings();
    const kept = rowsAt(graph, 'src/ratings/ratings.service.ts', 'db-receiver-name-only');
    expect(kept.map((row) => row.symbol)).toEqual(['this.reviewsRepository.recent']);
    expect(kept[0]?.meta).toEqual({ cause: 'data-layer-unnamed' });
    expect(statsOf(graph)['receiversExplainedByEdge']).toBe(1);
  });

  it('reads the field a subclass sets for a base nothing configures', async () => {
    const graph = await recipes();
    const list = queryOf(graph, 'RecipesService.list');
    expect(list?.meta).toMatchObject({ table: 'recipes', op: 'read', tableFrom: 'inferred-property' });
    expect(confidenceInto(graph, list)).toBe('static');
    expect(queryOf(graph, 'RecipesService.popular')?.meta).toMatchObject({ table: 'recipes' });
  });

  it('reads the field through two levels of bases', async () => {
    const graph = await recipes();
    for (const holder of ['RecipesService.cookbooks', 'RecipesService.newestCookbooks']) {
      expect(queryOf(graph, holder)?.meta).toMatchObject({ table: 'cookbooks', tableFrom: 'inferred-property' });
    }
  });

  it('lowers the confidence where the field is not readonly', async () => {
    const graph = await recipes();
    const tags = queryOf(graph, 'RecipesService.tags');
    expect(tags?.meta).toMatchObject({ table: 'tags', tableFrom: 'inferred-property' });
    expect(confidenceInto(graph, tags)).toBe('heuristic');
  });

  it('names the subclass whose field cannot be read', async () => {
    const graph = await recipes();
    const [row] = rowsAt(graph, 'src/recipes/recipes.service.ts', 'dynamic-table-name');
    expect(row?.level).toBeUndefined();
    expect(row?.hint).toContain('DraftsRepository sets collectionName');
  });

  it('keeps the base queries at info, declared for every class that extends them', async () => {
    const graph = await recipes();
    // Folded into one row: the two queries of the first base and the one of
    // the second, each written once for every class under it.
    const rows = graph.unresolved.filter((row) => row.reason === 'dynamic-table-name' && row.level === 'info');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ file: 'src/db/base.repository.ts', sites: 3 });
    // What to do names the base, and there are two: neither stands for the other (R255).
    expect(rows[0]?.hint).toBe('What to do differs from place to place, and no place is listed here.');
  });

  it('reads the collection a helper method and a getter hand out', async () => {
    const graph = await recipes();
    expect(queryOf(graph, 'CommentsStore.add')?.meta).toMatchObject({ table: 'comments', op: 'write', tableFrom: 'helper' });
    expect(queryOf(graph, 'CommentsStore.forRecipe')?.meta).toMatchObject({ table: 'comments', op: 'read', tableFrom: 'helper' });
    // A helper whose table is its caller's argument stays a gap.
    expect(queryOf(graph, 'CommentsStore.flag')?.meta?.['table']).toBeNull();
    expect(rowsAt(graph, 'src/comments/comments.store.ts', 'dynamic-table-name')).toHaveLength(1);
  });

  it('names a manager call by the entity class it is handed', async () => {
    const graph = await ratings();
    expect(queryOf(graph, 'RatingsRepository.topRated')?.meta).toMatchObject({
      table: 'ratings',
      source: 'entity-arg',
      entityType: 'Rating',
    });
    expect(queryOf(graph, 'RatingsRepository.reviewersNamed')?.meta).toMatchObject({ table: 'Reviewer', source: 'entity-arg' });
    expect(queryOf(graph, 'RatingsRepository.reviewersNamed')?.meta?.['entityType']).toBeUndefined();
    expect(queryOf(graph, 'RatingsRepository.award')?.meta).toMatchObject({ table: 'reviewer_badges', op: 'write' });
    expect(queryOf(graph, 'RatingsRepository.award')?.meta?.['entityTypeId']).toBeTypeOf('string');
    expect(queryOf(graph, 'RatingsRepository.fromBuilder')?.meta).toMatchObject({ table: 'ratings', source: 'entity-arg' });
  });

  it('names the type-argument path the same way', async () => {
    const graph = await ratings();
    expect(queryOf(graph, 'RatingsService.all')?.meta).toMatchObject({ table: 'ratings', source: 'type-arg', entityType: 'Rating' });
    expect(queryOf(graph, 'RatingsRepository.count')?.meta).toMatchObject({ table: 'ratings', source: 'type-arg' });
    expect(queryOf(graph, 'RatingsRepository.badges')?.meta).toMatchObject({ table: 'reviewer_badges' });
    const tables = graph.nodes.filter((node) => node.type === 'table').map((node) => node.label).sort();
    expect(tables).toEqual(['Reviewer', 'ratings', 'reviewer_badges']);
  });

  it('keeps a sub-query and SQL built at run time as gaps', async () => {
    const graph = await ratings();
    const rows = rowsAt(graph, 'src/ratings/ratings.repository.ts', 'dynamic-table-name');
    expect(rows.map((row) => row.symbol).sort()).toEqual(['this.em.createQueryBuilder', 'this.em.query']);
    expect(queryOf(graph, 'RatingsRepository.nested')?.meta?.['source']).toBe('none');
  });
});

describe('explainedByEdge', () => {
  const method = (id: string, repo = 'shop'): GraphNode => ({ id, type: 'method', label: id.split(':').pop() ?? id, repo });
  const nodes = new Map([
    ['a', method('shop#a.ts:OrdersRepository.findOpen')],
    ['b', method('other#b.ts:OrdersRepository.findOpen', 'other')],
  ]);
  const nodeOf = (id: string): GraphNode | undefined => nodes.get(id);
  const edge = (to: string, confidence: 'static' | 'heuristic') =>
    ({ from: 'caller', to, type: 'calls', confidence, file: 'x.ts', line: 3 }) as const;

  it('answers for a static edge into a method of this repository, by place and method name', () => {
    const explained = explainedByEdge([edge('a', 'static')], nodeOf, 'shop');
    expect(explained('caller', 'x.ts', 3, 'findOpen')).toBe(true);
    expect(explained('caller', 'x.ts', 4, 'findOpen')).toBe(false);
    expect(explained('caller', 'x.ts', 3, 'findAll')).toBe(false);
  });

  it('does not answer for a heuristic edge, or one into another repository', () => {
    expect(explainedByEdge([edge('a', 'heuristic')], nodeOf, 'shop')('caller', 'x.ts', 3, 'findOpen')).toBe(false);
    expect(explainedByEdge([edge('b', 'static')], nodeOf, 'shop')('caller', 'x.ts', 3, 'findOpen')).toBe(false);
  });
});

/**
 * A worker's request through its binding, a client handed the verb, and a
 * request to exactly what a setting holds (P91).
 */
describe('requests the dead-routes fixture makes', () => {
  const requestsOf = (graph: RepoGraph) =>
    graph.nodes
      .filter((node) => node.type === 'http_out')
      .map((node): Record<string, unknown> => ({ line: node.line, ...node.meta }))
      .sort((a, b) => Number(a['line'] ?? 0) - Number(b['line'] ?? 0));

  it('records a request through a binding at its path, with the binding and no host', async () => {
    const graph = await graphOf('multi-repo-dead-routes/orders-worker');
    const [item, , restock] = requestsOf(graph);
    expect(item).toMatchObject({ method: 'GET', path: '/items/:param', binding: 'CATALOG' });
    expect(item?.['host']).toBeUndefined();
    // Handed the verb by its caller, and its second argument is the wrapper's path, not a body.
    expect(restock).toMatchObject({ method: 'PATCH', path: '/items/:param', binding: 'CATALOG', bodyType: null });
    expect(graph.nodes.some((node) => node.type === 'external_api')).toBe(false);
  });

  it('records the annotation a function carries in JSDoc as the decorator it stands for', async () => {
    const graph = await graphOf('multi-repo-dead-routes/orders-worker');
    const fn = graph.nodes.find((node) => node.type === 'function' && node.label === 'allItems');
    expect(fn?.meta?.['markers']).toEqual([{ name: 'CallsService', args: ['catalog', 'GET /items'] }]);
  });

  it('records a request to exactly what a setting holds as rooted at it, with nothing more to its path', async () => {
    const graph = await graphOf('multi-repo-dead-routes/ops-scripts');
    expect(requestsOf(graph)).toEqual([expect.objectContaining({ method: 'POST', path: '', baseUrlEnv: 'REINDEX_URL' })]);
    expect(graph.unresolved.map((row) => row.reason)).not.toContain('dynamic-http-url');
  });
});

describe("TypeORM's raw SQL, read as a statement (P126)", () => {
  const meta = (graph: RepoGraph, file: string): Record<string, unknown>[] =>
    queriesIn(graph, file).map((node) => {
      const { receiver: _spelling, entityTypeId: _id, ...rest } = node.meta ?? {};
      return { line: node.line, ...rest };
    });

  it('names the tables and the verb a whole statement writes, and the flags read off its text', async () => {
    const graph = await graphOf('loops-worth-fixing/parcels');
    expect(meta(graph, 'src/parcels/handover.ts')).toEqual([
      // `runner.query('UPDATE parcels … WHERE id = $2 AND status = $3')`
      { line: 19, op: 'write', table: 'parcels', tables: ['parcels'], package: 'typeorm', method: 'query', source: 'sql-parse', conditional: true },
      // `manager.update(Parcel, { id, status: 'open' }, …)`: the criteria after the class.
      { line: 26, op: 'write', table: 'parcels', tables: ['parcels'], package: 'typeorm', method: 'update', source: 'entity-arg', conditional: true, entityType: 'Parcel' },
      // `manager.query('SELECT … WHERE id = ANY($1)')`
      { line: 34, op: 'read', table: 'parcels', tables: ['parcels'], package: 'typeorm', method: 'query', source: 'sql-parse', batch: true },
      // `repository.query('SELECT … FROM parcels p JOIN carriers c …')`: the text, not the type argument.
      { line: 44, op: 'read', table: 'parcels', tables: ['parcels', 'carriers'], package: 'typeorm', method: 'query', source: 'sql-parse' },
    ]);
  });

  it('reads a statement not read whole as the library reads its other calls', async () => {
    const graph = await graphOf('tables-set-elsewhere/ratings-api');
    const raw = queriesIn(graph, 'src/ratings/ratings.repository.ts').filter((node) => node.meta?.['method'] === 'query');
    // `this.em.query('SELECT * FROM ratings WHERE ' + where)`: the manager's
    // own row for a table it cannot name, not the row for computed SQL.
    expect(raw.map((node) => node.meta?.['source'])).toEqual(['none']);
    const reasons = graph.unresolved
      .filter((row) => row.file === 'src/ratings/ratings.repository.ts' && row.line === raw[0]?.line)
      .map((row) => row.reason);
    expect(reasons).toContain('dynamic-table-name');
    expect(reasons).not.toContain('sql-parse-failed');
  });
});

describe('callers held by a const, and ports they hand (P318)', () => {
  it('follows a request out to callers written as an arrow or a function expression held by a const, each at its port or path', async () => {
    const graph = await graphOf('ports-handed-by-callers/jobs');
    const owners = new Map(graph.edges.filter((edge) => edge.type === 'calls').map((edge) => [edge.to, edge.from.replace(/^.*:/, '')]));
    const requests = graph.nodes
      .filter((node) => node.type === 'http_out')
      .map((node) => `${owners.get(node.id) ?? '?'} ${String(node.meta?.['host'])} ${String(node.meta?.['path'])}`);
    expect(requests.sort()).toEqual([
      'catalogHealth localhost:4600 /health',
      // A port a class keeps, handed straight after the host.
      'pingStock localhost:4700 /health',
      'productsV1 localhost:4600 /v1/products',
      'stockHealth localhost:4700 /health',
      'stockLevels localhost:4700 /levels',
    ]);
    expect(graph.unresolved.filter((row) => row.reason === 'dynamic-http-url')).toEqual([]);
  });
});

describe('ports a class keeps, and a number with no colon (P324)', () => {
  it('reads a number a class or a module keeps in a port place, handed or written there, and a number glued to the host as spelled, with a row', async () => {
    const graph = await graphOf('ports-kept-receivers-in-fields/jobs');
    const owners = new Map(graph.edges.filter((edge) => edge.type === 'calls').map((edge) => [edge.to, edge.from.replace(/^.*:/, '')]));
    const requests = graph.nodes
      .filter((node) => node.type === 'http_out')
      .map((node) => `${owners.get(node.id) ?? '?'} ${String(node.meta?.['host'])} ${String(node.meta?.['path'])}`);
    expect(requests.sort()).toEqual([
      'catalogHealth localhost:4600 /health',
      'catalogHealthAgain localhost:4600 /health',
      'probeCatalog localhost4600 /health',
      'stockHealth localhost:4700 /health',
      'stockLevels localhost:4700 /levels',
    ]);
    const rows = graph.unresolved.filter((row) => row.reason === 'address-port-without-colon');
    expect(rows.map((row) => [row.line, row.meta?.['host'], row.meta?.['number']])).toEqual([[40, 'localhost', '4600']]);
    expect(graph.unresolved.filter((row) => row.reason === 'dynamic-http-url')).toEqual([]);
  });
});

describe("a server's own requests with no host (P263)", () => {
  it("reads Nitro's $fetch as a call its routes answer in process, and the platform fetch and ofetch as having no origin", async () => {
    const graph = await graphOf('own-origin-requests/shop');
    const requests = graph.nodes
      .filter((node) => node.type === 'http_out')
      .map((node) => `${node.file}:${node.line} ${String(node.meta?.['method'])} ${String(node.meta?.['path'])} ${node.meta?.['inProcess'] === true ? 'in process' : node.meta?.['originless'] === true ? 'no origin' : '-'}`);
    // `$fetch('/items', { baseURL })` writes a base the reader does not follow, and is not read.
    expect(requests.sort()).toEqual([
      'server/api/legacy.get.ts:3 GET /api/orders no origin',
      'server/api/remote.get.ts:6 GET /api/orders no origin',
      'server/api/summary.get.ts:3 GET /api/orders in process',
      'server/api/summary.get.ts:4 GET /catalog/items in process',
    ]);
  });

  it('marks nothing where the address has a host', async () => {
    const graph = await graphOf('own-origin-requests/catalog');
    expect(graph.nodes.filter((node) => node.meta?.['originless'] === true || node.meta?.['inProcess'] === true)).toEqual([]);
  });
});

describe('a setting read in a module’s own statements (P401)', () => {
  it('records the key with no body to draw it from, and keeps a key a body reads as that body’s', async () => {
    const graph = await graphOf('findings-settings-guards-helper/ledger');
    const keys = graph.nodes
      .filter((node) => node.type === 'config_key')
      .map((node) => [node.label, node.meta?.['moduleLevel'] === true, node.meta?.['fallback'] === true])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(keys).toEqual([
      ['CACHE_HOST', true, false],
      ['LEDGER_REGION', true, false],
      ['PAYMENT_PROVIDER', true, false],
      ['PORT', true, true],
    ]);
    expect(graph.edges.filter((edge) => edge.type === 'reads_config')).toEqual([]);
  });
});

describe('a request a helper makes under a branch on what its caller hands in (P401)', () => {
  it('credits each caller with the branch it takes, and a caller handing a verb not read with none', async () => {
    const graph = await graphOf('findings-settings-guards-helper/gateway');
    const requests = graph.nodes
      .filter((node) => node.type === 'http_out')
      .map((node) => `${node.meta?.['method'] ?? '?'} ${node.meta?.['path']}`)
      .sort();
    expect(requests).toEqual(['? /notes/:param/flag', 'DELETE /notes/:param', 'GET /notes', 'POST /notes/:param/archive', 'POST /notes/:param/export']);
  });
});

describe('a setting read off settings parsed from the environment (R218)', () => {
  it('records the variable the settings say stands behind the key, and none for the key itself', async () => {
    const graph = await graphOf('settings-topics-handed-queries');
    const keys = new Map(graph.nodes.filter((node) => node.type === 'config_key').map((node) => [node.label, node]));
    // createEnv maps REFUNDS_TOPIC to SHOP_REFUNDS_TOPIC: one setting, read where the body reads it.
    expect(keys.has('REFUNDS_TOPIC')).toBe(false);
    expect(keys.get('SHOP_REFUNDS_TOPIC')).toMatchObject({ file: 'src/stock.ts', line: 12, meta: { source: 'process.env' } });
    expect(keys.get('PAYMENTS_TOPIC')?.meta).toMatchObject({ source: 'process.env', defaultValue: 'payments.settled' });
    // The same reading the brokers ask: cleanEnv, Object.fromEntries over a const list, a default one call deep.
    expect(keys.get('RESTOCK_TOPIC')?.meta).toMatchObject({ defaultValue: 'stock.restocked' });
    expect(keys.has('LEDGER_TOPIC') && keys.has('LEDGER_RETRY_TOPIC')).toBe(true);
    expect(keys.get('RECEIPTS_TOPIC')?.meta).toMatchObject({ defaultValue: 'receipts.issued' });
    // A default deeper than is read: the read goes on without the variable, the value it falls back to not said.
    expect(keys.get('ARCHIVE_TOPIC')?.meta).toMatchObject({ fallback: true });
    expect(keys.get('ARCHIVE_TOPIC')?.meta).not.toHaveProperty('defaultValue');
    // Keys computed when the code runs: none recorded.
    expect(keys.has('RETURNS_TOPIC')).toBe(false);
    const reads = graph.edges.filter((edge) => edge.type === 'reads_config' && edge.to.endsWith('#SHOP_REFUNDS_TOPIC'));
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ from: expect.stringContaining('publishStock'), confidence: 'static' });
  });
});
