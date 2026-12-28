/** What stands in front of a route: every way to write a dependency, and which of them is a guard (P436). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-dependencies-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Record<string, string>;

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

const short = (id: string): string => id.replace(/^orders#/, '');

/** `scope layer target`, with a `~` for one that is not certain. */
const guardsOf = ({ edges }: RepoGraph): string[] =>
  edges
    .filter(({ type }) => type === 'guarded_by')
    .sort((a, b) => Number(a.meta?.['order']) - Number(b.meta?.['order']))
    .map(({ to, confidence, meta }) => `${confidence === 'heuristic' ? '~' : ''}${String(meta?.['scope'])} ${String(meta?.['layer'])} ${short(to)}`);

const dependsOf = ({ edges }: RepoGraph): string[] =>
  edges
    .filter(({ type, meta }) => type === 'calls' && meta?.['via'] === 'Depends')
    .map(({ from, to }) => `${short(from)} -> ${short(to)}`)
    .sort();

const isWhole = ({ nodes }: RepoGraph): unknown => nodes.find(({ type }) => type === 'entry')?.meta?.['middlewareRead'];

const HEAD = 'from typing import Annotated\nfrom fastapi import APIRouter, Depends, FastAPI, HTTPException, Security, status\n';
const USER = 'def user():\n    raise HTTPException(status_code=401)\n';
const PAGE = 'def page(limit: int = 10): ...\n';
const APP = 'app = FastAPI()\n';
const at = (parameters: string, more = ''): string => `@app.get("/x"${more})\ndef x(${parameters}): ...\n`;

describe('a dependency is a guard and is called', () => {
  it.each([
    ['as a default', `${APP}${at('who=Depends(user)')}`, 'route'],
    ['in Annotated', `${APP}${at('who: Annotated[str, Depends(user)]')}`, 'route'],
    ['by an alias', `Who = Annotated[str, Depends(user)]\n${APP}${at('who: Who')}`, 'route'],
    ['in the list of the route', `${APP}${at('', ', dependencies=[Depends(user)]')}`, 'route'],
    ['in the list of the application', `app = FastAPI(dependencies=[Depends(user)])\n${at('')}`, 'global'],
    ['in the list of a router', `${APP}router = APIRouter(dependencies=[Depends(user)])\n${at('').replace('@app', '@router')}app.include_router(router)\n`, 'module'],
    ['in the list of an inclusion', `${APP}router = APIRouter()\n${at('').replace('@app', '@router')}app.include_router(router, dependencies=[Depends(user)])\n`, 'module'],
    ['in a list kept in a name', `ALL = [Depends(user)]\n${APP}${at('', ', dependencies=ALL')}`, 'route'],
  ])('%s', (_form, source, scope) => {
    const graph = graphOf(`${HEAD}${USER}${source}`);
    expect(guardsOf(graph)).toEqual([`${scope} guard main.py:user`]);
    expect(dependsOf(graph)).toEqual(['main.py:x -> main.py:user']);
    expect(isWhole(graph)).toBe(true);
    expect(graph.unresolved).toEqual([]);
  });

  it('by an alias of another module', () => {
    const graph = graphOf({ 'deps.py': `${HEAD}${USER}Who = Annotated[str, Depends(user)]\n`, 'main.py': `${HEAD}from deps import Who\n${APP}${at('who: Who')}` });
    expect(guardsOf(graph)).toEqual(['route guard deps.py:user']);
  });

  it('in the order the framework runs them', () => {
    const graph = graphOf(
      `${HEAD}${['a', 'b', 'c', 'd', 'e'].map((name) => USER.replace('user', name)).join('')}app = FastAPI(dependencies=[Depends(a)])\nrouter = APIRouter(dependencies=[Depends(c)])\n${at('who=Depends(e)', ', dependencies=[Depends(d)]').replace('@app', '@router')}app.include_router(router, dependencies=[Depends(b)])\n`,
    );
    expect(guardsOf(graph)).toEqual(['global guard main.py:a', 'module guard main.py:b', 'module guard main.py:c', 'route guard main.py:d', 'route guard main.py:e']);
  });
});

describe('which dependency can refuse', () => {
  it.each([
    ['401', 'def dep():\n    raise HTTPException(401)\n', ['route guard main.py:dep']],
    ['403 by its name', 'def dep():\n    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)\n', ['route guard main.py:dep']],
    ['an exception kept in a name', 'def dep():\n    error = HTTPException(status_code=401)\n    raise error\n', ['route guard main.py:dep']],
    ['an exception of its own', 'class Denied(HTTPException):\n    def __init__(self):\n        super().__init__(status_code=403)\ndef dep():\n    raise Denied()\n', ['route guard main.py:dep']],
    ['by what it calls', 'def refuse():\n    raise HTTPException(401)\ndef dep():\n    refuse()\n', ['route guard main.py:dep']],
    ['by what it depends on', `${USER}def dep(who=Depends(user)): ...\n`, ['route guard main.py:dep']],
    ['404', 'def dep():\n    raise HTTPException(404)\n', []],
    ['paging', 'def dep(limit: int = 10): ...\n', []],
    ['a session', 'def dep():\n    yield open_session()\n', []],
  ])('%s', (_form, dep, guards) => {
    const graph = graphOf(`${HEAD}${dep}${APP}${at('it=Depends(dep)')}`);
    expect(guardsOf(graph)).toEqual(guards);
    expect(dependsOf(graph)).toContain('main.py:x -> main.py:dep');
  });

  it('is not one named by Security that refuses nobody', () => {
    expect(guardsOf(graphOf(`${HEAD}${PAGE}${APP}${at('it=Security(page, scopes=["a"])')}`))).toEqual([]);
    expect(guardsOf(graphOf(`${HEAD}${USER}${APP}${at('it=Security(user, scopes=["a"])')}`))).toEqual(['route guard main.py:user']);
  });

  it('is a scheme of the framework, unless it is told not to', () => {
    const SCHEME = 'from fastapi.security import OAuth2PasswordBearer\nscheme = OAuth2PasswordBearer(tokenUrl="token")\n';
    const graph = graphOf(`${HEAD}${SCHEME}${APP}${at('token=Depends(scheme)')}`);
    expect(guardsOf(graph)).toEqual(['route guard main.py:scheme']);
    expect(graph.nodes.find(({ id }) => id === 'orders#main.py:scheme')).toMatchObject({ type: 'guard', line: 4 });
    expect(guardsOf(graphOf(`${HEAD}${SCHEME.replace('"token"', '"token", auto_error=False')}${APP}${at('token=Depends(scheme)')}`))).toEqual([]);
  });

  it('may be one of another package that is only listed', () => {
    const graph = graphOf(`${HEAD}from auth_kit import check\n${APP}${at('', ', dependencies=[Depends(check)]')}`);
    expect(guardsOf(graph)).toEqual(['~route guard main.py:check']);
  });

  it('may be one that is listed and calls something not read', () => {
    const graph = graphOf(`${HEAD}from auth_kit import check\ndef dep():\n    check()\n${APP}${at('', ', dependencies=[Depends(dep)]')}`);
    expect(guardsOf(graph)).toEqual(['~route guard main.py:dep']);
  });

  it('may be one that raises an exception with no status said', () => {
    const DENIED = 'class Denied(Exception): ...\ndef dep():\n    raise Denied()\n';
    expect(guardsOf(graphOf(`${HEAD}${DENIED}${APP}${at('', ', dependencies=[Depends(dep)]')}`))).toEqual(['~route guard main.py:dep']);
    const graph = graphOf(`${HEAD}${DENIED}${APP}${at('it=Depends(dep)')}`);
    expect([guardsOf(graph), isWhole(graph)]).toEqual([[], false]);
  });

  it('is not one that is listed and answers 404', () => {
    const graph = graphOf(`${HEAD}def dep():\n    raise HTTPException(404)\n${APP}${at('', ', dependencies=[Depends(dep)]')}`);
    expect([guardsOf(graph), isWhole(graph)]).toEqual([[], true]);
  });

  it('is not known where something in front was not read', () => {
    expect(isWhole(graphOf(`${HEAD}from auth_kit import check\n${APP}${at('who=Depends(check)')}`))).toBe(false);
    expect(isWhole(graphOf(`${HEAD}${APP}${at('', ', dependencies=[*MORE]')}`))).toBe(false);
    expect(isWhole(graphOf(`${HEAD}${APP}${at('')}`))).toBe(true);
  });
});

describe('a class behind Depends', () => {
  it('is its __init__, by the annotation where nothing is handed over', () => {
    const graph = graphOf(`${HEAD}class Orders:\n    def __init__(self, session=Depends(session)): ...\n    def find(self): ...\n${APP}@app.get("/x")\ndef x(orders: Orders = Depends()):\n    orders.find()\n`);
    expect(dependsOf(graph)).toEqual(['main.py:x -> main.py:Orders.__init__']);
    expect(graph.edges.some(({ from, to }) => short(from) === 'main.py:x' && short(to) === 'main.py:Orders.find')).toBe(true);
    expect(guardsOf(graph)).toEqual([]);
  });

  it('is its __call__ where an object is handed over', () => {
    const graph = graphOf(`${HEAD}class Role:\n    def __init__(self, name): ...\n    def __call__(self):\n        raise HTTPException(403)\n${APP}${at('', ', dependencies=[Depends(Role("admin"))]')}`);
    expect(guardsOf(graph)).toEqual(['route guard main.py:Role.__call__']);
  });

  it('is the function a function gives', () => {
    const graph = graphOf(`${HEAD}def requires(role):\n    def inner():\n        raise HTTPException(403)\n    return inner\n${APP}${at('', ', dependencies=[Depends(requires("admin"))]')}`);
    expect(guardsOf(graph)).toEqual(['route guard main.py:requires.inner']);
  });
});

describe('middleware', () => {
  it('is in front of every route, the last added first', () => {
    const graph = graphOf(
      `${HEAD}from fastapi.middleware.cors import CORSMiddleware\nfrom starlette.middleware.base import BaseHTTPMiddleware\nclass Timing(BaseHTTPMiddleware):\n    async def dispatch(self, request, call_next): ...\n${APP}app.add_middleware(CORSMiddleware)\napp.add_middleware(Timing)\n@app.middleware("http")\nasync def log(request, call_next): ...\n${at('')}`,
    );
    expect(guardsOf(graph)).toEqual(['global middleware main.py:log', 'global middleware main.py:Timing.dispatch', 'global middleware main.py:CORSMiddleware']);
    expect(graph.nodes.find(({ id }) => id === 'orders#main.py:CORSMiddleware')).toMatchObject({ type: 'middleware', kind: 'external' });
    expect(isWhole(graph)).toBe(true);
  });

  it('of the outer application is in front of a mounted one, and its dependencies are not', () => {
    const graph = graphOf(`${HEAD}${USER}app = FastAPI(dependencies=[Depends(user)])\nsub = FastAPI()\n@app.middleware("http")\nasync def log(request, call_next): ...\n${at('').replace('@app', '@sub')}app.mount("/a", sub)\n`);
    expect(guardsOf(graph)).toEqual(['global middleware main.py:log']);
  });

  it('that is not read leaves the front of a route open', () => {
    expect(isWhole(graphOf(`${HEAD}${APP}app.add_middleware(chosen())\n${at('')}`))).toBe(false);
  });
});
