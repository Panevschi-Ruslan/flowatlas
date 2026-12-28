/**
 * Every form a route is written in, and what becomes of it (P435): `read` as
 * the address the framework serves, a `row`, or `nothing` where there is no
 * route. What the framework would serve stands beside each, so a form that
 * serves something and is `nothing` here is a mistake in plain sight.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-forms-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Record<string, string | Uint8Array>;
type Outcome = 'read' | 'row' | 'read and row' | 'nothing';
/** The form, what becomes of it, and what the framework serves: `-` for no route. */
type Form = readonly [form: string, source: string | Files, outcome: Outcome, serves: string];

let made = 0;
const graphOf = (source: string | Files): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(typeof source === 'string' ? { 'main.py': source } : source)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return extractPythonRepo({ rootDir: dir, service: 'shop' }).graph;
};

const drawnIn = (graph: RepoGraph): string[] => graph.nodes.filter((node) => node.type === 'entry').map((node) => node.label).sort();

const outcomeOf = (graph: RepoGraph): string => {
  const parts = [...(drawnIn(graph).length > 0 ? ['read'] : []), ...(graph.unresolved.length > 0 ? ['row'] : [])];
  return parts.length === 0 ? 'nothing' : parts.join(' and ');
};

const check = (forms: readonly Form[]): void => {
  it.each(forms)('%s', (_form, source, outcome, serves) => {
    const graph = graphOf(source);
    expect(outcomeOf(graph)).toBe(outcome);
    // What is drawn is what is served, and all of it where there is no row.
    if (outcome === 'read') expect(drawnIn(graph)).toEqual(serves.split(', '));
    for (const each of drawnIn(graph)) expect(serves.split(', ')).toContain(each);
  });
};

const APP = 'from fastapi import FastAPI\napp = FastAPI()\n';
const X = '@app.get("/x")\ndef x(): ...\n';

describe('A: a route on something that is not known to be something else', () => {
  check([
    ['made by a factory of another package', `from company_platform import create_app\napp = create_app()\n${X}`, 'row', 'GET /x'],
    ['made by a factory of this service', { 'main.py': `from factory import make\napp = make()\n${X}`, 'factory.py': 'def make(): ...\n' }, 'row', 'GET /x'],
    ['a subclass of another package', `from fastapi_offline import FastAPIOffline\napp = FastAPIOffline()\n${X}`, 'row', 'GET /x'],
    ['a router of another package', 'from fastapi_utils.inferring_router import InferringRouter\nrouter = InferringRouter()\n@router.get("/x")\ndef x(): ...\n', 'row', 'GET /x'],
    ['a service whose directory is the package', { 'main.py': APP, 'routes.py': `from catalog.main import app\n${X}` }, 'read', 'GET /x'],
    ['imported from a file beside it', { 'src/main.py': APP, 'src/views.py': `from .main import app\n${X}` }, 'read', 'GET /x'],
    ['imported through a package', { 'shop/main.py': APP, 'shop/__init__.py': 'from .main import app\n', 'jobs.py': `from shop import app\n${X}` }, 'read', 'GET /x'],
    ['imported as a module', { 'shop/main.py': APP, 'jobs.py': 'import shop.main\n@shop.main.app.get("/x")\ndef x(): ...\n' }, 'read', 'GET /x'],
    ['imported with a star', { 'main.py': APP, 'jobs.py': `from main import *\n${X}` }, 'read', 'GET /x'],
    ['a path of another module, no import of the framework', { 'app/main.py': APP, 'app/r.py': 'from app.main import app\nfrom app.consts import P\n@app.get(P.ITEMS)\ndef x(): ...\n', 'app/consts.py': '' }, 'row', 'GET /x'],
    ['a name nothing binds', X, 'row', 'GET /x'],
    ['a parameter', 'def add(app, path):\n    @app.get(path)\n    def x(): ...\n', 'row', 'GET /x'],
    ['a field', 'class S:\n    def add(self):\n        @self.app.post("/x")\n        def x(): ...\n', 'row', 'POST /x'],
    ['a field of a class', `from fastapi import FastAPI\nclass S:\n    app = FastAPI()\n@S.app.get("/x")\ndef x(): ...\n`, 'read', 'GET /x'],
    ['what a loop goes over', 'for app in apps:\n    @app.get("/x")\n    def x(): ...\n', 'row', 'GET /x'],
    ['what a with gives', `with made() as app:\n    @app.get("/x")\n    def x(): ...\n`, 'row', 'GET /x'],
    ['a cast', `from typing import cast\nfrom fastapi import FastAPI\napp = cast(FastAPI, make())\n${X}`, 'row', 'GET /x'],
    ['one of two by a condition', `from fastapi import FastAPI\napp = FastAPI() if DEBUG else FastAPI()\n${X}`, 'read', 'GET /x'],
    ['an item of a list', `${APP}apps = [app]\nfirst = apps[0]\n@first.get("/x")\ndef x(): ...\n`, 'read', 'GET /x'],
    ['a wrapper of an application', `${APP}app = Wrapper(app)\n${X}`, 'row', 'GET /x'],
    ['a wrapper of this service with a get of its own', `${APP}class W:\n    def __init__(self, app): self.app = app\n    def get(self, path): return self.app.get(path)\napp = W(app)\n${X}`, 'row', 'GET /x'],
    ['a class of this service that hands its get on', 'class Api:\n    def get(self, path): return self.inner.get(path)\napi = Api()\n@api.get("/x")\ndef x(): ...\n', 'row', 'GET /x'],
    ['a class of this service with no get', 'class Api: ...\napi = Api()\n@api.get("/x")\ndef x(): ...\n', 'row', 'GET /x'],
    ['a subclass with a get of its own', `from kit import Base\nclass Api(Base):\n    def get(self, path): ...\napp = Api()\n${X}`, 'row', 'GET /x'],
    ['a class', `${APP}@app.get("/x")\nclass X: ...\n`, 'row', 'GET /x'],
    ['a class, on something not read', 'from main import app\n@app.get("/x")\nclass X: ...\n', 'row', 'GET /x'],
    ['inside another decorator', `${APP}@traced(app.get("/x"))\ndef x(): ...\n`, 'row', 'GET /x'],
    ['inside another decorator, on something not read', 'from main import app\n@traced(app.get("/x"))\ndef x(): ...\n', 'row', 'GET /x'],
    ['getattr', `${APP}@getattr(app, "get")("/x")\ndef x(): ...\n`, 'row', 'GET /x'],
    ['getattr of a verb', `${APP}for verb in VERBS:\n    getattr(app, verb)("/x")(handler)\n`, 'row', 'GET /x'],
    ['api_route', 'from main import app\n@app.api_route(PATH)\ndef x(): ...\n', 'row', 'GET /x'],
    ['a socket', 'from main import app\n@app.websocket(PATH)\ndef x(): ...\n', 'row', 'a socket'],
    ['called, not decorating', 'from main import app\napp.get("/x")(handler)\n', 'row', 'GET /x'],
    ['include_router', 'from main import app\nfrom items import router\napp.include_router(router)\n', 'row', 'the routes of the router'],
    ['include_router on a field', 'class S:\n    def add(self, r): self.app.include_router(r)\n', 'row', 'the routes of the router'],
    ['include_router handed on', 'from main import app\nlist(map(app.include_router, routers))\n', 'row', 'the routes of the routers'],
    ['a helper that gives the decorator', 'from main import app\ndef route(path):\n    return app.get(path)\n@route("/x")\ndef x(): ...\n', 'row', 'GET /x'],
    ['the same helper from another module', { 'main.py': 'from kit import app\ndef route(path):\n    return app.get(path)\n', 'items.py': 'from main import route\n@route("/x")\ndef x(): ...\n' }, 'row', 'GET /x'],
    ['mount', 'from main import app\nfrom consts import P\napp.mount(P, sub)\n', 'row', 'another application'],
    ['add_route', 'from main import app\nfrom consts import P\napp.add_route(P, handler)\n', 'row', 'GET /x'],
    ['add_websocket_route', 'from main import app\napp.add_websocket_route(PATH, handler)\n', 'row', 'a socket'],
    ['add_api_route', 'def add(app): app.add_api_route("/x", handler)\n', 'row', 'GET /x'],
    ['add_api_route in a lambda', 'add = lambda app: app.add_api_route("/x", handler)\n', 'row', 'GET /x'],
  ]);

  describe('and what is known to be something else', () => {
    check([
      ['a class of this service with its own get', `class Cache:\n    def get(self, key): ...\ncache = Cache()\n@cache.get("/x")\ndef x(): ...\n`, 'nothing', '-'],
      ['the same from another module', { 'caches.py': 'class Cache:\n    def get(self, key): ...\ncache = Cache()\n', 'main.py': 'from caches import cache\n@cache.get("/x")\ndef x(): ...\n' }, 'nothing', '-'],
      ['a dict', 'handlers = {}\n@handlers.get("/x")\ndef x(): ...\n', 'nothing', '-'],
      ['a client', 'import httpx\nclient = httpx.Client()\n@client.get("/x")\ndef x(): ...\n', 'nothing', '-'],
      ['a client imported by name', 'from requests import get\n@get("/x")\ndef x(): ...\n', 'nothing', '-'],
      ['a mock', 'from unittest import mock\n@mock.patch(TARGET)\ndef x(): ...\n', 'nothing', '-'],
      ['a name the framework would refuse', '@settings.patch("shop.orders")\ndef x(): ...\n@responses.get("http://stores")\ndef y(): ...\n', 'nothing', '-'],
      ['an application of another framework', `from flask import Flask\napp = Flask(__name__)\n${X}`, 'nothing', '-'],
      ['an ordinary get', 'a = settings.get("/x")\nb = client.post("/x", json={})\nsave(cache.get("/x"))\nprint(cache.get("/x").name)\nif cache.get("/x"): ...\n', 'nothing', '-'],
      ['an ordinary get in a function', 'def f(client):\n    client.delete("/x")\n    return client.get("/x")\n', 'nothing', '-'],
      ['a function got by its name and called', 'handlers.get(name)(event)\n', 'nothing', '-'],
      ['a decorator of this service', 'def limited(key):\n    count = store.get(key)\n    return lambda f: f\n@limited("orders")\ndef x(): ...\n', 'nothing', '-'],
      ['a mount of a client', 'import requests\ns = requests.Session()\ns.mount("https://", adapter)\nother.mount("https://", adapter)\n', 'nothing', '-'],
      ['a route of another server', 'def add(server):\n    server.router.add_route("GET", "/x", handler)\n', 'nothing', '-'],
    ]);
  });
});

describe('B: a name means what it was given at that line', () => {
  const ROUTER = 'from fastapi import APIRouter, FastAPI\n';
  check([
    ['the class rebound after', `${APP}FastAPI = None\n${X}`, 'read', 'GET /x'],
    ['the class imported again after', `${APP}from other import FastAPI\n${X}`, 'read', 'GET /x'],
    ['the class defined after', `${APP}class FastAPI: ...\n${X}`, 'read', 'GET /x'],
    ['another class of the name before', `from other import FastAPI\napp = FastAPI()\nfrom fastapi import FastAPI\n${X}`, 'row', 'GET /x'],
    ['an alias of a router rebound after', `${ROUTER}a = APIRouter(prefix="/v1")\napp = a\na = FastAPI()\n${X}`, 'row', 'GET /v1/x'],
    ['an alias of an application rebound after', `${ROUTER}a = FastAPI()\napp = a\na = APIRouter()\n${X}`, 'read', 'GET /x'],
    ['the application rebound after the route', `${APP}${X}app = {}\n`, 'read', 'GET /x'],
    ['the application rebound to a dict before', `${APP}app = {}\n${X}`, 'nothing', '-'],
    ['in both branches of an if', `from fastapi import FastAPI\nif DEBUG:\n    app = FastAPI()\nelse:\n    app = FastAPI(docs_url=None)\n${X}`, 'read', 'GET /x'],
    ['in one branch of an if', `from fastapi import FastAPI\nif DEBUG:\n    app = FastAPI()\n${X}`, 'read', 'GET /x'],
    ['again in one branch of an if', `${APP}if DEBUG:\n    app = Wrapper(app)\n${X}`, 'row', 'GET /x'],
    ['in an if and its else that ends', `from fastapi import FastAPI\nif DEBUG:\n    app = FastAPI()\nelse:\n    raise SystemExit\n${X}`, 'read', 'GET /x'],
    ['in a try and its handler', `from fastapi import FastAPI\ntry:\n    app = FastAPI()\nexcept ValueError:\n    app = FastAPI(docs_url=None)\n${X}`, 'read', 'GET /x'],
    ['the class in a try, none in its handler', `try:\n    from fastapi import FastAPI\nexcept ImportError:\n    FastAPI = None\napp = FastAPI()\n${X}`, 'row', 'GET /x'],
    ['in a finally', `from fastapi import FastAPI\ntry: ...\nfinally:\n    app = FastAPI()\n${X}`, 'read', 'GET /x'],
    ['in a loop', `from fastapi import FastAPI\nfor _ in range(1):\n    app = FastAPI()\n${X}`, 'read', 'GET /x'],
    ['again further down in a loop', `${APP}for _ in range(2):\n    @app.get("/x")\n    def x(): ...\n    app = Wrapper(app)\n`, 'row', 'GET /x'],
    ['in a match', `${APP}match kind:\n    case "a":\n        app = Wrapper(app)\n${X}`, 'row', 'GET /x'],
    ['captured by a case', `${APP}match kind:\n    case {"app": app}: ...\n${X}`, 'row', 'GET /x'],
    ['used in the branch that binds it', `from fastapi import FastAPI\nif DEBUG:\n    app = FastAPI()\n    @app.get("/x")\n    def x(): ...\n`, 'read', 'GET /x'],
    ['deleted and made again', `${APP}del app\napp = FastAPI()\n${X}`, 'read', 'GET /x'],
    ['deleted', `${APP}del app\n${X}`, 'row', '-'],
    ['two at once', `from fastapi import FastAPI\nother, app = FastAPI(), FastAPI()\n${X}`, 'read', 'GET /x'],
    ['two swapped', `${ROUTER}app, api = APIRouter(prefix="/v1"), FastAPI()\napp, api = api, app\n${X}`, 'read', 'GET /x'],
    ['by a walrus', `from fastapi import FastAPI\nif (app := FastAPI()): ...\n${X}`, 'read', 'GET /x'],
    ['in a function that calls it global', `${APP}def reset():\n    global app\n    app = Wrapper(app)\n${X}`, 'row', 'GET /x'],
    ['in a function of its own', `${APP}def f():\n    app = {}\n${X}`, 'read', 'GET /x'],
    ['in a class of its own', `${APP}class C:\n    app = {}\n${X}`, 'read', 'GET /x'],
    ['by a comprehension of its own', `${APP}[app for app in things]\n${X}`, 'read', 'GET /x'],
    ['by the function it decorates', `${APP}@app.get("/x")\ndef app(): ...\n@app.get("/y")\ndef y(): ...\n`, 'read and row', 'GET /x'],
    ['by a submodule', `${APP}import app.jobs\n${X}`, 'row', '-'],
    ['by a star that may hold it', `${APP}from other import *\n${X}`, 'row', 'GET /x'],
    ['by a star of this service that holds it', { 'main.py': `${APP}from more import *\n${X}`, 'more.py': 'app = {}\n' }, 'nothing', '-'],
    ['by a star of this service that does not', { 'main.py': `${APP}from more import *\n${X}`, 'more.py': 'from typing import *\nlimit = 3\n' }, 'read', 'GET /x'],
    ['a path rebound after', `${APP}P = "/x"\nQ = P\nP = "/y"\n@app.get(Q)\ndef x(): ...\n`, 'read', 'GET /x'],
    ['a path in one branch', `${APP}if DEBUG:\n    P = "/x"\n@app.get(P)\ndef x(): ...\n`, 'row', 'GET /x'],
    ['a path a star may hold', `${APP}P = "/x"\nfrom conf import *\n@app.get(P)\ndef x(): ...\n`, 'row', 'GET /x'],
  ]);
});

describe('B: an application made in more than one way', () => {
  const IF = 'from fastapi import FastAPI\nif PROD:\n    app = FastAPI(docs_url=None)\nelse:\n    app = ';
  check([
    ['by an elif too', `from fastapi import FastAPI\nif A:\n    app = FastAPI()\nelif B:\n    app = FastAPI(debug=True)\nelse:\n    app = FastAPI(docs_url=None)\n${X}`, 'read', 'GET /x'],
    ['by one of another package', `${IF}make()\n${X}`, 'row', 'GET /x'],
    ['by a router', `from fastapi import APIRouter\n${IF}APIRouter(prefix="/v1")\n${X}`, 'row', 'GET /x, GET /v1/x'],
    ['by none', `${IF}None\n${X}`, 'row', 'GET /x'],
    ['one of them mounted', `from fastapi import FastAPI\nroot = FastAPI()\nif PROD:\n    app = FastAPI()\n    root.mount("/v1", app)\nelse:\n    app = FastAPI()\n${X}`, 'row', 'GET /x, GET /v1/x'],
    ['one of them wrapped', `${IF}FastAPI()\n    app = VersionedFastAPI(app)\n${X}`, 'row', 'GET /x, GET /v1/x'],
    ['with an exit where the import fails', `import sys\ntry:\n    from fastapi import FastAPI\nexcept ImportError:\n    sys.exit(1)\napp = FastAPI()\n${X}`, 'read', 'GET /x'],
    ['with os._exit', `import os\nfrom fastapi import FastAPI\nif PROD:\n    app = FastAPI()\nelse:\n    app = None\n    os._exit(1)\n${X}`, 'read', 'GET /x'],
    ['with exit by a name', `from sys import exit as leave\n${IF}None\n    leave()\n${X}`, 'read', 'GET /x'],
    ['with exit()', `${IF}None\n    exit()\n${X}`, 'read', 'GET /x'],
    ['with an exit of its own', `def exit(): ...\n${IF}None\n    exit()\n${X}`, 'row', 'GET /x'],
    ['with a star before that may be it', `from fastapi import FastAPI\nfrom kit import *\nif PROD:\n    app = FastAPI()\n${X}`, 'row', 'GET /x'],
    ['with a constant path in one branch only', `${APP}if PROD:\n    P = "/x"\n@app.get(P)\ndef x(): ...\n`, 'row', 'GET /x'],
  ]);
});

const SUB = 'from fastapi import FastAPI\napp = FastAPI()\nsub = FastAPI()\n@sub.get("/x")\ndef x(): ...\n@app.get("/ok")\ndef ok(): ...\n';

/** `app` answers `/ok` whatever happens to `sub`, whose `/x` is under an address of its own. */
const MOVED: readonly (readonly [form: string, outcome: 'read' | 'row', source: string | Files])[] = [
  ['by its name', 'read', `${SUB}app.mount("/v1", sub)\n`],
  ['by a keyword', 'read', `${SUB}app.mount("/v1", app=sub)\n`],
  ['in a loop over a list', 'read', `${SUB}for p, s in [("/v1", sub)]:\n    app.mount(p, s)\n`],
  ['in a loop over a name', 'read', `${SUB}SUBS = [("/v1", sub)]\nfor p, s in SUBS:\n    app.mount(p, s)\n`],
  ['in a loop over a dict', 'read', `${SUB}S = {"/v1": sub}\nfor p, s in S.items():\n    app.mount(p, s)\n`],
  ['in a loop over the keys of a dict', 'read', `${SUB}S = {"/v1": sub}\nfor p in S:\n    app.mount(p, S[p])\n`],
  ['in a loop over zip', 'row', `${SUB}for p, s in zip(PATHS, [sub]):\n    app.mount(p, s)\n`],
  ['in a comprehension', 'row', `${SUB}[app.mount(p, s) for p, s in [("/v1", sub)]]\n`],
  ['in a function handed both', 'read', `${SUB}def wire(root, child):\n    root.mount("/v1", child)\nwire(app, sub)\n`],
  ['in a function handed it by name', 'read', `${SUB}def wire(root, child):\n    root.mount("/v1", child)\nwire(child=sub, root=app)\n`],
  ['in a function of a function', 'read', `${SUB}def wire(child):\n    app.mount("/v1", child)\ndef all(one):\n    wire(one)\nall(sub)\n`],
  ['in a function handed them all', 'read', `${SUB}def wire(root, *subs):\n    for s in subs:\n        root.mount("/v1", s)\nwire(app, sub)\n`],
  ['in a partial', 'row', `from functools import partial\n${SUB}def wire(child):\n    app.mount("/v1", child)\npartial(wire, sub)()\n`],
  ['in a function mapped', 'row', `${SUB}def wire(child):\n    app.mount("/v1", child)\nlist(map(wire, [sub]))\n`],
  ['in a method', 'read', `${SUB}class Kit:\n    def add(self, child):\n        app.mount("/v1", child)\nKit().add(sub)\n`],
  ['from a field', 'read', `${SUB}class Kit:\n    def __init__(self, root, child):\n        self.root = root\n        self.child = child\n    def go(self):\n        self.root.mount("/v1", self.child)\nKit(app, sub).go()\n`],
  ['from a list filled later', 'row', `${SUB}SUBS = []\nSUBS.append(("/v1", sub))\nfor p, s in SUBS:\n    app.mount(p, s)\n`],
  ['from a dict filled later', 'row', `${SUB}S = {}\nS["/v1"] = sub\nfor p, s in S.items():\n    app.mount(p, s)\n`],
  ['from what a function gives', 'read', `${SUB}def pick():\n    return sub\napp.mount("/v1", pick())\n`],
  ['from what a generator gives', 'row', `${SUB}def each():\n    yield "/v1", sub\nfor p, s in each():\n    app.mount(p, s)\n`],
  ['from a condition', 'row', `${SUB}app.mount("/v1", sub if PROD else None)\n`],
  ['inside a middleware', 'read', `${SUB}from starlette.middleware.gzip import GZipMiddleware\napp.mount("/v1", GZipMiddleware(sub))\n`],
  ['inside something not read', 'row', `${SUB}from kit import guard\napp.mount("/v1", guard(sub))\n`],
  ['from globals', 'row', `${SUB}for name in NAMES:\n    app.mount("/v1", globals()[name])\n`],
  ['from a module by its name', 'row', `${SUB}import importlib\nfor name in NAMES:\n    app.mount("/v1", importlib.import_module(name).sub)\n`],
  ['from this module by its name', 'row', `import sys\n${SUB}app.mount("/v1", getattr(sys.modules[__name__], "sub"))\n`],
  ['from an attribute of itself by a name', 'row', `${SUB}class Kit:\n    sub = sub\n    def go(self):\n        for name in NAMES:\n            app.mount("/v1", getattr(self, name))\n`],
  ['from a text that names it', 'row', `from uvicorn.importer import import_from_string\n${SUB}app.mount("/v1", import_from_string("main:sub"))\n`],
  ['in a function kept for later', 'row', `${SUB}def wire(child):\n    app.mount("/v1", child)\nHOOKS = [wire]\n`],
  ['by a Mount', 'row', `${SUB}from starlette.routing import Mount\nfrom starlette.applications import Starlette\nroot = Starlette(routes=[Mount("/v1", app=sub)])\n`],
  ['by a host', 'row', `${SUB}for s in [sub]:\n    app.host("api.shop", s)\n`],
  ['from an attribute set by its name', 'row', `${SUB}class Kit: ...\nkit = Kit()\nsetattr(kit, "child", sub)\napp.mount("/v1", kit.child)\n`],
  ['from a registry a function of a function fills', 'row', `${SUB}REG = {}\ndef register(path):\n    def inner(one):\n        REG[path] = one\n        return one\n    return inner\nregister("/v1")(sub)\nfor p, s in REG.items():\n    app.mount(p, s)\n`],
  ['from a list a function fills', 'row', `${SUB}SUBS = []\ndef register(one):\n    SUBS.append(one)\nregister(sub)\nfor s in SUBS:\n    app.mount("/v1", s)\n`],
  ['from a queue', 'row', `${SUB}queue = [sub]\nwhile queue:\n    app.mount("/v1", queue.pop())\n`],
  ['from a field of a base', 'read', `${SUB}class Base:\n    def __init__(self, one):\n        self.one = one\nclass Kit(Base):\n    def __init__(self, one):\n        super().__init__(one)\n    def go(self):\n        app.mount("/v1", self.one)\nKit(sub).go()\n`],
  ['from a record', 'row', `${SUB}for i in [Item("/v1", sub)]:\n    app.mount(i.path, i.child)\n`],
  ['by a method kept in a name', 'read', `${SUB}mount = app.mount\nmount("/v1", sub)\n`],
  ['by a method handed on', 'row', `from functools import partial\n${SUB}partial(app.mount, "/v1")(sub)\n`],
  ['by a method mapped', 'row', `${SUB}list(map(app.mount, ["/v1"], [sub]))\n`],
  ['by add_route', 'row', `${SUB}app.add_route("/v1", sub)\n`],
  ['by its router', 'row', `${SUB}app.include_router(sub.router, prefix="/v1")\n`],
  ['handed as a tuple', 'row', `${SUB}ARGS = ("/v1", sub)\napp.mount(*ARGS)\n`],
  ['in another module', 'read', { 'main.py': SUB, 'wire.py': 'from main import app, sub\nfor p, s in [("/v1", sub)]:\n    app.mount(p, s)\n' }],
  ['by a function of another module', 'read', { 'main.py': `${SUB}from wire import wire as join\njoin(app, sub)\n`, 'wire.py': 'def wire(root, child):\n    root.mount("/v1", child)\n' }],
  ['from a list of another module', 'row', { 'main.py': `${SUB}from subs import SUBS\nSUBS.append(sub)\nfor s in SUBS:\n    app.mount("/v1", s)\n`, 'subs.py': 'SUBS = []\n' }],
  ['from a module that is one or another', 'row', { 'main.py': 'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/ok")\ndef ok(): ...\nif PROD:\n    import one as kit\nelse:\n    import two as kit\nfor p, s in kit.SUBS:\n    app.mount(p, s)\n', 'one.py': 'from fastapi import FastAPI\nsub = FastAPI()\n@sub.get("/x")\ndef x(): ...\nSUBS = [("/v1", sub)]\n', 'two.py': 'SUBS = []\n' }],
  ['from a module in a loop', 'read', { 'main.py': 'from fastapi import FastAPI\nimport shop.items\napp = FastAPI()\n@app.get("/ok")\ndef ok(): ...\nfor m in [shop.items]:\n    app.mount("/v1", m.sub)\n', 'shop/items.py': `from fastapi import FastAPI\nsub = FastAPI()\n@sub.get("/x")\ndef x(): ...\n` }],
];

describe('an application served under an address of its own', () => {
  it.each(MOVED)('is read there, or has rows for its routes, and is never at the root: %s', (_form, outcome, source) => {
    const graph = graphOf(source);
    expect(drawnIn(graph)).toEqual(outcome === 'read' ? ['GET /ok', 'GET /v1/x'] : ['GET /ok']);
    const names = ({ symbol, meta }: (typeof graph.unresolved)[number]): boolean => symbol === 'sub.get("/x")' || (Array.isArray(meta?.['routes']) && meta['routes'].some((each) => String(each).startsWith('GET /x ')));
    expect(graph.unresolved.filter(names)).toHaveLength(outcome === 'read' ? 0 : 1);
  });

  it('has rows where the way to it is longer than can be followed', () => {
    const chain = Array.from({ length: 6000 }, (_, i) => `def f${i}(): return f${i + 1}()\n`).join('');
    const graph = graphOf(`${SUB}${chain}def f6000(): return sub\napp.mount("/v1", f0())\n`);
    expect(drawnIn(graph)).toEqual(['GET /ok']);
  }, 30_000);

  it('is named by the row of a mount that does not', () => {
    const graph = graphOf(`${SUB}SUBS = []\nSUBS.append(sub)\nfor s in SUBS:\n    app.mount("/v1", s)\n`);
    const said = (symbol: string): string | undefined => graph.unresolved.find((row) => row.symbol === symbol)?.message;
    expect(said('app.mount(…)')).toContain('what is mounted may be sub (main.py:3)');
    expect(said('sub.get("/x")')).toContain('sub may be what app.mount(…) at main.py:11 mounts');
  });

  const both = 'GET /ok, GET /x';
  check(
    (
      [
        ['a server', 'import uvicorn\nuvicorn.run(sub)\n'],
        ['a middleware', 'from fastapi.middleware.cors import CORSMiddleware\nsub.add_middleware(CORSMiddleware)\n'],
        ['an instrument', 'from kit import Instrumentator\nInstrumentator().instrument(sub).expose(sub)\n'],
        ['a function that mounts nothing', 'def configure(one):\n    one.state.ready = True\nconfigure(sub)\n'],
        ['a function that mounts files', 'from fastapi.staticfiles import StaticFiles\ndef configure(one, directory):\n    one.mount("/static", StaticFiles(directory=directory))\nconfigure(sub, WHERE)\n'],
        ['a function that mounts something of another package', 'from kit import admin\ndef configure(one):\n    one.mount("/admin", admin)\nconfigure(sub)\n'],
        ['a function that gives it back', 'def configure(one):\n    one.state.ready = True\n    return one\nsub = configure(sub)\n'],
        ['a list nobody mounts from', 'ALL = [app, sub]\nfor one in ALL:\n    one.state.ready = True\n'],
        ['a handler', 'from mangum import Mangum\nhandler = Mangum(sub)\n'],
        ['a volume', 'def attach(volume, target):\n    volume.mount(target)\nattach(disk, sub)\n'],
      ] as const
    ).map(([form, rest]): Form => [`and one handed to ${form} is where it was`, `${SUB}${rest}`, 'read', both]),
  );

  check([
    ['one of two, both handed over by nobody here', `${SUB}def wire(root, child):\n    root.mount("/v1", child)\n`, 'row', 'GET /ok, GET /v1/x'],
    ['one application and a mount nobody can follow', `${APP}${X}def wire(root, child):\n    root.mount("/v1", child)\n`, 'read and row', 'GET /x'],
    ['one application mounted on something of another package', `from kit import root\n${APP}${X}for s in [app]:\n    root.mount("/v1", s)\n`, 'row', 'GET /v1/x'],
  ]);
});

describe('an application whose name is given what a call made of it', () => {
  it('names the wrapper', () => {
    const graph = graphOf(`${APP}${X}from fastapi_versioning import VersionedFastAPI\napp = VersionedFastAPI(app)\n`);
    expect(drawnIn(graph)).toEqual([]);
    expect(graph.unresolved.map(({ message }) => message)).toEqual([expect.stringContaining('app is wrapped by VersionedFastAPI(…) at main.py:6')]);
    expect(graph.unresolved[0]?.hint).toContain('served = VersionedFastAPI(…)');
    expect(graph.unresolved[0]?.hint).not.toContain('router');
  });

  check([
    ['by a keyword', `${APP}${X}app = Versioned(app=app)\n`, 'row', 'GET /v1/x'],
    ['in one branch', `${APP}${X}if PROD:\n    app = Versioned(app)\n`, 'row', 'GET /x, GET /v1/x'],
    ['inside a middleware', `${APP}${X}from starlette.middleware.cors import CORSMiddleware\napp = CORSMiddleware(Versioned(app))\n`, 'row', 'GET /v1/x'],
    ['after a middleware', `${APP}${X}from starlette.middleware.cors import CORSMiddleware\napp = CORSMiddleware(app)\napp = Versioned(app)\n`, 'row', 'GET /v1/x'],
    ['with another beside it', `${APP}${X}app, docs = versioned(app)\n`, 'row', 'GET /v1/x'],
    ['in a loop', `${APP}${X}for wrap in WRAPS:\n    app = wrap(app)\n`, 'row', 'GET /v1/x'],
    ['in a list', `${APP}${X}app = combine([app, other])\n`, 'row', 'GET /v1/x'],
    ['by a condition', `${APP}${X}app = Versioned(app) if PROD else app\n`, 'row', 'GET /x, GET /v1/x'],
    ['by its text', `${APP}${X}app = str(app)\n`, 'read', 'GET /x'],
    ['in another module', { 'main.py': `${APP}${X}`, 'wsgi.py': 'from main import app\nfrom kit import Versioned\napp = Versioned(app)\n' }, 'row', 'GET /v1/x'],
    ['by a middleware', `${APP}${X}from fastapi.middleware.cors import CORSMiddleware\napp = CORSMiddleware(app, allow_origins=["*"])\n`, 'read', 'GET /x'],
    ['by a middleware of another package', `${APP}${X}from kit import CORSMiddleware\napp = CORSMiddleware(app)\n`, 'row', 'GET /x'],
    ['by a function that gives it back, and used after', { 'main.py': `${APP}from setup import configure\napp = configure(app)\n${X}`, 'setup.py': 'def configure(app):\n    app.state.ready = True\n    return app\n' }, 'read', 'GET /x'],
    ['by a function that gives another', `${APP}${X}def configure(app):\n    return Versioned(app)\napp = configure(app)\n`, 'row', 'GET /v1/x'],
  ]);
});

/** An application that mounts one of another module, and what each of them answers. */
const MAIN = (from: string): string =>
  `from fastapi import FastAPI\nfrom ${from} import admin_app\napp = FastAPI()\n@app.get("/ok")\ndef ok(): ...\napp.mount("/admin", admin_app)\n`;
const ADMIN = 'from fastapi import FastAPI\nadmin_app = FastAPI()\n@admin_app.get("/x")\ndef x(): ...\n';
const rowsOf = (graph: RepoGraph): string[] => graph.unresolved.map(({ file, symbol }) => `${file} ${symbol}`).sort();

describe('an import that more than one file fits', () => {
  const INIT = (...directories: string[]): Files => Object.fromEntries(directories.map((each) => [`${each}/__init__.py`, '']));
  const tree = (name: string, from: string): Files => ({ [`${name}/app/main.py`]: MAIN(from), [`${name}/app/admin.py`]: ADMIN });

  it.each([
    ['absolute imports', { ...tree('orders', 'app.admin'), ...tree('billing', 'app.admin'), ...INIT('orders/app', 'billing/app') }],
    ['relative imports', { ...tree('orders', '.admin'), ...tree('billing', '.admin'), ...INIT('orders/app', 'billing/app') }],
    ['no __init__.py', { ...tree('orders', 'app.admin'), ...tree('billing', 'app.admin') }],
    ['roots that are packages too', { ...tree('orders', 'app.admin'), ...tree('billing', 'app.admin'), ...INIT('orders', 'orders/app', 'billing', 'billing/app') }],
  ] as [string, Files][])('is that of its own tree: two trees with %s', (_form, files) => {
    const graph = graphOf(files);
    // Both answer the same two: one of each is drawn, and the other is the row about two at one address.
    expect(drawnIn(graph)).toEqual(['GET /admin/x', 'GET /ok']);
    expect(graph.unresolved.map(({ reason, symbol }) => `${reason} ${symbol}`).sort()).toEqual(['duplicate-node-id GET /admin/x', 'duplicate-node-id GET /ok']);
  });

  it('leaves the other tree alone', () => {
    const graph = graphOf({ ...tree('orders', 'app.admin'), 'billing/app/admin.py': ADMIN.replace('"/x"', '"/y"') });
    expect(drawnIn(graph)).toEqual(['GET /admin/x', 'GET /ok', 'GET /y']);
  });

  it.each([
    ['src/', { 'src/shop/main.py': MAIN('shop.admin'), 'src/shop/admin.py': ADMIN, 'src/shop/__init__.py': '' }],
    ['src/ and a script beside it', { 'run.py': MAIN('shop.admin'), 'src/shop/admin.py': ADMIN, 'src/shop/__init__.py': '' }],
    ['a namespace package', { 'main.py': MAIN('shop.admin'), 'shop/admin.py': ADMIN }],
    ['a namespace package imported from', { 'main.py': 'from fastapi import FastAPI\nfrom shop import admin\napp = FastAPI()\n@app.get("/ok")\ndef ok(): ...\napp.mount("/admin", admin.admin_app)\n', 'shop/admin.py': ADMIN }],
    ['a package that gives a name its module has', { 'main.py': MAIN('shop'), 'shop/__init__.py': 'from .admin_app import admin_app\n', 'shop/admin_app.py': ADMIN }],
  ] as [string, Files][])('is found in %s', (_form, files) => {
    const graph = graphOf(files);
    expect(drawnIn(graph)).toEqual(['GET /admin/x', 'GET /ok']);
    expect(graph.unresolved).toEqual([]);
  });

  it('is either where nothing says which, and has rows for both', () => {
    const graph = graphOf({ 'run/main.py': MAIN('app.admin'), 'orders/app/admin.py': ADMIN, 'billing/app/admin.py': ADMIN.replace('"/x"', '"/y"') });
    expect(drawnIn(graph)).toEqual(['GET /ok']);
    expect(rowsOf(graph)).toEqual(['billing/app/admin.py admin_app.get("/y")', 'orders/app/admin.py admin_app.get("/x")', 'run/main.py app.mount(…)']);
    const mount = graph.unresolved.find(({ file }) => file === 'run/main.py')?.message;
    expect(mount).toContain('admin_app (orders/app/admin.py:2)');
    expect(mount).toContain('admin_app (billing/app/admin.py:2)');
  });

  it('prefers the program root to the package the file is in', () => {
    const graph = graphOf({ 'main.py': '', 'admin.py': ADMIN, 'app/__init__.py': '', 'app/admin.py': ADMIN.replace('"/x"', '"/y"'), 'app/main.py': MAIN('admin') });
    expect(drawnIn(graph)).toEqual(['GET /admin/x', 'GET /ok', 'GET /y']);
  });

  const TWO = (one: string, other = one): Files => ({ 'orders/app/it.py': one, 'billing/app/it.py': other });
  check([
    ['of an application a route is on', { 'run/main.py': `from app.it import app\n${X}`, ...TWO(APP) }, 'row', 'GET /x'],
    ['of a path', { 'run/main.py': `${APP}from app.it import P\n@app.get(P)\ndef x(): ...\n`, ...TWO('P = "/x"\n', 'P = "/y"\n') }, 'row', 'GET /x or GET /y'],
    ['of the methods', { 'run/main.py': `${APP}from app.it import M\n@app.api_route("/x", methods=M)\ndef x(): ...\n`, ...TWO('M = ["GET"]\n') }, 'row', 'GET /x'],
    ['of a decorator', { 'run/main.py': 'from app.it import reg\n@reg\ndef x(): ...\n', ...TWO(`${APP}reg = app.get("/x")\n`, 'reg = print\n') }, 'row', 'GET /x or none'],
    ['of a cache, both of them', { 'run/main.py': 'from app.it import cache\n@cache.get("/x")\ndef x(): ...\n', ...TWO('cache = {}\n') }, 'nothing', '-'],
    ['of a cache, or an application', { 'run/main.py': 'from app.it import cache\n@cache.get("/x")\ndef x(): ...\n', ...TWO('cache = {}\n', 'from fastapi import FastAPI\ncache = FastAPI()\n') }, 'row', 'GET /x or none'],
    ['of a star that one of them binds', { 'run/main.py': `${APP}from app.it import *\n${X}`, ...TWO('limit = 1\n', 'app = {}\n') }, 'row', 'GET /x or none'],
    ['of a function only one of them gives back', { 'run/main.py': `${APP}${X}from app.it import setup\napp = setup(app)\n`, ...TWO('def setup(a): return a\n', 'def setup(a): return Wrapper(a)\n') }, 'row', 'GET /x, or elsewhere'],
  ]);
});

describe('names, mounts of other things, and what is broken', () => {
  check([
    ['a verb of a package not read', 'from kit import get\n@get("/x")\ndef x(): ...\n', 'row', 'GET /x'],
    ['a verb by another name', 'from kit import post as send\n@send("/x")\ndef x(): ...\n', 'row', 'POST /x'],
    ['a verb a star may bring', 'from kit import *\n@get("/x")\ndef x(): ...\n', 'row', 'GET /x'],
    ['a verb with no address', 'from kit import get\n@get("orders")\ndef x(): ...\n', 'nothing', '-'],
    ['a verb of a client', 'from requests import get\n@get("/x")\ndef x(): ...\n', 'nothing', '-'],
    ['another name with an address', 'from kit import cached\n@cached("/x")\ndef x(): ...\n', 'nothing', '-'],
    ['a function of this service called get', 'def get(key): ...\n@get("/x")\ndef x(): ...\n', 'nothing', '-'],
    ['a class whose get calls app.get', `${APP}class Api:\n    def get(self, path):\n        return app.get(path)\napi = Api()\n@api.get("/x")\ndef x(): ...\n`, 'read', 'GET /x'],
    ['a class whose get calls one that does', `${APP}class Api:\n    def get(self, path):\n        return self._add("GET", path)\n    def _add(self, verb, path):\n        return app.api_route(path, methods=[verb])\napi = Api()\n@api.get("/x")\ndef x(): ...\n`, 'read', 'GET /x'],
    ['a volume with one thing', 'volume.mount(target)\n', 'nothing', '-'],
    ['a volume with nothing', 'def f(disk): disk.mount()\n', 'nothing', '-'],
    ['a volume with other keywords', 'volume.mount(source, target, read_only=True)\n', 'nothing', '-'],
    ['a volume by a name', 'container.volumes.mount("data", target)\n', 'nothing', '-'],
    ['a volume by a number', 'drive.mount(3, target)\n', 'nothing', '-'],
    ['a volume by a text made of one', 'drive.mount(f"disk-{n}", target)\n', 'nothing', '-'],
    ['a mount that may be one', 'from main import app\napp.mount(f"/{n}", sub)\n', 'row', 'another application'],
  ]);

  it('says a route may be missing where what is broken holds a decorator', () => {
    const said = (source: string): string => graphOf(source).unresolved.find(({ reason }) => reason === 'file-not-parsed')?.message ?? '';
    expect(said(`${APP}apps = [app]\n@apps[0].get("/x")\ndef x(): ...\n`)).toContain('at line 4: a route may be missing there');
    expect(said(`${APP}x = = 1\n@app.get("/x"\ndef x(): ...\n`)).toContain('at line 4: a route may be missing there');
    expect(said(`${APP}x = = 1\n`)).not.toContain('a route may be missing');
  });

  it('draws a parameter, and not the text beside it that only looks like one', () => {
    const one = graphOf(`${APP}@app.get("/items/:id")\ndef text(): ...\n@app.get("/items/{id}")\ndef item(): ...\n`);
    expect(one.edges.map(({ from, to }) => [from, to])).toEqual([['entry:shop:http:GET:/items/:param', 'shop#main.py:item']]);
    expect(one.unresolved.map(({ line, reason }) => [line, reason])).toEqual([[3, 'route-path-dynamic']]);
    const both = graphOf(`${APP}@app.get("/items/:id")\n@app.get("/items/{id}")\ndef item(): ...\n`);
    expect(drawnIn(both)).toEqual(['GET /items/:param']);
    expect(both.unresolved.map(({ line, reason }) => [line, reason])).toEqual([[3, 'route-path-dynamic']]);
  });
});

describe('C: only a name in braces is a parameter', () => {
  const at = (path: string): string => `${APP}@app.get(${JSON.stringify(path)})\ndef x(): ...\n`;
  check([
    ['/x/{id}', at('/x/{id}'), 'read', 'GET /x/:param'],
    ['/x/{id:int}', at('/x/{id:int}'), 'read', 'GET /x/:param'],
    ['/x/{rest:path}', at('/x/{rest:path}'), 'read', 'GET /x/*'],
    ['/x/{name}:predict', at('/x/{name}:predict'), 'read', 'GET /x/:param:predict'],
    ['/x/{id}.json', at('/x/{id}.json'), 'read', 'GET /x/:param.json'],
    ['/x/a:b', at('/x/a:b'), 'read', 'GET /x/a:b'],
    // Served as the text it is, which an address would take for a parameter.
    ['/items/:id', at('/items/:id'), 'row', 'GET, that text'],
    ['/i2/<id>', at('/i2/<id>'), 'row', 'GET, that text'],
    ['/i/{item-id}', at('/i/{item-id}'), 'row', 'GET, that text'],
    ['/g/{p+}', at('/g/{p+}'), 'row', 'GET, that text'],
    ['/i3/{id }', at('/i3/{id }'), 'row', 'GET, that text'],
    ['/i4/{}', at('/i4/{}'), 'row', 'GET, that text'],
    ['/i5/{0}', at('/i5/{0}'), 'row', 'GET, that text'],
    ['/i6/{größe}', at('/i6/{größe}'), 'row', 'GET, that text'],
    ['/star/*', at('/star/*'), 'row', 'GET, that text'],
    ['/p/:param', at('/p/:param'), 'row', 'GET, that text'],
    ['/x/{rest:path}.json', at('/x/{rest:path}.json'), 'row', 'GET, slashes and all'],
    ['/a//b', at('/a//b'), 'row', 'GET, that text'],
  ]);
});

describe('D: a route by a bound method, and by the list of routes', () => {
  check([
    ['a method kept in a name', `${APP}get = app.get\n@get("/x")\ndef x(): ...\n`, 'read', 'GET /x'],
    ['a decorator kept in a name', `${APP}reg = app.get("/x")\n@reg\ndef x(): ...\n`, 'read', 'GET /x'],
    ['a method of a name bound again', `${APP}get = app.get\napp = {}\n@get("/x")\ndef x(): ...\n`, 'read', 'GET /x'],
    ['a method kept in one branch', `${APP}if DEBUG:\n    get = app.get\n@get("/x")\ndef x(): ...\n`, 'row', 'GET /x'],
    ['a method of a router', 'from fastapi import APIRouter\nget = APIRouter().get\n@get("/x")\ndef x(): ...\n', 'row', 'GET /x'],
    ['a method of something not read', 'from main import app\nget = app.get\n@get("/x")\ndef x(): ...\n', 'row', 'GET /x'],
    ['a method kept in another module', { 'main.py': `${APP}get = app.get\n`, 'items.py': 'from main import get\n@get("/x")\ndef x(): ...\n' }, 'read', 'GET /x'],
    ['a decorator called later', `${APP}reg = app.get("/x")\nreg(handler)\n`, 'row', 'GET /x'],
    ['a method handed on', `${APP}register(app.get)\n`, 'row', 'GET /x'],
    ['a method handed to partial', `${APP}from functools import partial\nadd = partial(app.get, "/x")\n@add()\ndef x(): ...\n`, 'row', 'GET /x'],
    ['include_router kept in a name', `${APP}include = app.include_router\ninclude(items)\n`, 'row', 'the routes of the router'],
    ['app.router.routes.append', `${APP}app.router.routes.append(Route("/x", x))\n`, 'row', 'GET /x'],
    ['app.routes.extend', `${APP}app.routes.extend(more)\n`, 'row', 'GET /x'],
    ['app.routes.insert, by a name', `${APP}routes = app.routes\nroutes.insert(0, one)\n`, 'row', 'GET /x'],
    ['app.router.routes += ', `${APP}app.router.routes += more\n`, 'row', 'GET /x'],
    ['app.router.routes = ', `${APP}app.router.routes = more\n`, 'row', 'GET /x'],
    ['the routes of an application of another module', 'from main import app\napp.router.routes.append(one)\n', 'row', 'GET /x'],
    ['the same by a name', 'from main import app\nroutes = app.routes\nroutes.append(one)\n', 'row', 'GET /x'],
    ['the same with += ', 'from main import app\napp.routes += more\n', 'row', 'GET /x'],
    ['a decorator kept in one branch', `${APP}reg = traced\nif DEBUG:\n    reg = app.get("/x")\n@reg\ndef x(): ...\n`, 'row', 'GET /x'],
    ['the list of a class of this service', 'class Bus:\n    def add(self, one):\n        self.routes = []\n        self.routes.append(one)\n', 'nothing', '-'],
    ['app.host', `${APP}app.host("api.shop", sub)\n`, 'row', 'another application'],
    ['app.router.get', `${APP}@app.router.get("/x")\ndef x(): ...\n`, 'read', 'GET /x'],
  ]);
});

describe('E: methods, converters, and files', () => {
  const methods = (before: string, given = 'M'): string => `${APP}${before}\n@app.api_route("/x", methods=${given})\ndef x(): ...\n`;
  const encoded = (name: string): Uint8Array => Buffer.from(`# coding: ${name}\n${APP}@app.get("/caf\u00e9")\ndef x(): ...\n`, 'latin1');
  check([
    ['a list', methods('M = ["GET"]'), 'read', 'GET /x'],
    ['a list appended to', methods('M = ["GET"]\nM.append("PUT")'), 'row', 'GET /x, PUT /x'],
    ['a list extended', methods('M = ["GET"]\nM.extend(more)'), 'row', 'GET /x, …'],
    ['a list added to', methods('M = ["GET"]\nM += ["PUT"]'), 'row', 'GET /x, PUT /x'],
    ['a list with an item changed', methods('M = ["GET"]\nM[0] = "PUT"'), 'row', 'PUT /x'],
    ['a list changed by another name', methods('M = ["GET"]\nN = M\nN.append("PUT")'), 'row', 'GET /x, PUT /x'],
    ['a list handed to a function', methods('M = ["GET"]\nfill(M)'), 'row', 'GET /x, …'],
    ['a tuple handed to a function', methods('M = ("GET",)\nshow(M)'), 'read', 'GET /x'],
    ['a list in one branch', methods('if DEBUG:\n    M = ["GET"]'), 'row', 'GET /x'],
    ['a form feed on a line of its own', `${APP}\f\n${X}`, 'read', 'GET /x'],
    ['a form feed in front of a decorator', `${APP}\f${X}`, 'read', 'GET /x'],
    ['a form feed between two words', `${APP}@app.get("/x")\ndef\fx(): ...\n`, 'read', 'GET /x'],
    ['a form feed inside a text', `${APP}T = """a\n\f\nb"""\n${X}`, 'read', 'GET /x'],
    ...['latin-1', 'latin_1', 'Latin1', 'L1', 'iso-8859-1', 'iso8859_1', 'ISO_8859_1', 'cp1252', 'windows-1252', 'iso8859-15', 'latin9', 'cp819'].map(
      (name): Form => [`text in ${name}`, { 'main.py': encoded(name) }, 'read', 'GET /caf\u00e9'],
    ),
    ...['utf8', 'UTF-8', 'u8', 'utf_8_sig', 'us-ascii', 'ascii', '646'].map(
      (name): Form => [`text in ${name}`, `# coding: ${name}\n${APP}${X}`, 'read', 'GET /x'],
    ),
  ]);

  const messageOf = (source: string | Files): string => graphOf(source).unresolved.map(({ message, hint }) => `${message} ${hint}`).join('\n');

  it('says the second never runs only where the first takes all it would', () => {
    const two = (first: string): string => `${APP}@app.get("/x/${first}")\ndef a(): ...\n@app.get("/x/{y}")\ndef b(): ...\n`;
    expect(messageOf(two('{x}'))).toContain('never runs');
    expect(messageOf(two('{x:str}'))).toContain('never runs');
    expect(messageOf(two('{x:int}'))).not.toContain('never runs');
    expect(messageOf(two('{x:int}'))).toContain('leaves the rest');
  });

  it.each([
    ['ASCII that is not', encoded('ascii'), 'holds bytes that are not'],
    ['UTF-8 that is not', encoded('utf-8'), 'its bytes are not utf-8'],
    ['an encoding nobody knows', encoded('rot13'), 'does not know, rot13'],
  ])('gives the cause of a file it cannot read: %s', (_name, bytes, cause) => {
    expect(messageOf({ 'main.py': bytes })).toContain(cause);
  });

  it.each([
    ['brackets', `D = ${'['.repeat(5000)}${']'.repeat(5000)}`],
    ['a sum', `D = ${Array(3000).fill('"a"').join(' + ')}`],
    ['a chain of calls', `D = a${'.b()'.repeat(3000)}`],
  ])('says it is too deep, not wrong: %s', (_name, deep) => {
    const graph = graphOf(`${APP}${deep}\n${X}`);
    expect(drawnIn(graph)).toEqual(['GET /x']);
    expect(graph.unresolved.map(({ message }) => message)).toEqual([expect.stringContaining('nested deeper, or chained longer')]);
    expect(graph.unresolved[0]?.hint).not.toContain('Fix the syntax');
  });

  it('says what is wrong is wrong beside something deep', () => {
    expect(messageOf(`${APP}x = = 1\n${X}`)).toContain('Fix the syntax');
  });
});
