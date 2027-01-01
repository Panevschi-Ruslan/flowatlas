import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-rabbit-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (source: string): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries({ 'requirements.txt': 'pydantic==2.11.0', 'main.py': source })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'stock' }).graph;
};
const lines = (...all: readonly string[]): string => all.join('\n');

/** `run -> order.created @orders`, `order.created -> run`, each with `?` where it is a guess; a consumer without a handler leads to `-`. */
const joinsOf = (graph: RepoGraph): readonly string[] => {
  const name = (id: string): string => id.slice(id.lastIndexOf(':') + 1);
  const sure = (confidence: string): string => (confidence === 'static' ? '' : ' ?');
  return graph.edges
    .flatMap((edge) => {
      if (edge.type === 'emits') {
        const exchange = graph.nodes.find(({ id }) => id === edge.from)?.meta?.['exchange'];
        return graph.edges.filter(({ to, type }) => to === edge.from && type === 'calls').map(({ from }) => `${name(from)} -> ${name(edge.to)}${exchange === undefined ? '' : ` @${String(exchange)}`}${sure(edge.confidence)}`);
      }
      if (edge.type !== 'consumes') return [];
      const readers = graph.edges.filter(({ from, type }) => from === edge.to && type === 'handles').map(({ to }) => name(to));
      return (readers.length === 0 ? ['-'] : readers).map((reader) => `${name(edge.from)} -> ${reader}${sure(edge.confidence)}`);
    })
    .sort();
};
const rowsOf = (graph: RepoGraph): readonly string[] => graph.unresolved.map(({ reason }) => reason).filter((reason) => reason !== 'payload-type-unknown').sort();
const factsOf = (graph: RepoGraph): Record<string, readonly Record<string, unknown>[]> => (graph.nodes.find(({ type }) => type === 'repo')?.meta?.['exchangeFacts'] ?? {}) as Record<string, readonly Record<string, unknown>[]>;

const AIO = lines('import aio_pika', 'import os', 'from aio_pika import ExchangeType, Message', 'from pydantic import BaseModel', 'class Order(BaseModel):', '    id: int');
const PIKA = lines('import pika', 'import json');
/** A function that is connected, with `channel` to use. */
const connected = (...body: readonly string[]): RepoGraph =>
  graphOf(lines(AIO, 'async def handle(message):', '    print(message)', 'async def run(settings=None):', '    connection = await aio_pika.connect_robust("amqp://shop:hunter2@rabbit/")', '    async with connection:', '        channel = await connection.channel()', ...body.map((line) => `        ${line}`)));
const blocking = (...body: readonly string[]): RepoGraph =>
  graphOf(lines(PIKA, 'def handle(channel, method, properties, body):', '    print(body)', 'def run(name=None):', '    connection = pika.BlockingConnection(pika.URLParameters("amqp://shop:hunter2@rabbit/"))', '    channel = connection.channel()', ...body.map((line) => `    ${line}`)));

describe('what aio-pika publishes', () => {
  it.each([
    ['on an exchange it declares', ['exchange = await channel.declare_exchange("orders", ExchangeType.TOPIC)', 'await exchange.publish(Message(b"x"), routing_key="order.created")'], 'run -> order.created @orders'],
    ['on one it asks for', ['exchange = await channel.get_exchange("orders")', 'await exchange.publish(Message(b"x"), "order.created")'], 'run -> order.created @orders'],
    ['on the default exchange, which is to a queue', ['await channel.default_exchange.publish(Message(b"x"), routing_key="orders.queue")'], 'run -> orders.queue'],
    ['with no key, which is to the exchange', ['exchange = await channel.declare_exchange("news", ExchangeType.FANOUT)', 'await exchange.publish(Message(b"x"), routing_key="")'], 'run -> news @news'],
    ['to the queue by its name', ['queue = await channel.declare_queue("orders.queue")', 'await channel.default_exchange.publish(Message(b"x"), routing_key=queue.name)'], 'run -> orders.queue'],
  ])('%s', (_what, body, expected) => {
    const graph = connected(...body);
    expect({ joins: joinsOf(graph), rows: rowsOf(graph) }).toEqual({ joins: [expected], rows: [] });
  });

  it('keeps an exchange it does not read apart from the default one', () => {
    const graph = connected('exchange = await channel.declare_exchange(settings.exchange)', 'await exchange.publish(Message(b"x"), routing_key="order.created")');
    expect(joinsOf(graph)).toEqual(['run -> order.created @null']);
  });

  it('knows an exchange a class keeps, and one that is handed over', () => {
    const graph = graphOf(
      lines(
        AIO,
        'class Bus:',
        '    def __init__(self):',
        '        self.exchange = None',
        '    async def start(self, channel: aio_pika.abc.AbstractChannel):',
        '        self.exchange = await channel.declare_exchange("orders", "topic")',
        '    async def created(self, order: Order):',
        '        await self.exchange.publish(Message(order.model_dump_json().encode()), routing_key="order.created")',
        'async def typed(exchange: aio_pika.abc.AbstractExchange):',
        '    await exchange.publish(Message(b""), routing_key="order.paid")',
        'async def other(exchange):',
        '    await exchange.publish(Message(b""), routing_key="order.lost")',
      ),
    );
    expect(joinsOf(graph)).toEqual(['Bus.created -> order.created @orders', 'typed -> order.paid @null']);
    expect(graph.edges.find(({ type, to }) => type === 'emits' && to === 'channel:order.created')?.params).toEqual(['type:stock#Order']);
  });
});

describe('what aio-pika consumes', () => {
  it.each([
    ['by a callback', ['await queue.consume(handle)'], 'handle'],
    ['by a loop over the queue', ['async for message in queue:', '    print(message)'], 'run'],
    ['by a loop over its iterator', ['async with queue.iterator() as messages:', '    async for message in messages:', '        print(message)'], 'run'],
    ['one at a time', ['message = await queue.get()'], 'run'],
  ])('%s', (_what, body, reader) => {
    const graph = connected('queue = await channel.declare_queue("orders.queue", durable=True)', ...body);
    expect({ joins: joinsOf(graph), rows: rowsOf(graph) }).toEqual({ joins: [`orders.queue -> ${reader}`], rows: [] });
  });

  it('takes through a binding what the type of the exchange routes', () => {
    const graph = connected(
      'orders = await channel.declare_exchange("orders", ExchangeType.TOPIC)',
      'paid = await channel.declare_exchange("paid")',
      'news = await channel.declare_exchange("news", ExchangeType.FANOUT)',
      'queue = await channel.declare_queue("stock")',
      'await queue.bind(orders, routing_key="order.*")',
      'await queue.bind(paid, "order.paid")',
      'await queue.bind(news)',
      'await queue.bind("elsewhere", "order.*")',
      'await queue.consume(handle)',
    );
    expect(joinsOf(graph)).toEqual(['# (exchange news) -> handle', 'order.* (exchange orders) -> handle', 'order.* -> handle', 'order.paid -> handle', 'stock -> handle']);
    const patterns = graph.nodes.flatMap(({ meta }) => (meta?.['subscribedPattern'] === undefined ? [] : [meta['subscribedPattern'] as Record<string, unknown>]));
    expect(patterns.map(({ text, assumed, via }) => [text, assumed === undefined, via])).toEqual([['#', true, 'fanout'], ['order.*', false, undefined], ['order.*', true, undefined]]);
    expect(factsOf(graph)).toEqual({
      exchanges: [
        { adapter: 'nestjs-rabbitmq', exchange: 'news', type: 'fanout', route: 'every' },
        { adapter: 'nestjs-rabbitmq', exchange: 'orders', type: 'topic', route: 'pattern' },
        { adapter: 'nestjs-rabbitmq', exchange: 'paid', type: 'direct', route: 'exact' },
      ],
      bindings: [
        { adapter: 'nestjs-rabbitmq', queue: 'stock', exchange: 'orders', exchangeText: "'orders'", key: 'order.*', keyText: "'order.*'", file: 'main.py', line: 17 },
        { adapter: 'nestjs-rabbitmq', queue: 'stock', exchange: 'paid', exchangeText: "'paid'", key: 'order.paid', keyText: "'order.paid'", file: 'main.py', line: 18 },
        { adapter: 'nestjs-rabbitmq', queue: 'stock', exchange: 'news', exchangeText: "'news'", key: 'stock', keyText: "'stock'", file: 'main.py', line: 19 },
        { adapter: 'nestjs-rabbitmq', queue: 'stock', exchange: 'elsewhere', exchangeText: "'elsewhere'", key: 'order.*', keyText: "'order.*'", file: 'main.py', line: 20 },
      ],
      spellings: [{ adapter: 'nestjs-rabbitmq', channelKind: 'exchange', delimiter: '.', one: '*', many: '#', manyAt: 'anywhere', manyMayBeEmpty: true }],
    });
  });

  it('keeps which exchange is bound to which (R254)', () => {
    const graph = connected('orders = await channel.declare_exchange("orders", "topic")', 'paid = await channel.declare_exchange("paid")', 'await paid.bind(orders, routing_key="order.paid")', 'await paid.bind(settings.exchange, routing_key="x")');
    expect(factsOf(graph)['between']).toEqual([
      { adapter: 'nestjs-rabbitmq', from: 'orders', to: 'paid' },
      { adapter: 'nestjs-rabbitmq', from: null, to: 'paid' },
    ]);
    expect(factsOf(graph)).not.toHaveProperty('bindings');
  });

  it('follows a queue the broker names to its bindings, and no further', () => {
    const graph = connected('orders = await channel.declare_exchange("orders", "topic")', 'mine = await channel.declare_queue(exclusive=True)', 'await mine.bind(orders, "order.*")', 'await mine.consume(handle)', 'other = await channel.declare_queue(exclusive=True)', 'await other.bind(orders, "stock.*")');
    expect(joinsOf(graph)).toEqual(['order.* (exchange orders) -> handle']);
  });

  it('has a row for an exchange of two types, and a binding that is not read', () => {
    const graph = connected('one = await channel.declare_exchange("orders", "topic")', 'two = await channel.declare_exchange("orders", "direct")', 'queue = await channel.declare_queue("stock")', 'await queue.bind(one, "order.*")', 'await queue.bind(one, settings.key)', 'await queue.consume(handle)');
    expect(joinsOf(graph)).toEqual(['order.* -> handle', 'stock -> handle']);
    expect(rowsOf(graph)).toEqual(['queue-binding-unread']);
    expect(factsOf(graph)['exchanges']).toEqual([{ adapter: 'nestjs-rabbitmq', exchange: 'orders', why: 'it is declared as direct and topic' }]);
  });

  it('has a consumer and a row for a callback it does not read', () => {
    const graph = connected('queue = await channel.declare_queue("stock")', 'await queue.consume(settings.handler)');
    expect(joinsOf(graph)).toEqual(['stock -> -']);
    expect(rowsOf(graph)).toEqual(['consumer-handler-unresolved']);
  });
});

describe('pika', () => {
  it('publishes to a queue by the default exchange, and under a key on another', () => {
    const graph = blocking('channel.basic_publish(exchange="", routing_key="stock", body=b"x")', 'channel.basic_publish("orders", "order.created", json.dumps({}))', 'channel.basic_publish(exchange=name, routing_key="order.lost", body=b"")', 'channel.basic_publish(exchange="", routing_key=name, body=b"")');
    expect(joinsOf(graph)).toEqual(['run -> order.created @orders', 'run -> order.lost @null', 'run -> stock']);
    expect(rowsOf(graph)).toEqual(['channel-dynamic']);
  });

  it('keeps which exchange is bound to which (R254)', () => {
    const graph = blocking('channel.exchange_bind(destination="paid", source="orders", routing_key="order.paid")', 'channel.exchange_bind("audit", "orders")', 'channel.exchange_bind(destination="paid", source=name)');
    expect(factsOf(graph)['between']).toEqual([
      { adapter: 'nestjs-rabbitmq', from: 'orders', to: 'paid' },
      { adapter: 'nestjs-rabbitmq', from: 'orders', to: 'audit' },
      { adapter: 'nestjs-rabbitmq', from: null, to: 'paid' },
    ]);
  });

  it('consumes a queue and what is bound to it', () => {
    const graph = blocking('channel.exchange_declare(exchange="orders", exchange_type="topic")', 'channel.queue_declare(queue="stock", durable=True)', 'channel.queue_bind(queue="stock", exchange="orders", routing_key="order.#")', 'channel.basic_consume(queue="stock", on_message_callback=handle, auto_ack=True)', 'channel.start_consuming()');
    expect({ joins: joinsOf(graph), rows: rowsOf(graph) }).toEqual({ joins: ['order.# (exchange orders) -> handle', 'stock -> handle'], rows: [] });
  });

  it('knows the queue the broker named by what declared it', () => {
    const graph = blocking('channel.exchange_declare("news", "fanout")', 'result = channel.queue_declare(queue="", exclusive=True)', 'name = result.method.queue', 'channel.queue_bind(exchange="news", queue=name)', 'channel.basic_consume(name, handle)');
    expect({ joins: joinsOf(graph), rows: rowsOf(graph) }).toEqual({ joins: ['# (exchange news) -> handle'], rows: [] });
  });

  it('is read by a function written in the one that consumes', () => {
    const own = blocking('channel.queue_declare(queue="a")', 'def callback(channel, method, properties, body):', '    print(body)', 'channel.basic_consume(queue="a", on_message_callback=callback)', 'channel.start_consuming()');
    expect({ joins: joinsOf(own), rows: rowsOf(own) }).toEqual({ joins: ['a -> run.callback'], rows: [] });
    // One of two, one another function may stand for, and one that is handed over.
    const either = blocking('if name:', '    def callback(channel, method, properties, body): ...', 'else:', '    def callback(channel, method, properties, body): ...', 'channel.basic_consume("a", callback)', '@name', 'def marked(channel, method, properties, body): ...', 'channel.basic_consume("b", marked)', 'channel.basic_consume("c", name)');
    expect(joinsOf(either)).toEqual(['a -> -', 'b -> -', 'c -> -']);
    const further = graphOf(lines(PIKA, 'def main():', '    def callback(channel, method, properties, body): ...', '    def run():', '        channel = pika.BlockingConnection().channel()', '        channel.basic_consume("a", callback)', '    run()'));
    expect(joinsOf(further)).toEqual(['a -> main.callback']);
  });

  it.each([
    ['the body', 'body', 'type:stock#Order'],
    ['the body as text', 'body.decode()', 'type:stock#Order'],
    ['a header', 'properties.headers["key"]', undefined],
    ['the key', 'method.routing_key', undefined],
    ['a part of the body', 'body.order', undefined],
    ['another of the three', 'method', undefined],
  ])('is of the model that is made of %s', (_what, from, expected) => {
    const model = lines('from pydantic import BaseModel', 'class Order(BaseModel):', '    id: int');
    const handed = graphOf(lines(PIKA, model, 'def handle(channel, method, properties, body):', `    Order.model_validate_json(${from})`, 'channel = pika.BlockingConnection().channel()', 'channel.basic_consume("a", handle)'));
    const looped = graphOf(lines(PIKA, model, 'def run():', '    channel = pika.BlockingConnection().channel()', '    for method, properties, body in channel.consume("a"):', `        Order.model_validate_json(${from})`));
    for (const graph of [handed, looped]) expect(graph.edges.find(({ type, from: entry }) => type === 'handles' && entry.startsWith('entry:'))?.meta?.['body']).toBe(expected);
  });

  it('is of the model that is made of the body of aio-pika, and of nothing else', () => {
    const bodyOf = (from: string): unknown =>
      graphOf(lines(AIO, 'async def handle(message):', `    Order.model_validate_json(${from})`, 'async def run():', '    connection = await aio_pika.connect("x")', '    channel = await connection.channel()', '    queue = await channel.declare_queue("a")', '    await queue.consume(handle)')).edges.find(({ type, from: entry }) => type === 'handles' && entry.startsWith('entry:'))?.meta?.['body'];
    expect(['message.body', 'message.body.decode()', 'message.headers["key"]', 'message.routing_key', 'message.value'].map(bodyOf)).toEqual(['type:stock#Order', 'type:stock#Order', undefined, undefined, undefined]);
  });

  it('is not sure of a binding that is taken away again', () => {
    const DECLARED = ['channel.exchange_declare("orders", "direct")', 'channel.queue_bind("a", "orders", "x")', 'channel.queue_bind("a", "orders", "y")'];
    const graph = blocking(...DECLARED, 'channel.queue_unbind("a", "orders", "x")', 'channel.basic_consume("a", handle)');
    expect({ joins: joinsOf(graph), rows: rowsOf(graph) }).toEqual({ joins: ['a -> handle', 'x -> handle ?', 'y -> handle'], rows: ['queue-binding-unread'] });
    // Another service reads them from here, and takes each for certain.
    expect(factsOf(graph)['bindings']?.map(({ key }) => key)).toEqual(['y']);
    const unread = blocking(...DECLARED, 'channel.queue_unbind("a", "orders", name)', 'channel.basic_consume("a", handle)');
    expect(joinsOf(unread)).toEqual(['a -> handle', 'x -> handle ?', 'y -> handle ?']);
    const other = blocking(...DECLARED, 'channel.queue_unbind("b", "orders", "x")', 'channel.basic_consume("a", handle)');
    expect(joinsOf(other)).toEqual(['a -> handle', 'x -> handle', 'y -> handle']);
    const aio = connected('exchange = await channel.declare_exchange("orders", ExchangeType.DIRECT)', 'queue = await channel.declare_queue("a")', 'await queue.bind(exchange, "x")', 'await queue.unbind(exchange, "x")', 'await queue.consume(handle)');
    expect(joinsOf(aio)).toEqual(['a -> handle', 'x -> handle ?']);
  });

  it('is read by a loop over consume, a lambda, and a method of the object', () => {
    const graph = graphOf(
      lines(
        PIKA,
        'class Worker:',
        '    def __init__(self, channel: pika.adapters.blocking_connection.BlockingChannel):',
        '        self.channel = channel',
        '    def start(self):',
        '        self.channel.basic_consume("a", self.handle)',
        '        self.channel.basic_consume("b", lambda ch, method, props, body: self.handle(ch, method, props, body))',
        '    def handle(self, ch, method, props, body): ...',
        '    def loop(self):',
        '        for method, props, body in self.channel.consume("c"):',
        '            print(body)',
      ),
    );
    expect(joinsOf(graph)).toEqual(['a -> Worker.handle', 'b -> Worker.start', 'c -> Worker.loop']);
  });

  it('says nothing of a publish or a consume on anything else', () => {
    const graph = graphOf(lines(PIKA, 'class Shop:', '    def consume(self, queue): ...', '    def basic_publish(self, exchange, routing_key): ...', 'def run(shop: Shop, any):', '    shop.consume("a")', '    shop.basic_publish("a", "b")', '    any.basic_publish("a", "b")', '    any.bind("x", "y")'));
    expect({ joins: joinsOf(graph), rows: rowsOf(graph).filter((reason) => reason !== 'call-dynamic-receiver') }).toEqual({ joins: [], rows: [] });
  });

  it('keeps nothing of the address of a broker', () => {
    expect(JSON.stringify([blocking('channel.basic_publish("", "stock", b"")', 'channel.basic_publish("", "amqp://shop:hunter2@rabbit/", b"")'), connected('await channel.default_exchange.publish(Message(b""), "stock")')])).not.toMatch(/hunter2/);
  });
});
