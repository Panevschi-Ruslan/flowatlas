/** What a name is that a module imports and gives something else as well: by the line, the branch and the `try` (P440). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-imported-'));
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

/** `one -> a` for what each function publishes, with `?` where it is a guess, and a row for each name that was not read. */
const sentIn = (graph: RepoGraph): readonly string[] => [
  ...graph.edges
    .flatMap((edge) => (edge.type === 'emits' ? graph.edges.filter(({ to, type }) => to === edge.from && type === 'calls').map(({ from }) => `${name(from)} -> ${name(edge.to)}${edge.confidence === 'static' ? '' : ' ?'}`) : []))
    .sort(),
  ...graph.unresolved.filter(({ reason }) => reason.startsWith('channel-')).map(({ reason }) => (reason === 'channel-dynamic' ? 'row' : 'setting')),
];

const HEAD = lines('import os', 'from aiokafka import AIOKafkaProducer', 'producer = AIOKafkaProducer()');
/** A function that publishes to an expression. */
const sends = (of: string, value: string): readonly string[] => [`def ${of}():`, `    producer.send(${value}, b"")`];
const OTHERS = {
  'prod.py': lines('TOPIC = "prod"', 'SAME = "same"', 'class Settings:', '    topic = "prod"', 'settings = Settings()', 'def topic_of():', '    return "prod"'),
  'dev.py': lines('TOPIC = "dev"', 'SAME = "same"', 'class Settings:', '    topic = "dev"', 'settings = Settings()', 'def topic_of():', '    return "dev"'),
};
const sent = (body: readonly string[], more: Record<string, string> = {}): readonly string[] => sentIn(graphOf({ ...OTHERS, ...more, 'main.py': lines(HEAD, ...body) }));
const either = (one: string, other: string): readonly string[] => ['if os.getenv("ENV") == "prod":', `    ${one}`, 'else:', `    ${other}`];

describe('a name imported in one branch or another', () => {
  it.each<[string, readonly string[], readonly string[]]>([
    ['a value', [...either('from prod import TOPIC', 'from dev import TOPIC'), ...sends('run', 'TOPIC')], ['row']],
    ['a value of the same text', [...either('from prod import SAME', 'from dev import SAME'), ...sends('run', 'SAME')], ['run -> same']],
    ['an object', [...either('from prod import settings', 'from dev import settings'), ...sends('run', 'settings.topic')], ['row']],
    ['a class', [...either('from prod import Settings', 'from dev import Settings'), ...sends('run', 'Settings.topic')], ['row']],
    ['a function', [...either('from prod import topic_of', 'from dev import topic_of'), ...sends('run', 'topic_of()')], ['row']],
    ['a module', [...either('import prod as names', 'import dev as names'), ...sends('run', 'names.TOPIC'), ...sends('same', 'names.SAME'), ...sends('deep', 'names.settings.topic')], ['same -> same', 'row', 'row']],
  ])('is certain only where both are one: %s', (_what, body, expected) => {
    expect(sent(body)).toEqual(expected);
  });

  it('is what the last line made it, where that is in no branch', () => {
    expect(sent(['from prod import topic_of', ...sends('run', 'topic_of()'), 'from dev import topic_of'])).toEqual(['run -> dev']);
    expect(sent(['import prod as names', 'first = names.TOPIC', 'import dev as names', ...sends('one', 'first'), ...sends('two', 'names.TOPIC')])).toEqual(['one -> prod', 'two -> dev']);
  });

  it('is asked of the module that has it so, through whoever imports it from there', () => {
    const names = { 'names.py': lines('import os', ...either('from prod import TOPIC', 'from dev import TOPIC'), 'from prod import SAME', 'SAME = SAME + ".v2"', 'from prod import SAME as MORE', 'MORE += ".v3"') };
    expect(sent(['from names import MORE', ...sends('run', 'MORE')], names)).toEqual(['run -> same.v3']);
    expect(sent(['from names import TOPIC, SAME', 'import names', ...sends('one', 'TOPIC'), ...sends('two', 'SAME'), ...sends('three', 'names.SAME'), ...sends('four', 'names.TOPIC')], names)).toEqual(['three -> same.v2', 'two -> same.v2', 'row', 'row']);
  });

  it('is written to from outside whichever of the two it is', () => {
    expect(sent(['import prod', ...either('import prod as names', 'import dev as names'), 'names.TOPIC = "other"', ...sends('run', 'prod.TOPIC')])).toEqual(['row']);
  });
});

describe('a name imported and given a value', () => {
  it.each<[string, readonly string[], readonly string[]]>([
    ['its own', ['from prod import TOPIC', 'TOPIC = "own"', ...sends('run', 'TOPIC')], ['run -> own']],
    ['one added to it', ['from prod import TOPIC', 'TOPIC += ".v2"', ...sends('run', 'TOPIC')], ['run -> prod.v2']],
    ['one made of it', ['from prod import TOPIC', 'TOPIC = TOPIC + ".v2"', ...sends('run', 'TOPIC')], ['run -> prod.v2']],
    ['one it stands in', ['from prod import TOPIC', 'TOPIC = f"p.{TOPIC}"', ...sends('run', 'TOPIC')], ['run -> p.prod']],
    ['a setting with it for a default', ['from prod import TOPIC', 'TOPIC = os.getenv("TOPIC", TOPIC)', ...sends('run', 'TOPIC')], ['run -> prod ?', 'setting']],
    ['its own in a branch', ['from prod import TOPIC', 'if os.getenv("X"):', '    TOPIC = "own"', ...sends('run', 'TOPIC')], ['row']],
    ['its own where the import fails', ['try:', '    from prod import TOPIC', 'except ImportError:', '    TOPIC = "own"', ...sends('run', 'TOPIC')], ['row']],
    ['the import after its own', ['TOPIC = "own"', 'from prod import TOPIC', ...sends('run', 'TOPIC')], ['run -> prod']],
    ['its own by a function', ['from prod import TOPIC', 'def change():', '    global TOPIC', '    TOPIC = "own"', ...sends('run', 'TOPIC')], ['row']],
    ['its own for who runs, the import for who checks types', ['from typing import TYPE_CHECKING', 'if TYPE_CHECKING:', '    from prod import TOPIC', 'else:', '    TOPIC = "own"', ...sends('run', 'TOPIC')], ['run -> own']],
    ['a function of its own', ['from prod import topic_of', 'def topic_of():', '    return "own"', ...sends('run', 'topic_of()')], ['run -> own']],
    ['two of its own, and an import in a function', ['TOPIC = "a"', 'TOPIC = "b"', 'def inner():', '    from prod import TOPIC', '    return TOPIC', ...sends('run', 'TOPIC')], ['run -> b']],
  ])('is %s', (_what, body, expected) => {
    expect(sent(body)).toEqual(expected);
  });

  it('is that of the line for a decorator, also as the name of a task', () => {
    const graph = graphOf({ ...OTHERS, 'main.py': lines('from celery import Celery', 'from prod import TOPIC', 'app = Celery("x")', '@app.task(name=TOPIC)', 'def one(): ...', 'TOPIC = "own"', '@app.task(name=TOPIC)', 'def two(): ...') });
    expect(graph.edges.filter(({ type, from }) => type === 'handles' && from.includes(':task:')).map(({ from, to }) => `${name(from)} ${name(to)}`).sort()).toEqual(['own two', 'prod one']);
  });

  it('has the items of each list, for what is made with all of them', () => {
    const graph = graphOf({ 'prod.py': 'ALL = ["a", "b"]', 'dev.py': 'ALL = ["c"]', 'main.py': lines('import os', 'from kafka import KafkaConsumer', 'from prod import ALL', 'one = KafkaConsumer(*ALL)', ...either('from prod import ALL', 'from dev import ALL'), 'two = KafkaConsumer(*ALL)', 'def first():', '    for m in one: print(m)', 'def second():', '    for m in two: print(m)') });
    expect(graph.edges.filter(({ type }) => type === 'consumes').map(({ from }) => name(from)).sort()).toEqual(['a', 'b']);
    expect(graph.unresolved.filter(({ reason }) => reason === 'channel-dynamic')).toHaveLength(1);
  });
});

describe('an import of everything', () => {
  it.each<[string, string, readonly string[], readonly string[]]>([
    ['brings a name after its own value', 'TOPIC = "all"', ['TOPIC = "own"', 'from every import *'], ['run -> all']],
    ['leaves a name it does not have', 'OTHER = "all"', ['TOPIC = "own"', 'from every import *'], ['run -> own']],
    ['leaves one that is given its own later', 'TOPIC = "all"', ['from every import *', 'TOPIC = "own"'], ['run -> own']],
    ['may have failed', 'TOPIC = "all"', ['TOPIC = "own"', 'try:', '    from every import *', 'except ImportError:', '    pass'], ['row']],
    ['has a name in a branch', lines('import os', 'if os.getenv("X"):', '    TOPIC = "all"'), ['TOPIC = "own"', 'from every import *'], ['row']],
    ['shows only what it says', lines('TOPIC = "all"', '__all__ = ["OTHER"]'), ['TOPIC = "own"', 'from every import *'], ['run -> own']],
    ['says what it shows in a way that is not read', lines('TOPIC = "all"', '__all__ = ["OTHER"] + []'), ['TOPIC = "own"', 'from every import *'], ['row']],
    ['has the name from another it takes all of', 'from prod import *', ['TOPIC = "own"', 'from every import *'], ['run -> prod']],
    ['has it from another in a try', lines('try:', '    from prod import *', 'except ImportError:', '    pass'), ['TOPIC = "own"', 'from every import *'], ['row']],
    ['comes after another of the kind', 'TOPIC = "all"', ['from prod import *', 'from every import *'], ['run -> all']],
  ])('%s', (_what, every, body, expected) => {
    expect(sent([...body, ...sends('run', 'TOPIC')], { 'every.py': every })).toEqual(expected);
  });

  it.each<[string, readonly string[], readonly string[]]>([
    ['a case that raises, for the except', ['TOPIC = "own"', 'try:', '    match os.getenv("X"):', '        case "a":', '            from every import *', '            raise ValueError', '    TOPIC = "late"', 'except ValueError:', '    FOUND = TOPIC', ...sends('run', 'FOUND')], ['row']],
    ['a break, after the loop', ['TOPIC = "own"', 'for each in os.environ:', '    if each:', '        from every import *', '        break', '    raise ValueError', ...sends('run', 'TOPIC')], ['row']],
    ['a finally, whatever was before it', ['try:', '    TOPIC = "own"', 'except ValueError:', '    TOPIC = "other"', 'finally:', '    from every import *', ...sends('run', 'TOPIC')], ['run -> all']],
    ['an if for who checks types, in a try', ['from typing import TYPE_CHECKING', 'TOPIC = "own"', 'try:', '    if TYPE_CHECKING:', '        from every import *', '    os.getcwd()', 'except ValueError:', '    pass', ...sends('run', 'TOPIC')], ['run -> own']],
    ['a line after a function ran, of the module that has the same name', ['import every', ...sends('run', 'every.topic'), 'run()', 'from every import *'], ['row']],
  ])('in %s', (_what, body, expected) => {
    expect(sent(body, { 'every.py': lines('TOPIC = "all"', 'topic = "module"', 'class Every:', '    topic = "object"', 'every = Every()') })).toEqual(expected);
  });

  it('of a thing called like its module is not that module', () => {
    const module = { 'every.py': lines('topic = "module"', 'class Every:', '    topic = "object"', 'every = Every()') };
    expect(sent(['from every import every', ...sends('run', 'every.topic')], module)).toEqual(['run -> object']);
    expect(sent(['import every', ...sends('run', 'every.topic')], module)).toEqual(['run -> module']);
    expect(sent(['import every', ...sends('run', 'every.every.topic')], module)).toEqual(['run -> object']);
  });

  it('may be of a name a function gives another value', () => {
    expect(sent(['from prod import *', 'def change():', '    global TOPIC', '    TOPIC = "own"', ...sends('run', 'TOPIC')])).toEqual(['row']);
  });

  it('of what is not here may be any name bound before it, and none bound after', () => {
    expect(sentIn(graphOf({ 'main.py': lines('from elsewhere_kit import *', HEAD, 'TOPIC = "own"', ...sends('run', 'TOPIC')) }))).toEqual(['run -> own']);
    const graph = graphOf({ 'names.py': lines('TOPIC = "own"', 'from elsewhere_kit import *'), 'main.py': lines(HEAD, 'from names import TOPIC', ...sends('run', 'TOPIC')) });
    expect(sentIn(graph)).toEqual(['row']);
  });

  it('of modules that take all of each other is read in no time', () => {
    const modules = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`m${i}.py`, lines(...Array.from({ length: 6 }, (_each, j) => `from m${(i * 7 + j * 3 + 1) % 20} import *`), `N${i} = "n${i}"`)]));
    const start = performance.now();
    graphOf({ ...modules, 'main.py': lines(HEAD, 'from m0 import *', 'N1 = "own"', ...sends('run', 'N1')) });
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});

describe('the usual imports', () => {
  it('stay certain', () => {
    const body = [
      'from typing import TYPE_CHECKING',
      'try:',
      '    import ujson as json',
      'except ImportError:',
      '    import json',
      'from prod import TOPIC',
      'from prod import TOPIC',
      'if TYPE_CHECKING:',
      '    from prod import Settings, TOPIC',
      'import prod',
      'import prod as names',
      ...sends('one', 'TOPIC'),
      ...sends('two', 'prod.TOPIC'),
      ...sends('three', 'names.settings.topic'),
      'def four():',
      '    producer.send(TOPIC, json.dumps({}).encode())',
    ];
    expect(sent(body)).toEqual(['four -> prod', 'one -> prod', 'three -> prod', 'two -> prod']);
  });

  it('of one module by two spellings are one', () => {
    const graph = graphOf({ 'app/__init__.py': '', 'app/names.py': 'TOPIC = "a"', 'app/main.py': lines(HEAD, 'from app.names import TOPIC', 'from .names import TOPIC', ...sends('run', 'TOPIC')) });
    expect(sentIn(graph)).toEqual(['run -> a']);
  });
});

describe('the other readers', () => {
  it('ask an address and a type the same way', () => {
    const request = graphOf({ 'prod.py': 'URL = "http://a.test"', 'dev.py': 'URL = "http://b.test"', 'main.py': lines('import os', 'import httpx', ...either('from prod import URL', 'from dev import URL'), 'def run():', '    httpx.get(f"{URL}/x")') });
    expect(request.unresolved.map(({ reason }) => reason)).toEqual(['dynamic-http-url']);

    const kindOf = (...body: readonly string[]): string | undefined => {
      const { types } = graphOf({ 'requirements.txt': 'pydantic==2.11.0', 'kinds.py': lines('from typing import Literal', 'Kind = Literal["a"]'), 'main.py': lines('from typing import Literal', 'from fastapi import FastAPI', 'from pydantic import BaseModel', ...body, 'class Order(BaseModel):', '    kind: Kind', 'app = FastAPI()', '@app.post("/orders")', 'def add(order: Order): ...') });
      return types['type:stock#Order']?.fields?.[0]?.type;
    };
    expect(kindOf('from kinds import Kind')).toBe("'a'");
    expect(kindOf('from kinds import Kind', 'from .kinds import Kind')).toBe("'a'");
    expect(kindOf('from kinds import Kind', 'Kind = Literal["own"]')).toBe('unknown');
  });
});

describe('a function that may have run before a later value', () => {
  it.each<[string, readonly string[], readonly string[]]>([
    ['handed to a thread', ['from threading import Thread', 'TOPIC = "early"', ...sends('run', 'TOPIC'), 'Thread(target=run).start()', 'TOPIC = "late"'], ['row']],
    ['handed to partial', ['from functools import partial', 'TOPIC = "early"', ...sends('run', 'TOPIC'), 'partial(run)()', 'TOPIC = "late"'], ['row']],
    ['decorated by one of this service', ['TOPIC = "early"', 'def now(fn):', '    fn()', '    return fn', '@now', ...sends('run', 'TOPIC'), 'TOPIC = "late"'], ['row']],
    ['decorated by one of a library', ['from functools import lru_cache', 'TOPIC = "early"', '@lru_cache', ...sends('run', 'TOPIC'), 'TOPIC = "late"'], ['run -> late']],
    ['handed over after it', ['from threading import Thread', 'TOPIC = "early"', ...sends('run', 'TOPIC'), 'TOPIC = "late"', 'Thread(target=run).start()'], ['run -> late']],
  ])('is certain only where it cannot: %s', (_what, body, expected) => {
    expect(sent(body)).toEqual(expected);
  });
});

describe('a name a function gives another value', () => {
  it.each<[string, readonly string[]]>([
    ['one of two at once', ['host, topic = "h", "real"']],
    ['one of what a call gives', ['host, topic = os.uname()']],
    ['an item of a loop', ['for topic in os.listdir():', '    pass']],
  ])('is not certain where the module has it as %s', (_what, body) => {
    expect(sent([...body, 'def change():', '    global topic', '    topic = "other"', ...sends('run', 'topic')])).toEqual(['row']);
  });
});
