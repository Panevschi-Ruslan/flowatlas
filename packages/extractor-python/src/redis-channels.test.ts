import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-redis-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (source: string): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  mkdirSync(dirname(join(dir, 'main.py')), { recursive: true });
  writeFileSync(join(dir, 'main.py'), `${source}\n`);
  return extractPythonRepo({ rootDir: dir, service: 'stock' }).graph;
};
const lines = (...all: readonly string[]): string => all.join('\n');

/** `run -> news`, `news -> run`, each with `?` where it is a guess; a consumer without a handler leads to `-`. */
const joinsOf = (graph: RepoGraph): readonly string[] => {
  const name = (id: string): string => id.slice(id.lastIndexOf(':') + 1);
  const channel = (id: string): string => id.replace(/^channel:/, '');
  const sure = (confidence: string): string => (confidence === 'static' ? '' : ' ?');
  return graph.edges
    .flatMap((edge) => {
      if (edge.type === 'emits') return graph.edges.filter(({ to, type }) => to === edge.from && type === 'calls').map(({ from }) => `${name(from)} -> ${channel(edge.to)}${sure(edge.confidence)}`);
      if (edge.type !== 'consumes') return [];
      const readers = graph.edges.filter(({ from, type }) => from === edge.to && type === 'handles').map(({ to }) => name(to));
      return (readers.length === 0 ? ['-'] : readers).map((reader) => `${channel(edge.from)} -> ${reader}${sure(edge.confidence)}`);
    })
    .sort();
};
const rowsOf = (graph: RepoGraph): readonly string[] => graph.unresolved.map(({ reason }) => reason).filter((reason) => reason !== 'payload-type-unknown').sort();
const read = (...body: readonly string[]): { readonly joins: readonly string[]; readonly rows: readonly string[] } => {
  const graph = graphOf(lines('import redis', 'import redis.asyncio as aioredis', ...body));
  return { joins: joinsOf(graph), rows: rowsOf(graph) };
};

describe('the channels of redis', () => {
  it.each([
    ['message["data"]', 'type:stock#Order'],
    ['message.get("data")', 'type:stock#Order'],
    ['message["channel"]', undefined],
    ['message.get("pattern")', undefined],
  ])('are of the model that is made of the data: %s', (from, expected) => {
    const graph = graphOf(lines('import redis', 'from pydantic import BaseModel', 'class Order(BaseModel):', '    id: int', 'def run():', '    pubsub = redis.Redis().pubsub()', '    pubsub.subscribe("news")', '    for message in pubsub.listen():', `        Order.model_validate_json(${from})`));
    expect(graph.edges.find(({ type, from: entry }) => type === 'handles' && entry.startsWith('entry:'))?.meta?.['body']).toBe(expected);
  });

  it.each([
    ['a client', 'redis.Redis(host="redis")'],
    ['an older one', 'redis.StrictRedis()'],
    ['one from an address', 'redis.from_url("redis://:hunter2@redis/0")'],
    ['one from its class', 'redis.Redis.from_url("redis://:hunter2@redis/0")'],
    ['one of asyncio', 'aioredis.from_url("redis://redis")'],
  ])('publishes by %s', (_what, client) => {
    expect(read(`client = ${client}`, 'def run():', '    client.publish("news", "x")')).toEqual({ joins: ['run -> news'], rows: [] });
  });

  it.each([
    ['a loop', ['pubsub.subscribe("news")', 'for message in pubsub.listen():', '    print(message)'], ['news -> run']],
    ['one at a time', ['pubsub.subscribe("news", "alerts")', 'while True:', '    message = pubsub.get_message(timeout=1)'], ['alerts -> run', 'news -> run']],
    ['one line after the other, each beside the last', ['pubsub.subscribe("news")', 'pubsub.subscribe("alerts")', 'for message in pubsub.listen():', '    print(message)'], ['alerts -> run', 'news -> run']],
    ['a pattern', ['pubsub.psubscribe("news.*")', 'for message in pubsub.listen():', '    print(message)'], ['news.* -> run']],
    ['a handler by keyword', ['pubsub.subscribe(news=handle)', 'pubsub.run_in_thread(0.1)'], ['news -> handle']],
    ['handlers in a dict', ['pubsub.psubscribe(**{"news.*": handle, "alerts.*": handle})', 'pubsub.run_in_thread()'], ['alerts.* -> handle', 'news.* -> handle']],
  ])('subscribes by %s', (_what, body, joins) => {
    expect(read('def handle(message): ...', 'def run():', '    pubsub = redis.Redis().pubsub()', ...body.map((line) => `    ${line}`))).toEqual({ joins, rows: [] });
  });

  it('writes a pattern in the spelling of redis, and a text without one as a name', () => {
    const graph = graphOf(lines('import redis', 'def run(client: redis.Redis):', '    pubsub = client.pubsub()', '    pubsub.psubscribe("news.*", "plain")', '    for message in pubsub.listen():', '        print(message)'));
    expect(graph.nodes.filter(({ type }) => type === 'channel').map(({ label, meta }) => [label, meta?.['subscribedPattern'], meta?.['adapters'], meta?.['channelKind']])).toEqual([
      ['news.*', { kind: 'glob', text: 'news.*', scope: { adapter: 'redis-pubsub' } }, ['redis-pubsub'], 'channel'],
      ['plain', undefined, ['redis-pubsub'], 'channel'],
    ]);
  });

  it('reads a pubsub that is entered, kept in an object, or handed over', () => {
    expect(
      read(
        'async def entered(client: aioredis.Redis):',
        '    async with client.pubsub() as pubsub:',
        '        await pubsub.subscribe("a")',
        '        async for message in pubsub.listen():',
        '            print(message)',
        'class Feed:',
        '    def __init__(self):',
        '        self.client = redis.Redis()',
        '        self.pubsub = self.client.pubsub()',
        '        self.pubsub.subscribe("b")',
        '    def run(self):',
        '        for message in self.pubsub.listen():',
        '            print(message)',
        'def work(pubsub):',
        '    for message in pubsub.listen():',
        '        print(message)',
        'def main():',
        '    pubsub = redis.Redis().pubsub()',
        '    pubsub.subscribe("c")',
        '    work(pubsub)',
      ),
    ).toEqual({ joins: ['a -> entered', 'b -> Feed.run', 'c -> work'], rows: [] });
  });

  it('knows a client by the annotation of a name, and by one another module gives its class', () => {
    expect(read('def run(app):', '    client: redis.Redis = app.state.redis', '    client.publish("a", "x")')).toEqual({ joins: ['run -> a'], rows: [] });
    const dir = mkdtempSync(join(scratch, 'x-'));
    mkdirSync(join(dir, 'stock'));
    writeFileSync(join(dir, 'stock', '__init__.py'), '');
    // The service's own `redis.py` has the name of the library it imports.
    writeFileSync(join(dir, 'stock', 'redis.py'), 'import redis.asyncio as _redis\nRedis = _redis.Redis\n');
    writeFileSync(join(dir, 'stock', 'news.py'), 'from stock.redis import Redis\nasync def run(client: Redis):\n    await client.publish("news", "x")\n');
    expect(joinsOf(extractPythonRepo({ rootDir: dir, service: 'stock' }).graph)).toEqual(['run -> news']);
  });

  describe('where a file beside it has the name of the library', () => {
    const beside = (files: Record<string, string>): { readonly joins: readonly string[]; readonly rows: readonly string[] } => {
      const dir = mkdtempSync(join(scratch, 'beside-'));
      for (const each of ['app', 'redis']) mkdirSync(join(dir, each));
      for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), `${content}\n`);
      const { graph } = extractPythonRepo({ rootDir: dir, service: 'stock' });
      return { joins: joinsOf(graph), rows: rowsOf(graph) };
    };
    const main = lines('import redis', 'client = redis.Redis()', 'def run():', '    client.publish("news", "x")');

    it('means the library by a name that file does not have', () => {
      expect(beside({ 'app/redis.py': 'def cached(): ...', 'app/main.py': main })).toEqual({ joins: ['run -> news'], rows: [] });
    });

    it('has a row where either may be meant', () => {
      expect(beside({ 'app/redis.py': 'class Redis: ...', 'app/main.py': main })).toEqual({ joins: [], rows: ['channel-dynamic'] });
    });

    it('says nothing where another import shows that it is the file', () => {
      expect(beside({ 'app/redis.py': 'class Redis: ...', 'app/names.py': 'A = "a"', 'app/main.py': lines('import names', main) })).toEqual({ joins: [], rows: [] });
      expect(beside({ 'redis.py': 'class Redis: ...', 'main.py': main })).toEqual({ joins: [], rows: [] });
      expect(beside({ 'redis/__init__.py': 'class Redis: ...', 'main.py': main })).toEqual({ joins: [], rows: [] });
    });
  });

  it.each<[string, readonly string[], readonly string[], readonly string[]]>([
    ['by its name', ['pubsub.subscribe("a", "b")', 'pubsub.unsubscribe("a")', 'LOOP'], ['a -> run ?', 'b -> run'], ['channel-dynamic']],
    ['with all there are', ['pubsub.subscribe("a", "b")', 'pubsub.unsubscribe()', 'LOOP'], ['a -> run ?', 'b -> run ?'], ['channel-dynamic']],
    ['by a name that is not read', ['pubsub.subscribe("a")', 'pubsub.unsubscribe(name)', 'LOOP'], ['a -> run ?'], ['channel-dynamic']],
    ['once it was read', ['pubsub.subscribe("a")', 'LOOP', 'pubsub.unsubscribe("a")'], ['a -> run'], []],
    ['and is told it again', ['pubsub.subscribe("a")', 'pubsub.unsubscribe("a")', 'pubsub.subscribe("a")', 'LOOP'], ['a -> run'], []],
    // What is said in a branch counts, as every call in one does; the row stays.
    ['and may be told it again', ['pubsub.subscribe("a")', 'pubsub.unsubscribe("a")', 'if name:', '    pubsub.subscribe("a")', 'LOOP'], ['a -> run'], ['channel-dynamic']],
  ])('takes back a channel %s', (_what, body, joins, rows) => {
    const loop = ['for message in pubsub.listen():', '    print(message)'];
    expect(read('def run(name):', '    pubsub = redis.Redis().pubsub()', ...body.flatMap((line) => (line === 'LOOP' ? loop : [line])).map((line) => `    ${line}`))).toEqual({ joins, rows });
  });

  it('keeps two subscriptions of two connections apart', () => {
    expect(
      read('def one():', '    pubsub = redis.Redis().pubsub()', '    pubsub.subscribe("a")', '    for message in pubsub.listen(): print(message)', 'def two():', '    pubsub = redis.Redis().pubsub()', '    pubsub.subscribe("b")', '    for message in pubsub.listen(): print(message)'),
    ).toEqual({ joins: ['a -> one', 'b -> two'], rows: [] });
  });

  it('has a row for a name that is not read', () => {
    expect(read('client = redis.Redis()', 'def run(room, rooms):', '    client.publish(f"room:{room}", "x")', '    pubsub = client.pubsub()', '    pubsub.subscribe(*rooms)', '    for message in pubsub.listen():', '        print(message)')).toEqual({ joins: [], rows: ['channel-dynamic', 'channel-dynamic'] });
  });

  it('has a row, and no channel, for a publish on a thing of the library it has no name for', () => {
    expect(read('from redis.sentinel import Sentinel', 'def run():', '    Sentinel([]).master_for("news").publish("news", "x")')).toEqual({ joins: [], rows: ['channel-dynamic'] });
  });

  it('says nothing of a stream, a list, or a publish of anything else', () => {
    expect(read('import boto3', 'client = redis.Redis()', 'topics = boto3.client("sns")', 'class Push:', '    def publish(self, channel, message): ...', '    def subscribe(self, name): ...', 'push = Push()', 'def run(events):', '    topics.publish("news", "x")', '    client.xadd("stream", {"a": 1})', '    client.lpush("list", 1)', '    push.publish("news", "x")', '    push.subscribe("news")', '    events.publish("news", "x")')).toEqual({ joins: [], rows: ['call-dynamic-receiver'] });
  });

  it('keeps nothing of the address of the server', () => {
    const graph = graphOf(lines('import redis', 'client = redis.from_url("redis://:hunter2@redis/0")', 'def run():', '    client.publish("redis://:hunter2@redis/0", "x")', '    client.publish("news", "x")'));
    expect(joinsOf(graph)).toEqual(['run -> news']);
    expect(JSON.stringify(graph)).not.toMatch(/hunter2/);
  });
});
