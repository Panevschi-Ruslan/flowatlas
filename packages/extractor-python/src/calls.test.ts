/** Which call is drawn, by what it is called on, and what is said of the others (P436). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-calls-'));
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
  const { graph } = extractPythonRepo({ rootDir: dir, service: 'orders' });
  // No edge leads to a node that is not written.
  const ids = new Set(graph.nodes.map(({ id }) => id));
  expect(graph.edges.filter(({ from, to }) => !ids.has(from) || !ids.has(to))).toEqual([]);
  return graph;
};

const callsOf = ({ edges }: RepoGraph): string[] =>
  edges
    .filter(({ type }) => type === 'calls')
    .map(({ from, to, confidence, meta }) => `${from.replace('orders#', '')} -> ${to.replace('orders#', '')}${confidence === 'heuristic' ? ' ~' : ''}${meta?.['via'] === undefined ? '' : ` ${String(meta['via'])}`}`)
    .sort();

const REPO = 'class Repo:\n    def find(self): ...\n';
const TO_FIND = ['main.py:go -> main.py:Repo.find'];

describe('a call is drawn', () => {
  it.each<[string, string | Files, string[]]>([
    ['of a function', 'def f(): ...\ndef go(): f()\n', ['main.py:go -> main.py:f']],
    ['of a function defined below', 'def go(): f()\ndef f(): ...\n', ['main.py:go -> main.py:f']],
    ['of a function inside', 'def go():\n    def f(): ...\n    f()\n', ['main.py:go -> main.py:go.f']],
    ['of an imported function', { 'a/b.py': 'def f(): ...\n', 'main.py': 'from a.b import f as g\ndef go(): g()\n' }, ['main.py:go -> a/b.py:f']],
    ['of a function of a module', { 'a/b.py': 'def f(): ...\n', 'main.py': 'from a import b\ndef go(): b.f()\n' }, ['main.py:go -> a/b.py:f']],
    ['of a function of a module that is called like a verb', { 'a/users.py': 'def get(t): ...\n', 'main.py': 'from a import users\ndef go(): users.get(1)\n' }, ['main.py:go -> a/users.py:get']],
    [
      'of one in a module that imports this one, beside a class with a get',
      { 'a/users.py': 'import main\ndef get(t): ...\ndef find(t): ...\n', 'main.py': 'from a import users as service\nclass Repo:\n    def get(self): ...\ndef go():\n    service.get(1)\n    service.find(1)\n' },
      ['main.py:go -> a/users.py:find', 'main.py:go -> a/users.py:get'],
    ],
    ['of a function half called', 'from functools import partial\ndef f(a, b): ...\nhalf = partial(f, 1)\ndef go(): half(2)\n', ['main.py:go -> main.py:f']],
    ['of a function imported inside', { 'a.py': 'def f(): ...\n', 'main.py': 'def go():\n    from a import f\n    f()\n' }, ['main.py:go -> a.py:f']],
    ['of a class', 'class C:\n    def __init__(self): ...\ndef go(): C()\n', ['main.py:go -> main.py:C.__init__']],
    ['of a class with nothing to run', 'class C: ...\ndef go(): C()\n', []],
    ['of a method of itself', 'class C:\n    def f(self): ...\n    def go(self): self.f()\n', ['main.py:C.go -> main.py:C.f']],
    ['of a method defined on a base', 'class B:\n    def f(self): ...\nclass C(B):\n    def go(self): self.f()\n', ['main.py:C.go -> main.py:B.f']],
    ['of super', 'class B:\n    def f(self): ...\nclass C(B):\n    def f(self): super().f()\n', ['main.py:C.f -> main.py:B.f']],
    ['on what a name was made of', `${REPO}def go():\n    repo = Repo()\n    repo.find()\n`, TO_FIND],
    ['on what the module made', `${REPO}repo = Repo()\ndef go(): repo.find()\n`, TO_FIND],
    ['on an annotated parameter', `${REPO}def go(repo: Repo): repo.find()\n`, TO_FIND],
    ['on one that may be nothing', `${REPO}def go(repo: Repo | None = None): repo.find()\n`, TO_FIND],
    ['on one annotated in quotes', `${REPO}def go(repo: "Repo"): repo.find()\n`, TO_FIND],
    ['on one imported for its type alone', { 'a.py': REPO, 'main.py': 'from typing import TYPE_CHECKING\nif TYPE_CHECKING:\n    from a import Repo\ndef go(repo: "Repo"): repo.find()\n' }, ['main.py:go -> a.py:Repo.find']],
    ['on what a function says it gives', `${REPO}def made() -> Repo: ...\ndef go(): made().find()\n`, ['main.py:go -> main.py:Repo.find', 'main.py:go -> main.py:made']],
    ['on a field given in __init__', `${REPO}class S:\n    def __init__(self):\n        self.repo = Repo()\n    def go(self): self.repo.find()\n`, ['main.py:S.go -> main.py:Repo.find']],
    ['on a field handed to __init__', `${REPO}class S:\n    def __init__(self, repo: Repo):\n        self.repo = repo\n    def go(self): self.repo.find()\n`, ['main.py:S.go -> main.py:Repo.find']],
    ['on a field of the class', `${REPO}class S:\n    repo: Repo\n    def go(self): self.repo.find()\n`, ['main.py:S.go -> main.py:Repo.find']],
    ['on a field used above __init__', `${REPO}class S:\n    def go(self): self.repo.find()\n    def __init__(self, repo: Repo):\n        self.repo = repo\n`, ['main.py:S.go -> main.py:Repo.find']],
    ['of a function with a decorator', 'def f(): ...\ndef go():\n    f()\n', ['main.py:go -> main.py:f']],
  ])('%s', (_form, source, calls) => {
    const graph = graphOf(source);
    expect(callsOf(graph)).toEqual(calls);
    expect(graph.unresolved).toEqual([]);
  });

  it('and says how a function is handed over', () => {
    const graph = graphOf(
      'import asyncio\nfrom fastapi import BackgroundTasks\nfrom fastapi.concurrency import run_in_threadpool\ndef f(): ...\nasync def g(): ...\ndef a(tasks: BackgroundTasks): tasks.add_task(f, 1)\nasync def b(): asyncio.create_task(g())\nasync def c(): await run_in_threadpool(f)\nasync def d(loop): await loop.run_in_executor(None, f)\n',
    );
    expect(callsOf(graph)).toEqual(['main.py:a -> main.py:f add_task', 'main.py:b -> main.py:g create_task', 'main.py:c -> main.py:f run_in_threadpool', 'main.py:d -> main.py:f run_in_executor']);
  });

  it('from a node for each function at an end of an edge, and no other', () => {
    const graph = graphOf(`${REPO}def alone(): ...\ndef go(repo: Repo): repo.find()\n`);
    expect(graph.nodes.filter(({ type }) => type !== 'repo').map(({ id, type }) => `${type} ${id}`)).toEqual(['method orders#main.py:Repo.find', 'function orders#main.py:go']);
  });

  it('or counted, where it goes to another package', () => {
    const graph = graphOf('import httpx\nfrom sqlalchemy.orm import Session\ndef go(session: Session):\n    httpx.Timeout(5)\n    session.commit()\n');
    expect(callsOf(graph)).toEqual([]);
    expect(graph.nodes.find(({ type }) => type === 'repo')?.meta).toMatchObject({ stats: { skippedExternalCalls: { httpx: 1, sqlalchemy: 1 } } });
  });
});

describe('an abstract method', () => {
  const BASE = 'from abc import ABC, abstractmethod\nclass Base(ABC):\n    @abstractmethod\n    def send(self): ...\n';
  const child = (name: string): string => `class ${name}(Base):\n    def send(self): ...\n`;
  const GO = 'def go(base: Base): base.send()\n';

  it('is the one there is, and not certain', () => {
    const graph = graphOf(`${BASE}${child('Mail')}${GO}`);
    expect(callsOf(graph)).toEqual(['main.py:go -> main.py:Mail.send ~']);
    expect(graph.unresolved).toEqual([]);
  });

  it('is itself and a row where there are two', () => {
    const graph = graphOf(`${BASE}${child('Mail')}${child('Text')}${GO}`);
    expect(callsOf(graph)).toEqual(['main.py:go -> main.py:Base.send']);
    expect(graph.unresolved).toMatchObject([{ reason: 'call-dynamic-receiver', level: 'info', line: 9 }]);
  });
});

describe('a call on something that was not read', () => {
  it('is a row where a method of that name is here', () => {
    const graph = graphOf(`${REPO}def go(repo): repo.find()\n`);
    expect(callsOf(graph)).toEqual([]);
    expect(graph.unresolved).toMatchObject([{ reason: 'call-dynamic-receiver', level: 'info', symbol: 'go -> repo.find' }]);
  });

  const GETS = 'class OrderRepo:\n    def get(self): ...\n';
  it.each([
    ['of a name no data has', `${REPO.replace('find', 'settle')}def go(it): it.settle()\n`, 'go -> it.settle'],
    ['by the name of the class', `${GETS}def go(order_repo): order_repo.get()\n`, 'go -> order_repo.get'],
    ['by a part of its name', `${GETS}class S:\n    def go(self): self.repo.get()\n`, 'S.go -> self.repo.get'],
    ['by a call with its name', `from kit import *\n${GETS}def go(a): a.order_repo().get()\n`, 'go -> a.order_repo(…).get'],
  ])('is a row %s', (_form, source, symbol) => {
    expect(graphOf(source).unresolved).toMatchObject([{ reason: 'call-dynamic-receiver', level: 'info', symbol }]);
  });

  it.each([
    ['its name is one that data has', `${GETS}def go(info): info.get("a")\n`],
    ['it is a thing of another package', `from kit import Client\n${REPO}def go(client: Client): client.find()\n`],
    ['it is what another package gave back', `import kit\n${REPO}def go(): kit.connect().find()\n`],
    ['it is a text written out', `${REPO.replace('find', 'join')}def go(all): ",".join(all)\n`],
    ['no method of that name is here', `${REPO}def go(repo): repo.other()\n`],
    ['it is a list written out', `${REPO.replace('find', 'append')}def go():\n    all = []\n    all.append(1)\n`],
    ['it is a dict by its annotation', `${REPO.replace('find', 'get')}def go(all: dict[str, int] | None): all.get("a")\n`],
  ])('is nothing where %s', (_form, source) => {
    const graph = graphOf(source);
    expect(callsOf(graph)).toEqual([]);
    expect(graph.unresolved).toEqual([]);
  });
});
