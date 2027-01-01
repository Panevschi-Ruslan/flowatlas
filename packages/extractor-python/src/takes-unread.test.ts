/** What is said of a consumer that takes one channel by its name and another by a name that was not read (R254). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { takesUnread } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-takes-unread-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Each channel with what takes it, `?` behind one that takes more than was read; and the reasons of the rows. */
const takenIn = (...source: readonly string[]) => {
  const dir = mkdtempSync(join(scratch, 'service-'));
  writeFileSync(join(dir, 'main.py'), `${source.join('\n')}\n`);
  const { nodes, edges, unresolved } = extractPythonRepo({ rootDir: dir, service: 'stock' }).graph;
  const taken = edges.flatMap(({ type, from, to }) => {
    const node = nodes.find(({ id }) => id === to);
    return type !== 'consumes' || node === undefined ? [] : [`${from.replace('channel:', '')} -> ${node.label}${takesUnread(node) ? ' ?' : ''}`];
  });
  return { taken: taken.sort(), rows: [...new Set(unresolved.map(({ reason }) => reason))].filter((reason) => reason !== 'payload-type-unknown').sort() };
};

const KAFKA = ['from confluent_kafka import Consumer', 'def run(name):', '    consumer = Consumer({})'];
const POLL = ['    while True:', '        consumer.poll(1.0)'];
const REDIS = ['import redis', 'def run(name):', '    pubsub = redis.Redis().pubsub()'];
const LISTEN = ['    for message in pubsub.listen(): ...'];
const PIKA =['import pika', 'def handle(channel, method, properties, body): ...', 'def run(name):', '    channel = pika.BlockingConnection(pika.ConnectionParameters("rabbit")).channel()'];

describe('a consumer with a name that was read and one that was not', () => {
  it.each<[string, readonly string[], readonly string[]]>([
    ['in one list', [...KAFKA, '    consumer.subscribe(["quiet", name])', ...POLL], ['quiet -> run ?']],
    ['on Redis', [...REDIS, '    pubsub.subscribe("quiet", name)', ...LISTEN], ['quiet -> run ?']],
    ['by two calls, the read one first', [...REDIS, '    pubsub.subscribe("quiet")', '    pubsub.subscribe(name)', ...LISTEN], ['quiet -> run ?']],
    ['by two calls, the read one last', [...REDIS, '    pubsub.subscribe(name)', '    pubsub.subscribe("quiet")', ...LISTEN], ['quiet -> run ?']],
    ['on a decorator', ['from faststream.kafka import KafkaBroker', 'from settings import NAME', 'broker = KafkaBroker()', '@broker.subscriber("quiet", NAME)', 'async def on(message): ...'], ['quiet -> on ?']],
    ['of an empty one in a list', [...KAFKA, '    consumer.subscribe(["", "quiet", name])', ...POLL], ['quiet -> run ?']],
    ['of an empty one alone', [...KAFKA, '    consumer.subscribe([""])', ...POLL], []],
    ['of an empty one on Redis', [...REDIS, '    pubsub.subscribe("", "quiet")', ...LISTEN], ['quiet -> run ?']],
    ['of an empty one on a decorator', ['from faststream.kafka import KafkaBroker', 'broker = KafkaBroker()', '@broker.subscriber("quiet", "")', 'async def on(message): ...'], ['quiet -> on ?']],
    ['of an empty one that is published to', ['import redis', 'def run():', '    redis.Redis().publish("", "x")'], []],
  ])('says so %s', (_, source, taken) => {
    expect(takenIn(...source)).toEqual({ taken, rows: ['channel-dynamic'] });
  });

  it('says so of a queue bound by a key that was not read', () => {
    const bound = [...PIKA, '    channel.exchange_declare("orders", "direct")', '    channel.queue_bind("quiet", "orders", name)', '    channel.basic_consume("quiet", handle)'];
    expect(takenIn(...bound)).toEqual({ taken: ['quiet -> handle ?'], rows: ['queue-binding-unread'] });
  });

  it('says nothing where all were read, or none, or the other is of another function', () => {
    expect(takenIn(...KAFKA, '    consumer.subscribe(["quiet", "loud"])', ...POLL).taken).toEqual(['loud -> run', 'quiet -> run']);
    expect(takenIn(...KAFKA, '    consumer.subscribe([name])', ...POLL).taken).toEqual([]);
    expect(takenIn('import redis', 'def one(message): ...', 'def other(message): ...', 'def run(name):', '    pubsub = redis.Redis().pubsub()', '    pubsub.subscribe(**{"quiet": one, name: other})', '    pubsub.run_in_thread()').taken).toEqual(['quiet -> one']);
  });
});
