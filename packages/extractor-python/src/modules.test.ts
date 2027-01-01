/** What a name of another module stands for: every form of import, by the route it leads to (P436). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-modules-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Record<string, string>;

let made = 0;
const graphOf = (files: Files): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return extractPythonRepo({ rootDir: dir, service: 'orders' }).graph;
};

const drawnIn = (graph: RepoGraph): string[] => graph.nodes.filter(({ type }) => type === 'entry').map(({ label }) => label).sort();

const ROUTER = 'from fastapi import APIRouter\nrouter = APIRouter()\n@router.get("/x")\ndef x(): ...\n';
const main = (imports: string, what: string): string => `from fastapi import FastAPI\n${imports}\napp = FastAPI()\napp.include_router(${what}, prefix="/a")\n`;

describe('an import', () => {
  it.each<[string, Files]>([
    ['import a.b', { 'app/orders.py': ROUTER, 'main.py': main('import app.orders', 'app.orders.router').replaceAll('app = FastAPI()\napp.', 'web = FastAPI()\nweb.') }],
    ['import a.b as c', { 'app/orders.py': ROUTER, 'main.py': main('import app.orders as c', 'c.router') }],
    ['from a import b', { 'app/orders.py': ROUTER, 'main.py': main('from app import orders', 'orders.router') }],
    ['from a.b import c as d', { 'app/orders.py': ROUTER, 'main.py': main('from app.orders import router as d', 'd') }],
    ['of one dot', { 'app/orders.py': ROUTER, 'app/main.py': main('from .orders import router', 'router') }],
    ['of the package itself', { 'app/orders.py': ROUTER, 'app/__init__.py': '', 'app/main.py': main('from . import orders', 'orders.router') }],
    ['of two dots', { 'app/routers/orders.py': ROUTER, 'app/web/main.py': main('from ..routers.orders import router', 'router') }],
    ['passed on by a package', { 'app/routers/orders.py': ROUTER, 'app/routers/__init__.py': 'from .orders import router as orders_router\n', 'app/main.py': main('from app.routers import orders_router', 'orders_router') }],
    ['passed on twice', { 'app/a/b.py': ROUTER, 'app/a/__init__.py': 'from .b import router\n', 'app/__init__.py': 'from .a import router\n', 'main.py': main('from app import router', 'router') }],
    ['a star', { 'app/orders.py': ROUTER, 'main.py': main('from app.orders import *', 'router') }],
    ['a star and __all__', { 'app/orders.py': `__all__ = ["_router"]\n${ROUTER.replaceAll('router', '_router').replace('fast_routerapi', 'fastapi')}`, 'main.py': main('from app.orders import *', '_router') }],
    ['a star passed on by a package', { 'app/a.py': ROUTER, 'app/__init__.py': 'from .a import *\n', 'main.py': main('from app import *', 'router') }],
    ['under src', { 'src/app/orders.py': ROUTER, 'src/app/main.py': main('from app.orders import router', 'router') }],
    ['one of two a failed import takes', { 'app/orders.py': ROUTER, 'main.py': main('try:\n    from app.orders import router\nexcept ImportError:\n    raise', 'router') }],
    ['in a cycle', { 'app/orders.py': `from app import main\n${ROUTER}`, 'app/main.py': main('from app.orders import router', 'router') }],
    ['a name given another name there', { 'app/orders.py': `${ROUTER}api = router\n`, 'main.py': main('from app.orders import api', 'api') }],
    ['a text of another module', { 'app/orders.py': ROUTER, 'app/paths.py': 'BASE = "/a"\n', 'main.py': main('from app import paths\nfrom app.orders import router', 'router').replace('"/a"', 'paths.BASE') }],
  ])('%s', (_form, files) => {
    const graph = graphOf(files);
    expect(drawnIn(graph)).toEqual(['GET /a/x']);
    expect(graph.unresolved).toEqual([]);
  });

  it('inside a function', () => {
    const graph = graphOf({
      'app/orders.py': ROUTER,
      'main.py': 'from fastapi import FastAPI\ndef create_app():\n    from app.orders import router\n    app = FastAPI()\n    app.include_router(router, prefix="/a")\n    return app\napp = create_app()\n',
    });
    expect(drawnIn(graph)).toEqual(['GET /a/x']);
  });

  it('of a name the module does not bind is a row, and ends', () => {
    const graph = graphOf({ 'a.py': 'from b import router\n', 'b.py': 'from a import router\n', 'main.py': main('from a import router', 'router') });
    expect(drawnIn(graph)).toEqual([]);
    expect(graph.unresolved.map(({ reason }) => reason)).toEqual(['router-include-unread']);
  });

  it('of a package is not a name another package here gives itself', () => {
    const graph = graphOf({ 'shop/__init__.py': 'fastapi = None\n', 'shop/orders.py': ROUTER, 'shop/main.py': main('from shop.orders import router', 'router') });
    expect(drawnIn(graph)).toEqual(['GET /a/x']);
  });
});
