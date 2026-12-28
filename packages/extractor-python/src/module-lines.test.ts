/** What a name of a module is at the line that reads it, where the module gives it more than one value (P440). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-lines-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (files: Record<string, string>): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'stock' }).graph;
};
const lines = (...all: readonly string[]): string => all.join('\n');
const name = (id: string): string => id.slice(id.lastIndexOf(':') + 1);

/** `one <- a`, `one -> a`: what each function takes and publishes, and `one: row` where that was not read. */
const readOf = (graph: RepoGraph): readonly string[] => [
  ...graph.edges.flatMap((edge) => {
    if (edge.type === 'emits') return graph.edges.filter(({ to, type }) => to === edge.from && type === 'calls').map(({ from }) => `${name(from)} -> ${name(edge.to)}`);
    if (edge.type !== 'consumes') return [];
    return graph.edges.filter(({ from, type }) => from === edge.to && type === 'handles').map(({ to }) => `${name(to)} <- ${name(edge.from)}`);
  }).sort(),
  ...graph.unresolved.filter(({ reason }) => reason === 'channel-dynamic').map(() => 'row'),
];

const FAST = lines('import sys', 'from faststream.kafka import KafkaBroker', 'b = KafkaBroker("kafka:9092")');
const main = (...body: readonly string[]): readonly string[] => readOf(graphOf({ 'main.py': lines(FAST, ...body) }));

describe('a decorator', () => {
  it.each<[string, readonly string[], readonly string[]]>([
    ['of the first and of the second value', ['topic = "a"', '@b.subscriber(topic)', 'def one(m): ...', 'topic = "b"', '@b.subscriber(topic)', 'def two(m): ...'], ['one <- a', 'two <- b']],
    ['before a later value', ['topic = "a"', '@b.subscriber(topic)', 'def one(m): ...', 'topic = "b"'], ['one <- a']],
    ['of either branch', ['if sys.argv:', '    topic = "a"', 'else:', '    topic = "b"', '@b.subscriber(topic)', 'def one(m): ...', 'topic = "c"'], ['row']],
    ['after a branch and a later value', ['if sys.argv:', '    topic = "a"', 'topic = "b"', '@b.subscriber(topic)', 'def one(m): ...'], ['one <- b']],
    ['in the branch', ['topic = "a"', 'if sys.argv:', '    topic = "b"', '    @b.subscriber(topic)', '    def one(m): ...', 'topic = "c"'], ['one <- b']],
    ['after a loop', ['topic = "a"', 'for topic in sys.argv:', '    pass', '@b.subscriber(topic)', 'def one(m): ...', 'topic = "c"'], ['row']],
    ['of what is put together from it', ['topic = "a"', 'whole = topic + ".x"', 'topic = "b"', '@b.subscriber(whole)', 'def one(m): ...', '@b.subscriber(f"{topic}.y")', 'def two(m): ...', 'topic = "c"'], ['one <- a.x', 'two <- b.y']],
    ['of what is added to it', ['topic = "a"', 'topic += ".x"', '@b.subscriber(topic)', 'def one(m): ...', 'topic += ".y"'], ['one <- a.x']],
    ['of a function that sets it as it likes', ['topic = "a"', '@b.subscriber(topic)', 'def one(m): ...', 'topic = "b"', 'def change():', '    global topic', '    topic = "c"'], ['row']],
    ['that publishes, by what makes it', ['pb = b.publisher("a")', '@pb', '@b.subscriber("x")', 'def one(m): ...', 'pb = b.publisher("b")', '@pb', '@b.subscriber("y")', 'def two(m): ...'], ['one -> a', 'one <- x', 'two -> b', 'two <- y']],
    ['of another broker each time', ['b = KafkaBroker("x")', 'topic = "a"', '@b.subscriber(topic)', 'def one(m): ...', 'b = None'], ['one <- a']],
  ])('reads %s', (_what, body, expected) => {
    expect(main(...body)).toEqual(expected);
  });

  it('of a method reads the module at its line, and the class at its own', () => {
    expect(main('topic = "a"', 'class Shop:', '    own = topic', '    @b.subscriber(own)', '    def one(self, m): ...', '    @b.subscriber(topic)', '    def two(self, m): ...', 'topic = "b"')).toEqual(['Shop.one <- a', 'Shop.two <- a']);
  });

  it('reads a name another module gives twice as that is once it ran', () => {
    const files = { 'names.py': lines('topic = "a"', 'topic = "b"'), 'main.py': lines(FAST, 'from names import topic', '@b.subscriber(topic)', 'def one(m): ...') };
    expect(readOf(graphOf(files))).toEqual(['one <- b']);
  });

  it('reads what is imported under one name twice', () => {
    const files = { 'x.py': 'topic = "a"', 'y.py': 'topic = "b"', 'main.py': lines(FAST, 'from x import topic', '@b.subscriber(topic)', 'def one(m): ...', 'from y import topic', '@b.subscriber(topic)', 'def two(m): ...', 'import x as names', '@b.subscriber(names.topic)', 'def three(m): ...', 'import y as names', '@b.subscriber(names.topic)', 'def four(m): ...') };
    expect(readOf(graphOf(files))).toEqual(['four <- b', 'one <- a', 'three <- a', 'two <- b']);
  });
});

describe('a function', () => {
  const AIO = lines('import sys', 'from aiokafka import AIOKafkaProducer', 'producer = AIOKafkaProducer()');
  const aio = (...body: readonly string[]): readonly string[] => readOf(graphOf({ 'main.py': lines(AIO, ...body) }));

  it.each<[string, readonly string[], readonly string[]]>([
    ['reads what is there once the module ran', ['topic = "a"', 'def run():', '    producer.send(topic, b"")', 'topic = "b"'], ['run -> b']],
    ['may read what was there where the module calls it', ['topic = "a"', 'def run():', '    producer.send(topic, b"")', 'run()', 'topic = "b"'], ['row']],
    ['may be called by one the module calls', ['topic = "a"', 'def run():', '    producer.send(topic, b"")', 'def start():', '    run()', 'start()', 'topic = "b"'], ['row']],
    ['may be called as an object is made', ['topic = "a"', 'class Shop:', '    def __init__(self):', '        producer.send(topic, b"")', 'shop = Shop()', 'topic = "b"'], ['row']],
    ['reads the last where it is called after that', ['topic = "a"', 'def run():', '    producer.send(topic, b"")', 'topic = "b"', 'run()'], ['run -> b']],
    ['has a default of the line it is written on', ['topic = "a"', 'def run(name=topic):', '    producer.send(name, b"")', 'topic = "b"', 'def go():', '    run()'], ['go -> a']],
  ])('%s', (_what, body, expected) => {
    expect(aio(...body)).toEqual(expected);
  });
});

describe('a list', () => {
  it('has in it what it is given at the line that takes from it', () => {
    const graph = graphOf({ 'main.py': lines('from kafka import KafkaConsumer', 'ALL = ["a", "b"]', 'one = KafkaConsumer(*ALL)', 'ALL = ["c"]', 'two = KafkaConsumer(*ALL)', 'def first():', '    for m in one: print(m)', 'def second():', '    for m in two: print(m)') });
    expect(readOf(graph)).toEqual(['first <- a', 'first <- b', 'second <- c']);
  });
});

describe('a task', () => {
  it('has the name its line gives it, and is of the application of that line', () => {
    const graph = graphOf({ 'main.py': lines('from celery import Celery', 'app = Celery("one")', 'name = "a"', '@app.task(name=name)', 'def one(): ...', 'name = "b"', '@app.task(name=name)', 'def two(): ...', 'app = None', '@app.task(name="c")', 'def three(): ...') });
    expect(graph.edges.filter(({ type, from }) => type === 'handles' && from.includes(':task:')).map(({ from, to }) => `${name(from)} ${name(to)}`)).toEqual(['a one', 'b two']);
  });
});

describe('a table and a port', () => {
  it('are those of the line that names them', () => {
    const tables = graphOf({
      'requirements.txt': 'sqlalchemy==2.0.30',
      'main.py': lines('from sqlalchemy import Column, Integer, MetaData, Table, select', 'from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column', 'class Base(DeclarativeBase): ...', 'meta = MetaData()', 'name = "one"', 'class One(Base):', '    __tablename__ = name', '    id: Mapped[int] = mapped_column(primary_key=True)', 'name = "two"', 'two = Table(name, meta, Column("id", Integer))', 'name = "three"', 'def run(session):', '    session.execute(select(One))', '    session.execute(select(two))'),
    });
    expect(tables.edges.filter(({ type }) => type === 'queries').map(({ to }) => name(to.replace('#', ':'))).sort()).toEqual(['one', 'two']);
    const port = graphOf({ 'main.py': lines('import uvicorn', 'from fastapi import FastAPI', 'app = FastAPI()', '@app.get("/")', 'def home(): ...', 'PORT = 8001', 'if __name__ == "__main__":', '    uvicorn.run(app, port=PORT)', 'PORT = 8002') });
    expect(port.nodes.find(({ type }) => type === 'repo')?.meta?.['listen']).toMatchObject([{ port: 8001 }]);
  });
});

describe('a request', () => {
  it('by a client is to the address the client was made with', () => {
    const graph = graphOf({ 'requirements.txt': 'httpx==0.27.0', 'main.py': lines('import httpx', 'URL = "http://a.test"', 'client = httpx.Client(base_url=URL)', 'URL = "http://b.test"', 'def two():', '    client.get("/two")', 'def three():', '    httpx.get(URL + "/three")') });
    expect(graph.nodes.filter(({ type }) => type === 'http_out').map(({ meta }) => String(meta?.['url'] ?? JSON.stringify(meta))).sort()).toEqual(['http://a.test/two', 'http://b.test/three']);
  });
});
