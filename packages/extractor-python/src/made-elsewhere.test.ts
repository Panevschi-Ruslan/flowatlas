/**
 * Objects of a class that are made in another way than by a call of its name
 * in sight, and what a session, a condition and a model handed over are.
 * Certain only where one thing is possible (R250, R252).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-elsewhere-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const model = (name: string, base: string, table: string, ...more: readonly string[]): string => [`class ${name}(${base}):`, `    __tablename__ = "${table}"`, ...more.map((each) => `    ${each}`)].join('\n');
const FILES = {
  'requirements.txt': 'sqlalchemy==2.0.30\nhttpx\naiokafka\ncelery',
  'app/__init__.py': '',
  'app/models.py': ['from sqlalchemy.orm import DeclarativeBase', 'class Base(DeclarativeBase): pass', model('Order', 'Base', 'orders'), model('User', 'Base', 'users'), model('Item', 'Order', 'items')].join('\n'),
  'app/db.py': 'from sqlalchemy import create_engine\nfrom sqlalchemy.orm import Session\nsession = Session(create_engine("x"))',
};

let made = 0;
const graphOf = (main: string, more: Record<string, string> = {}): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries({ ...FILES, ...more, 'app/main.py': main })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'shop' }).graph;
};

/**
 * What `app/main.py` asks for and reads, in the order of its lines: `row` for a
 * row about it, `?` behind a table that is a guess, and `~` behind what is not
 * certain to be run by the function it is drawn from.
 */
const said = (main: string, more: Record<string, string> = {}): readonly string[] => {
  const graph = graphOf(main, more);
  const label = (id: string): string => graph.nodes.find((each) => each.id === id)?.label ?? id;
  const isRun = (id: string): boolean => graph.edges.some((each) => each.to === id && each.type === 'calls' && each.confidence === 'static');
  const found: { readonly line: number; readonly text: string }[] = [];
  for (const { id, type, file, line = 0, meta } of graph.nodes) {
    if (file !== 'app/main.py') continue;
    if (type === 'http_out' && typeof meta?.['url'] === 'string' && !meta['url'].includes('…')) found.push({ line, text: `${meta['url']}${isRun(id) ? '' : '~'}` });
    if (type !== 'db_query') continue;
    for (const each of graph.edges) if (each.from === id && each.type === 'queries') found.push({ line, text: `${label(each.to)}${each.confidence === 'static' ? '' : ' ?'}${isRun(id) ? '' : '~'}` });
  }
  for (const { file, line = 0, reason } of graph.unresolved) if (file === 'app/main.py' && !/^(?:payload|call)-/.test(reason)) found.push({ line, text: 'row' });
  return found.sort((a, b) => a.line - b.line || (a.text < b.text ? -1 : 1)).map(({ text }) => text);
};

const A = '"https://a.test"';
const B = '"https://b.test"';
const HTTP = 'import httpx, os\n';
const API = `${HTTP}class Api:\n    def __init__(self, base): self.base = base\n    def go(self): httpx.get(self.base)\n`;
const DATA = `${HTTP}import dataclasses\nfrom dataclasses import dataclass, replace\n@dataclass\nclass Api:\n    base: str\n    def go(self): httpx.get(self.base)\n`;
const SQL = 'from sqlalchemy import select, delete, and_\nfrom sqlalchemy.orm import Session\nfrom sqlalchemy.ext.asyncio import AsyncSession\nfrom app.models import *\nfrom app.db import session\n';

describe('a session that is one of several kinds', () => {
  const HEAD = `${SQL}from typing import *\nclass Cache:\n    def get(self, key): return key\nEither = Union[Session, AsyncSession]\nLater: TypeAlias = "Session | AsyncSession"\n`;
  const run = (type: string): readonly string[] => said(`${HEAD}def run(db: ${type}):\n    db.execute(select(Order))\n    db.add(User())`);

  it.each(['Session | AsyncSession', 'Session | AsyncSession | None', 'Union[Session, AsyncSession]', 'Union[Session, AsyncSession, None]', 'Optional[Session]', 'Annotated[Session, "x"]', 'Annotated[Union[Session, AsyncSession], "x"]', 'Either', 'Later', '"Session | AsyncSession"', '"Optional[Session]"'])('is a session: %s', (type) => {
    expect(run(type)).toEqual(['orders', 'users']);
  });

  it.each(['Cache | Kit', 'dict | None', 'Union[str, int]'])('is none where none of them is: %s', (type) => {
    expect(run(type)).toEqual(['orders~']);
  });

  it('is one in an attribute, and in a field', () => {
    expect(said(`${SQL}class Orders:\n    def __init__(self, db: Session | AsyncSession): self.db = db\n    def go(self): self.db.execute(select(Order))`)).toEqual(['orders']);
    expect(said(`${SQL}from dataclasses import dataclass\n@dataclass\nclass Orders:\n    db: Session | AsyncSession\n    def go(self): self.db.execute(select(Order))`)).toEqual(['orders']);
  });

  it('is one where the class is made in two places with a session each', () => {
    const service = `${SQL}class Orders:\n    def __init__(self, db): self.db = db\n    def go(self):\n        self.db.get(Order, 1)\n        self.db.add(User())\n`;
    expect(said(`${service}one = Orders(Session())\ntwo = Orders(AsyncSession())`)).toEqual(['orders', 'users']);
    expect(said(`${service}def a(s: Session): Orders(s).go()\ndef b(t: AsyncSession): Orders(t).go()`)).toEqual(['orders', 'users']);
  });
});

describe('two requests of a method, with several makers of the class', () => {
  it('are both drawn', () => {
    const two = `${HTTP}class Api:\n    def __init__(self, a, b):\n        self.a = a\n        self.b = b\n    def go(self):\n        httpx.get(self.a)\n        httpx.get(self.b)\n`;
    expect(said(`${two}def run():\n    Api(${A}, ${B}).go()\ndef other():\n    Api("https://c.test", "https://d.test").go()`)).toEqual(['https://a.test~', 'https://b.test~', 'https://c.test~', 'https://d.test~']);
  });
});

describe('an object with another address than the one that is seen made', () => {
  it('has the one it is made with, where no other is made', () => {
    expect(said(`${API}Api(${A})`)).toEqual(['https://a.test']);
    expect(said(`${DATA}Api(${A})`)).toEqual(['https://a.test']);
  });

  it.each<[string, string]>([
    ['cls(…)', `${API}    @classmethod\n    def local(cls): return cls(${B})\nApi(${A})`],
    ['type(self)(…)', `${API}    def local(self): return type(self)(${B})\nApi(${A})`],
    ['self.__class__(…)', `${API}    def local(self): return self.__class__(${B})\nApi(${A})`],
    ['another name', `${API}Other = Api\nApi(${A})\nOther(${B})`],
    ['partial', `${API}from functools import partial\nApi(${A})\nmake = partial(Api, ${B})\nmake()`],
    ['an entry of a dict', `${API}ALL = {"x": Api}\nApi(${A})\nALL["x"](${B})`],
    ['an entry of a list', `${API}for kind in [Api]: kind(${B})\nApi(${A})`],
    ['a class handed over', `${API}def make(kind): return kind(${B})\nApi(${A})\nmake(Api)`],
    ['the default of a parameter', `${API}def use(api=Api(${B})): api.go()\nApi(${A})`],
    ['set on a dataclass', `${DATA}a = Api(${A})\na.base = ${B}`],
    ['replace', `${DATA}a = Api(${A})\nb = replace(a, base=${B})`],
    ['dataclasses.replace', `${DATA}a = Api(${A})\nb = dataclasses.replace(a, base=${B})`],
    ['a dataclass built on it', `${DATA}@dataclass\nclass Sub(Api):\n    more: int = 1\nApi(${A})\nSub(${B})`],
    ['a dataclass built on it, by name', `${DATA}@dataclass\nclass Sub(Api):\n    more: int = 1\nApi(base=${A})\nSub(base=${B})`],
    ['the class it is built on, called by name', `${API}class Sub(Api):\n    def __init__(self, x):\n        if x: Api.__init__(self, ${A})\n        else: super().__init__(${B})\nSub(1)\nSub(0)`],
    ['the class it is built on, called by name, of an object that is called', `${API}class Sub(Api):\n    def __init__(self, x):\n        if x: Api.__init__(self, ${A})\n        else: super().__init__(${B})\ndef run(): Sub(1).go()`],
  ])('is a row: %s', (_what, main) => {
    expect(said(main)).toEqual(['row']);
  });

  it('is a row where another module makes it under another name', () => {
    expect(said(`${API}Api(${A})`, { 'app/other.py': `from app.main import Api as Remote\nRemote(${B})` })).toEqual(['row']);
  });

  it('is a row where one of two classes has it set from outside', () => {
    const two = `${HTTP}class Remote:\n    def go(self): httpx.get(self.base)\nclass Orders(Remote):\n    base = ${A}\nclass Users(Remote):\n    base = ${B}\nclient = Orders()\n`;
    expect(said(two)).toEqual(['https://a.test']);
    expect(said(`${two}if os.getenv("LOCAL"): client.base = "https://c.test"`)).toEqual(['row']);
    expect(said(`${two}other = Users()\nif os.getenv("LOCAL"): client.base = "https://c.test"`)).toEqual(['row']);
  });
});

describe('an object no call of the method is seen on', () => {
  const sends = (line: string): string => `import httpx\nfrom aiokafka import AIOKafkaProducer\nfrom celery import Celery\nproducer = AIOKafkaProducer()\njobs = Celery("shop")\nclass Api:\n    def __init__(self, base): self.base = base\n    def go(self): ${line}\n`;
  const rowsOf = (main: string): readonly string[] => graphOf(main).unresolved.map(({ message = '' }) => message).filter((each) => each.includes('none of them is on one of the objects'));

  it.each(['httpx.get("https://" + self.base)', 'producer.send(self.base)', 'jobs.send_task(self.base)'])('is a row where the calls are on a class built on it: %s', (line) => {
    const users = `${sends(line)}class Users(Api): pass\ndef run(): Users("shop.one").go()\n`;
    expect(rowsOf(users)).toEqual([]);
    expect(rowsOf(`${users}one = Api("shop.two")`)).toHaveLength(1);
  });

  it('is a row beside what the calls say', () => {
    const run = `${sends('httpx.get(self.base)')}def run(): Api(${A}).go()\n`;
    expect(rowsOf(`${run}def other(): Api(${B}).go()`)).toEqual([]);
    expect(rowsOf(`${run}one = Api(${B})\ndef other(): one.go()`)).toEqual([]);
    expect(rowsOf(`${run}def other(api: Api): api.go()\none = Api(${B})`)).toEqual([]);
    expect(rowsOf(`${run}class Users(Api):\n    def __init__(self): super().__init__(${B})\none = Users()\ndef other(api: Api): api.go()`)).toEqual([]);
    expect(rowsOf(`${run}one = Api(${B})`)).toHaveLength(1);
    expect(rowsOf(`${run}class Users(Api):\n    def __init__(self): super().__init__(${B})\none = Users()`)).toHaveLength(1);
    expect(rowsOf(`${run}class Users(Api):\n    def __init__(self): super().__init__(${B})\n    def go(self): ...\none = Users()`)).toEqual([]);
  });
});

describe('a class a repository is built on', () => {
  const REPO = `${SQL}class Repo:\n    model = None\n    def wipe(self): session.execute(delete(self.model))\nclass Orders(Repo):\n    model = Order\nclass Users(Repo):\n    model = User\nOrders()\n`;

  it('has the table of the one that is used', () => {
    expect(said(REPO)).toEqual(['orders']);
  });

  it.each<[string, string]>([
    ['made', 'Users()'],
    ['annotated', 'def use(repo: Users): repo.wipe()'],
    ['annotated as text', 'def use(repo: "Users | None"): repo.wipe()'],
    ['injected', 'from typing import Annotated\nfrom fastapi import Depends\nDep = Annotated[Users, Depends()]'],
    ['in a list', 'ALL = [Users]'],
    ['in a dict', 'ALL = {"u": Users}'],
    ['handed over', 'register(Users)'],
    ['under another name', 'Other = Users\nOther()'],
    ['asked for', 'def use(repo): return isinstance(repo, Users)'],
  ])('is one of two where the other is %s', (_what, more) => {
    expect(said(`${REPO}${more}`)).toEqual(['row']);
  });

  it('is one of two where another module uses the other', () => {
    expect(said(REPO, { 'app/other.py': 'from app.main import Users as Many\nMany()' })).toEqual(['row']);
  });
});

describe('an object that may be of a class built on the one that is said', () => {
  it('is certain where nothing makes one', () => {
    expect(said(`${SQL}def keep(order: Order): session.add(order)`)).toEqual(['orders']);
  });

  it.each<[string, string]>([
    ['one is made', 'def keep(order: Order): session.add(order)\ndef run(): keep(Item())'],
    ['one is loaded', 'def keep(order: Order): session.add(order)\ndef run(): keep(session.get(Item, 1).order)'],
    ['one is asked for', 'def keep(order: Order):\n    if isinstance(order, Item): session.delete(order)'],
  ])('is in that table and maybe in more where %s', (_what, main) => {
    const all = said(`${SQL}${main}`);
    expect(all).toContain('orders');
    expect(all).toContain('row');
  });

  it('is a row for what a method of a mixin makes, where one of its classes is loaded and one makes itself', () => {
    const mixin = `${SQL}class Mixin:\n    @classmethod\n    def mk(cls): return cls()\n    def save(self): session.add(self.mk())\n${model('Cat', 'Mixin, Base', 'cats')}\n${model('Cow', 'Mixin, Base', 'cows', '@classmethod', 'def mk(cls): return Cow()')}\ndef run(): Cow().save()\n`;
    expect(said(mixin)).toEqual(['cows']);
    expect(said(`${mixin}def load():\n    return session.scalars(select(Cat))`)).toEqual(['row', 'cats']);
  });

  it('is in the tables of both, unless the class is concrete', () => {
    const cat = (isConcrete: string): readonly string[] => said(`${SQL}${model('Cat', 'User', 'cats', `__mapper_args__ = {"concrete": ${isConcrete}}`)}\ndef run(): session.add(Cat())`);
    expect(cat('True')).toEqual(['cats']);
    expect(cat('False')).toEqual(['cats', 'users']);
  });
});

describe('conditions kept in a list', () => {
  const run = (...body: readonly string[]): readonly string[] => said(`${SQL}def paid(x):\n    return [Order.paid, User.id == Order.user_id]\ndef one(x):\n    return User.id == x\ndef run(given, x):\n${body.map((each) => `    ${each}`).join('\n')}\n`);
  const query = 'session.execute(select(Order).where(*conditions))';

  it.each<[string, readonly string[], readonly string[]]>([
    ['written out', ['conditions = [Order.id == 1, User.id == 2]', query], ['orders', 'users']],
    ['in place', ['session.execute(select(Order).where(*[User.id == 1]))'], ['orders', 'users']],
    ['inside and_', ['conditions = (User.id == 1, Order.paid)', 'session.execute(select(Order).where(and_(*conditions)))'], ['orders', 'users']],
    ['put in later', ['conditions = [Order.id == 1]', 'if x: conditions.append(User.id == x)', query], ['orders', 'users ?']],
    ['written out, and more put in', ['conditions = [User.id == 1]', 'if x: conditions.append(Order.id == x)', query], ['orders', 'users']],
    ['written out, and taken out', ['conditions = [User.id == 1]', 'if x: conditions.pop()', query], ['orders', 'users ?']],
    ['of one table', ['conditions = [Order.id == 1]', 'conditions += [Order.paid]', 'conditions.extend([Order.id > x])', query], ['orders']],
    ['of two lists', ['session.execute(select(Order).where(*([Order.id == 1] + [User.id == 1])))'], ['orders', 'users']],
    ['of a function', ['session.execute(select(Order).where(*paid(x)))'], ['orders', 'users']],
    ['of a function for one', ['session.execute(select(Order).where(one(x)))'], ['orders', 'users']],
    ['handed over', ['session.execute(select(Order).where(*given))'], ['orders', 'row']],
    ['with some that are not read', ['conditions = [Order.id == 1]', 'conditions.extend(given)', query], ['orders', 'row']],
    ['given to another function', ['conditions = [Order.id == 1]', 'one(conditions)', query], ['orders', 'row']],
    ['values and no conditions', ['session.execute(select(Order).where(Order.id.in_([*given, 1])))'], ['orders']],
  ])('are read: %s', (_what, body, expected) => {
    expect(run(...body)).toEqual(expected);
  });
});

describe('a class of a package that is not read', () => {
  it.each(['select(Model)', 'select(Order, Model)', 'select(Order).join(Model)', 'delete(Model)'])('is a row: %s', (statement) => {
    expect(said(`${SQL}from kit import Model\ndef run():\n    session.execute(${statement})`).filter((each) => each !== 'orders')).toEqual(['row']);
  });

  it('is none for a function or a constant of one', () => {
    expect(said(`${SQL}from kit import total, LIMIT\ndef run():\n    session.execute(select(Order.id, total, LIMIT))`)).toEqual(['orders']);
  });
});

describe('a model handed to the function that runs the statement', () => {
  const WIPE = `${SQL}def wipe(first, second):\n    session.execute(delete(first))\n    session.execute(delete(second))\n`;

  it('is drawn from the function where all hand it the same', () => {
    expect(said(`${WIPE}def run(): wipe(Order, User)`)).toEqual(['orders', 'users']);
  });

  it('is drawn from each caller where they do not', () => {
    expect(said(`${WIPE}def run(): wipe(Order, User)\ndef other(): wipe(User, Order)`)).toEqual(['orders~', 'users~', 'orders~', 'users~']);
  });

  it('is a row too where one of them does not say it', () => {
    expect(said(`${WIPE}def run(): wipe(Order, User)\ndef other(x): wipe(x, x)`)).toEqual(['row', 'row', 'orders~', 'users~']);
  });
});

describe('a `with` that does not stop an exception', () => {
  const run = (opens: string, head: string): readonly string[] => said(`${HTTP}from contextlib import contextmanager\n${head}\ndef run():\n    name = ${A}\n    with ${opens}:\n        work()\n        name = ${B}\n    httpx.get(name)`);
  const exit = (value: string): string => `class Quiet:\n    def __enter__(self): ...\n    def __exit__(self, kind, value, trace): return ${value}`;
  const catching = (line: string, head = ''): string => `${head}\n@contextmanager\ndef quiet():\n    try:\n        yield\n    except ValueError: ${line}`;
  const OWN = 'class Own:\n    @contextmanager\n    def session(self):\n        try:\n            yield\n        except ValueError: pass';

  it.each<[string, string, string]>([
    ['one that says there was none', 'Quiet()', exit('kind is None')],
    ['one that answers', 'quiet()', catching('abort(400)', 'from flask import abort')],
    ['one that ends the program', 'quiet()', catching('sys.exit(1)', 'import sys')],
    ['one whose own function only raises', 'quiet()', catching('fail()', 'def fail(): raise KeyError("x")')],
    ['one of another package, under a name a class here has too', 'db.session()', `from kit import db\n${OWN}`],
    ['one of an object another package makes', 'db.session()', `from kit import Database\ndb = Database()\n${OWN}`],
  ])('ran to its end: %s', (_what, opens, head) => {
    expect(run(opens, head)).toEqual(['https://b.test']);
  });

  it.each<[string, string, string]>([
    ['one that says there was one', 'Quiet()', exit('kind is not None')],
    ['one that asks something else', 'Quiet()', exit('self.last is None')],
    ['one that asks something of the module', 'Quiet()', `last = None\n${exit('last is None')}`],
    ['one whose own function may come back', 'quiet()', catching('fail()', 'def fail():\n    if os.getenv("X"): raise KeyError("x")')],
    ['one of an object of the class here', 'db.session()', `${OWN}\ndb = Own()`],
  ])('may have ended before: %s', (_what, opens, head) => {
    expect(run(opens, head)).toEqual(['row']);
  });
});

describe('a method of a class others are built on, called on one of them', () => {
  const MAIN = 'https://main.test/items';
  const PARTNER = 'https://partner.test/items';
  const LEGACY = 'https://legacy.test';
  const clients = (more = ''): string =>
    `${HTTP}from fastapi import Depends\nclass Client:\n    base = "https://main.test"\n    def items(self): return httpx.get(f"{self.base}/items")\n${more}class Partner(Client):\n    base = "https://partner.test"\nclass Legacy(Client):\n    def items(self): return httpx.post("${LEGACY}")\n`;
  const SYNC = 'def sync(client: Client): return client.items()\ndef job(): sync(Partner())\n';
  const messagesOf = (main: string): readonly string[] => graphOf(main).unresolved.map(({ message = '' }) => message).filter((each) => each.includes('may be on one of several objects'));

  it('is certain where only one of them is ever made', () => {
    expect(said(`${clients()}${SYNC}`)).toEqual([PARTNER, LEGACY]);
    expect(said(`${clients('    def sync(self): self.items()\n')}def job(): Partner().sync()`)).toEqual([PARTNER, LEGACY]);
  });

  it.each<[string, string]>([
    ['a list of the classes', 'CLIENTS = {"main": Client, "partner": Partner, "legacy": Legacy}'],
    ['another name', 'Alias = Client'],
    ['a default', 'def make(cls: type[Client] = Client): return cls()'],
    ['the module', 'client = Client()'],
    ['a dependency', 'def route(client: Client = Depends(Client)): return client'],
  ])('is each of them that may be, with a row, where another is made by %s', (_what, line) => {
    expect(said(`${clients()}${line}\n${SYNC}`)).toEqual(['row', LEGACY, `${MAIN}~`, `${PARTNER}~`]);
    expect(messagesOf(`${clients()}${line}\n${SYNC}`)).toHaveLength(1);
  });

  it('is each of them in a method of the class itself', () => {
    expect(said(`${clients('    def sync(self): self.items()\n')}client = Client()\ndef job(): Partner().sync()`)).toEqual(['row', `${MAIN}~`, `${PARTNER}~`, LEGACY]);
  });

  it('is each of them where the client it asks with is made with its own address', () => {
    const kept = `${HTTP}class Client:\n    base = "https://main.test"\n    def __init__(self): self.http = httpx.Client(base_url=self.base)\n    def items(self): return self.http.get("/items")\nclass Partner(Client):\n    base = "https://partner.test"\nclass Legacy(Client):\n    def items(self): return 1\n`;
    expect(said(`${kept}${SYNC}`)).toEqual([PARTNER]);
    expect(said(`${kept}client = Client()\nLegacy()\n${SYNC}`)).toEqual(['row', `${MAIN}~`, `${PARTNER}~`]);
  });

  it('is no certain address of another service either', () => {
    const { edges } = graphOf(`${clients()}client = Client()\n${SYNC}`);
    expect(edges.filter(({ to }) => /(?:main|partner)\.test$/.test(to)).map(({ confidence }) => confidence)).toEqual(['heuristic', 'heuristic']);
  });

  it('is one where they all say the same', () => {
    const same = clients().replace('https://partner.test', 'https://main.test');
    expect(said(`${same}client = Client()\n${SYNC}`)).toEqual([MAIN, LEGACY]);
  });

  it('is certain on one made at the call, with a row for another that is never seen asked', () => {
    const users = `${HTTP}class Client:\n    base = "https://main.test"\n    def __init__(self): self.http = httpx.Client(base_url=self.base)\n    def items(self): return self.http.get("/items")\nclass Partner(Client):\n    base = "https://partner.test"\n`;
    expect(said(`${users}client = Client()\ndef job(): Partner().items()`)).toEqual(['row', PARTNER]);
  });

  /** What a call leads to, `line:address`, with `?` where that is a guess. */
  const leads = (main: string): readonly string[] => {
    const { nodes, edges } = graphOf(main);
    const line = new Map(nodes.map((each) => [each.id, each.line]));
    return edges.flatMap(({ from, to, confidence }) => (to.includes('external_api:') ? [`${line.get(from)}:${nodes.find(({ id }) => id === to)?.label}${confidence === 'static' ? '' : ' ?'}`] : [])).sort();
  };
  const maker = (own: string): string => `${HTTP}def make(): return open("x").read()\nclass Client:\n    def __init__(self, v="http://main.test"): self.v = v\n    def go(self): httpx.get(self.v)\nclass Partner(Client):\n    def __init__(self, ${own}\nclient = Client()\ndef run(c: Client): c.go()\n`;
  const OWN = maker('v="http://partner.test"): super().__init__(v)');
  const EACH = ['main.test ?', 'one.test ?', 'two.test ?'];

  it.each<[string, string, readonly number[]]>([
    ['handed to a function', `${OWN}def a(): run(Partner("http://one.test"))\ndef b(): run(Partner("http://two.test"))`, [9]],
    ['held by another', `${OWN}class Service:\n    def __init__(self, c: Client): self.c = c\n    def run(self): self.c.go()\ndef a(): Service(Partner("http://one.test")).run()\ndef b(): Service(Partner("http://two.test")).run()`, [12, 9]],
    ['in a method of its own', `${OWN.replace('class Partner', '    def sync(self): self.go()\nclass Partner')}def a(): Partner("http://one.test").sync()\ndef b(): Partner("http://two.test").sync()`, [10, 6]],
  ])('is each that is made, as a guess, where one class is made with several addresses, %s', (_what, main, lines) => {
    expect(leads(main)).toEqual(lines.flatMap((line) => EACH.map((each) => `${line}:${each}`)));
    expect(messagesOf(main)).toHaveLength(1);
  });

  it.each<[string, string]>([
    ['a value that is not read', `${maker('v=make()): super().__init__(v)')}def a(): run(Partner())`],
    ['an address built from what it is handed', `${maker('v): super().__init__(f"http://{v}.test")')}def a(x): run(Partner(x))`],
    ['more addresses than are followed', `${OWN}${Array.from({ length: 9 }, (_, at) => `def a${at}(): run(Partner("http://p${at}.test"))\n`).join('')}`],
  ])('is a guess with a row where one of the objects is made with %s', (_what, main) => {
    expect(leads(main)).toEqual(['9:main.test ?']);
    expect(graphOf(main).unresolved.map(({ message }) => message)).toEqual([expect.stringContaining('is read for 0 of the 1 calls of Client.go: on some of the objects they may be on')]);
  });

  it('is certain on an object made at the call, whatever another function is handed', () => {
    const unclear = `${OWN}def a(): run(Partner("http://one.test"))\n`;
    expect(leads(`${unclear}def b(): Client().go()\ndef c(): Partner("http://two.test").go()`).filter((each) => !each.startsWith('9:'))).toEqual(['11:main.test', '12:two.test']);
  });

  it('is a guess where the call may run a method of another class', () => {
    const service = `${HTTP}class Client:\n    def go(self): httpx.get("http://" + self.host)\n    host = "main.test"\nclass Other(Client):\n    def go(self): ...\n`;
    expect(leads(`${service}class Mine(Client):\n    host = "mine.test"\ndef run(c: Client): c.go()\ndef a(): run(Mine())\ndef b(): run(Other())\ndef c(): Client().go()`)).toEqual(['12:main.test', '9:main.test ?', '9:mine.test ?']);
  });

  const inLoop = (line: string, loop: string, list = 'ALL = [One(), Two()]'): string => `${SENDS}${HTTP}class One:\n    name = "shop.one"\n    def go(self): ${line}\nclass Two(One):\n    name = "shop.two"\n    def go(self): return super().go()\n${list}\ndef each():\n    ${loop}\ndef run(one: One): one.go()\ndef job(): run(One())`;
  const LINES = [
    ['a channel', 'producer.send(self.name)', 'message '],
    ['a task', 'jobs.send_task(self.name)', 'task '],
    ['a request', 'httpx.get("http://" + self.name)', 'GET '],
  ] as const;
  const sentAt = (main: string): readonly string[] => graphOf(main).nodes.flatMap(({ type, label, line }) => ((type === 'producer' || type === 'http_out') && !label.endsWith('?') ? [`${line}:${label}`] : [])).sort();

  it.each(LINES)('is said at a loop over some of them for %s', (_what, line) => {
    const byLoop = (loop: string, list?: string): readonly string[] => sentAt(inLoop(line, loop, list)).filter((each) => each.startsWith('14:')).map((each) => each.replace(/^14:(?:message|task|GET) (?:\/ )?/, ''));
    const plain = byLoop('for one in ALL: one.go()');
    expect(plain).toHaveLength(1);
    expect(byLoop('for one in [One(), Two()]: one.go()')).toEqual(plain);
    expect(byLoop('return [one.go() for one in ALL]')).toEqual(plain);
    expect(byLoop('for one in ALL.values(): one.go()', 'ALL = {"a": One(), "b": Two()}')).toEqual(plain);
    expect(byLoop('for kind in ALL: kind().go()', 'ALL = [One, Two]')).toEqual(plain);
    // Neither is that list.
    expect(byLoop('return [[one.go() for one in ALL] for ALL in more]')).toEqual([]);
    expect(byLoop('for one in ALL: one = kept[0]; one.go()', 'kept = open("x").readlines(); ALL = [One(), Two()]')).toEqual([]);
    // None of the loop runs it itself: `Two` comes by a line of its own.
    expect(byLoop('for one in ALL: one.go()', 'ALL = [Two()]')).toEqual([]);
  });

  it.each(LINES)('is a row where a list may hold more than is written in it for %s', (_what, line) => {
    const rows = (list: string): number => graphOf(inLoop(line, 'for one in ALL: one.go()', `two = Two()\ndef make(key): return kept[key]\n${list}`)).unresolved.filter(({ message = '' }) => message.includes('in a form that is read')).length;
    expect(rows('ALL = [One(), Two()]')).toBe(0);
    expect(rows('ALL = [One(), Two()]\nALL.append(make())')).toBe(1);
    expect(rows('ALL = [One(), *others]')).toBe(1);
    expect(rows('ALL = [One(), make(1)]')).toBe(1);
  });

  const SENDS = `from aiokafka import AIOKafkaProducer\nfrom celery import Celery\nproducer = AIOKafkaProducer()\njobs = Celery("shop")\n`;
  it.each<[string, string, readonly string[]]>([
    ['a channel', 'producer.send(self.name)', ['message shop.one', 'message shop.two']],
    ['a task', 'jobs.send_task(self.name)', ['task shop.one', 'task shop.two']],
  ])('is each of them, with a row, for %s', (_what, line, names) => {
    const service = `${SENDS}class One:\n    name = "shop.one"\n    def go(self): ${line}\nclass Two(One):\n    name = "shop.two"\nclass Other(One):\n    def go(self): ...\n`;
    const of = (main: string): readonly [readonly string[], readonly string[]] => {
      const { nodes, edges } = graphOf(main);
      const sent = nodes.filter(({ type, label }) => type === 'producer' && !label.endsWith('?'));
      return [sent.map(({ label }) => label).sort(), sent.flatMap(({ id }) => edges.filter(({ to }) => to === id).map(({ confidence }) => confidence))];
    };
    expect(of(`${service}def run(one: One): one.go()\ndef job(): run(Two())`)).toEqual([[names[1]], ['static']]);
    const open = `${service}one = One()\nother = Other()\ndef run(one: One): one.go()\ndef job(): run(Two())`;
    expect(of(open)).toEqual([names, ['heuristic', 'heuristic']]);
    expect(messagesOf(open)).toHaveLength(1);
    // Two that say the same are said once.
    expect(of(`${service}class Same(One): pass\nsame = Same()\n${open.slice(service.length)}`)).toEqual([names, ['heuristic', 'heuristic']]);
  });

  it('is that of a class whose own method goes on with it', () => {
    const above = 'class Kept(Client):\n    base = "https://kept.test"\n    def items(self): return super().items()\n';
    const KEPT = 'https://kept.test/items';
    // Each comes by a line of its own, so nothing is left to say.
    expect(said(`${clients()}${above}${SYNC}def other(): sync(Kept())`)).toEqual([LEGACY, `${KEPT}~`, `${PARTNER}~`]);
    const twice = 'class Again(Kept):\n    base = "https://again.test"\n    def items(self): return super().items()\n';
    const AGAIN = 'https://again.test/items';
    expect(said(`${clients()}${above}${twice}def job(): Again().items()`)).toEqual([AGAIN, LEGACY]);
    expect(said(`${clients()}${above}${twice}def job(): Again().items()\ndef other(): Kept().items()`)).toEqual(['row', LEGACY, `${AGAIN}~`, `${KEPT}~`]);
  });

  it.each(['one.items()', 'super().items()'])('is a row where there are too many of them: %s', (call) => {
    const many = Array.from({ length: 30 }, (_, i) => `class P${i}(${call.startsWith('super') ? 'Kept' : 'Client'}):\n    base = "https://p${i}.test"\nP${i}()\n`).join('');
    const service = `${clients()}class Kept(Client):\n    def items(self): return super().items()\n${many}def run(one: Client): one.items()\n`;
    expect(said(service)).toEqual(['row', LEGACY]);
    // It is told of beside a call that is known.
    expect(graphOf(`${service}def other(): Partner().items()`).unresolved.map(({ message = '' }) => message)).toContainEqual(expect.stringContaining(`is read for ${call.startsWith('super') ? '2 of the 3' : '1 of the 2'} calls`));
  });

  it('is each of them for a task that is an attribute', () => {
    const jobs = 'from celery import Celery\njobs = Celery("shop")\n@jobs.task(name="shop.one")\ndef first(): ...\n@jobs.task(name="shop.two")\ndef second(): ...\nclass One:\n    job = first\n    def go(self): self.job.delay()\nclass Two(One):\n    job = second\none = One()\ndef run(one: One): one.go()\ndef other(): run(Two())\n';
    expect(graphOf(jobs).nodes.filter(({ type }) => type === 'producer').map(({ label }) => label)).toEqual(['task shop.one', 'task shop.two']);
    expect(messagesOf(jobs)).toHaveLength(1);
  });

  it('is each of them for a queue, and binds none for certain', () => {
    const of = (line: string): string => `import pika\ndef handle(channel, method, properties, body): ...\nchannel = pika.BlockingConnection().channel()\nclass One:\n    name = "shop.one"\n    def go(self): ${line}\nclass Two(One):\n    name = "shop.two"\none = One()\ndef run(one: One): one.go()\ndef other(): run(Two())\n`;
    expect(messagesOf(of('channel.basic_consume(self.name, handle)'))).toHaveLength(1);
    const bound = graphOf(`${of('channel.queue_bind("shop.all", self.name, "paid")')}channel.basic_consume("shop.all", handle)`);
    expect(bound.unresolved.filter(({ reason }) => reason === 'queue-binding-unread').map(({ message = '' }) => message.includes('neither of which is read'))).toEqual([true]);
  });

  it('is each of them, with a row, for a table', () => {
    const service = `${SQL}class Store:\n    kind = Order\n    def drop(self, model): session.execute(delete(model))\n    def load(self, model): session.execute(select(self.kind, model))\nclass Users(Store):\n    kind = User\nclass Other(Store):\n    def load(self, model): ...\n    def drop(self, model): ...\none = Store()\ntwo = Users()\nthree = Other()\n`;
    const RUN = 'def run(store: Store):\n    store.load(User)\n    store.drop(User)\n    store.drop(Item)';
    // `drop` is the same whichever of them it is on, and runs one time; on `Other` it runs nothing.
    expect(said(`${service}${RUN}`)).toEqual(['row', 'orders ?~', 'users ?~', 'users ?~', 'users ?~', 'items ?~']);
    expect(said(`${service.replace('three = Other()\n', '')}${RUN}`)).toEqual(['row', 'orders ?~', 'users ?~', 'users ?~', 'users~', 'items~']);
  });
});

describe('a name that is asked for its class', () => {
  const run = (test: string, line = 'session.delete(row)'): readonly string[] => said(`${SQL}def run(row: Order | User, other):\n    if ${test}:\n        ${line}`);

  it('is of that class behind the question', () => {
    expect(run('isinstance(row, User)')).toEqual(['users']);
    expect(run('other and isinstance(row, User)')).toEqual(['users']);
    expect(run('isinstance(row, Order)')).toEqual(['orders']);
    // `Item` is built on `Order`, and may be asked about as that.
    expect(said(`${SQL}def run(row: Order | User):\n    if isinstance(row, Order): session.delete(row)\ndef more(): return Item()`)).toEqual(['orders', 'row']);
    expect(said(`${SQL}def run(row):\n    if isinstance(row, Item): pass\n    elif isinstance(row, User): session.add(row)`)).toEqual(['users']);
  });

  it.each<[string, string, string?]>([
    ['one of two questions', 'isinstance(row, User) or other'],
    ['one that is turned round', 'not isinstance(row, User)'],
    ['several classes', 'isinstance(row, (Order, User))'],
    ['another name', 'isinstance(other, User)'],
    ['a name that is given something else since', 'isinstance(row, User)', 'row = other; session.delete(row)'],
  ])('is not known behind %s', (_what, test, line) => {
    expect(run(test, line)).toEqual(['row']);
  });

  it('is not known where the question is no answer', () => {
    expect(said(`${SQL}def run(row, isinstance):\n    if isinstance(row, User): session.delete(row)`)).toEqual(['row']);
    expect(said(`${SQL}def run(row: Order | User):\n    if isinstance(row, User): pass\n    else: session.delete(row)`)).toEqual(['row']);
  });
});

describe('a name that is given something in what a loop goes through', () => {
  it('has it in the loop and behind it', () => {
    expect(said(`${HTTP}def run():\n    url = ${A}\n    for each in [(url := ${B}), 1]: httpx.get(url)\n    httpx.get(url)`)).toEqual(['https://b.test', 'https://b.test']);
  });

  it('is one of two where that may be passed over', () => {
    expect(said(`${HTTP}def run(more):\n    url = ${A}\n    for each in more or [(url := ${B})]: httpx.get(url)`)).toEqual(['row']);
  });
});

describe('the row of a statement that is not followed', () => {
  const rowsOf = (line: string): readonly string[] => graphOf(`${SQL}def one(q): return kit(q)\ndef run(repo, q):\n    ${line}`).unresolved.map(({ message = '' }) => message);

  it.each<[string, string]>([
    ['session.execute(repo.build(q))', 'repo.build(…)'],
    ['session.execute(repo.build(q).where(q))', 'repo.build(…)'],
    ['session.execute(one(q))', 'one(…)'],
    ['s = repo.get(); session.execute(s.where(q))', 'repo.get(…)'],
    ['session.execute(q.stmt)', 'q.stmt'],
  ])('names what it begins with: %s', (line, name) => {
    expect(rowsOf(line)).toEqual([expect.stringContaining(`: it begins with ${name}.`)]);
  });
});

describe('the work of a class built on many', () => {
  it.each<[string, readonly number[]]>([
    ['in an order Python can work out', [1, 2, 3, 4, 5, 6]],
    ['in one it can not', [6, 5, 4, 3, 2, 1]],
  ])('does not grow with the ways to each of them, %s', (_what, backs) => {
    const many = 60;
    const classes = Array.from({ length: many }, (_, i) => {
      const bases = backs.map((back) => i - back).filter((each) => each >= 0).map((each) => `C${each}`);
      const own = i === 0 ? 'self.base = kwargs.get("base")' : 'super().__init__(*args, **kwargs)';
      return `class C${i}(${bases.join(', ')}):\n    def __init__(self, *args, **kwargs): ${own}\n    def go${i}(self): httpx.get(self.base)`;
    });
    const start = performance.now();
    graphOf(`${HTTP}${classes.join('\n')}\nC${many - 1}(base=${A})`);
    // It took 40 seconds, and takes a tenth of one.
    expect(performance.now() - start).toBeLessThan(4_000);
  });
});
