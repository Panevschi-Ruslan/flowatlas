import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const service = (files: Record<string, string | Uint8Array>): string => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
};

const read = (files: Record<string, string | Uint8Array>): RepoGraph =>
  extractPythonRepo({ rootDir: service(files), service: 'catalog', generatedAt: '2026-01-01T00:00:00.000Z' }).graph;

const APP = 'from fastapi import FastAPI\napp = FastAPI()\n';

/** One module, `main.py`. */
const module = (source: string): RepoGraph => read({ 'main.py': source });

const entries = (graph: RepoGraph): string[] =>
  graph.nodes.filter((node) => node.type === 'entry').map((node) => node.label);

const rows = (graph: RepoGraph): Array<[number, string]> => graph.unresolved.map((row) => [row.line, row.reason]);

describe('a route on an application of the same module', () => {
  it('is an entry, a handler and the edge between them', () => {
    const graph = module(`${APP}\n@app.get("/items/{item_id}")\nasync def read_item(item_id: int): ...\n`);
    expect(graph.unresolved).toEqual([]);
    expect(graph.nodes).toEqual([
      { id: 'catalog#main.py:read_item', type: 'function', label: 'read_item', repo: 'catalog', file: 'main.py', line: 5 },
      {
        id: 'entry:catalog:http:GET:/items/:param',
        type: 'entry',
        label: 'GET /items/:param',
        repo: 'catalog',
        file: 'main.py',
        line: 4,
        kind: 'http',
        meta: {
          method: 'GET',
          path: '/items/:param',
          rawPath: '/items/{item_id}',
          adapter: 'fastapi-routes',
          registration: 'app.get',
          middlewareRead: true,
        },
      },
      {
        id: 'repo:catalog',
        type: 'repo',
        label: 'catalog',
        repo: 'catalog',
        meta: {
          stats: { files: 1, filesRead: 1, filesUnreadable: 0, skippedExternalCalls: {} },
          adapters: { entry: ['fastapi-routes'] },
        },
      },
    ]);
    expect(graph.edges).toEqual([
      {
        from: 'entry:catalog:http:GET:/items/:param',
        to: 'catalog#main.py:read_item',
        type: 'handles',
        confidence: 'static',
        file: 'main.py',
        line: 5,
        meta: { params: '{item_id:number}' },
      },
    ]);
  });

  it.each([
    ['from fastapi import FastAPI\napp = FastAPI(title="x", root_path="/proxy")', 'app'],
    ['from fastapi import FastAPI as Web\nservice = Web()', 'service'],
    ['import fastapi\napp = fastapi.FastAPI()', 'app'],
    ['import fastapi as f\napp = f.FastAPI()', 'app'],
    ['from fastapi.applications import FastAPI\napp: FastAPI = FastAPI()', 'app'],
    ['from fastapi import FastAPI\nweb = app = FastAPI()', 'web'],
    ['from fastapi import FastAPI\napi = FastAPI()\napp = api', 'app'],
  ])('is found through the import: %s', (head, name) => {
    const graph = module(`${head}\n\n@${name}.get("/a")\ndef a(): ...\n`);
    expect(entries(graph)).toEqual(['GET /a']);
    expect(rows(graph)).toEqual([]);
  });

  it('is one entry a method', () => {
    const verbs = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
    const source = verbs.map((verb) => `@app.${verb}("/${verb}")\ndef ${verb}_it(): ...\n`).join('');
    expect(entries(module(APP + source)).sort()).toEqual(verbs.map((verb) => `${verb.toUpperCase()} /${verb}`).sort());
    const many = 'METHODS = ("PUT", "PATCH")\n@app.api_route("/a", methods=["GET", "post"])\ndef a(): ...\n@app.api_route("/b", methods=METHODS)\ndef b(): ...\n@app.api_route("/c")\ndef c(): ...\n';
    expect(entries(module(APP + many)).sort()).toEqual(['GET /a', 'GET /c', 'PATCH /b', 'POST /a', 'PUT /b']);
  });

  it('is every one of several on a function', () => {
    const graph = module(`${APP}@app.get("/a")\n@app.get("/a/")\n@app.head("/a")\n@cached\ndef a(): ...\n`);
    expect(entries(graph)).toEqual(['GET /a', 'HEAD /a']);
    expect(rows(graph)).toEqual([]);
  });

  it('under a condition says so', () => {
    const graph = module(`${APP}if DEBUG:\n    @app.get("/a")\n    def a(): ...\n`);
    expect(graph.nodes.find((node) => node.type === 'entry')?.meta).toMatchObject({ conditional: true });
  });

  it('keeps two functions of one name apart', () => {
    const graph = module(`${APP}@app.get("/a")\ndef it(): ...\n@app.get("/b")\ndef it(): ...\n`);
    expect(graph.edges.map((edge) => [edge.from, edge.to])).toEqual([
      ['entry:catalog:http:GET:/a', 'catalog#main.py:it'],
      ['entry:catalog:http:GET:/b', 'catalog#main.py:it@2'],
    ]);
  });

  it('keeps the note a comment above it carries', () => {
    const graph = module(`${APP}# WHY: the till asks for one\n# at a time\n@app.get("/a")\ndef a(): ...\n`);
    expect(graph.nodes.find((node) => node.type === 'function')?.meta).toEqual({ notes: ['WHY: the till asks for one at a time'] });
  });
});

describe('the path', () => {
  const pathOf = (path: string, before = ''): unknown => {
    const graph = module(`${APP}${before}\n@app.get(${path})\ndef a(): ...\n`);
    return graph.nodes.find((node) => node.type === 'entry')?.meta?.['path'] ?? graph.unresolved.map((row) => row.reason);
  };

  it.each([
    ['"/"', '/'],
    ['"/items/"', '/items'],
    ['"/items/{item_id}"', '/items/:param'],
    ['"/items/{item_id:int}/lines"', '/items/:param/lines'],
    ['"/files/{name:path}"', '/files/*'],
    ['"/files/{name}.json"', '/files/:param.json'],
    ['"/span/{a}-{b}"', '/span/:param-:param'],
    ['path="/a"', '/a'],
    ['"/a" "/b"', '/a/b'],
    ['r"/a"', '/a'],
  ])('%s is %s', (path, address) => {
    expect(pathOf(path)).toBe(address);
  });

  it('may be a name given one string once, or made of such', () => {
    expect(pathOf('ITEMS', 'ITEMS = "/items"')).toBe('/items');
    expect(pathOf('ITEMS', 'ITEMS = "/items"\nITEMS = "/things"')).toBe('/things');
    expect(pathOf('BASE + "/items"', 'BASE = "/v1"')).toBe('/v1/items');
    expect(pathOf('f"{BASE}/items/{{item_id}}"', 'BASE = "/v1"')).toBe('/v1/items/:param');
  });

  it.each([
    ['a name a function gives again', 'ITEMS', 'ITEMS = "/items"\ndef f():\n    global ITEMS\n    ITEMS = "/b"'],
    ['a name added to', 'ITEMS', 'ITEMS = "/items"\nITEMS += "/b"'],
    ['a name of another module', 'ITEMS', 'from .paths import ITEMS'],
    ['a name given itself', 'ITEMS', 'ITEMS = ITEMS'],
    ['a call', 'path_of("items")', ''],
    ['an f-string with a value', 'f"/items/{kind()}"', ''],
    ['bytes', 'b"/items"', ''],
    ['nothing', '', ''],
    ['one with no slash in front', '"items"', ''],
    ['one that takes slashes in the middle of a segment', '"/a/{rest:path}.json"', ''],
  ])('that is %s is a row', (_name, path, before) => {
    expect(pathOf(path, before)).toEqual(['route-path-dynamic']);
  });
});

describe('methods that are not read', () => {
  it.each([
    ['methods=allowed()', []],
    ['methods=["GET", verb]', ['GET /a']],
    ['methods=["GET", "TRACE"]', ['GET /a']],
    ['methods=[]', []],
    ['**options', []],
  ])('are a row: %s', (methods, drawn) => {
    const graph = module(`${APP}@app.api_route("/a", ${methods})\ndef a(): ...\n`);
    expect(entries(graph)).toEqual(drawn);
    expect(rows(graph)).toEqual([[3, 'route-verb-unread']]);
  });
});

describe('a route that is not followed is a row', () => {
  it.each([
    ['on an application of another module', 'from .main import app\n@app.get("/a")\ndef a(): ...\n', 2],
    ['on an application a function made', `import fastapi\napp = make()\n@app.get("/a")\ndef a(): ...\n`, 3],
    ['inside a function', `${APP}def add():\n    @app.get("/a")\n    def a(): ...\n`, 4],
    ['on a parameter', 'from fastapi import FastAPI\ndef add(app: FastAPI):\n    @app.get("/a")\n    def a(): ...\n', 3],
    ['on a field', 'import fastapi\nclass A:\n    @self.app.get("/a")\n    def a(self): ...\n', 3],
    ['of a verb with no entry', `${APP}@app.trace("/a")\ndef a(): ...\n`, 3],
    ['added by a mount', `${APP}app.mount("/static", served_by("static"))\n`, 3],
    ['added by a decorator that is called', `${APP}app.get("/a")(a)\n`, 3],
    ['handed over as a list', 'from fastapi import FastAPI\napp = FastAPI(routes=[Route("/a", a)])\n', 2],
    ['on a name given two things', `${APP}if x:\n    app = Flask()\n@app.get("/a")\ndef a(): ...\n`, 5],
  ])('%s', (_name, source, line) => {
    const graph = module(source);
    expect(entries(graph)).toEqual([]);
    expect(rows(graph)).toEqual([[line, 'route-path-dynamic']]);
  });
});

describe('what is no route is not one, and no row', () => {
  it.each([
    ['a local class of the same name', 'class FastAPI:\n    def get(self, key): ...\napp = FastAPI()\n@app.get("/a")\ndef a(): ...\n'],
    ['the class of another package', 'from flask import Flask\napp = Flask(__name__)\n@app.get("/a")\ndef a(): ...\n'],
    ['a value of another package', 'from flask import app\n@app.get("/a")\ndef a(): ...\n'],
    ['a cache', 'from cachetools import Cache\nimport fastapi\ncache = Cache()\n@cache.get("/a")\ndef a(): ...\n'],
    ['another decorator of the application', `${APP}@app.on_event("startup")\ndef a(): ...\n@app.middleware("http")\nasync def b(request, call_next): ...\n@app.exception_handler(404)\ndef c(request, error): ...\n`],
    ['a request made by a client', 'import httpx\nclient = httpx.Client(base_url="https://shop.example")\ndef a():\n    client.get("/a")\n'],
    ['text that says one', `${APP}DOC = """\n@app.get("/a")\ndef a(): ...\n"""\n# @app.get("/b")\n`],
  ])('%s', (_name, source) => {
    const graph = module(source);
    expect(entries(graph)).toEqual([]);
    expect(rows(graph)).toEqual([]);
  });

  it('is asked at the line of the decorator', () => {
    const wrapped = module(`${APP}@app.get("/a")\ndef a(): ...\napp = {}\n`);
    expect(entries(wrapped)).toEqual(['GET /a']);
    const after = module(`${APP}app = {}\n@app.get("/a")\ndef a(): ...\n`);
    expect(entries(after)).toEqual([]);
  });
});

describe('two routes at one address', () => {
  it('draw the first, and a row about the second', () => {
    const graph = module(`${APP}@app.get("/a/{x}")\ndef first(): ...\n@app.get("/a/{y}")\ndef second(): ...\n`);
    expect(graph.edges.map((edge) => edge.to)).toEqual(['catalog#main.py:first']);
    expect(rows(graph)).toEqual([[5, 'duplicate-node-id']]);
    expect(graph.unresolved[0]?.message).toContain('second');
  });
});

describe('the files', () => {
  it('loses only the statements that are broken, and says where the first is', () => {
    const graph = module(`${APP}@app.get("/a")\ndef a(): ...\nx = = 1\n@app.get("/b"\ndef b(): ...\n@app.get("/c")\ndef c():\n    y = (\n`);
    // `c` is a route whatever is wrong further down in it.
    expect(entries(graph)).toEqual(['GET /a', 'GET /c']);
    expect(rows(graph)).toEqual([[5, 'file-not-parsed']]);
    expect(graph.unresolved[0]?.message).toContain('3 statements');
    expect(graph.nodes.find((node) => node.type === 'repo')?.meta).toMatchObject({ stats: { files: 1, filesRead: 1, filesUnreadable: 0 } });
  });

  it('counts a file that is not text as unread', () => {
    const graph = read({ 'main.py': `${APP}@app.get("/a")\ndef a(): ...\n`, 'bad.py': new Uint8Array([0x78, 0x3d, 0xff, 0xfe]) });
    expect(entries(graph)).toEqual(['GET /a']);
    expect(rows(graph)).toEqual([[1, 'file-not-parsed']]);
    expect(graph.nodes.find((node) => node.type === 'repo')?.meta).toMatchObject({ stats: { files: 2, filesRead: 1, filesUnreadable: 1 } });
  });

  it('reads the encoding a file names', () => {
    const latin = Buffer.from(`# -*- coding: latin-1 -*-\n${APP}@app.get("/caf\u00e9")\ndef a(): ...\n`, 'latin1');
    expect(entries(read({ 'main.py': latin }))).toEqual(['GET /caf\u00e9']);
  });

  it('survives a file nested deeper than it can follow', () => {
    const graph = read({ 'deep.py': `x = ${'['.repeat(5000)}${']'.repeat(5000)}\n`, 'main.py': `${APP}@app.get("/a")\ndef a(): ...\n` });
    expect(entries(graph)).toEqual(['GET /a']);
    expect(rows(graph)).toEqual([[1, 'file-not-parsed']]);
  });

  it('gives an empty graph for a service with none, which the build says', () => {
    expect(read({ 'README.md': 'nothing here\n' }).nodes).toEqual([]);
  });

  it('leaves out the tests and what an environment installs, and says which directory it took for tests', () => {
    const route = `${APP}@app.get("/no")\ndef no(): ...\n`;
    const dir = service({
      'app/main.py': `${APP}@app.get("/a")\ndef a(): ...\n`,
      'app/test_main.py': route,
      'app/main_test.py': route,
      'app/conftest.py': route,
      'venv/lib/a.py': route,
      'env/a.py': route,
      '.venv/a.py': route,
      'lib/site-packages/a.py': route,
      'app/__pycache__/a.py': route,
      'tests/helpers.py': route,
      'tests/test_a.py': route,
      'app/types.pyi': route,
    });
    const { graph, files } = extractPythonRepo({ rootDir: dir, service: 'catalog' });
    expect(files).toEqual(['app/main.py']);
    expect(entries(graph)).toEqual(['GET /a']);
    expect(graph.unresolved.map((row) => [row.file, row.reason, row.sites])).toEqual([['tests/helpers.py', 'test-directory-skipped', 1]]);
  });
});
