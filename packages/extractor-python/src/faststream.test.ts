import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-faststream-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const HEAD = [
  'from typing import Annotated',
  'from faststream import Context, Depends, FastStream, Logger',
  'from faststream.kafka import KafkaBroker, KafkaRouter',
  'from faststream.rabbit import ExchangeType, RabbitBroker, RabbitExchange, RabbitQueue',
  'from faststream.redis import PubSub, RedisBroker',
  'from pydantic import BaseModel',
  'class Order(BaseModel):',
  '    id: int',
  'kafka = KafkaBroker("kafka:9092")',
  'rabbit = RabbitBroker("amqp://shop:hunter2@rabbit/")',
  'cache = RedisBroker("redis://:hunter2@redis/0")',
  'orders = RabbitExchange("orders", type=ExchangeType.TOPIC)',
];

let made = 0;
const graphOf = (...body: readonly string[]): RepoGraph => {
  made += 1;
  const dir = mkdtempSync(join(scratch, `${made}-`));
  writeFileSync(join(dir, 'requirements.txt'), 'pydantic==2.11.0\n');
  writeFileSync(join(dir, 'main.py'), `${[...HEAD, ...body].join('\n')}\n`);
  return extractPythonRepo({ rootDir: dir, service: 'stock' }).graph;
};

/** `run -> news`, `news -> run`, each with `?` where it is a guess. */
const joinsOf = (graph: RepoGraph): readonly string[] => {
  const name = (id: string): string => id.slice(id.lastIndexOf(':') + 1);
  const channel = (id: string): string => id.replace(/^channel:/, '');
  const sure = (confidence: string): string => (confidence === 'static' ? '' : ' ?');
  return graph.edges
    .flatMap((edge) => {
      if (edge.type === 'emits') return graph.edges.filter(({ to, type }) => to === edge.from && type === 'calls').map(({ from }) => `${name(from)} -> ${channel(edge.to)}${sure(edge.confidence)}`);
      if (edge.type !== 'consumes') return [];
      return graph.edges.filter(({ from, type }) => from === edge.to && type === 'handles').map(({ to }) => `${channel(edge.from)} -> ${name(to)}${sure(edge.confidence)}`);
    })
    .sort();
};
const rowsOf = (graph: RepoGraph): readonly string[] => graph.unresolved.map(({ reason }) => reason).filter((reason) => reason !== 'payload-type-unknown').sort();
const read = (...body: readonly string[]): { readonly joins: readonly string[]; readonly rows: readonly string[] } => {
  const graph = graphOf(...body);
  return { joins: joinsOf(graph), rows: rowsOf(graph) };
};

describe('what FastStream hands a function', () => {
  it.each([
    ['topics of Kafka', '@kafka.subscriber("a", "b", group_id="stock")', ['a -> on', 'b -> on']],
    ['a pattern of Kafka', '@kafka.subscriber(pattern="orders\\\\..*")', ['/^(?:orders\\..*)/ -> on']],
    ['a queue', '@rabbit.subscriber("stock")', ['stock -> on']],
    ['a queue bound under its name', '@rabbit.subscriber(RabbitQueue("order.*"), orders)', ['order.* (exchange orders) -> on', 'order.* -> on']],
    ['a queue bound under a key', '@rabbit.subscriber(RabbitQueue("stock", routing_key="order.*"), orders)', ['order.* (exchange orders) -> on', 'stock -> on']],
    ['a queue on an exchange by its name, which is direct', '@rabbit.subscriber("stock", "paid")', ['stock -> on']],
    ['a channel of Redis', '@cache.subscriber("news")', ['news -> on']],
    ['a pattern of Redis', '@cache.subscriber(PubSub("news.*", pattern=True))', ['news.* -> on']],
    ['a channel by keyword', '@cache.subscriber(channel="news")', ['news -> on']],
  ])('%s', (_what, decorator, joins) => {
    expect(read(decorator, 'async def on(message): ...')).toEqual({ joins, rows: [] });
  });

  it('takes no list or stream of Redis for a channel', () => {
    expect(read('@cache.subscriber(list="jobs")', 'async def one(message): ...', '@cache.subscriber(stream="jobs")', 'async def two(message): ...')).toEqual({ joins: [], rows: [] });
  });

  it('has a row for a name with a part left open, one not read, and one on a router', () => {
    expect(
      read('import os', 'router = KafkaRouter(prefix="shop.")', '@kafka.subscriber("orders.{id}")', 'async def one(message): ...', '@kafka.subscriber(f"orders.{os.getpid()}")', 'async def two(message): ...', '@router.subscriber("orders")', 'async def three(message): ...'),
    ).toEqual({ joins: [], rows: ['channel-dynamic', 'channel-dynamic', 'channel-dynamic'] });
  });

  it('says nothing of a decorator of anything else', () => {
    expect(read('class Board:', '    def subscriber(self, name): ...', 'board = Board()', '@board.subscriber("a")', 'def on(message): ...')).toEqual({ joins: [], rows: [] });
  });

  it.each([
    ['its one parameter', 'order: Order', 'type:stock#Order'],
    ['beside what is put in', 'order: Order, logger: Logger, key: str = Context("message.key"), user: Annotated[str, Depends(print)] = None', 'type:stock#Order'],
    ['no model', 'order: dict', undefined],
    ['two of them', 'order: Order, other: Order', undefined],
  ])('reads the type of %s', (_what, parameters, expected) => {
    const graph = graphOf('@kafka.subscriber("a")', `async def on(${parameters}): ...`);
    expect(graph.edges.find(({ type, from }) => type === 'handles' && from.startsWith('entry:'))?.meta?.['body']).toBe(expected);
  });
});

describe('what is published by FastStream', () => {
  it.each([
    ['a topic', 'await kafka.publish(order, "orders.created")', 'run -> orders.created'],
    ['a topic by keyword', 'await kafka.publish(order, topic="orders.created")', 'run -> orders.created'],
    ['a queue', 'await rabbit.publish(order, "stock")', 'run -> stock'],
    ['a key on an exchange', 'await rabbit.publish(order, exchange=orders, routing_key="order.created")', 'run -> order.created'],
    ['a channel', 'await cache.publish(order, channel="news")', 'run -> news'],
  ])('to %s', (_what, line, expected) => {
    const graph = graphOf('async def run(order: Order):', `    ${line}`);
    expect({ joins: joinsOf(graph), rows: rowsOf(graph) }).toEqual({ joins: [expected], rows: [] });
    expect(graph.edges.find(({ type }) => type === 'emits')?.params).toEqual(['type:stock#Order']);
  });

  it('is what a function gives back, by a decorator or by a publisher that is kept', () => {
    const graph = graphOf('paid = kafka.publisher("orders.paid")', '@kafka.subscriber("orders.created")', '@kafka.publisher("orders.seen")', 'async def on(order: Order) -> Order: ...', '@paid', '@kafka.subscriber("b")', 'async def other(order: Order): ...', 'async def run(order: Order):', '    await paid.publish(order)');
    expect({ joins: joinsOf(graph), rows: rowsOf(graph) }).toEqual({ joins: ['b -> other', 'on -> orders.seen', 'orders.created -> on', 'other -> orders.paid', 'run -> orders.paid'], rows: [] });
    expect(graph.edges.find(({ type, to }) => type === 'emits' && to === 'channel:orders.seen')?.params).toEqual(['type:stock#Order']);
  });

  it('declares the exchange as RabbitMQ is told of it', () => {
    const graph = graphOf('async def run(order: Order):', '    await rabbit.publish(order, exchange=orders, routing_key="order.created")');
    expect(graph.nodes.find(({ type }) => type === 'repo')?.meta?.['exchangeFacts']).toMatchObject({ exchanges: [{ exchange: 'orders', type: 'topic', route: 'pattern' }] });
    expect(graph.nodes.find(({ type }) => type === 'producer')?.meta).toMatchObject({ adapter: 'nestjs-rabbitmq', client: 'faststream', exchange: 'orders' });
    expect(JSON.stringify(graph)).not.toMatch(/hunter2/);
  });
});
