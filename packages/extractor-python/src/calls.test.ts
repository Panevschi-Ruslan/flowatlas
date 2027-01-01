/** Which call is drawn, by what it is called on, and what is said of the others (P436). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { nameMark, type RepoGraph } from '@flowatlas/core';
import { extractPythonRepo, transportsOfModule } from './index.js';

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

  it('or counted, where what it is on is not read and it is named as a publish is (R254)', () => {
    const unreadIn = (source: string) => (graphOf(`import aiokafka\n${source}`).nodes.find(({ type }) => type === 'repo')?.meta?.['stats'] as { messageCallsUnread?: unknown }).messageCallsUnread;
    const at = (line: number, call: string) => [{ file: 'main.py', line: line + 1, call }];
    expect(unreadIn('def relay(client, stock):\n    client.publish("stock", stock)\n')).toEqual([{ end: 'publish', calls: 1, at: at(2, 'client.publish') }]);
    expect(unreadIn('def relay(client, stock):\n    client.store("stock", stock)\n')).toBeUndefined();
    expect(unreadIn('class Own:\n    def publish(self, name): ...\ndef relay(client: Own):\n    client.publish("stock")\n')).toBeUndefined();
    // Something of the service that publishes itself is known by its class, and by no other that has such a method.
    const itself = (article: string) => unreadIn(`from abc import abstractmethod\nfrom typing import Protocol\nclass Article:\n    def publish(self): self.is_out = True\nclass Outgoing(Protocol):\n    def publish(self): ...\nclass Base:\n    @abstractmethod\n    def publish(self): ...\nclass Shape(Protocol):\n    def publish(self): ...\nclass Page(Shape):\n    def publish(self): self.is_out = True\ndef go(article${article}):\n    article.publish()\n`);
    expect(itself(': Article')).toBeUndefined();
    expect(itself('')).toHaveLength(1);
    expect(itself(': Outgoing')).toHaveLength(1);
    expect(itself(': Base')).toHaveLength(1);
    expect(itself(': Shape')).toBeUndefined();
    expect(unreadIn('def go(open):\n    open("hunter2", 12345).publish("stock")\n    getattr(open("hunter2"), "publish")("stock")\n')).toMatchObject([{ at: [{ call: 'open(…).publish' }, { call: 'getattr(open(…), "publish")' }] }]);
    // A value that changes is subscribed to with what to do.
    expect(unreadIn('def follow(prices):\n    prices.subscribe(lambda price: print(price))\n    prices.subscribe()\n')).toBeUndefined();
    expect(unreadIn('def follow(client):\n    client.subscribe("prices")\n')).toEqual([{ end: 'subscribe', calls: 1, at: at(2, 'client.subscribe') }]);
  });

  it.each<[string, (handed: string) => string]>([
    ['a method', (handed) => `open(${handed}).publish(text)`],
    ['a method further on', (handed) => `open(${handed}).client.publish(text)`],
    ['a thing taken out of others', (handed) => `out[${handed}].publish(text)`],
    ['a method kept', (handed) => `send = open(${handed}).publish`],
    ['a method taken by its name', (handed) => `getattr(open(${handed}), "publish")(text)`],
    ['a method taken as a key', (handed) => `open(${handed})["publish"](text)`],
    ['a command', (handed) => `open(${handed}).execute_command("PUBLISH", "a", text)`],
    ['a package that carries over', (handed) => `Bridge(${handed}).run(source="kafka", target="redis", topic="stock")`],
  ])('is told from one with another value in what it is on, by a mark: %s (R254)', (_, call) => {
    const markOf = (handed: string): string | undefined => {
      type Marked = readonly { readonly valuesMark?: string }[];
      const stats = graphOf(`import aiokafka, redis\nfrom house_relay import Bridge\ndef go(open, out, stock, text):\n    ${call(handed)}\n`).nodes.find(({ type }) => type === 'repo')?.meta?.['stats'] as { messageCallsUnread?: { at: Marked }[]; messageBridges?: Marked };
      const [first] = [...(stats.messageCallsUnread ?? []).flatMap(({ at }) => at), ...(stats.messageBridges ?? [])].filter(({ valuesMark }) => valuesMark !== undefined);
      return first?.valuesMark;
    };
    expect(markOf('"stock"')).toMatch(/^[0-9a-f]{2}$/);
    expect(markOf('"stock"')).not.toBe(markOf('"prices"'));
    expect(markOf('"stock"')).not.toBe(markOf('stock'));
    expect(markOf('"stock"')).toBe(markOf("\n        'stock'"));
  });

  it('or kept, where it names two transports and a channel to a package (R254)', () => {
    const bridgesIn = (source: string) => (graphOf(source).nodes.find(({ type }) => type === 'repo')?.meta?.['stats'] as { messageBridges?: unknown }).messageBridges;
    const IMPORT = 'from house_relay import Bridge\n';
    const kept = (line: number, call: string) => [{ package: 'house_relay', file: 'main.py', line, call, transports: ['nestjs-kafka', 'redis-pubsub'], nameMarks: [nameMark('stock')] }];
    expect(bridgesIn(`${IMPORT}Bridge(source="kafka", target="redis", topic="stock", password="hunter2")\n`)).toEqual(kept(2, 'Bridge'));
    expect(bridgesIn(`${IMPORT}def go():\n    relay = Bridge()\n    relay.carry({"from": "kafka", "to": "redis://store", "topics": ["stock"]})\n`)).toEqual(kept(4, 'relay.carry'));
    expect(bridgesIn(`${IMPORT}Bridge("kafka", "redis", "stock")\n`)).toBeUndefined();
    expect(bridgesIn('def bridge(**of): ...\nbridge(source="kafka", target="redis", topic="stock")\n')).toBeUndefined();
  });

  it('or counted on the transport of its library, where that is known, and only for what moves a message (R254)', () => {
    const unreadIn = (source: string) => (graphOf(source).nodes.find(({ type }) => type === 'repo')?.meta?.['stats'] as { messageCallsUnread?: { package?: string; transport?: string; end: string }[] }).messageCallsUnread?.map(({ package: from, transport, end }) => [from, transport, end]);
    expect(unreadIn('import boto3\nqueue = boto3.client("sqs")\ndef go(text):\n    queue.send_message(QueueUrl="q", MessageBody=text)\n')).toEqual([['boto3', 'aws-sqs', 'publish']]);
    expect(unreadIn('import boto3\nstore = boto3.client("s3")\ndef go(text):\n    store.put_object(Bucket="b", Key="k", Body=text)\n')).toBeUndefined();
    expect(unreadIn('import zmq\ndef go():\n    zmq.Context()\n')).toEqual([['zmq', undefined, 'either']]);
    expect(unreadIn('import httpx\ndef go(request):\n    httpx.Client().send(request)\n')).toBeUndefined();
    const chained = (made: string) => `from celery import Celery, chain\napp = Celery("shop")\n@app.task\ndef expire(): ...\ndef go(steps):\n    ${made}.delay()\n`;
    expect(unreadIn(chained('chain(expire.s(), expire.s())'))).toBeUndefined();
    expect(unreadIn(chained('chain(*steps)'))).toEqual([['celery', 'celery', 'publish']]);
    // Drawn as an end, so it is read.
    expect(unreadIn('from redis import Redis\nclient = Redis()\ndef go(text):\n    client.publish("stock", text)\n')).toBeUndefined();
  });

  const KAFKA = 'from aiokafka import AIOKafkaConsumer\n';
  const countedIn = (source: string) =>
    (graphOf(source).nodes.find(({ type }) => type === 'repo')?.meta?.['stats'] as { messageCallsUnread?: { end: string; package?: string; transport?: string; at: { call: string }[] }[] }).messageCallsUnread?.map(({ end, package: from, transport, at }) => [end, from ?? transport, at.map(({ call }) => call).join(' ')]);

  it.each<[string, string, string]>([
    ['kept under a name', 'def go(out):\n    send = out.publish\n    send("stock", "1")\n', 'out.publish'],
    ['kept in an object', 'class Relay:\n    def __init__(self, out):\n        self.send = out.publish\n', 'out.publish'],
    ['handed on', 'def go(out, tasks):\n    tasks.add_task(out.publish, "stock", "1")\n', 'out.publish'],
    ['bound with its first', 'from functools import partial\ndef go(out):\n    return partial(out.publish, "stock")\n', 'out.publish'],
    ['asked for by its name', 'def go(out):\n    getattr(out, "publish")("stock", "1")\n', 'getattr(out, "publish")'],
    ['named in brackets', 'def go(out):\n    out["publish"]("stock", "1")\n', 'out["publish"]'],
  ])('or counted, where the method is %s (R254)', (_form, source, call) => {
    expect(countedIn(KAFKA + source)).toEqual([['publish', undefined, call]]);
  });

  it('or counted, where a command is sent by its name (R254)', () => {
    const redis = 'from redis import Redis\nclient = Redis()\ndef go(text, name):\n';
    expect(countedIn(`${redis}    client.execute_command("PUBLISH", "stock", text)\n`)).toEqual([['publish', 'redis', 'client.execute_command']]);
    expect(countedIn(`${redis}    client.execute_command(name, "stock", text)\n`)).toEqual([['publish', 'redis', 'client.execute_command']]);
    expect(countedIn(`${redis}    client.execute_command("GET", "stock")\n`)).toBeUndefined();
    expect(countedIn('def go(out, text):\n    out.execute_command("PUBLISH", "stock", text)\n')).toEqual([['publish', 'redis-pubsub', 'out.execute_command']]);
    expect(countedIn('from mypy_boto3_sqs import SQSClient\ndef go(queue: SQSClient, url):\n    queue.send_message(QueueUrl=url, MessageBody="1")\n')).toEqual([['publish', 'boto3', 'queue.send_message']]);
    // What it publishes is on the transport of its client, and not on any.
    expect(countedIn(`${redis}    send = client.publish\n    send("stock", text)\n`)).toEqual([['publish', 'redis', 'client.publish']]);
  });

  it.each<[string, string]>([
    ['a record handed to another handler', 'import logging\nclass Daily(logging.Handler):\n    def emit(self, record):\n        self.handler.emit(record)\n'],
    ['a request that is sent', 'async def go(deps):\n    await deps.client.send(deps.client.build_request("GET", "/"), stream=True)\n'],
    ['a method of what a function of the service made', 'class Code:\n    def consume(self, code): ...\ndef make() -> Code:\n    return Code()\ncodes = make()\ndef go(code):\n    codes.consume(code)\n'],
    ['such a method that is kept', 'class Own:\n    def publish(self, name): ...\ndef go():\n    send = Own().publish\n    send("stock")\n'],
    ['a setting that is called so', 'def go(settings, run):\n    run(publish=settings.publish)\n'],
    ['only asked about', 'def go(out):\n    if out.publish:\n        return 1\n'],
    ['a record handed to a handler outside of one', 'def go(handler, record):\n    handler.emit(record)\n'],
    ['a request that was made before', 'async def go(client, request):\n    await client.send(request)\n'],
    ['a setting with what it is where nobody set it', 'def go(form):\n    flag = getattr(form, "publish", False)\n    return flag\n'],
  ])('and not counted, where it is %s (R254)', (_form, source) => {
    expect(countedIn(KAFKA + source)).toBeUndefined();
  });

  it.each<[string, string, string]>([
    ['on a handler, with a name and a message', 'def go(app, topic, value):\n    app.state.stock_handler.emit(topic, value)\n', 'app.state.stock_handler.emit'],
    ['on a handler, with a message', 'def go(stock_handler, message):\n    stock_handler.emit(message)\n', 'stock_handler.emit'],
    ['in a handler of logs, with a name and a message', 'import logging\nclass Daily(logging.Handler):\n    def emit(self, record):\n        self.handler.emit("stock", record)\n', 'self.handler.emit'],
    ['on a client, with a message', 'async def go(redis_client, message):\n    await redis_client.send(message)\n', 'redis_client.send'],
    ['on a client, with a name and a message', 'async def go(client, topic, request):\n    await client.send(topic, request)\n', 'client.send'],
    ['kept where there is one', 'def go(out):\n    send = getattr(out, "publish", None)\n    if send:\n        send("stock", "1")\n', 'getattr(out, "publish")'],
  ])('or counted, where it is called %s: a name alone says nothing (R254)', (_form, source, call) => {
    expect(countedIn(KAFKA + source)).toEqual([['publish', undefined, call]]);
  });

  it.each([
    ['aiokafka', ['nestjs-kafka']],
    ['boto3', ['aws-sqs', 'aws-sns', 'aws-eventbridge', 'aws-kinesis']],
    ['dramatiq', ['*']],
    ['google', ['*']],
    ['httpx', []],
  ])('knows what a module may carry a message on: %s (R254)', (top, transports) => {
    expect(transportsOfModule(top)).toEqual(transports);
  });

  it('and not counted on no known transport, where the service has no library and no end of any (R254)', () => {
    expect(countedIn('def go(client):\n    client.publish("stock", "1")\n')).toBeUndefined();
    const transports = (source: string) => (graphOf(source).nodes.find(({ type }) => type === 'repo')?.meta?.['stats'] as { messageTransports?: unknown }).messageTransports;
    expect(transports(`${KAFKA}import redis\ndef go(client):\n    client.publish("stock", "1")\n`)).toEqual(['nestjs-kafka', 'redis-pubsub']);
  });

  it('or counted beside one that is drawn on the same line: each call is its own (R254)', () => {
    const callsIn = (line: string) =>
      (graphOf(`from redis import Redis\nclient = Redis()\ndef go(out, name, text):\n    ${line}\n`).nodes.find(({ type }) => type === 'repo')?.meta?.['stats'] as { messageCallsUnread?: { calls: number; at: { call: string }[] }[] }).messageCallsUnread?.flatMap(({ at }) => at.map(({ call }) => call));
    expect(callsIn('client.publish("stock", text); out.publish(name, text)')).toEqual(['out.publish']);
    expect(callsIn('out.publish(name, text) if out else client.publish("stock", text)')).toEqual(['out.publish']);
    expect(callsIn('client.publish("stock", text); client.publish("orders", text)')).toBeUndefined();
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
