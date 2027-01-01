/**
 * Every way a router comes to be served, with the addresses the framework
 * serves and the rows for what is not drawn (P436). A route that is served and
 * is neither drawn nor in a row is a mistake, and so is an address that is
 * drawn and not served.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-routers-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Record<string, string>;
/** The form, the source, what is drawn, and the reason of each row. */
type Form = [form: string, source: string | Files, drawn: readonly string[], rows?: readonly string[]];

let made = 0;
const graphOf = (source: string | Files): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(typeof source === 'string' ? { 'main.py': source } : source)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return extractPythonRepo({ rootDir: dir, service: 'orders' }).graph;
};

const drawnIn = (graph: RepoGraph): string[] => graph.nodes.filter(({ type }) => type === 'entry').map(({ label }) => label).sort();

const check = (forms: readonly Form[]): void => {
  it.each(forms)('%s', (...[, source, drawn, rows = []]: Form) => {
    const graph = graphOf(source);
    expect(drawnIn(graph)).toEqual([...drawn].sort());
    expect(graph.unresolved.map(({ reason }) => reason).sort()).toEqual([...rows].sort());
  });
};

const BOTH = 'from fastapi import APIRouter, FastAPI\napp = FastAPI()\n';
const ROUTER = 'router = APIRouter()\n@router.get("/x")\ndef x(): ...\n';
const PREFIXED = ROUTER.replace('()', '(prefix="/orders")');
/** A module with a router of its own. */
const FILE = `from fastapi import APIRouter\n${ROUTER}`;
const MAIN = 'from fastapi import FastAPI\napp = FastAPI()\n';

describe('an address', () => {
  check([
    ['of a router with no prefix', `${BOTH}${ROUTER}app.include_router(router)\n`, ['GET /x']],
    ['with the prefix of the router', `${BOTH}${PREFIXED}app.include_router(router)\n`, ['GET /orders/x']],
    ['with the prefix of the inclusion', `${BOTH}${ROUTER}app.include_router(router, prefix="/api")\n`, ['GET /api/x']],
    ['with both, the inclusion in front', `${BOTH}${PREFIXED}app.include_router(router, prefix="/api")\n`, ['GET /api/orders/x']],
    ['of an empty path', `${BOTH}${PREFIXED.replace('"/x"', '""')}app.include_router(router)\n`, ['GET /orders']],
    ['of a parameter in the prefix', `${BOTH}${ROUTER}app.include_router(router, prefix="/shops/{shop_id}")\n`, ['GET /shops/:param/x']],
    ['under two prefixes', `${BOTH}${ROUTER}app.include_router(router, prefix="/v1")\napp.include_router(router, prefix="/v2")\n`, ['GET /v1/x', 'GET /v2/x']],
    [
      'of a router in a router in a router',
      `${BOTH}${PREFIXED}middle = APIRouter(prefix="/b")\nouter = APIRouter(prefix="/a")\nmiddle.include_router(router, prefix="/c")\nouter.include_router(middle, prefix="/d")\napp.include_router(outer, prefix="/e")\n`,
      ['GET /e/a/d/b/c/orders/x'],
    ],
    ['of a route added after the inclusion', `${BOTH}router = APIRouter()\napp.include_router(router)\n@router.get("/x")\ndef x(): ...\n`, ['GET /x']],
    ['of a router in an application mounted elsewhere', `${BOTH}sub = FastAPI()\n${ROUTER}sub.include_router(router, prefix="/b")\napp.mount("/a", sub)\n`, ['GET /a/b/x']],
    ['of add_api_route', `${BOTH}router = APIRouter()\ndef x(): ...\nrouter.add_api_route("/x", x, methods=["PUT", "POST"])\napp.include_router(router, prefix="/a")\n`, ['PUT /a/x', 'POST /a/x']],
    ['of api_route', `${BOTH}${ROUTER.replace('get("/x")', 'api_route("/x", methods=["GET", "HEAD"])')}app.include_router(router)\n`, ['GET /x', 'HEAD /x']],
  ]);

  it('is two entries with one handler where the router is included twice', () => {
    const graph = graphOf(`${BOTH}${ROUTER}app.include_router(router, prefix="/v1")\napp.include_router(router, prefix="/v2")\n`);
    const handles = graph.edges.filter(({ type }) => type === 'handles');
    expect(handles).toHaveLength(2);
    expect(new Set(handles.map(({ to }) => to))).toEqual(new Set(['orders#main.py:x']));
  });

  it('is conditional where the inclusion is', () => {
    const graph = graphOf(`${BOTH}${ROUTER}if DEBUG:\n    app.include_router(router)\n`);
    expect(graph.nodes.find(({ type }) => type === 'entry')?.meta).toMatchObject({ conditional: true });
  });
});

describe('a router reaches the application', () => {
  const each = { 'orders.py': FILE, 'items.py': FILE.replaceAll('x', 'y') };
  check([
    ['by its module', { ...each, 'main.py': `import orders\n${MAIN}app.include_router(orders.router)\n` }, ['GET /x'], ['router-not-included']],
    ['by an alias', { 'orders.py': FILE, 'main.py': `from orders import router as orders_router\n${MAIN}app.include_router(orders_router, prefix="/o")\n` }, ['GET /o/x']],
    ['by a relative import through a package', { 'app/routers/orders.py': FILE, 'app/routers/__init__.py': 'from .orders import router as orders\n', 'app/main.py': `from .routers import orders\n${MAIN}app.include_router(orders)\n` }, ['GET /x']],
    ['by the application imported into its module', { 'main.py': MAIN, 'orders.py': `from main import app\n${FILE}app.include_router(router, prefix="/o")\n` }, ['GET /o/x']],
    ['in a function handed the application', `${BOTH}${ROUTER}def register(to):\n    to.include_router(router, prefix="/a")\nregister(app)\n`, ['GET /a/x']],
    ['in a function handed the prefix too', `${BOTH}${ROUTER}def register(to, at):\n    to.include_router(router, prefix=at)\nregister(app, "/a")\nregister(app, at="/b")\n`, ['GET /a/x', 'GET /b/x']],
    ['in the function that makes the application', { 'orders.py': FILE, 'main.py': 'from fastapi import FastAPI\nfrom orders import router\ndef create_app() -> FastAPI:\n    app = FastAPI()\n    app.include_router(router, prefix="/a")\n    return app\napp = create_app()\n' }, ['GET /a/x']],
    ['in one with a decorator that is not read', { 'orders.py': FILE, 'main.py': 'from fastapi import FastAPI\nfrom orders import router\nfrom boot import prepared\n@prepared\ndef create_app():\n    app = FastAPI()\n    app.include_router(router, prefix="/a")\n    return app\n', 'boot.py': 'def prepared(fn): ...\n' }, ['GET /a/x']],
    ['in one a server is told by name', { 'main.py': `${BOTH.replace('app = FastAPI()\n', '')}${ROUTER}def create_app():\n    app = FastAPI()\n    app.include_router(router)\n    return app\n`, 'run.py': 'import uvicorn\nuvicorn.run("main:create_app", factory=True)\n' }, ['GET /x']],
    ['in a loop over a tuple', { ...each, 'main.py': `import items, orders\n${MAIN}for each in (items.router, orders.router):\n    app.include_router(each, prefix="/a")\n` }, ['GET /a/x', 'GET /a/y']],
    ['in a loop over a list of pairs', { ...each, 'main.py': `import items, orders\n${MAIN}ALL = [(items.router, "/i"), (orders.router, "/o")]\nfor each, at in ALL:\n    app.include_router(each, prefix=at)\n` }, ['GET /i/y', 'GET /o/x']],
    ['in a loop over a dict', { ...each, 'main.py': `import items, orders\n${MAIN}for at, each in {"/i": items.router, "/o": orders.router}.items():\n    app.include_router(each, prefix=at)\n` }, ['GET /i/y', 'GET /o/x']],
    ['in a loop over the lists of a dict', `${BOTH}${ROUTER}for at, all in {"v1": [router], "v2": [router]}.items():\n    for each in all:\n        app.include_router(each, prefix=f"/{at}")\n`, ['GET /v1/x', 'GET /v2/x']],
    ['of an object that keeps it, once for each', `${BOTH}class View:\n    def __init__(self, at):\n        self.router = APIRouter(prefix=at)\n        self.router.add_api_route("/x", self.x)\n    def x(self): ...\nfor each in (View("/a"), View("/b")):\n    app.include_router(each.router)\n`, ['GET /a/x', 'GET /b/x']],
    ['from what a function gives, once for each call', `${BOTH}def made(name):\n    router = APIRouter(prefix=f"/{name}")\n    @router.get("/x")\n    def x(): ...\n    return router\napp.include_router(made("a"))\napp.include_router(made("b"))\n`, ['GET /a/x', 'GET /b/x']],
    ['of a class built on the framework', `${BOTH}class Router(APIRouter):\n    pass\n${ROUTER.replace('APIRouter', 'Router')}app.include_router(router, prefix="/a")\n`, ['GET /a/x']],
    ['of a class whose decorator hands the path on', `${BOTH}class Router(APIRouter):\n    def api_route(self, path, **kwargs):\n        def inner(fn):\n            self.add_api_route(path, fn, **kwargs)\n            return fn\n        return inner\n${ROUTER.replace('APIRouter', 'Router')}app.include_router(router)\n`, ['GET /x']],
    ['of a class a function makes', `${BOTH}def router_of(kind):\n    class Router(APIRouter):\n        def __init__(self, *args, **kwargs):\n            kwargs["route_class"] = kind\n            super().__init__(*args, **kwargs)\n    return Router\nRouter = router_of(None)\n${PREFIXED.replace('APIRouter', 'Router')}app.include_router(router)\n`, ['GET /orders/x']],
  ]);
});

describe('a router that is not followed', () => {
  check([
    ['is in nothing', `${BOTH}${ROUTER}`, [], ['router-not-included']],
    ['is only in one that is in nothing', `${BOTH}${ROUTER}outer = APIRouter()\nouter.include_router(router)\n`, [], ['router-not-included']],
    ['has a prefix a call gives', `${BOTH}${ROUTER}app.include_router(router, prefix=prefix_of("orders"))\n`, [], ['route-path-dynamic']],
    ['has a prefix of its own a call gives', `${BOTH}${ROUTER.replace('()', '(prefix=prefix_of("orders"))')}app.include_router(router)\n`, [], ['route-path-dynamic']],
    ['has a prefix out of the environment', `import os\n${BOTH}${ROUTER}app.include_router(router, prefix=os.getenv("PREFIX", "/a"))\n`, [], ['route-path-dynamic']],
    ['has a prefix given in one branch', `${BOTH}${ROUTER}if DEBUG:\n    at = "/a"\nelse:\n    at = "/b"\napp.include_router(router, prefix=at)\n`, [], ['route-path-dynamic']],
    ['has a prefix in keywords handed on', `${BOTH}${ROUTER}app.include_router(router, **OPTIONS)\n`, [], ['route-path-dynamic']],
    ['has a prefix it is given later', `${BOTH}${ROUTER}router.prefix = "/a"\napp.include_router(router)\n`, [], ['route-path-dynamic']],
    ['has a prefix given by setattr', `${BOTH}${ROUTER}setattr(router, "prefix", "/a")\napp.include_router(router)\n`, [], ['route-path-dynamic']],
    ['has a prefix another module changes', { 'paths.py': 'AT = "/a"\n', 'main.py': `import paths\npaths.AT = "/b"\n${BOTH}${ROUTER}app.include_router(router, prefix=paths.AT)\n` }, [], ['route-path-dynamic']],
    ['has a prefix the framework refuses', `${BOTH}${ROUTER}app.include_router(router, prefix="/a/")\n`, [], ['route-path-dynamic']],
    ['is in one place that is read and one that is not', `${BOTH}${ROUTER}app.include_router(router, prefix="/a")\napp.include_router(router, prefix=at())\n`, ['GET /a/x'], ['route-path-dynamic']],
    ['is one of two by a condition', `${BOTH}${ROUTER}other = APIRouter()\nchosen = router if DEBUG else pick()\napp.include_router(chosen)\n`, [], ['router-include-unread', 'router-include-unread']],
    ['is in a list filled as it runs', `${BOTH}${ROUTER}ALL = []\nALL.append(router)\nfor each in ALL:\n    app.include_router(each)\n`, [], ['router-include-unread', 'router-include-unread']],
    ['is of another package', `${BOTH}from billing_kit import router\napp.include_router(router)\n`, [], ['router-include-unread']],
    ['is in something not read', `${BOTH}${ROUTER}pick().include_router(router)\n`, [], ['router-include-unread']],
    ['is in itself', `${BOTH}${ROUTER}other = APIRouter()\nrouter.include_router(other)\nother.include_router(router)\n`, [], ['route-path-dynamic']],
    ['is in a function nothing calls', `${BOTH}${ROUTER}def register(to):\n    app.include_router(router)\n`, [], ['route-path-dynamic']],
    ['is of a class that places routes itself', `${BOTH}class Router(APIRouter):\n    def get(self, path, **kwargs):\n        return super().get("/v1" + path, **kwargs)\n${ROUTER.replace('APIRouter', 'Router')}app.include_router(router)\n`, [], ['route-path-dynamic', 'router-include-unread']],
    ['holds a mounted application', `${BOTH}sub = FastAPI()\n@sub.get("/x")\ndef x(): ...\nrouter = APIRouter()\nrouter.mount("/a", sub)\napp.include_router(router)\n`, [], ['route-path-dynamic']],
    ['answers a socket', `${BOTH}${ROUTER.replace('get', 'websocket')}app.include_router(router)\n`, [], ['route-kind-unread']],
  ]);

  it('is one row that names every route', () => {
    const graph = graphOf(`${BOTH}${ROUTER}@router.post("/y")\ndef y(): ...\napp.include_router(router, prefix=prefix_of())\n`);
    expect(graph.unresolved).toHaveLength(1);
    expect(graph.unresolved[0]).toMatchObject({ line: 8, symbol: 'app.include_router(…)', meta: { routes: ['GET /x (main.py:4)', 'POST /y (main.py:6)'] } });
  });

  it('is never drawn from an import more than one file fits', () => {
    const graph = graphOf({ 'a/shop/orders.py': FILE, 'b/shop/orders.py': FILE, 'jobs/main.py': `from shop.orders import router\n${MAIN}app.include_router(router)\n` });
    expect(drawnIn(graph)).toEqual([]);
    expect(graph.unresolved.length).toBeGreaterThan(0);
  });
});

describe('an application inside another', () => {
  const SUB = `${BOTH}sub = FastAPI()\n@sub.get("/x")\ndef x(): ...\n`;
  check([
    ['answers under the path it is mounted at', `${SUB}app.mount("/a", sub)\n`, ['GET /a/x']],
    ['put in the list of routes', `from starlette.routing import Mount\n${SUB}app.router.routes.append(Mount("/a", app=sub))\n`, ['GET /a/x']],
    ['at a path and on a host', `${SUB}app.mount("/a", sub)\napp.host("a.example.com", sub)\n`, ['GET /a/x'], ['route-path-dynamic']],
    ['only on a host', `${SUB}app.host("a.example.com", sub)\n`, [], ['route-path-dynamic']],
    ['files', `from fastapi.staticfiles import StaticFiles\n${BOTH}@app.get("/x")\ndef x(): ...\napp.mount("/static", StaticFiles(directory="static"))\n`, ['GET /x']],
    ['files by a class of this service, beside another application', `from fastapi.staticfiles import StaticFiles\n${BOTH}class Files(StaticFiles):\n    pass\nother = FastAPI()\n@other.get("/x")\ndef x(): ...\napp.mount("/static", Files(directory="static"))\n`, ['GET /x']],
    ['of another package', `from metrics_kit import make_app\n${BOTH}@app.get("/x")\ndef x(): ...\napp.mount("/metrics", make_app())\n`, ['GET /x']],
    ['a dict called routes that is popped', `${BOTH}def close(connection):\n    connection.routes.pop("a", None)\n`, []],
  ]);
});

describe('a setting in an address', () => {
  const SETTINGS = 'from pydantic_settings import BaseSettings\nclass Settings(BaseSettings):\n    PREFIX: str = "/api"\nsettings = Settings()\n';

  it('is read as written, and said', () => {
    const graph = graphOf({ 'settings.py': SETTINGS, 'orders.py': FILE, 'main.py': `from settings import settings\nfrom orders import router\n${MAIN}app.include_router(router, prefix=settings.PREFIX)\n` });
    expect(drawnIn(graph)).toEqual(['GET /api/x']);
    expect(graph.nodes.find(({ type }) => type === 'entry')?.meta).toMatchObject({ confidence: 'heuristic' });
    expect(graph.unresolved.map(({ reason, level, symbol }) => [reason, level, symbol])).toEqual([['route-path-dynamic', 'info', 'Settings.PREFIX']]);
  });

  check([['with no value written is a row', `${SETTINGS.replace(' = "/api"', '')}${BOTH}${ROUTER}app.include_router(router, prefix=settings.PREFIX)\n`, [], ['route-path-dynamic']]]);
});

describe('two at one address', () => {
  it('are the first registered, by the order of the inclusions', () => {
    const graph = graphOf({
      'a.py': FILE,
      'b.py': FILE,
      'main.py': `import a, b\n${MAIN}app.include_router(b.router)\napp.include_router(a.router)\n`,
    });
    expect(graph.edges.filter(({ type }) => type === 'handles').map(({ to }) => to)).toEqual(['orders#b.py:x']);
    expect(graph.unresolved.map(({ reason }) => reason)).toEqual(['duplicate-node-id']);
  });
});
