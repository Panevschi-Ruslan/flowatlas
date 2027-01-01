import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { GraphNode, RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-requests-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (files: Record<string, string>): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries({ 'requirements.txt': 'pydantic==2.11.0', ...files })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'catalog' }).graph;
};

const HEAD = [
  'import os',
  'from typing import Annotated',
  'from urllib.parse import urljoin',
  'import aiohttp',
  'import httpx',
  'import requests',
  'from fastapi import Depends',
  'from pydantic import BaseModel, Field, TypeAdapter',
  'from pydantic_settings import BaseSettings',
  'class Settings(BaseSettings):',
  '    orders_url: str = "http://orders:3000"',
  'settings = Settings()',
  'URL = os.environ["ORDERS_URL"]',
  '',
].join('\n');

const requestsIn = (graph: RepoGraph): readonly GraphNode[] => graph.nodes.filter(({ type }) => type === 'http_out').sort((a, b) => (a.line ?? 0) - (b.line ?? 0));

/** `GET ORDERS_URL /orders/:param`: each request, with the variable or the host in front of its path. */
const read = (source: string, more: Record<string, string> = {}): { readonly requests: readonly string[]; readonly rows: readonly string[] } => {
  const graph = graphOf({ 'main.py': `${HEAD}${source}`, ...more });
  return {
    requests: requestsIn(graph).map(({ meta }) => [meta?.['method'] ?? '?', meta?.['baseUrlEnv'] ?? meta?.['host'] ?? '-', meta?.['path'] ?? '?'].join(' ').trim()),
    rows: graph.unresolved.map(({ reason }) => reason).sort(),
  };
};

const reads = (source: string, ...requests: readonly string[]): void => expect(read(source)).toEqual({ requests, rows: [] });
const FOUND = 'GET ORDERS_URL /orders/:param';

describe('what makes a request', () => {
  it.each<[string, string]>([
    ['httpx', 'def load(id):\n    return httpx.get(f"{settings.orders_url}/orders/{id}")'],
    ['httpx, the method by its name', 'def load(id):\n    return httpx.request("get", f"{settings.orders_url}/orders/{id}")'],
    ['httpx, both by their names', 'def load(id):\n    return httpx.request(method="GET", url=f"{settings.orders_url}/orders/{id}")'],
    ['httpx, piece by piece', 'def load(id):\n    with httpx.stream("GET", f"{settings.orders_url}/orders/{id}") as r:\n        return r'],
    ['a function of it by its own name', 'from httpx import get\ndef load(id):\n    return get(f"{settings.orders_url}/orders/{id}")'],
    ['a client in a with', 'async def load(id):\n    async with httpx.AsyncClient(base_url=settings.orders_url) as client:\n        return await client.get(f"/orders/{id}")'],
    ['a client in a variable', 'def load(id):\n    client = httpx.Client(base_url=settings.orders_url)\n    return client.get(f"/orders/{id}")'],
    ['a client of the module', 'client = httpx.Client(base_url=settings.orders_url)\ndef load(id):\n    return client.get(f"/orders/{id}")'],
    ['a client in self', 'class Orders:\n    def __init__(self):\n        self.client = httpx.Client(base_url=settings.orders_url)\n    def load(self, id):\n        return self.client.get(f"/orders/{id}")'],
    ['a client from a dependency', 'def get_client():\n    return httpx.AsyncClient(base_url=settings.orders_url)\nasync def load(id, client: Annotated[httpx.AsyncClient, Depends(get_client)]):\n    return await client.get(f"/orders/{id}")'],
    ['a client a dependency yields', 'async def get_client():\n    async with httpx.AsyncClient(base_url=settings.orders_url) as client:\n        yield client\nasync def load(id, client=Depends(get_client)):\n    return await client.get(f"/orders/{id}")'],
    ['a client of a class of its own', 'class Orders(httpx.Client):\n    def __init__(self):\n        super().__init__(base_url=settings.orders_url)\ndef load(id):\n    return Orders().get(f"/orders/{id}")'],
    ['a client kept by the application', 'def start(app):\n    app.state.orders = httpx.AsyncClient(base_url=settings.orders_url)\nasync def load(id, request):\n    return await request.app.state.orders.get(f"/orders/{id}")'],
    ['a client given to the module later', 'client = None\ndef start():\n    global client\n    client = httpx.Client(base_url=settings.orders_url)\ndef load(id):\n    return client.get(f"/orders/{id}")'],
    ['a request built and then sent', 'def load(id):\n    client = httpx.Client(base_url=settings.orders_url)\n    return client.send(client.build_request("GET", f"/orders/{id}"))'],
    ['requests', 'def load(id):\n    return requests.get(f"{settings.orders_url}/orders/{id}")'],
    ['a session of requests', 'def load(id):\n    with requests.Session() as session:\n        return session.get(f"{settings.orders_url}/orders/{id}")'],
    ['aiohttp', 'async def load(id):\n    async with aiohttp.ClientSession() as session:\n        async with session.get(f"{settings.orders_url}/orders/{id}") as r:\n            return r'],
  ])('%s', (_, source) => reads(source, FOUND));

  it('is one node, called by its function, with the default of the setting', () => {
    const graph = graphOf({ 'main.py': `${HEAD}def load(id):\n    return httpx.get(f"{settings.orders_url}/orders/{id}")` });
    const [node] = requestsIn(graph);
    expect(node).toMatchObject({ label: 'GET /orders/:param', line: 15, meta: { method: 'GET', url: '${ORDERS_URL}/orders/${…}', path: '/orders/:param', baseUrlEnv: 'ORDERS_URL', baseUrlDefault: 'http://orders:3000', responseType: null, bodyType: null } });
    expect(graph.edges.filter(({ to }) => to === node?.id)).toMatchObject([{ type: 'calls', confidence: 'static' }]);
  });

  it('is an outside service where it names a host', () => {
    const graph = graphOf({ 'main.py': `${HEAD}def load(id):\n    return httpx.get(f"https://API.shop.example/v1/items/{id}?full=1")` });
    const [node] = requestsIn(graph);
    expect(node?.meta).toMatchObject({ host: 'api.shop.example', path: '/v1/items/:param' });
    expect(graph.edges.filter(({ from }) => from === node?.id).map(({ to }) => graph.nodes.find(({ id }) => id === to)?.label)).toEqual(['api.shop.example']);
  });

  it.each<[string, string]>([
    ['the test client of the framework', 'from fastapi.testclient import TestClient\ndef load(app):\n    return TestClient(app).get("/orders")'],
    ['a client over the application itself', 'async def load(app):\n    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:\n        return await client.get("/orders")'],
    ['a dict', 'def load():\n    return {"/orders": 1}.get("/orders")'],
    ['a cache', 'async def load(cache):\n    return await cache.get("orders")'],
    ['a cache whose keys begin with a setting', 'async def load(cache, id):\n    return await cache.get(f"{URL}:orders:{id}")'],
    ['rows of a database', 'async def load(session, statement):\n    return await session.stream(statement)'],
    ['a class with a method called so', 'class Store:\n    def get(self, path):\n        return path\ndef load():\n    return Store().get("/orders")'],
    ['a route', 'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/orders")\ndef load():\n    return 1'],
  ])('is not %s', (_, source) => {
    expect(read(source).requests).toEqual([]);
  });
});

describe('how an address is put together', () => {
  const asked = (address: string, ...requests: readonly string[]): void => reads(`def load(id):\n    return httpx.get(${address})`, ...requests);

  it.each<[string, string]>([
    ['an f-string', 'f"{URL}/orders/{id}"'],
    ['a sum', 'URL + "/orders/" + id'],
    ['a sum with str', 'URL + "/orders/" + str(id)'],
    ['a percent', '"%s/orders/%s" % (URL, id)'],
    ['a percent by name', '"%(url)s/orders/%(id)s" % {"url": URL, "id": id}'],
    ['format', '"{}/orders/{}".format(URL, id)'],
    ['format by name', '"{url}/orders/{id}".format(url=URL, id=id)'],
    ['a slash taken off', 'f"{URL.rstrip(\'/\')}/orders/{id}"'],
    ['a query', 'f"{URL}/orders/{id}?full={id}"'],
    ['a query added', 'f"{URL}/orders/{id}?" + id'],
  ])('%s', (_, address) => asked(address, FOUND));

  it('goes one step through a function that gives it back', () => {
    reads('def url_for(path):\n    return f"{URL}{path}"\ndef load(id):\n    return httpx.get(url_for(f"/orders/{id}"))', FOUND);
  });

  it('takes the last value a name was given', () => {
    reads('def load(id):\n    url = URL\n    url += "/orders"\n    url = f"{url}/{id}"\n    return httpx.get(url)', FOUND);
  });

  /**
   * `httpx` always appends: "To merge URLs we always append to the base URL",
   * `Client(base_url="https://www.example.com/subpath")` asked for `/path` asks
   * for `/subpath/path` (`Client._merge_url`,
   * https://github.com/encode/httpx/blob/master/httpx/_client.py; the guide,
   * https://www.python-httpx.org/advanced/clients/, says it "prepends").
   */
  it.each<[string, string, string]>([
    ['http://orders/api', '/orders', 'GET orders /api/orders'],
    ['http://orders/api', 'orders', 'GET orders /api/orders'],
    ['http://orders/api/', '/orders', 'GET orders /api/orders'],
    ['http://orders', 'orders', 'GET orders /orders'],
    ['http://orders/api', 'https://shop.example/x', 'GET shop.example /x'],
  ])('httpx: %s and %s', (base, path, request) => {
    reads(`def load():\n    return httpx.Client(base_url="${base}").get("${path}")`, request);
  });

  /**
   * `httpx2`, the continuation of `httpx`: the same `Client`, `AsyncClient`,
   * `request`, `stream` and verbs, and `query`, `sse`, `websocket` beside them
   * (https://pydantic.dev/docs/httpx2/api/api/). Over
   * `Client(base_url='http://httpbin.org')`, `get('/headers')` asks for
   * `http://httpbin.org/headers`
   * (https://pydantic.dev/docs/httpx2/advanced/clients/).
   *
   * No page read says how a base with a path of its own is joined, so that is
   * taken from `httpx` and marked; nor does either name the test transports,
   * which are taken to have the names they have in `httpx`.
   */
  describe('httpx2', () => {
    const over = (base: string, path = '"/orders"', before = ''): readonly unknown[] => {
      const graph = graphOf({ 'main.py': `${HEAD}import httpx2\n${before}def load():\n    return httpx2.Client(base_url=${base}).get(${path})` });
      const [node] = requestsIn(graph);
      return [node?.meta?.['path'], graph.edges.find(({ to }) => to === node?.id)?.confidence, graph.unresolved.length];
    };

    it.each<[string, readonly unknown[], readonly unknown[]]>([
      ['a host alone', over('"http://orders"'), ['/orders', 'static', 0]],
      ['a host and a slash', over('"http://orders/"'), ['/orders', 'static', 0]],
      ['a path of its own', over('"http://orders/api"'), ['/api/orders', 'heuristic', 0]],
      ['a variable nothing is known of', over('URL'), ['/orders', 'static', 0]],
      ['a variable that stands for a host', over('settings.orders_url'), ['/orders', 'static', 0]],
      ['a variable that stands for a path too', over('BASE', '"/orders"', 'BASE = os.getenv("BASE_URL", "http://orders/api")\n'), ['/orders', 'heuristic', 0]],
      ['a variable and a path', over('f"{URL}/api"'), ['/api/orders', 'heuristic', 0]],
      ['a whole address, whatever the base', over('"http://orders/api"', '"http://shop.example/x"'), ['/x', 'static', 0]],
    ])('over %s', (_, found, expected) => {
      expect(found).toEqual(expected);
    });

    it('is read in every form of httpx', () => {
      reads('import httpx2\ndef load(id):\n    return httpx2.get(f"{URL}/orders/{id}")', FOUND);
      reads('from httpx2 import AsyncClient\nasync def load(id):\n    async with AsyncClient(base_url=URL) as client:\n        return await client.request("GET", f"/orders/{id}")', FOUND);
      reads('import httpx2\ndef load(id, client: httpx2.Client):\n    return client.get(f"{URL}/orders/{id}")', FOUND);
    });

    it.each(['query', 'sse', 'websocket'])('%s is a row and no request', (name) => {
      const row = { requests: [], rows: ['dynamic-http-url'] };
      expect(read(`import httpx2\ndef load():\n    return httpx2.Client(base_url=URL).${name}("/orders")`)).toEqual(row);
      expect(read(`from httpx2 import ${name}\ndef load():\n    return ${name}(f"{URL}/orders")`)).toEqual(row);
      expect(read(`def load(rows):\n    return rows.${name}("/orders")`)).toEqual({ requests: [], rows: [] });
    });

    it('asks nobody over the application itself', () => {
      expect(read('import httpx2\nasync def load(app):\n    async with httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), base_url="http://test") as client:\n        await client.sse("/events")\n        return await client.get("/orders")')).toEqual({ requests: [], rows: [] });
    });
  });

  /**
   * `aiohttp` joins by RFC 3986: a session over `http://example.com/foo/` asks
   * for `/foo/bar` where it is handed `bar`, and for `/bar` where it is handed
   * `/bar` (https://docs.aiohttp.org/en/stable/client_reference.html).
   */
  it.each<[string, string, string]>([
    ['http://orders/foo/', 'bar', 'GET orders /foo/bar'],
    ['http://orders/foo/', '/bar', 'GET orders /bar'],
    ['http://orders', '/bar', 'GET orders /bar'],
  ])('aiohttp: %s and %s', (base, path, request) => {
    reads(`async def load():\n    async with aiohttp.ClientSession("${base}") as session:\n        async with session.get("${path}") as r:\n            return r`, request);
  });

  /** RFC 3986 too: https://docs.python.org/3/library/urllib.parse.html, whose own example replaces the last part of the base. */
  it.each<[string, string, string]>([
    ['http://orders/api/', 'items', 'GET orders /api/items'],
    ['http://orders/api', 'items', 'GET orders /items'],
    ['http://orders/api/', '/items', 'GET orders /items'],
    ['http://orders', 'items', 'GET orders /items'],
    ['http://orders/api', 'http://shop.example/x', 'GET shop.example /x'],
  ])('urljoin: %s and %s', (base, path, request) => {
    reads(`def load():\n    return httpx.get(urljoin("${base}", "${path}"))`, request);
  });

  it('is not sure where a join may have dropped the last part of what the variable holds', () => {
    const graph = graphOf({ 'main.py': `${HEAD}def load():\n    return httpx.get(urljoin(URL, "orders"))` });
    const [node] = requestsIn(graph);
    expect(node?.meta).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/orders' });
    expect(graph.edges.filter(({ to }) => to === node?.id)).toMatchObject([{ confidence: 'heuristic' }]);
  });

  /** What the variable holds is not known here: the request says what of its path is dropped, and the linker drops it (R248). */
  it.each<[string, string, string, string | undefined, string]>([
    ['a path from the root', 'urljoin(URL, "/orders")', '/orders', 'all', 'static'],
    ['a path from the root over a path of the code', 'urljoin(f"{URL}/api/v1", "/orders")', '/orders', 'all', 'static'],
    ['a path from the root that goes up', 'urljoin(URL, "/a/../orders")', '/orders', 'all', 'static'],
    ['any other path', 'urljoin(URL, "orders")', '/orders', 'last', 'heuristic'],
    ['any other path over a path of the code', 'urljoin(f"{URL}/api/v1", "orders")', '/api/orders', undefined, 'static'],
    ['any other path over a slash', 'urljoin(f"{URL}/", "orders")', '/orders', undefined, 'static'],
  ])('says what of the path of a variable is dropped: %s', (_, address, path, dropped, confidence) => {
    const graph = graphOf({ 'main.py': `${HEAD}def load():\n    return httpx.get(${address})` });
    const [node] = requestsIn(graph);
    expect(node?.meta).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path });
    expect(node?.meta?.['basePathDropped']).toBe(dropped);
    expect(graph.edges.filter(({ to }) => to === node?.id)).toMatchObject([{ confidence }]);
    expect(graph.unresolved).toEqual([]);
  });

  it('says it for aiohttp too, and never for httpx, which puts the path behind that of the base', () => {
    const meta = (source: string): unknown => requestsIn(graphOf({ 'main.py': `${HEAD}${source}` }))[0]?.meta;
    expect(meta('async def load():\n    async with aiohttp.ClientSession(URL) as session:\n        async with session.get("/orders") as r:\n            return r')).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/orders', basePathDropped: 'all' });
    expect(meta('def load():\n    return httpx.Client(base_url=URL).get("/orders")')).not.toHaveProperty('basePathDropped');
    expect(meta('def load():\n    return httpx.get(f"{URL}/orders")')).not.toHaveProperty('basePathDropped');
  });

  it('keeps the default of a variable whose path is dropped, for the linker to drop it there', () => {
    const graph = graphOf({ 'main.py': `${HEAD}BASE = os.getenv("BASE_URL", "http://orders:3000/api")\ndef load():\n    return httpx.get(urljoin(BASE, "/orders"))` });
    expect(requestsIn(graph)[0]?.meta).toMatchObject({ baseUrlEnv: 'BASE_URL', baseUrlDefault: 'http://orders:3000/api', path: '/orders', basePathDropped: 'all' });
  });

  it('reads no path where urljoin takes its beginning for a scheme', () => {
    expect(read('def load():\n    return httpx.get(urljoin(URL, "v1:run"))').requests).toEqual(['GET - ?']);
    expect(read('def load():\n    return httpx.get(urljoin("http://orders/api/", "v1:run"))').requests).toEqual(['GET - ?']);
    expect(read('def load():\n    return httpx.get(urljoin("http://orders/api/", "jobs/v1:run"))').requests[0]).toContain('/api/jobs/v1:run');
  });

  it('reads no join over a part of a host', () => {
    expect(read('def load():\n    return httpx.get(urljoin(f"{URL}:8000", "/orders"))').requests).toEqual(['GET - ?']);
  });

  /** What is asked of an address the code does not say is said all the same (R245). */
  it.each<[string, string, string, string]>([
    ['a row of a table in a loop', 'def load(db):\n    for url in db.addresses():\n        httpx.post(f"{url}/predict")', 'POST - /${…}/predict', 'url'],
    ['a field of what a database gave', 'def load(db):\n    model = db.first()\n    httpx.post(f"{model.url}/predict/{model.id}")', 'POST - /${…}/predict/:param', 'model.url'],
    ['a parameter', 'def load(url):\n    httpx.post(url + "/predict")', 'POST - /${…}/predict', 'url'],
    ['urljoin', 'def load(url):\n    httpx.post(urljoin(url, "predict"))', 'POST - /${…}/predict', 'url'],
    ['urljoin from the root', 'def load(url):\n    httpx.post(urljoin(url, "/predict"))', 'POST - /${…}/predict', 'url'],
    ['the base of a client', 'def load(model):\n    client = httpx.Client(base_url=model.url)\n    client.post("/predict")', 'POST - /${…}/predict', 'client'],
  ])('keeps the method and the path behind an address nobody read: %s', (_, source, request, name) => {
    const graph = graphOf({ 'main.py': `${HEAD}${source}` });
    expect(read(source)).toEqual({ requests: [request], rows: ['dynamic-http-url'] });
    expect(requestsIn(graph)[0]?.meta).toMatchObject({ baseUnread: name });
    expect(graph.unresolved[0]?.message).toContain('it asks for POST /predict');
  });

  it('names the request each such row is about, two on one line too (R245)', () => {
    const graph = graphOf({ 'main.py': `${HEAD}def load(url, other):\n    return httpx.post(f"{url}/predict"), httpx.get(f"{other}/models")` });
    const ids = requestsIn(graph).map(({ id }) => id);
    expect(new Set(ids).size).toBe(2);
    expect(graph.unresolved.map(({ meta }) => meta?.['request']).sort()).toEqual([...ids].sort());
  });

  it('says nothing of the path a client that is not known is asked for', () => {
    expect(read('class Own(requests.Session):\n    def request(self, method, url):\n        return super().request(method, urljoin(URL, url))\ndef load():\n    return Own().get("/orders")').requests).toContain('GET - ?');
  });

  it.each<[string, string]>([
    ['only part of a segment', 'f"{URL}/orders-{id}"'],
    ['more than a segment, maybe', 'f"{URL}/orders{id}"'],
    ['one of two paths', 'f"{URL}/{\'orders\' if id else \'items\'}"'],
  ])('leaves a hole that is %s, which joins nothing', (_, address) => {
    expect(read(`def load(id):\n    return httpx.get(${address})`).requests[0]).toContain('${…}');
  });

  it.each<[string, string]>([
    ['a path alone', 'def load():\n    return httpx.get("/orders")'],
    ['a client with no base', 'def load():\n    return httpx.Client().get("/orders")'],
    ['a client whose base is not read', 'def load(where):\n    return httpx.Client(base_url=where.url).get("/orders")'],
    ['a client only its type is known of', 'async def load(client: httpx.AsyncClient):\n    return await client.get("/orders")'],
    ['a client nothing is known of', 'async def load(client):\n    return await client.get("https://shop.example/orders")'],
    ['a client of a library this does not read', 'import otherhttp\nclass Orders:\n    def __init__(self):\n        self.client = otherhttp.AsyncClient()\n    async def load(self):\n        return await self.client.get("https://shop.example/orders")'],
    ['a whole address asked of nobody knows what', 'def load(thing):\n    return thing.get("https://shop.example/orders")'],
    ['an address nobody wrote', 'def load(order):\n    return httpx.get(order.url)'],
    ['in a model that one place writes out', 'class Hook(BaseModel):\n    url: str\ndef first():\n    return Hook(url=URL)\ndef load(hook: Hook):\n    return httpx.get(f"{hook.url}/orders")'],
    ['two that differ', 'def load(old):\n    url = "http://a/orders"\n    if old:\n        url = "http://b/orders"\n    return httpx.get(url)'],
    ['another after a case of a match that raises', 'def load(old):\n    url = "http://a/orders"\n    try:\n        match old:\n            case "b":\n                url = "http://b/orders"\n                raise ValueError(old)\n            case _:\n                pass\n    except ValueError:\n        return httpx.get(url)'],
    ['another after a case of a match that returns', 'def load(old):\n    url = "http://a/orders"\n    try:\n        match old:\n            case "b":\n                url = "http://b/orders"\n                return\n    finally:\n        httpx.get(url)'],
    ['a host of two variables','def load():\n    return httpx.get(f"http://{os.environ[\'HOST\']}:{os.environ[\'PORT\']}/orders")'],
    ['a base that is changed later', 'def load():\n    client = httpx.Client(base_url=URL)\n    client.base_url = "http://other"\n    return client.get("/orders")'],
    ['a client that sends its own way', 'class Own(requests.Session):\n    def request(self, method, url):\n        return super().request(method, urljoin(URL, url))\ndef load():\n    return Own().get("/orders")'],
  ])('is a row where it is %s', (_, source) => {
    const { requests: found, rows } = read(source);
    expect(rows).toContain('dynamic-http-url');
    expect(found.filter((each) => !each.endsWith('?') && !each.includes(' - /${…}/'))).toEqual([]);
  });

  it('says why, and blames no caller for what no caller says', () => {
    const why = (source: string): string | undefined => graphOf({ 'main.py': `${HEAD}${source}` }).unresolved[0]?.message;
    expect(why('import otherhttp\nclient = otherhttp.Client()\nasync def load(id):\n    return await client.get(f"https://shop.example/orders/{id}")')).toContain('client is made by otherhttp.Client');
    expect(why('client = httpx.Client()\ndef load(id):\n    return client.get(f"/orders/{id}")')).toContain('it is a path alone');
    expect(why('def load(url):\n    return httpx.get(url)')).toContain('it is handed to load, and nothing here is seen calling it');
  });

  it('is a row where a module asks as it is imported', () => {
    expect(read('ALL = httpx.get(f"{URL}/orders")')).toEqual({ requests: [], rows: ['dynamic-http-url'] });
  });

  it('takes no name a comprehension gives another meaning', () => {
    expect(read('path = "/orders"\ndef load(all):\n    return [httpx.get(f"{URL}{path}") for path in all]').requests).toEqual(['GET ORDERS_URL /${…}']);
  });
});

describe('a function that makes requests for others', () => {
  const API = 'class Api:\n    def __init__(self, base):\n        self.client = httpx.Client(base_url=base)\n    def _request(self, method, path):\n        return self.client.request(method, path)\n';

  it('makes one for each caller, at the place of the call', () => {
    const graph = graphOf({ 'main.py': `${HEAD}${API}    def load(self, id):\n        return self._request("GET", f"/orders/{id}")\n    def add(self):\n        return self._request("POST", "/orders")\napi = Api(settings.orders_url)` });
    const all = requestsIn(graph);
    expect(all.map(({ label, line }) => [label, line])).toEqual([['GET /orders/:param', 20], ['POST /orders', 22]]);
    expect(all.map(({ meta }) => meta?.['baseUrlEnv'])).toEqual(['ORDERS_URL', 'ORDERS_URL']);
    const edges = graph.edges.filter(({ to }) => all.some(({ id }) => id === to));
    expect(edges.map(({ from, confidence }) => [from.split(':').at(-1), confidence])).toEqual([['Api.add', 'heuristic'], ['Api.load', 'heuristic']]);
    expect(graph.unresolved).toEqual([]);
  });

  it('is a row at the function where the caller is handed it too', () => {
    const { requests: found, rows } = read(`${API}    def _get(self, path):\n        return self._request("GET", path)\n    def load(self):\n        return self._get("/orders")\napi = Api(settings.orders_url)`);
    expect(found).toEqual(['? - ?']);
    expect(rows).toEqual(['dynamic-http-url']);
  });

  it('is a row where nothing calls it', () => {
    expect(read(`${API}api = Api(settings.orders_url)`)).toEqual({ requests: ['? - ?'], rows: ['dynamic-http-url'] });
  });

  it('says which of its calls are not read', () => {
    expect(read('def fetch(path):\n    return httpx.get(f"{URL}{path}")\ndef load():\n    return fetch("/orders")\ndef other(order):\n    return fetch(order.path)')).toEqual({ requests: ['GET ORDERS_URL /orders'], rows: ['dynamic-http-url'] });
  });

  it('takes the end of a path from the callers that write it, and as one parameter where none does', () => {
    const fetch = 'def fetch(path):\n    return httpx.get(f"{URL}/{path}")\n';
    reads(`${fetch}def load():\n    return fetch("orders/1/lines")\ndef other(order):\n    return fetch(order.id)`, 'GET ORDERS_URL /orders/1/lines', 'GET ORDERS_URL /:param');
    reads(`${fetch}def load(order):\n    return fetch(order.id)\ndef first():\n    return fetch("1")`, 'GET ORDERS_URL /:param');
    reads(fetch, 'GET ORDERS_URL /:param');
  });

  it('keeps the request where only the client is handed over', () => {
    const source = 'async def fetch(client, id):\n    return await client.get(f"/orders/{id}")\nasync def load(id):\n    async with httpx.AsyncClient(base_url=settings.orders_url) as client:\n        return await fetch(client, id)';
    const graph = graphOf({ 'main.py': `${HEAD}${source}` });
    expect(requestsIn(graph).map(({ label, line }) => [label, line])).toEqual([['GET /orders/:param', 15]]);
  });

  it('knows a client by the caller that hands it over', () => {
    reads('async def send(client, method, path):\n    return await client.request(method, path)\nasync def load(id):\n    async with httpx.AsyncClient(base_url=settings.orders_url) as client:\n        return await send(client, "GET", f"/orders/{id}")', FOUND);
  });

  it('is a row where one object is made two ways', () => {
    const { requests: found } = read(`${API}    def load(self):\n        return self.client.get("/orders")\na = Api(settings.orders_url)\nb = Api("http://items")`);
    expect(found.filter((each) => each.startsWith('GET'))).toEqual(['GET - /${…}/orders']);
  });
});

describe('what is sent and received', () => {
  const MODELS = 'class Line(BaseModel):\n    sku: str\n    qty: int\nclass Order(BaseModel):\n    id: int\n';
  const meta = (source: string): Record<string, unknown> => {
    const [node] = requestsIn(graphOf({ 'main.py': `${HEAD}${MODELS}${source}` }));
    const { bodyType, bodyFrom, bodyKeys, responseType } = node?.meta ?? {};
    return { bodyType, ...(bodyFrom === undefined ? {} : { bodyFrom }), ...(bodyKeys === undefined ? {} : { bodyKeys }), responseType };
  };
  const sent = (json: string, before = ''): Record<string, unknown> => {
    const { responseType: _, ...rest } = meta(`def load(line: Line, rest):\n${before}    return httpx.post(f"{URL}/orders", ${json})`);
    return rest;
  };

  it.each<[string, string, Record<string, unknown>]>([
    ['a model', 'json=line', { bodyType: 'type:catalog#Line' }],
    ['a model as a dict', 'json=line.model_dump()', { bodyType: 'type:catalog#Line' }],
    ['the older name of it', 'json=line.dict()', { bodyType: 'type:catalog#Line' }],
    ['a model made there', 'json=Line(sku="a", qty=1).model_dump()', { bodyType: 'type:catalog#Line' }],
    ['a dict', 'json={"sku": "a", "qty": 1, "note": rest}', { bodyType: '{sku:string;qty:number;note:unknown}', bodyFrom: 'literal', bodyKeys: ['sku', 'qty', 'note'] }],
    ['a dict with more in it', 'json={"sku": "a", **rest}', { bodyType: '{sku:unknown}&object' }],
    ['a dict with more in it first', 'json={**rest, "sku": "a"}', { bodyType: '{sku:string}&object' }],
    ['nothing but more', 'json={**rest}', { bodyType: null }],
    ['something else', 'json=rest', { bodyType: null }],
    ['bytes', 'content=line.model_dump_json()', { bodyType: null }],
    ['a form', 'data={"sku": "a"}', { bodyType: null }],
  ])('sends %s', (_, json, expected) => {
    expect(sent(json)).toEqual(expected);
  });

  it('follows a dict through its name, and takes it as open where it is changed', () => {
    expect(sent('json=body', '    body = {"sku": "a"}\n')).toEqual({ bodyType: '{sku:string}', bodyFrom: 'literal', bodyKeys: ['sku'] });
    expect(sent('json=body', '    body = {"sku": "a"}\n    body["qty"] = 1\n')).toEqual({ bodyType: '{sku:string}&object' });
  });

  it('sends the names a model is dumped by', () => {
    const lined = 'class Named(BaseModel):\n    unit_price: int = Field(alias="unitPrice")\n';
    expect(meta(`${lined}def load(line: Named):\n    return httpx.post(f"{URL}/orders", json=line.model_dump())`)['bodyType']).toBe('{unit_price:number}');
    expect(meta(`${lined}def load(line: Named):\n    return httpx.post(f"{URL}/orders", json=line.model_dump(by_alias=True))`)['bodyType']).toBe('type:catalog#Named');
  });

  const received = (body: string): unknown => meta(`async def load(client: httpx.AsyncClient):\n${body}`)['responseType'];
  it.each<[string, string, string | null]>([
    ['a model over the answer', '    r = httpx.get(f"{URL}/o")\n    return Order(**r.json())', 'type:catalog#Order'],
    ['a model that checks it', '    r = httpx.get(f"{URL}/o")\n    return Order.model_validate(r.json())', 'type:catalog#Order'],
    ['the older name of it', '    return Order.parse_obj(httpx.get(f"{URL}/o").json())', 'type:catalog#Order'],
    ['the text of it', '    r = httpx.get(f"{URL}/o")\n    return Order.model_validate_json(r.text)', 'type:catalog#Order'],
    ['an adapter', '    r = httpx.get(f"{URL}/o")\n    return TypeAdapter(list[Order]).validate_python(r.json())', 'type:catalog#Order[]'],
    ['each of a list', '    r = httpx.get(f"{URL}/o")\n    return [Order(**each) for each in r.json()]', 'type:catalog#Order[]'],
    ['one awaited, by names', '    r = await client.get(f"{URL}/o")\n    data = r.json()\n    return Order(**data)', 'type:catalog#Order'],
    ['one entered', '    async with aiohttp.ClientSession() as s:\n        async with s.get(f"{URL}/o") as r:\n            return Order(**await r.json())', 'type:catalog#Order'],
    ['a part of it', '    r = httpx.get(f"{URL}/o")\n    return Order(**r.json()["order"])', null],
    ['another answer', '    r = httpx.get(f"{URL}/o")\n    other = load()\n    return Order(**other.json())', null],
    ['nothing', '    return httpx.get(f"{URL}/o").json()', null],
  ])('receives %s', (_, body, expected) => {
    expect(received(body)).toBe(expected);
  });
});

/** https://uvicorn.dev/settings/: 127.0.0.1 and 8000 where nothing is said. */
describe('where the service listens', () => {
  const listens = (source: string): unknown => graphOf({ 'main.py': `import os\nimport uvicorn\n${source}` }).nodes.find(({ type }) => type === 'repo')?.meta?.['listen'];

  it.each<[string, string, unknown]>([
    ['a port', 'if __name__ == "__main__":\n    uvicorn.run("main:app", port=8001)', [{ port: 8001, file: 'main.py', line: 4 }]],
    ['none', 'def main():\n    uvicorn.run("main:app")', [{ port: 8000, file: 'main.py', line: 4, default: true }]],
    ['one a variable moves', 'uvicorn.run("main:app", port=int(os.getenv("PORT", 8001)))', [{ port: 8001, file: 'main.py', line: 3, setting: 'PORT' }]],
    ['one a variable says', 'uvicorn.run("main:app", port=int(os.environ["PORT"]))', [{ file: 'main.py', line: 3, setting: 'PORT' }]],
    ['one by its place', 'uvicorn.Server(uvicorn.Config("main:app", "0.0.0.0", 9000)).run()', [{ port: 9000, file: 'main.py', line: 3 }]],
    ['one by its place in run', 'uvicorn.run("main:app", "0.0.0.0", 9000)', [{ port: 9000, file: 'main.py', line: 3 }]],
    ['none, with a host by its place', 'uvicorn.run("main:app", "0.0.0.0")', [{ port: 8000, file: 'main.py', line: 3, default: true }]],
    ['a list of options nobody reads', 'import sys\nuvicorn.run("main:app", *sys.argv)', undefined],
    ['a socket by its place', 'uvicorn.Config("main:app", "0.0.0.0", 9000, "app.sock")', undefined],
    ['one nobody wrote', 'import sys\nuvicorn.run("main:app", port=sys.argv[1])', undefined],
    ['a socket in the file system', 'uvicorn.run("main:app", uds="app.sock")', undefined],
  ])('is %s', (_, source, expected) => {
    expect(listens(source)).toEqual(expected);
  });
});
