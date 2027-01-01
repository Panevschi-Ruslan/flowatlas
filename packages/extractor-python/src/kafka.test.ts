import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-kafka-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (files: Record<string, string>): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries({ 'requirements.txt': 'pydantic==2.11.0', ...files })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'stock' }).graph;
};

const HEAD = [
  'import json',
  'import os',
  'from aiokafka import AIOKafkaConsumer, AIOKafkaProducer',
  'from pydantic import BaseModel',
  'from pydantic_settings import BaseSettings',
  'class Settings(BaseSettings):',
  '    paid_topic: str = "orders.paid"',
  '    lost_topic: str',
  '    broker_password: str = "orders.hidden"',
  'settings = Settings()',
  'class Order(BaseModel):',
  '    id: int',
  'CREATED = "orders.created"',
  'TOPICS = ["orders.created", "orders.paid"]',
  '',
].join('\n');

/** `run -> orders.created`, `orders.created -> run`, each with `?` behind it where it is a guess; a consumer nobody reads leads to `-`. */
const joinsOf = (graph: RepoGraph): readonly string[] => {
  const channel = (id: string): string => id.replace(/^channel:/, '');
  const name = (id: string): string => id.slice(id.lastIndexOf(':') + 1);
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

const read = (source: string, more: Record<string, string> = {}): { readonly joins: readonly string[]; readonly rows: readonly string[]; readonly graph: RepoGraph } => {
  const graph = graphOf({ 'main.py': `${HEAD}${source}`, ...more });
  return { graph, joins: joinsOf(graph), rows: graph.unresolved.map(({ reason }) => reason).filter((reason) => reason !== 'payload-type-unknown').sort() };
};

const lines = (...all: readonly string[]): string => all.join('\n');

describe('what aiokafka publishes', () => {
  it.each([
    ['a text', 'await producer.send("orders.created", b"x")', 'orders.created'],
    ['a constant, and waits', 'await producer.send_and_wait(CREATED, b"x")', 'orders.created'],
    ['a name by keyword', 'await producer.send(value=b"x", topic=CREATED)', 'orders.created'],
    ['text put together', 'await producer.send(f"{CREATED}.v1", b"x")', 'orders.created.v1'],
    ['a batch', 'await producer.send_batch(producer.create_batch(), "orders.created", partition=0)', 'orders.created'],
  ])('%s', (_what, line, topic) => {
    expect(read(lines('async def run():', '    producer = AIOKafkaProducer(bootstrap_servers="kafka:9092")', `    ${line}`))).toMatchObject({ joins: [`run -> ${topic}`], rows: [] });
  });

  it.each<[string, string, readonly string[]]>([
    ['itself', 'Topic.PAID', ['run -> orders.paid']],
    ['its value', 'Topic.PAID.value', ['run -> orders.paid']],
    ['its value in text', 'f"{Topic.PAID.value}.v1"', ['run -> orders.paid.v1']],
    ['text beside it', '"eu." + Topic.PAID', ['run -> eu.orders.paid']],
    ['str() of it', 'str(Topic.PAID)', []],
    ['text it is put in', 'f"{Topic.PAID}"', []],
    ['text it is put in by format', '"{}.v1".format(Topic.PAID)', []],
    ['text it is put in by %', '"%s.v1" % Topic.PAID', []],
    ['str() of its value', 'str(Topic.PAID.value)', ['run -> orders.paid']],
    ['str() of one kept under a name', 'str(KEPT)', []],
    ['str() of a StrEnum', 'str(Plain.PAID)', ['run -> orders.paid']],
    ['text a StrEnum is put in', 'f"{Plain.PAID}.v1"', ['run -> orders.paid.v1']],
    ['str() of one that says it is its value', 'f"{Said.PAID}"', ['run -> orders.paid']],
    ['str() of one that says something else', 'str(Odd.PAID)', []],
  ])('one of an enumeration, by %s', (_what, value, joins) => {
    const { joins: found, rows } = read(
      lines(
        'from enum import Enum, StrEnum',
        'class Topic(str, Enum):',
        '    PAID = "orders.paid"',
        'KEPT = Topic.PAID',
        'class Plain(StrEnum):',
        '    PAID = "orders.paid"',
        'class Said(str, Enum):',
        '    PAID = "orders.paid"',
        '    def __str__(self):',
        '        return str(self.value)',
        'class Odd(str, Enum):',
        '    PAID = "orders.paid"',
        '    def __str__(self):',
        '        return self.name',
        'producer = AIOKafkaProducer()',
        'async def run():',
        `    await producer.send(${value}, b"x")`,
      ),
    );
    expect({ joins: found, rows }).toEqual({ joins, rows: joins.length === 0 ? ['channel-dynamic'] : [] });
  });

  it('two texts of digits beside each other, and no sum of two numbers', () => {
    const { joins, rows } = read(lines('ONE = 30', 'producer = AIOKafkaProducer()', 'async def run():', '    await producer.send("30" + "49", b"x")', '    await producer.send(str(ONE) + "50", b"x")', '    await producer.send(str(ONE + 49), b"x")'));
    expect({ joins, rows }).toEqual({ joins: ['run -> 3049', 'run -> 3050'], rows: ['channel-dynamic'] });
  });

  it('never by a setting of how it signs in', () => {
    const { graph, joins } = read(lines('SASL = os.getenv("KAFKA_SASL", "orders.hidden")', 'class More(BaseSettings):', '    sasl: str = "orders.hidden"', 'more = More()', 'producer = AIOKafkaProducer()', 'async def run():', '    await producer.send(SASL, b"x")', '    await producer.send(more.sasl, b"x")', '    await producer.send("password=orders.hidden", b"x")', '    await producer.send(os.getenv("KAFKA_SASL_MECHANISM", "plain"), b"x")'));
    expect(joins).toEqual(['run -> plain ?']);
    expect(JSON.stringify(graph)).not.toContain('orders.hidden');
  });

  it('knows the producer by its annotation, by what keeps it, and by what gives it', () => {
    const { joins, rows } = read(
      lines(
        'producer = None',
        'async def start():',
        '    global producer',
        '    producer = AIOKafkaProducer()',
        'async def kept():',
        '    await producer.send("a", b"")',
        'async def typed(to: AIOKafkaProducer):',
        '    await to.send("b", b"")',
        'class Bus:',
        '    def __init__(self):',
        '        self.producer: AIOKafkaProducer | None = None',
        '    async def start(self):',
        '        self.producer = AIOKafkaProducer()',
        '    async def own(self):',
        '        await self.producer.send("c", b"")',
        'def make():',
        '    return AIOKafkaProducer()',
        'async def given():',
        '    await make().send("d", b"")',
        'async def entered():',
        '    async with AIOKafkaProducer() as one:',
        '        await one.send("e", b"")',
        'async def either(is_safe):',
        '    if is_safe:',
        '        one = AIOKafkaProducer(security_protocol="SSL")',
        '    else:',
        '        one = AIOKafkaProducer()',
        '    await one.send("f", b"")',
        'class Own(AIOKafkaProducer):',
        '    pass',
        'async def built(own: Own):',
        '    await own.send("g", b"")',
      ),
    );
    expect(joins).toEqual(['Bus.own -> c', 'built -> g', 'either -> f', 'entered -> e', 'given -> d', 'kept -> a', 'typed -> b']);
    expect(rows).toEqual([]);
  });

  it('says nothing of a send on anything else', () => {
    const { joins, rows } = read(
      lines(
        'class Mailer:',
        '    def send(self, topic, value): ...',
        'class Loud(AIOKafkaProducer):',
        '    async def send(self, topic, value): ...',
        'async def run(socket, mailer: Mailer, loud: Loud):',
        '    await socket.send("orders.created")',
        '    mailer.send("orders.created", 1)',
        '    await loud.send("orders.created", 1)',
      ),
    );
    expect({ joins, rows: rows.filter((reason) => reason !== 'call-dynamic-receiver') }).toEqual({ joins: [], rows: [] });
  });

  it('names no channel where there is more than one value, or none that is read', () => {
    const { joins, rows, graph } = read(
      lines(
        'async def run(producer: AIOKafkaProducer, region, is_paid):',
        '    await producer.send(f"orders.{region}", b"")',
        '    await producer.send("orders.paid" if is_paid else CREATED, b"")',
        '    topic = "orders.paid"',
        '    if is_paid:',
        '        topic = "orders.lost"',
        '    await producer.send(topic, b"")',
        '    for each in TOPICS:',
        '        await producer.send(each, b"")',
        '    await producer.send(*region)',
      ),
    );
    expect(joins).toEqual([]);
    expect(rows).toEqual(Array.from({ length: 5 }, () => 'channel-dynamic'));
    expect(graph.nodes.filter(({ type }) => type === 'producer').map(({ label }) => label)).toEqual(Array.from({ length: 5 }, () => 'message ?'));
  });

  it('draws one for each caller that says the topic, one step up', () => {
    const { joins, rows } = read(
      lines(
        'class Bus:',
        '    def __init__(self, producer: AIOKafkaProducer):',
        '        self.producer = producer',
        '    async def emit(self, topic, body):',
        '        await self.producer.send(topic, body)',
        'async def created(bus: Bus):',
        '    await bus.emit("orders.created", b"")',
        'async def paid(bus: Bus):',
        '    await bus.emit("orders.paid", b"")',
        'async def lost(bus: Bus, name):',
        '    await bus.emit(name, b"")',
      ),
    );
    expect(joins).toEqual(['created -> orders.created ?', 'paid -> orders.paid ?']);
    expect(rows).toEqual(['channel-dynamic']);
  });

  it('is the function that sends where only the producer is handed over', () => {
    const { joins, rows } = read(
      lines('async def emit(producer):', '    await producer.send("orders.created", b"")', 'async def one():', '    await emit(AIOKafkaProducer())', 'async def two():', '    await emit(AIOKafkaProducer())'),
    );
    expect({ joins, rows }).toEqual({ joins: ['emit -> orders.created'], rows: [] });
  });

  it('takes the default of a setting for a guess, and leaves one with none to the environment', () => {
    const { joins, rows, graph } = read(
      lines(
        'async def run(producer: AIOKafkaProducer):',
        '    await producer.send(settings.paid_topic, b"")',
        '    await producer.send(os.environ["STOCK_TOPIC"], b"")',
        '    await producer.send(settings.lost_topic, b"")',
        '    await producer.send(settings.broker_password, b"")',
      ),
    );
    expect(joins).toEqual(['run -> orders.paid ?']);
    expect(rows).toEqual(['channel-dynamic', 'channel-from-environment', 'channel-from-environment', 'channel-from-environment']);
    const awaiting = graph.nodes.flatMap(({ meta }) => (meta?.['awaiting'] === undefined ? [] : [meta['awaiting']]));
    expect(awaiting).toEqual([[{ parts: [{ environment: 'STOCK_TOPIC' }] }], [{ parts: [{ environment: 'LOST_TOPIC' }] }]]);
    expect(JSON.stringify(graph)).not.toContain('orders.hidden');
  });

  it.each([
    ['a sum in it', ['PART = 1 + 1', 'NAME = f"orders.{PART}"']],
    ['an attribute given again under a condition', ['class Names:', '    topic = "orders.created"', '    if os.environ.get("X"):', '        topic = "orders.paid"', 'NAME = Names.topic']],
    ['an attribute that is added to', ['class Names:', '    topic = "orders"', '    topic += ".created"', 'NAME = Names.topic']],
  ])('does not take a name for another, with %s', (_what, source) => {
    expect(read(lines(...source, 'async def run(producer: AIOKafkaProducer):', '    await producer.send(NAME, b"")'))).toMatchObject({ joins: [], rows: ['channel-dynamic'] });
  });

  it('reads a property, whatever is kept under its name', () => {
    const { joins } = read(
      lines('class Bus:', '    def __init__(self, producer: AIOKafkaProducer):', '        self.producer = producer', '        self.topic = "orders.created"', '    @property', '    def topic(self):', '        return "orders.paid"', '    @topic.setter', '    def topic(self, value): ...', '    async def emit(self):', '        await self.producer.send(self.topic, b"")'),
    );
    expect(joins).toEqual(['Bus.emit -> orders.paid']);
  });

  it('has a row where a caller hands over what sends and none says the topic', () => {
    const { joins, rows } = read(lines('def emit(to, name):', '    to.send(name, b"")', 'def run(name):', '    emit(AIOKafkaProducer(), name)'));
    expect({ joins, rows }).toEqual({ joins: [], rows: ['channel-dynamic'] });
  });

  it('says how many callers it does not go through', () => {
    const { joins, graph } = read(lines('producer = AIOKafkaProducer()', 'def emit(name):', '    producer.send(name, b"")', ...Array.from({ length: 203 }, (_, i) => `def go${i}(): emit("a${i}")`)));
    expect(joins).toHaveLength(200);
    const messages = graph.unresolved.filter(({ reason }) => reason === 'channel-dynamic').map(({ message }) => message);
    expect(messages).toEqual([expect.stringContaining('3 calls of that were left out, since only the first 200 are read')]);
    expect(messages.join()).not.toContain('in a form that is read');
  });

  it('says it apart from those that do not say the channel', () => {
    const { graph } = read(lines('import sys', 'producer = AIOKafkaProducer()', 'def emit(name):', '    producer.send(name, b"")', 'def odd(): emit(sys.argv[1])', ...Array.from({ length: 201 }, (_, i) => `def go${i}(): emit("a${i}")`)));
    expect(graph.unresolved.filter(({ reason }) => reason === 'channel-dynamic').map(({ message }) => message)).toEqual([expect.stringContaining('One call of the function'), expect.stringContaining('2 calls of that were left out')]);
  });

  it('has a row for what is sent as the module is imported', () => {
    const { joins, rows } = read(lines('producer = AIOKafkaProducer()', 'producer.send("orders.created", b"")'));
    expect({ joins, rows }).toEqual({ joins: [], rows: ['channel-dynamic'] });
  });

  it('keeps nothing of the address of a broker', () => {
    const { graph } = read(lines('async def run():', '    producer = AIOKafkaProducer(bootstrap_servers="kafka://shop:hunter2@kafka:9092", sasl_plain_password="hunter2")', '    await producer.send("kafka://shop:hunter2@kafka/orders", b"")', '    await producer.send("orders.created", b"")'));
    expect(joinsOf(graph)).toEqual(['run -> orders.created']);
    expect(JSON.stringify(graph)).not.toMatch(/hunter2/);
  });
});

describe('what aiokafka consumes', () => {
  it.each([
    ['a loop', lines('    consumer = AIOKafkaConsumer("orders.created", CREATED + ".v1", group_id="stock")', '    async for message in consumer:', '        print(message.value)')],
    ['one at a time', lines('    consumer = AIOKafkaConsumer(group_id="stock")', '    consumer.subscribe(["orders.created", f"{CREATED}.v1"])', '    while True:', '        message = await consumer.getone()')],
    ['many at a time', lines('    consumer = AIOKafkaConsumer(*["orders.created", "orders.created.v1"])', '    batches = await consumer.getmany(timeout_ms=100)')],
    ['entered by a with', lines('    async with AIOKafkaConsumer("orders.created", "orders.created.v1") as consumer:', '        async for message in consumer:', '            print(message)')],
  ])('%s', (_what, body) => {
    expect(read(lines('async def run():', body))).toMatchObject({ joins: ['orders.created -> run', 'orders.created.v1 -> run'], rows: [] });
  });

  it('reads the topics of a list by its name, and a consumer that is handed over', () => {
    const { joins, rows } = read(
      lines(
        'async def work(consumer):',
        '    async for message in consumer:',
        '        print(message)',
        'async def main():',
        '    await work(AIOKafkaConsumer(*TOPICS))',
        'class Worker:',
        '    def __init__(self, topic):',
        '        self.consumer = AIOKafkaConsumer(topic)',
        '    async def run(self):',
        '        async for message in self.consumer:',
        '            print(message)',
        'async def both():',
        '    await Worker("a").run()',
        '    await Worker("b").run()',
      ),
    );
    expect(joins).toEqual(['a -> Worker.run ?', 'b -> Worker.run ?', 'orders.created -> work ?', 'orders.paid -> work ?']);
    expect(rows).toEqual([]);
  });

  it('tells two consumers of one maker apart', () => {
    const { joins } = read(
      lines(
        'def make(topic):',
        '    return AIOKafkaConsumer(topic)',
        'async def one():',
        '    async for message in make("a"):',
        '        print(message)',
        'async def two():',
        '    consumer = make("b")',
        '    consumer.subscribe(["c"])',
        '    async for message in consumer:',
        '        print(message)',
      ),
    );
    // What it was made with is gone once it subscribes to something else.
    expect(joins).toEqual(['a -> one', 'c -> two']);
  });

  describe('told twice what it takes', () => {
    const MADE = 'consumer = AIOKafkaConsumer()';
    const LOOP = ['async for message in consumer:', '    print(message)'];
    const run = (...body: readonly string[]): readonly string[] => ['async def run(flag=False):', ...body.map((line) => `    ${line}`)];

    it.each<[string, readonly string[], readonly string[], readonly string[]]>([
      ['takes the last', run(MADE, 'consumer.subscribe(["a"])', 'consumer.subscribe(["b"])', ...LOOP), ['b -> run'], []],
      ['no longer takes what it was made with', run('consumer = AIOKafkaConsumer("a")', 'await consumer.start()', 'consumer.subscribe(["b"])', ...LOOP), ['b -> run'], []],
      ['takes the last in a try', run(MADE, 'consumer.subscribe(["a"])', 'try:', '    consumer.subscribe(["b"])', ...LOOP.map((line) => `    ${line}`), 'finally:', '    await consumer.stop()'), ['b -> run'], []],
      ['takes what it had where it is read first', run(MADE, 'consumer.subscribe(["a"])', ...LOOP, 'consumer.subscribe(["b"])'), ['a -> run'], []],
      ['takes one or the other of two branches', run(MADE, 'if flag:', '    consumer.subscribe(["a"])', 'else:', '    consumer.subscribe(["b"])', ...LOOP), ['a -> run ?', 'b -> run ?'], ['channel-dynamic']],
      ['may take another in a branch', run(MADE, 'consumer.subscribe(["a"])', 'if flag:', '    consumer.subscribe(["b"])', ...LOOP), ['a -> run ?', 'b -> run ?'], ['channel-dynamic']],
      ['loses what a branch said by a later line', run(MADE, 'if flag:', '    consumer.subscribe(["a"])', 'consumer.subscribe(["b"])', ...LOOP), ['b -> run'], []],
      ['may take another as it is read', run(MADE, 'consumer.subscribe(["a"])', LOOP[0] ?? '', '    consumer.subscribe(["b"])'), ['a -> run ?', 'b -> run ?'], ['channel-dynamic']],
      ['takes the same twice', run(MADE, 'consumer.subscribe(["a"])', 'if flag:', '    consumer.subscribe(["a"])', ...LOOP), ['a -> run'], []],
      ['takes the last where nothing is seen reading it', run('consumer = AIOKafkaConsumer("a")', 'consumer.subscribe(["b"])', 'consumer.subscribe(["c"])'), ['c -> -'], ['consumer-handler-unresolved']],
      ['may take nothing any more', run('consumer = AIOKafkaConsumer("a")', 'consumer.unsubscribe()', ...LOOP), ['a -> run ?'], ['channel-dynamic']],
      ['takes what it is told after all was taken back', run('consumer = AIOKafkaConsumer("a")', 'consumer.unsubscribe()', 'consumer.subscribe(["b"])', ...LOOP), ['b -> run'], []],
      ['took it until it was taken back', run(MADE, 'consumer.subscribe(["a"])', ...LOOP, 'consumer.unsubscribe()'), ['a -> run'], []],
      ['takes nothing where the next line takes it back', ['consumer = AIOKafkaConsumer("a")', 'consumer.unsubscribe()', 'async def run():', ...LOOP.map((line) => `    ${line}`)], ['a -> run ?'], ['channel-dynamic']],
      ['takes it where another method takes it back in the end', ['class Worker:', '    def __init__(self):', '        self.consumer = AIOKafkaConsumer("a")', '    async def run(self):', '        async for message in self.consumer:', '            print(message)', '    def stop(self):', '        self.consumer.unsubscribe()'], ['a -> Worker.run'], []],
      ['may be read in between', run('consumer = AIOKafkaConsumer("a")', 'await somewhere(consumer)', 'consumer.subscribe(["b"])'), ['a -> - ?', 'b -> - ?'], ['channel-dynamic', 'consumer-handler-unresolved']],
      [
        'may be told by another method',
        ['class Worker:', '    def __init__(self):', '        self.consumer = AIOKafkaConsumer()', '    def more(self):', '        self.consumer.subscribe(["a"])', '    async def run(self):', '        self.consumer.subscribe(["b"])', '        async for message in self.consumer:', '            print(message)'],
        ['a -> Worker.run ?', 'b -> Worker.run ?'],
        ['channel-dynamic'],
      ],
      [
        'may be told by another method it calls in between',
        ['class Worker:', '    def __init__(self):', '        self.consumer = AIOKafkaConsumer()', '    async def run(self):', '        self.consumer.subscribe(["b"])', '        self.more()', '        async for message in self.consumer:', '            print(message)', '    def more(self):', '        self.consumer.subscribe(["a"])'],
        ['a -> Worker.run ?', 'b -> Worker.run ?'],
        ['channel-dynamic'],
      ],
    ])('%s', (_what, body, joins, rows) => {
      expect(read(lines(...body))).toMatchObject({ joins, rows });
    });

    it('is told and read many times in one function in no time', () => {
      const many = Array.from({ length: 600 }, (_, i) => [`    consumer.subscribe(["t${i}"])`, '    consumer.poll(1.0)']).flat();
      const start = performance.now();
      const graph = graphOf({ 'main.py': lines('from confluent_kafka import Consumer', 'def run():', '    consumer = Consumer({})', ...many) });
      expect(performance.now() - start).toBeLessThan(10_000);
      expect(graph.edges.filter(({ type, confidence }) => type === 'consumes' && confidence === 'static')).toHaveLength(600);
    });

    it('may be told by a function of another module', () => {
      const { joins, rows } = read(lines('from setup import more', ...run(MADE, 'consumer.subscribe(["b"])', 'more(consumer)', ...LOOP)), { 'setup.py': lines('def more(consumer):', '    consumer.subscribe(["a"])') });
      expect({ joins, rows }).toEqual({ joins: ['a -> run ?', 'b -> run ?'], rows: ['channel-dynamic'] });
      // Wherever the two are written, and whichever is read first.
      const back = read(lines(...run('from setup import more', MADE, 'consumer.subscribe(["b"])', 'more(consumer)', ...LOOP)), { 'setup.py': lines('def more(consumer):', '    consumer.subscribe(["a"])') });
      expect(back.joins).toEqual(['a -> run ?', 'b -> run ?']);
    });

    it('is the same for kafka-python and confluent-kafka', () => {
      const { joins, rows } = read(
        lines(
          'from kafka import KafkaConsumer',
          'from confluent_kafka import Consumer',
          'def one():',
          '    consumer = KafkaConsumer("a")',
          '    consumer.subscribe(["b"])',
          '    for message in consumer:',
          '        print(message)',
          'def two():',
          '    consumer = Consumer({})',
          '    consumer.subscribe(["c"])',
          '    consumer.subscribe(["d"])',
          '    while True:',
          '        consumer.poll(1.0)',
        ),
      );
      expect({ joins, rows }).toEqual({ joins: ['b -> one', 'd -> two'], rows: [] });
    });
  });

  it('subscribes by a regular expression that begins where the topic does', () => {
    const { joins, rows, graph } = read(
      lines(
        'async def run():',
        '    consumer = AIOKafkaConsumer()',
        '    consumer.subscribe(pattern=r"orders\\..*|stock")',
        '    async for message in consumer:',
        '        print(message)',
        'async def lost():',
        '    consumer = AIOKafkaConsumer()',
        '    consumer.subscribe(pattern=r"(?P<kind>orders)\\Z")',
        '    async for message in consumer:',
        '        print(message)',
        // JavaScript takes this one, and for a name that ends in Z.
        'async def ended():',
        '    consumer = AIOKafkaConsumer()',
        '    consumer.subscribe(pattern=r"orders\\Z")',
        '    async for message in consumer:',
        '        print(message)',
      ),
    );
    expect(joins).toEqual(['/^(?:orders\\..*|stock)/ -> run']);
    expect(rows).toEqual(['channel-dynamic', 'channel-dynamic']);
    expect(graph.nodes.find(({ type }) => type === 'channel')?.meta).toMatchObject({ channelKind: 'topic', adapters: ['nestjs-kafka'], subscribedPattern: { kind: 'regex', source: '^(?:orders\\..*|stock)', flags: '', scope: { adapter: 'nestjs-kafka' } } });
  });

  it('has a consumer with nothing behind it, and a row, where nothing is seen reading it', () => {
    const { joins, rows } = read(lines('def make():', '    return AIOKafkaConsumer("orders.created")', 'later = AIOKafkaConsumer()', 'later.subscribe(["orders.paid"])', 'for message in later:', '    print(message)'));
    expect(joins).toEqual(['orders.created -> -', 'orders.paid -> -']);
    expect(rows).toEqual(['consumer-handler-unresolved', 'consumer-handler-unresolved']);
  });

  it('has a row for topics it does not read, and for a consumer with none', () => {
    const { joins, rows } = read(
      lines(
        'async def run(name, names):',
        '    async for message in AIOKafkaConsumer(name):',
        '        print(message)',
        '    async for message in AIOKafkaConsumer(*names):',
        '        print(message)',
        '    async for message in AIOKafkaConsumer(group_id="x"):',
        '        print(message)',
        'MORE = ["a"]',
        'MORE.append("b")',
        'async def more():',
        '    async for message in AIOKafkaConsumer(*MORE):',
        '        print(message)',
        'async def either(is_new):',
        '    chosen = ["a"]',
        '    if is_new:',
        '        chosen = ["b"]',
        '    async for message in AIOKafkaConsumer(*chosen):',
        '        print(message)',
      ),
    );
    expect(joins).toEqual([]);
    expect(rows).toEqual(Array.from({ length: 5 }, () => 'channel-dynamic'));
  });

  it('writes what the TypeScript reader writes', () => {
    const { graph } = read(lines('async def run():', '    async for message in AIOKafkaConsumer("orders.created"):', '        print(message)', 'async def send(producer: AIOKafkaProducer):', '    await producer.send("orders.paid", b"")'));
    const nodes = graph.nodes.filter(({ type, kind }) => ['channel', 'consumer', 'producer'].includes(type) || kind === 'event');
    const from = 15;
    expect(nodes).toEqual([
      { id: 'channel:orders.created', type: 'channel', label: 'orders.created', repo: 'stock', file: 'main.py', line: from + 1, meta: { channelKind: 'topic', adapters: ['nestjs-kafka'] } },
      { id: 'channel:orders.paid', type: 'channel', label: 'orders.paid', repo: 'stock', file: 'main.py', line: from + 4, meta: { channelKind: 'topic', adapters: ['nestjs-kafka'] } },
      { id: 'consumer:stock#main.py:run', type: 'consumer', label: 'run', repo: 'stock', file: 'main.py', line: from + 1, kind: 'message', meta: { kind: 'message', adapter: 'nestjs-kafka', client: 'aiokafka', decorator: 'AIOKafkaConsumer', entryId: 'entry:stock:event:orders.created' } },
      { id: 'entry:stock:event:orders.created', type: 'entry', label: 'event orders.created', repo: 'stock', file: 'main.py', line: from + 1, kind: 'event', meta: { pattern: 'orders.created', adapter: 'nestjs-kafka' } },
      { id: `producer:stock#main.py:${from + 4}:11`, type: 'producer', label: 'message orders.paid', repo: 'stock', file: 'main.py', line: from + 4, kind: 'message', meta: { kind: 'message', adapter: 'nestjs-kafka', client: 'aiokafka', channelVia: 'literal', method: 'send' } },
    ]);
  });
});

describe('the other clients of Kafka', () => {
  const plain = (...body: readonly string[]): { readonly joins: readonly string[]; readonly rows: readonly string[] } => {
    const graph = graphOf({ 'main.py': lines(...body) });
    return { joins: joinsOf(graph), rows: graph.unresolved.map(({ reason }) => reason).filter((reason) => reason !== 'payload-type-unknown') };
  };
  it('reads kafka-python', () => {
    expect(
      plain(
        'from kafka import KafkaConsumer, KafkaProducer',
        'producer = KafkaProducer(bootstrap_servers="kafka:9092")',
        'def run():',
        '    producer.send("a", b"x").get(timeout=1)',
        'def loop():',
        '    for message in KafkaConsumer("b", group_id="x"):',
        '        print(message.value)',
        'def poll():',
        '    consumer = KafkaConsumer()',
        '    consumer.subscribe(topics=["c"])',
        '    records = consumer.poll(timeout_ms=10)',
        'def pattern():',
        '    consumer = KafkaConsumer()',
        '    consumer.subscribe(pattern="^orders")',
        '    for message in consumer: print(message)',
      ),
    ).toEqual({ joins: ['/^orders/ -> pattern', 'b -> loop', 'c -> poll', 'run -> a'], rows: [] });
  });
  it('reads confluent-kafka, whose names that begin with ^ are patterns', () => {
    expect(
      plain(
        'from confluent_kafka import Consumer, Producer',
        'producer = Producer({"bootstrap.servers": "kafka:9092"})',
        'def run():',
        '    producer.produce("a", value=b"x", callback=print)',
        '    producer.poll(0)',
        'def loop():',
        '    consumer = Consumer({"group.id": "x"})',
        '    consumer.subscribe(["b", "^orders\\\\..*"])',
        '    while True:',
        '        message = consumer.poll(1.0)',
      ),
    ).toEqual({ joins: ['/^orders\\..*/ -> loop', 'b -> loop', 'run -> a'], rows: [] });
  });
});

describe('a service whose values depend on each other in more ways than are gone through', () => {
  it('says once how many of its publishes were not read, and joins none of them', () => {
    // Each of 20 functions gives back what one of twelve others does, handed a longer list each time.
    const picks = Array.from({ length: 20 }, (_, i) => `def pick${i}(a):\n    return ${Array.from({ length: 12 }, (_unused, j) => `pick${(i + j + 1) % 20}([a, ${j}])`).join(' or ')}\n`);
    const senders = Array.from({ length: 40 }, (_, at) => `async def go${at}(a, producer: AIOKafkaProducer):\n    await producer.send(pick0([a, ${at}]), b"")\n`);
    const { graph } = read([...picks, ...senders].join(''));
    expect(joinsOf(graph)).toEqual([]);
    expect(graph.unresolved.filter(({ reason, message = '' }) => reason === 'channel-dynamic' && /so \d+ of the places that may publish or consume were not read, one in go\d+ the first/.test(message))).toHaveLength(1);
  }, 60_000);
});

describe('what a message is', () => {
  const sentIn = (...body: readonly string[]): unknown => read(lines(...body)).graph.edges.find(({ type }) => type === 'emits')?.params;
  it.each([
    ['the model written out', 'await producer.send("a", order.model_dump_json().encode())'],
    ['the same in the older words', 'await producer.send("a", order.json().encode("utf-8"))'],
    ['its dump as JSON', 'await producer.send("a", json.dumps(order.model_dump(mode="json")).encode())'],
  ])('is %s', (_what, line) => {
    expect(sentIn('async def run(producer: AIOKafkaProducer, order: Order):', `    ${line}`)).toEqual(['type:stock#Order']);
  });
  it.each([
    ['writes the model', 'lambda value: value.model_dump_json().encode()', 'order'],
    ['writes a dump', 'lambda v: json.dumps(v).encode("utf-8")', 'order.model_dump()'],
    ['is a function', 'encoded', 'order'],
  ])('goes through a serializer that %s', (_what, serializer, value) => {
    expect(
      sentIn('def encoded(it):', '    return json.dumps(it.model_dump()).encode()', 'async def run(order: Order):', `    producer = AIOKafkaProducer(value_serializer=${serializer})`, `    await producer.send("a", ${value})`),
    ).toEqual(['type:stock#Order']);
  });
  it.each([
    ['bytes', 'b"x"'],
    ['a dict', 'json.dumps({"id": 1}).encode()'],
    ['part of the model', 'order.model_dump_json(include={"id"}).encode()'],
    ['a dump by an encoder of its own', 'json.dumps(order.model_dump(), cls=packed).encode()'],
    ['the model behind a function that is not read', 'packed(order.model_dump_json())'],
  ])('is nothing for %s', (_what, value) => {
    expect(sentIn('from elsewhere import packed', 'async def run(producer: AIOKafkaProducer, order: Order):', `    await producer.send("a", ${value})`)).toBeUndefined();
  });

  const readAs = (...body: readonly string[]): unknown => read(lines('async def run():', '    consumer = AIOKafkaConsumer("a")', ...body.map((line) => `    ${line}`))).graph.edges.find(({ type, from }) => type === 'handles' && from.startsWith('entry:'))?.meta?.['body'];
  it('is the one model the reader makes of it', () => {
    expect(readAs('async for message in consumer:', '    order = Order.model_validate_json(message.value)')).toBe('type:stock#Order');
    expect(readAs('message = await consumer.getone()', 'print(Order.model_validate_json(message.value.decode()))')).toBe('type:stock#Order');
  });
  it.each([
    ['of a branch', ['async for message in consumer:', '    if message.key == b"order":', '        order = Order.model_validate_json(message.value)']],
    ['of something else', ['other = open("order.json")', 'async for message in consumer:', '    order = Order.model_validate_json(other.read())']],
    ['of two', ['async for message in consumer:', '    first = Order.model_validate_json(message.value)', '    second = Settings.model_validate_json(message.value)']],
    ['of another message', ['async for message in consumer:', '    message = message.headers', '    order = Order.model_validate_json(message.value)']],
  ])('is none %s', (_what, body) => {
    expect(readAs(...body)).toBeUndefined();
  });
  it.each([
    ['its key', 'message.key'],
    ['a header', 'message.headers[0]'],
    ['its topic', 'message.topic'],
    ['the message itself', 'message'],
    ['what another library calls it', 'message.body'],
    ['what is called, and is no method here', 'message.value()'],
  ])('is none where it is made of %s', (_what, from) => {
    expect(readAs('async for message in consumer:', `    order = Order.model_validate_json(${from})`)).toBeUndefined();
  });

  it.each([
    ['message.value()', 'type:stock#Order'],
    ['message.value().decode("utf-8")', 'type:stock#Order'],
    ['message.key()', undefined],
    ['message.value', undefined],
  ])('is what confluent-kafka gives by value(): %s', (from, expected) => {
    const { graph } = read(lines('from confluent_kafka import Consumer', 'def run():', '    consumer = Consumer({})', '    consumer.subscribe(["orders.created"])', '    while True:', '        message = consumer.poll(1.0)', `        order = Order.model_validate_json(${from})`));
    expect(graph.edges.find(({ type }) => type === 'handles')?.meta?.['body']).toBe(expected);
  });

  it('is none where the consumer takes more than one topic', () => {
    const { graph } = read(lines('async def run():', '    async for message in AIOKafkaConsumer("a", "b"):', '        Order.model_validate_json(message.value)'));
    expect(graph.edges.filter(({ type }) => type === 'handles').every(({ meta }) => meta?.['body'] === undefined)).toBe(true);
  });
});
