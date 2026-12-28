/**
 * Where a name may be one thing or another and one of them used to be taken
 * for certain, or a call on it passed over: a `with` that stops an exception,
 * an import inside a function, `x or y`, an entry of a dict, and a client, a
 * producer or an application that is one of two.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-several-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const lines = (...all: readonly string[]): string => all.join('\n');
const FILES = {
  'requirements.txt': 'sqlalchemy==2.0.30',
  'app/__init__.py': '',
  'app/a.py': 'NAME = "https://a.test/x"',
  'app/b.py': 'NAME = "https://b.test/x"',
  'app/models.py': lines('from sqlalchemy.orm import DeclarativeBase', 'class Base(DeclarativeBase): pass', 'class Order(Base):', '    __tablename__ = "orders"', 'class User(Base):', '    __tablename__ = "users"'),
  'app/db.py': lines('from sqlalchemy import create_engine', 'from sqlalchemy.orm import Session', 'session = Session(create_engine("x"))'),
  'app/worker.py': lines('from celery import Celery', 'jobs = Celery("shop")', '@jobs.task(name="orders.expire")', 'def expire(): ...'),
  'app/infra.py': lines('import httpx', 'from aiokafka import AIOKafkaProducer', 'producer = AIOKafkaProducer()', 'client = httpx.Client(base_url="https://a.test")'),
};

let made = 0;
/** What `app/main.py` asks for, reads and sends, `?` behind a guess, and `row` for each row about it; in the order of its lines. */
const said = (main: readonly string[], more: Record<string, string> = {}): readonly string[] => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries({ ...FILES, ...more, 'app/main.py': lines(...main) })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  const graph: RepoGraph = extractPythonRepo({ rootDir: dir, service: 'shop' }).graph;
  const label = (id: string): string => graph.nodes.find((each) => each.id === id)?.label ?? id;
  const found: { readonly line: number; readonly text: string }[] = [];
  for (const { id, type, file, line = 0, meta, label: own } of graph.nodes) {
    if (file !== 'app/main.py') continue;
    if (type === 'http_out' && typeof meta?.['url'] === 'string' && !meta['url'].includes('…')) found.push({ line, text: meta['url'] });
    if (type === 'producer' && own.startsWith('task ') && own !== 'task ?') found.push({ line, text: own });
    if (type !== 'db_query' && type !== 'producer') continue;
    for (const each of graph.edges) if (each.from === id && (each.type === 'queries' || each.type === 'emits')) found.push({ line, text: `${label(each.to)}${each.confidence === 'static' ? '' : ' ?'}` });
  }
  for (const { file, line = 0, reason } of graph.unresolved) if (file === 'app/main.py' && !/^(?:payload|call)-/.test(reason)) found.push({ line, text: 'row' });
  return found.sort((a, b) => a.line - b.line || (a.text < b.text ? -1 : 1)).map(({ text }) => text);
};

describe('a `with` that may stop an exception raised in it', () => {
  const inside = (opens: string, ...head: readonly string[]): readonly string[] => ['import httpx', ...head, 'def run():', '    name = "https://a.test/x"', `    with ${opens}:`, '        work()', '        name = "https://b.test/x"', '    httpx.get(name)'];
  const own = (opens: string, ...body: readonly string[]): readonly string[] => inside(opens, 'from contextlib import contextmanager, suppress', '@contextmanager', 'def quiet():', ...body.map((each) => `    ${each}`));
  const exit = (...body: readonly string[]): readonly string[] => inside('Quiet()', 'class Base:', '    def __enter__(self): ...', '    def __exit__(self, kind, value, trace):', ...body.map((each) => `        ${each}`), 'class Quiet(Base): pass');

  it.each<[string, readonly string[]]>([
    ['suppress', inside('suppress(KeyError)', 'from contextlib import suppress')],
    ['suppress by its module', inside('contextlib.suppress(KeyError)', 'import contextlib')],
    ['suppress under another name', inside('quiet(KeyError)', 'from contextlib import suppress as quiet')],
    ['suppress that a variable holds', inside('quiet', 'from contextlib import suppress', 'quiet = suppress(KeyError)')],
    ['suppress beside another', inside('open("x") as f, suppress(KeyError)', 'from contextlib import suppress')],
    ['suppress a function gives', inside('quiet()', 'from contextlib import suppress', 'def quiet():', '    return suppress(KeyError)')],
    ['pytest.raises', inside('pytest.raises(KeyError)', 'import pytest')],
    ['a class whose __exit__ gives True', exit('return True')],
    ['a class whose __exit__ gives a condition', exit('return kind is KeyError')],
    ['a function that catches', own('quiet()', 'try:', '    yield', 'except KeyError:', '    pass')],
    ['a function that catches and returns', own('quiet()', 'try:', '    yield', 'except KeyError:', '    return')],
    ['a function that suppresses', own('quiet()', 'with suppress(KeyError):', '    yield')],
  ])('may have run no further than any of its lines: %s', (_what, main) => {
    expect(said(main)).toEqual(['row']);
  });

  it.each<[string, readonly string[]]>([
    ['open', inside('open("x")')],
    ['a lock', inside('lock', 'import threading', 'lock = threading.Lock()')],
    ['a client', inside('httpx.Client() as client')],
    ['something not known', inside('kit.scope()', 'import kit')],
    ['a class whose __exit__ gives nothing', exit('self.closed = True')],
    ['a class whose __exit__ gives False', exit('return False')],
    ['a class whose __exit__ gives what another does', exit('return self.inner.__exit__(kind, value, trace)')],
    ['a function that raises again', own('quiet()', 'try:', '    yield', 'except KeyError:', '    log()', '    raise', 'finally:', '    close()')],
  ])('ran to its end where the exception goes on: %s', (_what, main) => {
    expect(said(main)).toEqual(['https://b.test/x']);
  });

  it('is asked of a module too', () => {
    expect(said(['import httpx', 'from contextlib import suppress', 'from app.a import NAME', 'with suppress(ImportError):', '    from app.b import NAME', 'def run():', '    httpx.get(NAME)'])).toEqual(['row']);
  });
});

describe('what a function imports', () => {
  it('is a name of that function alone', () => {
    const other = ['def other():', '    from app.b import NAME', '    return NAME', 'def run():', '    httpx.get(NAME)'];
    expect(said(['import httpx', 'from app.a import *', ...other])).toEqual(['https://a.test/x']);
    expect(said(['import httpx', 'from kit import *', ...other])).toEqual([]);
  });

  it('is no class another function keeps in its object', () => {
    const main = ['from sqlalchemy import select', 'from app.db import session', 'from app.star import *', 'def other():', '    from app.models import User as model', '    return model', 'class Repo:', '    def __init__(self):', '        self.model = model', '    def all(self):', '        return session.execute(select(self.model))'];
    expect(said(main, { 'app/star.py': 'from app.models import Order as model' })).toEqual(['orders']);
    expect(said(main, { 'app/star.py': 'from kit import model' })).toEqual([]);
  });

  it.each<[string, readonly string[], readonly string[]]>([
    ['an application', ['from app.worker import jobs', 'jobs.send_task("orders.expire")'], ['task orders.expire']],
    ['a module with one', ['from app import worker', 'worker.jobs.send_task("orders.expire")'], ['task orders.expire']],
    ['a module by its path', ['import app.worker', 'app.worker.jobs.send_task("orders.expire")'], ['task orders.expire']],
    ['a producer', ['from app.infra import producer', 'producer.send("orders.paid")'], ['orders.paid']],
    ['a client', ['from app.infra import client', 'client.get("/x")'], ['https://a.test/x']],
    ['one module or another', ['if ready():', '    from app import a as names', 'else:', '    from app import b as names', 'httpx.get(names.NAME)'], ['row']],
  ])('is read there: %s', (_what, body, expected) => {
    expect(said(['import httpx', 'def run():', ...body.map((each) => `    ${each}`)])).toEqual(expected);
  });

  it('is read in a function inside it', () => {
    expect(said(['def run():', '    from app.infra import producer as own', '    def inner():', '        own.send("orders.paid")', '    inner()'])).toEqual(['orders.paid']);
  });
});

describe('a module that another module imports', () => {
  it.each<[string, string]>([
    ['named', 'from app.kit import infra'],
    ['by a star', 'from app.kit import *'],
    ['twice', 'from app import infra\nfrom app.kit import *'],
  ])('is that module: %s', (_what, line) => {
    expect(said([line, 'def run():', '    infra.producer.send("orders.paid")'], { 'app/kit.py': 'from app import infra' })).toEqual(['orders.paid']);
  });
});

describe('what `import *` brings', () => {
  it('sends as if it were named', () => {
    expect(said(['from app.infra import *', 'from app.worker import *', 'def run():', '    producer.send("orders.paid")', '    client.get("/x")', '    jobs.send_task("orders.expire")'])).toEqual(['orders.paid', 'https://a.test/x', 'task orders.expire']);
  });
});

describe('`x or y`', () => {
  const found = (...body: readonly string[]): readonly string[] => ['import httpx', 'def find(p):', '    if p:', '        return "https://a.test/x"', ...body.map((each) => `    ${each}`), 'def run(p):', '    httpx.get(find(p) or "https://b.test/x")'];

  it.each<[string, readonly string[]]>([
    ['a bare return', ['return']],
    ['None', ['return None']],
    ['running to its end', []],
    ['a loop that ends', ['for each in p:', '    return "https://a.test/x"']],
    ['a match with no last case', ['match p:', '    case 1:', '        return "https://a.test/x"']],
  ])('is not the first alone where that may be nothing: %s', (_what, body) => {
    expect(said(found(...body))).toEqual(['row']);
  });

  it.each<[string, readonly string[]]>([
    ['a return', ['return "https://a.test/x"']],
    ['a raise', ['raise ValueError']],
    ['a loop with no end', ['while True:', '    if p:', '        return "https://a.test/x"']],
    ['every branch', ['if p:', '    return "https://a.test/x"', 'else:', '    raise ValueError']],
    ['a match with a last case', ['match p:', '    case 1:', '        return "https://a.test/x"', '    case _:', '        raise ValueError']],
    ['a try', ['try:', '    return "https://a.test/x"', 'except ValueError:', '    raise']],
  ])('is the first where that always gives something: %s', (_what, body) => {
    expect(said(found(...body))).toEqual(['https://a.test/x']);
  });

  it('is either for a topic as well', () => {
    expect(said(['from app.infra import producer', 'def find(p):', '    if p:', '        return "orders.paid"', 'def run(p):', '    producer.send(find(p) or "orders.made")'])).toEqual(['row']);
  });

  it('is either where a name may still be None', () => {
    expect(said(['import httpx', 'def run(p):', '    url = None', '    if p:', '        url = "https://a.test/x"', '    httpx.get(url or "https://b.test/x")'])).toEqual(['row']);
  });
});

describe('an entry of a dict or a list', () => {
  const run = (value: string, ...head: readonly string[]): readonly string[] => said(['from sqlalchemy import select', 'from app.db import session', 'from app.models import Order, User', ...head, 'def run(kind, model):', `    session.execute(select(${value}))`]);

  it.each<[string, readonly string[], readonly string[]]>([
    ['{"o": model, "u": User}[kind]', [], ['row', 'users ?']],
    ['[model, User][kind]', [], ['row', 'users ?']],
    ['{"o": Order, "u": User}[kind]', [], ['orders ?', 'users ?']],
    ['{"o": Order, "u": User}["o"]', [], ['orders']],
    ['(Order, User)[1]', [], ['users']],
    ['{**kit, "o": Order}["o"]', [], ['orders']],
    ['{"o": Order, **kit}["o"]', [], ['orders ?', 'row']],
    ['ALL[kind]', ['ALL = {"o": Order, "u": User}'], ['orders ?', 'users ?']],
    ['ALL[kind]', ['ALL = [Order]'], ['orders ?', 'row']],
  ])('is any of them where the key is not known: %s', (value, head, expected) => {
    expect(run(value, ...head)).toEqual(expected);
  });

  it('is asked of clients too', () => {
    expect(said(['import httpx', 'def run(kind):', '    {"a": httpx.Client(base_url="https://a.test"), "b": httpx.Client(base_url="https://b.test")}[kind].get("/x")'])).toEqual(['row']);
  });

  it('is asked of a module that gives a name twice', () => {
    expect(said(['from app import infra', 'def run():', '    infra.client.get("/x")'], { 'app/infra.py': lines('import httpx, os', 'client = httpx.Client(base_url="https://a.test")', 'if os.getenv("X"):', '    client = httpx.Client(base_url="https://b.test")') })).toEqual(['row']);
  });
});

describe('one of several things, some of which send', () => {
  const FAKE = ['import httpx, os', 'from aiokafka import AIOKafkaConsumer, AIOKafkaProducer', 'from celery import Celery', 'from faststream.kafka import KafkaBroker', 'class Fake: ...'];
  const chosen = (real: string): readonly string[] => ['if os.getenv("X"):', '    it = Fake()', 'else:', `    it = ${real}`];

  it.each<[string, string, readonly string[]]>([
    ['a client', 'httpx.Client(base_url="https://a.test")', ['def run():', '    it.get("/x")']],
    ['a producer', 'AIOKafkaProducer()', ['def run():', '    it.send("orders.paid")']],
    ['a consumer', 'AIOKafkaConsumer("orders.paid")', ['async def run():', '    async for each in it:', '        work(each)']],
    ['an application that sends', 'Celery("shop")', ['def run():', '    it.send_task("orders.expire")']],
    ['an application with a task', 'Celery("shop")', ['@it.task(name="orders.expire")', 'def expire(): ...']],
    ['a broker', 'KafkaBroker()', ['@it.subscriber("orders.paid")', 'def paid(body): ...']],
  ])('is said, and joined to nothing: %s', (_what, real, body) => {
    expect(said([...FAKE, ...chosen(real), ...body]).filter((each) => each !== 'row')).toEqual([]);
    expect(said([...FAKE, ...chosen(real), ...body])).toContain('row');
    expect(said([...FAKE, `it = ${real}`, 'from kit import *', ...body])).toContain('row');
  });

  it('says nothing of what sends nothing', () => {
    expect(said([...FAKE, ...chosen('dict()'), 'def run():', '    it.get("/x")', '    it.send("orders.paid")', '    it.send_task("orders.expire")'])).toEqual([]);
  });
});

describe('a consumer of a module that many functions tell what to take', () => {
  it('is joined to what each of them says itself, with a row', () => {
    const one = (i: number): readonly string[] => [`def run_${i}():`, `    consumer.subscribe(["t.${i}"])`, '    for each in consumer:', '        work(each)'];
    const consumed = (count: number, readers: number): RepoGraph => {
      const others = Array.from({ length: readers }, (_, i) => [`def read_${i}():`, '    for each in consumer:', '        work(each)']);
      const dir = join(scratch, `many ${count} ${readers}`);
      mkdirSync(dir);
      writeFileSync(join(dir, 'main.py'), `${lines('from kafka import KafkaConsumer', 'consumer = KafkaConsumer()', ...Array.from({ length: count }, (_, i) => one(i)).flat(), ...others.flat())}\n`);
      return extractPythonRepo({ rootDir: dir, service: 'shop' }).graph;
    };
    const joins = (graph: RepoGraph): number => graph.edges.filter(({ type }) => type === 'consumes').length;
    // One that says nothing itself is joined to all of them, and many such are not.
    expect(joins(consumed(40, 1))).toBe(80);
    expect(joins(consumed(100, 60))).toBe(100 + 50 * 100 + 10 * 32);
    const graph = consumed(40, 0);
    expect(joins(graph)).toBe(40);
    expect(graph.edges.filter(({ type, confidence }) => type === 'consumes' && confidence === 'static')).toEqual([]);
    expect(graph.unresolved.map(({ message }) => message).join('\n')).toContain('in 40 places');
  });
});
