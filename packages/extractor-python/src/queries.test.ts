import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-queries-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (files: Record<string, string>): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries({ 'requirements.txt': 'sqlalchemy==2.0.30', ...files })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'catalog' }).graph;
};

const HEAD = [
  'import os',
  'from typing import Annotated',
  'import asyncpg, databases, psycopg, sqlite3',
  'from fastapi import Depends',
  'from sqlalchemy import Column, Integer, MetaData, Table, create_engine, delete, exists, func, insert, select, text, union, update',
  'from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine',
  'from sqlalchemy.orm import DeclarativeBase, Mapped, Session, aliased, joinedload, relationship, sessionmaker',
  'class Base(DeclarativeBase):',
  '    pass',
  'class Item(Base):',
  '    __tablename__ = "items"',
  'class Order(Base):',
  '    __tablename__ = "orders"',
  '    items: Mapped[list[Item]] = relationship()',
  'stock = Table("stock", MetaData(), Column("id", Integer))',
  '',
].join('\n');

/**
 * `load: read orders items`: each query by the function that asks it. A `~` is
 * in front of a query that is not seen run, and of a table that is there on some ways alone.
 */
const read = (source: string, more: Record<string, string> = {}): { readonly queries: readonly string[]; readonly rows: readonly string[] } => {
  const graph = graphOf({ 'main.py': `${HEAD}${source}`, ...more });
  const labels = new Map(graph.nodes.map(({ id, label }) => [id, label]));
  const queries = graph.nodes
    .filter(({ type }) => type === 'db_query')
    .map((node) => {
      const asked = graph.edges.find(({ to, type }) => to === node.id && type === 'calls');
      const to = graph.edges.filter(({ from, type }) => from === node.id && type === 'queries').map((edge) => `${edge.confidence === 'static' ? '' : '~'}${labels.get(edge.to) ?? ''}`);
      return `${asked?.confidence === 'heuristic' && to.length > 0 ? '~' : ''}${labels.get(asked?.from ?? '') ?? '?'}: ${[node.meta?.['op'] ?? '?', ...to.sort()].join(' ')}`;
    });
  return { queries: queries.sort(), rows: graph.unresolved.map(({ reason, level }) => (level === undefined ? reason : `${reason} (${level})`)).sort() };
};

const inSession = (statement: string): string => `def load(session: Session, id):\n    return session.execute(${statement})`;
const reads = (source: string, ...queries: readonly string[]): void => expect(read(source)).toEqual({ queries, rows: [] });

describe('a statement of 2.0', () => {
  it.each<[string, string, string]>([
    ['select(Order)', 'select(Order)', 'read orders'],
    ['a column', 'select(Order.id)', 'read orders'],
    ['columns of two', 'select(Order.id, Item.id)', 'read items orders'],
    ['a join', 'select(Order).join(Item)', 'read items orders'],
    ['a join by a relationship', 'select(Order).join(Order.items)', 'read items orders'],
    ['a join from one to another', 'select(Order.id).join_from(Order, Item)', 'read items orders'],
    ['an outer join and a condition', 'select(Order).outerjoin(Item, Item.order_id == Order.id).where(Order.id == id).order_by(Order.id)', 'read items orders'],
    ['select_from', 'select(func.count()).select_from(Order)', 'read orders'],
    ['a function of a column', 'select(func.count(Order.id))', 'read orders'],
    ['a function of a value', 'select(func.coalesce(Order.id, id))', 'read orders'],
    ['exists', 'select(exists().where(Item.order_id == id))', 'read items'],
    ['a statement in a condition', 'select(Order).where(Order.id.in_(select(Item.order_id)))', 'read items orders'],
    ['a relationship in a condition', 'select(Order).where(Order.items.any(Item.id == id))', 'read items orders'],
    ['another name', 'select(aliased(Order))', 'read orders'],
    ['two together', 'union(select(Order.id), select(Item.id))', 'read items orders'],
    ['other columns', 'select(Order).where(Order.id == id).with_only_columns(func.count())', 'read orders'],
    ['columns of another in place of its own', 'select(Order.id).with_only_columns(Item.id)', 'read items'],
    ['columns of another beside its own', 'select(Order.id).with_only_columns(Item.id, maintain_column_froms=True)', 'read items orders'],
    ['a Table', 'select(stock.c.id)', 'read stock'],
    ['a Table and its own method', 'stock.select()', 'read stock'],
    ['the older list', 'select([stock.c.id, Order.id])', 'read orders stock'],
    ['insert', 'insert(Order).values(id=1).returning(Order.id)', 'write orders'],
    ['update', 'update(Order).where(Order.id == id).values(id=2)', 'write orders'],
    ['delete', 'delete(Order).where(Order.id == id)', 'delete orders'],
    ['insert of a Table', 'stock.insert().values(id=1)', 'write stock'],
    ['update of a Table', 'stock.update().where(stock.c.id == id)', 'write stock'],
    ['delete of a Table', 'stock.delete()', 'delete stock'],
  ])('%s', (_, statement, found) => reads(inSession(statement), `load: ${found}`));

  it('may be of another package under the same name', () => {
    reads('from sqlalchemy.dialects.postgresql import insert as put\ndef load(session: Session):\n    session.execute(put(Order).values(id=1).on_conflict_do_nothing())', 'load: write orders');
    expect(read('from tools import select as pick\ndef load(session: Session):\n    session.execute(pick(Order))')).toEqual({ queries: ['load: ?'], rows: ['dynamic-table-name'] });
  });

  it.each(['scalar', 'scalars', 'stream', 'stream_scalars'])('is run by %s', (method) => reads(`async def load(session: AsyncSession):\n    return await session.${method}(select(Order))`, 'load: read orders'));

  it('is run by exec of SQLModel', () => reads('from sqlmodel import Session as Own, select as pick\ndef load(session: Own):\n    return session.exec(pick(Order)).first()', 'load: read orders'));

  it.each<[string, string, readonly string[]]>([
    ['a statement in its condition', 'update(Order).where(Order.id.in_(select(Item.order_id))).values(id=1)', ['read items', 'write orders']],
    ['another table in its condition', 'update(Order).where(Order.id == Item.order_id).values(id=1)', ['read items', 'write orders']],
    ['a statement in a value', 'update(Order).values(total=select(func.sum(Item.price)).scalar_subquery())', ['read items', 'write orders']],
    ['the rows it puts in', 'insert(Order).from_select(["id"], select(Item.order_id))', ['read items', 'write orders']],
    ['its own table', 'delete(Order).where(Order.id.in_(select(Order.id)))', ['delete orders']],
  ])('reads %s beside the change', (_, statement, found) => reads(inSession(statement), ...found.map((each) => `load: ${each}`)));

  it.each<[string, string]>([
    ['get', 'session.get(Item, id)'],
    ['scalar', 'session.scalar(select(Item))'],
    ['execute', 'session.execute(select(Item)).scalar_one()'],
    ['a query', 'session.query(Item).first()'],
    ['a query of one line more', 'session.query(Item).filter(Item.id == id).all()[0]'],
  ])('is not on the table of a value %s loaded', (_, loaded) => {
    const load = `def load(session: Session, id):\n    item = ${loaded}\n    return session.execute(`;
    for (const statement of ['select(Order).where(Order.id == item.order_id)', 'update(Order).values(id=item.order_id)', 'select(Order).where(Order.id.in_([item.order_id]))']) {
      expect(read(`${load}${statement})`).queries).toEqual(['load: read items', `load: ${statement.startsWith('select') ? 'read' : 'write'} orders`]);
    }
  });
});

describe('a session', () => {
  const kept = (line: string): string => `def load(session: Session, id):\n    order = Order(id=id)\n    ${line}`;
  it.each<[string, string, string]>([
    ['get', 'def load(session: Session, id):\n    return session.get(Order, id)', 'read orders'],
    ['add', kept('session.add(order)'), 'write orders'],
    ['add in place', kept('session.add(Order(id=id))'), 'write orders'],
    ['merge', kept('session.merge(order)'), 'write orders'],
    ['delete', kept('session.delete(order)'), 'delete orders'],
    ['add_all', kept('session.add_all([order, Item(id=1)])'), 'write items orders'],
    ['add_all of one for each', kept('session.add_all([Item(id=each) for each in id])'), 'write items'],
    ['bulk_save_objects', kept('session.bulk_save_objects([order])'), 'write orders'],
    ['bulk_insert_mappings', kept('session.bulk_insert_mappings(Order, id)'), 'write orders'],
  ])('%s', (_, source, found) => reads(source, `load: ${found}`));

  it.each<[string, string]>([
    ['handed over with its type', 'def drop(session: Session, order: Order):\n    session.delete(order)'],
    ['one get gave', 'def drop(session: Session, id):\n    order = session.get(Order, id)\n    session.delete(order)'],
    ['one a query gave', 'def drop(session: Session, id):\n    order = session.query(Order).filter(Order.id == id).first()\n    session.delete(order)'],
    ['one scalar gave', 'async def drop(session: AsyncSession, id):\n    order = await session.scalar(select(Order).where(Order.id == id))\n    await session.delete(order)'],
    ['one of the rows', 'async def drop(session: AsyncSession, id):\n    found = await session.execute(select(Order))\n    order = found.scalar_one_or_none()\n    await session.delete(order)'],
    ['one of the scalars', 'def drop(session: Session, id):\n    order = session.scalars(select(Order)).first()\n    session.delete(order)'],
    ['one a function gives, by its type', 'def find(id) -> Order | None:\n    return cache[id]\ndef drop(session: Session, id):\n    order = find(id)\n    session.delete(order)'],
  ])('deletes %s', (_, source) => expect(read(source).queries).toContain('drop: delete orders'));

  it.each<[string, string]>([
    ['nothing says its type', 'def load(session: Session, order):\n    session.add(order)'],
    ['it is one of two', 'def load(session: Session, id):\n    order = Order() if id else Item()\n    session.add(order)'],
    ['it is a column and no object', 'def load(session: Session):\n    order = session.scalar(select(Order.id))\n    session.delete(order)'],
    ['a list is filled elsewhere', 'def load(session: Session, orders):\n    session.add_all(orders)'],
    ['a list is added to', 'def load(session: Session, more):\n    all = [Order()]\n    all.append(more)\n    session.add_all(all)'],
  ])('is a row where %s', (_, source) => {
    const { queries, rows } = read(source);
    expect(queries.filter((each) => !each.includes('read'))).toEqual([expect.stringMatching(/^load: (?:write|delete)$/)]);
    expect(rows).toEqual(['dynamic-table-name']);
  });
});

describe('a query of 1.4', () => {
  const query = (chain: string): string => `def load(session: Session, id):\n    return session.query(${chain}`;
  it.each<[string, string, string]>([
    ['all', 'Order).all()', 'read orders'],
    ['first, by a condition', 'Order).filter(Order.id == id).first()', 'read orders'],
    ['one, by a name', 'Order).filter_by(id=id).one()', 'read orders'],
    ['count of a join', 'Order).join(Item).count()', 'read items orders'],
    ['a join by a relationship', 'Order).join(Order.items).all()', 'read items orders'],
    ['a column', 'Order.id).scalar()', 'read orders'],
    ['get', 'Order).get(id)', 'read orders'],
    ['update', 'Order).filter(Order.id == id).update({"id": 2})', 'write orders'],
    ['delete', 'Order).filter(Order.id == id).delete()', 'delete orders'],
  ])('%s', (_, chain, found) => reads(query(chain), `load: ${found}`));

  it('is one query where it is put together line by line', () => {
    reads('def load(session: Session, id):\n    query = session.query(Order)\n    query = query.filter(Order.id == id)\n    return query.all()', 'load: read orders');
  });

  it('is a guess where it is not seen run', () => reads(query('Order)'), '~load: read orders'));
});

describe('where a statement comes from', () => {
  it('is followed through a variable', () => reads('def load(session: Session, id):\n    statement = select(Order)\n    statement = statement.where(Order.id == id)\n    return session.execute(statement)', 'load: read orders'));

  it('has a table that is joined on some ways alone as a guess', () => {
    reads('def load(session: Session, full):\n    statement = select(Order)\n    if full:\n        statement = statement.join(Item)\n    return session.execute(statement)', 'load: read orders ~items');
  });

  it('is a row where it is one of two on other tables, and each is a guess', () => {
    const { queries, rows } = read('def load(session: Session, full):\n    if full:\n        statement = select(Order)\n    else:\n        statement = select(Item)\n    return session.execute(statement)');
    expect(queries).toEqual(['load: ?', '~load: read items', '~load: read orders']);
    expect(rows).toEqual(['dynamic-table-name']);
  });

  it('is a row where one of the things it may be was not read', () => {
    const { queries, rows } = read('def load(session: Session, full):\n    statement = select(Order)\n    if full:\n        statement = elsewhere.narrow(statement)\n    return session.execute(statement)');
    expect(queries).toEqual(['load: ?', '~load: read orders']);
    expect(rows).toEqual(['dynamic-table-name']);
  });

  it('is followed one step into a function, and drawn where it is run', () => {
    reads('def of(id):\n    return select(Order).where(Order.id == id)\ndef load(session: Session, id):\n    return session.execute(of(id).join(Item))', 'load: read items orders');
  });

  it('is followed into a method', () => {
    reads('class Orders:\n    def __init__(self, session: Session):\n        self.session = session\n    def of(self):\n        return select(Order)\n    def load(self):\n        return self.session.execute(self.of())', 'Orders.load: read orders');
  });

  it('is a row two steps away, and a guess where it is built', () => {
    const { queries, rows } = read('def first():\n    return select(Order)\ndef second():\n    return first()\ndef load(session: Session):\n    return session.execute(second())');
    expect(queries).toEqual(['load: ?', '~first: read orders']);
    expect(rows).toEqual(['dynamic-table-name']);
  });

  it('says of one that is handed over that it is drawn where it is built', () => {
    const { queries, rows } = read('def run(session: Session, statement):\n    return session.execute(statement)\ndef load(session: Session):\n    return run(session, select(Order))');
    expect(queries).toEqual(['run: ?', '~load: read orders']);
    expect(rows).toEqual(['dynamic-table-name (info)']);
  });

  it('knows a table that is handed over for no table', () => {
    const { queries, rows } = read('def load(session: Session, model):\n    return session.execute(select(model))');
    expect(queries).toEqual(['load: read']);
    expect(rows).toEqual(['dynamic-table-name']);
  });

  it('has the tables it knows beside one it does not', () => {
    const { queries, rows } = read('def load(session: Session, model):\n    return session.execute(select(Order).join(model))');
    expect(queries).toEqual(['load: read orders']);
    expect(rows).toEqual(['dynamic-table-name']);
  });
});

describe('a statement of many lines', () => {
  const lines = (count: number, line: (i: number) => string): string => Array.from({ length: count }, (_, i) => `    if flags[${i}]:\n        ${line(i)}`).join('\n');
  const where = (i: number): string => `statement = statement.where(Order.id != ${i})`;
  const load = (body: string, last = 'return session.execute(statement)'): string => `def load(session: Session, flags, given):\n${body}\n    ${last}`;

  it.each([15, 20, 50, 400])('is one query with its table, with %i conditions', (count) => {
    reads(load(`    statement = select(Order)\n${lines(count, where)}`), 'load: read orders');
    reads(load(`    statement = session.query(Order)\n${lines(count, (i) => `statement = statement.filter(Order.id != ${i})`)}`, 'return statement.all()'), 'load: read orders');
    reads(load(`    statement = update(Order)\n${lines(count, where)}`), 'load: write orders');
  });

  it('is so without an if, with an else, in one chain and in a loop', () => {
    const each = Array.from({ length: 60 }, (_, i) => i);
    reads(load(`    statement = select(Order)\n${each.map((i) => `    ${where(i)}`).join('\n')}`), 'load: read orders');
    reads(load(`    statement = select(Order)\n${each.map((i) => `    if flags[${i}]:\n        ${where(i)}\n    else:\n        ${where(i + 100)}`).join('\n')}`), 'load: read orders');
    reads(load('', `return session.execute(select(Order)${Array.from({ length: 150 }, (_, i) => `.where(Order.id != ${i})`).join('')})`), 'load: read orders');
    reads(load(`    statement = select(Order)\n    for flag in flags:\n${each.map((i) => `        ${i === 0 ? 'if' : 'elif'} flag == ${i}:\n            ${where(i)}`).join('\n')}`), 'load: read orders');
  });

  it('has a table that is joined under one of many as a guess, before and in a loop', () => {
    const joined = `${lines(30, where)}\n    if given:\n        statement = statement.join(Item)\n${lines(30, where)}`;
    reads(load(`    statement = select(Order)\n${joined}`), 'load: read orders ~items');
    reads(load(`    statement = select(Order)\n    for flag in flags:\n        if flag == 1:\n            statement = statement.where(Order.id == 1)\n        elif flag == 2:\n            statement = statement.join(Item)`), 'load: read orders ~items');
    // What the inner loop adds is there when the outer one begins again.
    reads(load('    statement = select(Order)\n    for flag in flags:\n        statement = statement.where(Order.id == flag)\n        for each in given:\n            statement = statement.join(Item)'), 'load: read orders ~items');
  });

  it('begins anew where a line gives it another', () => {
    reads(load(`    statement = select(Item)\n${lines(20, where)}\n    statement = select(Order)\n${lines(20, where)}`), 'load: read orders', '~load: read items orders');
  });

  it('is one row where it begins as something that was not read, and no line after that is another', () => {
    expect(read(load(`    statement = elsewhere.start()\n    if given:\n        statement = select(Order)\n${lines(30, where)}`))).toEqual({ queries: ['load: read ~orders', '~load: read orders'], rows: ['dynamic-table-name'] });
  });

  it('is certain of no table where an else, a break or a continue gave it another', () => {
    const run = (body: string): string => `def load(session: Session, flags):\n    statement = select(Order)\n${body}`;
    const tried = '    try:\n        check(flags)\n    except ValueError:\n        pass\n    else:\n        statement = select(Item)\n    finally:\n        session.execute(statement)';
    const left = '    for flag in flags:\n        if flag:\n            statement = select(Item)\n            break\n        statement = select(Order)\n    session.execute(statement)';
    const again = '    for flag in flags:\n        session.execute(statement)\n        if flag:\n            statement = select(Item)\n            continue\n        statement = select(Order)';
    for (const body of [tried, left, again]) {
      const { queries, rows } = read(run(body));
      expect(queries).not.toContain('load: read orders');
      expect(rows).toEqual(['dynamic-table-name']);
    }
  });

  it.each<[string, string]>([
    ['raises', '            statement = select(Item)\n            raise ValueError(flags)'],
    ['returns', '            statement = select(Item)\n            return'],
    ['sets it back', '            statement = select(Item)\n            check(flags)\n            statement = select(Order)'],
  ])('is certain of no table where a case of a match in a try %s', (_, lines) => {
    for (const reads of ['except ValueError:', 'finally:']) {
      const { queries, rows } = read(`def load(session: Session, flags):\n    statement = select(Order)\n    try:\n        match flags:\n          case "clear":\n${lines}\n          case _:\n            pass\n    ${reads}\n        session.execute(statement)`);
      expect(queries).not.toContain('load: read orders');
      expect(rows).toEqual(['dynamic-table-name']);
    }
  });

  it('keeps the table every way names, where what it begins as is one of two', () => {
    expect(read(load('    statement = select(Item.id) if given else select(Order)\n    statement = statement.where(Order.id == 1)'))).toEqual({ queries: ['load: read orders', '~load: read items', '~load: read orders'], rows: ['dynamic-table-name'] });
  });

  it.each<[string, (count: number) => string]>([
    ['under an if each', (count) => lines(count, where)],
    ['with no if', (count) => Array.from({ length: count }, (_, i) => `    ${where(i)}`).join('\n')],
  ])('is one row where it runs past every limit, in about as much time for each line: %s', { timeout: 60_000 }, (_, body) => {
    const timed = (count: number): number => {
      const began = performance.now();
      expect(read(load(`    statement = select(Order)\n${body(count)}`))).toEqual({ queries: ['load: ?'], rows: ['dynamic-table-name'] });
      return performance.now() - began;
    };
    timed(2_000);
    // Four times the lines took sixteen times as long, and more.
    expect(timed(8_000) / timed(2_000)).toBeLessThan(10);
  });

  it.each<[string, string]>([
    ['a for', '    for flag in flags:'],
    ['a while', '    while given:'],
    ['a try', '    try:'],
  ])('is one row past every limit inside %s, and no line of it is another', { timeout: 60_000 }, (_, opens) => {
    const closes = opens.includes('try') ? '\n    except ValueError:\n        pass' : '';
    for (const count of [700, 3_000]) {
      const inside = lines(count, where).replaceAll(/^/gm, '    ');
      expect(read(load(`    statement = select(Order)\n${opens}\n${inside}${closes}`))).toEqual({ queries: ['load: ?'], rows: ['dynamic-table-name'] });
    }
  });

  it('is one row past every limit where names take turns',{ timeout: 60_000 }, () => {
    const turns = Array.from({ length: 700 }, (_, i) => `        if flags[${i}]:\n            other = statement.where(Order.id != ${i})\n            statement = other`).join('\n');
    expect(read(load(`    statement = select(Order)\n    for flag in flags:\n${turns}`))).toEqual({ queries: ['load: ?'], rows: ['dynamic-table-name'] });
  });

  it('names the function the steps of the service ran out in', { timeout: 60_000 }, () => {
    const loops = Array.from({ length: 900 }, (_, i) => `    for flag in flags:\n        ${where(i)}`).join('\n');
    const runs = Array.from({ length: 60 }, () => '    session.execute(statement)').join('\n');
    const rowsOf = (source: string): readonly (string | undefined)[] => graphOf({ 'main.py': `${HEAD}${source}` }).unresolved.map(({ message }) => message).filter((message) => /not looked for/.test(message ?? ''));
    const cut = `def load(session: Session, flags):\n    statement = select(Order)\n${loops}\n${runs}`;
    // It is the only one, and was begun.
    expect(rowsOf(cut)).toEqual([expect.stringContaining('in 1 of its 1 functions, load the first, nor in the lines outside them')]);
    expect(rowsOf(`def first(session: Session):\n    session.execute(select(Order))\n${cut}\ndef last(session: Session):\n    session.execute(select(Order))`)).toEqual([expect.stringContaining('in 2 of its 3 functions, load the first, nor in the lines outside them')]);
    // Statements that are not seen run are looked for last.
    const unrun = `def built(flags):\n    statement = select(Order)\n${loops}\n${Array.from({ length: 60 }, (_, i) => `    keep(statement.where(Order.id == ${i}))`).join('\n')}`;
    expect(rowsOf(`def first(session: Session):\n    session.execute(select(Order))\n${unrun}\ndef other():\n    return select(Item)`)).toEqual([expect.stringContaining('in 2 of its 3 functions, built the first')]);
    expect(rowsOf('def load(session: Session):\n    session.execute(select(Order))')).toEqual([]);
  });

  it('is one row past every limit where it is not seen run, and none where it is no statement', () => {
    expect(read(load(`    statement = select(Order)\n${lines(3_000, where)}`, 'return statement'))).toEqual({ queries: ['load: ?'], rows: ['dynamic-table-name'] });
    expect(read(load(`    statement = elsewhere.start()\n${lines(3_000, where)}`, 'return statement'))).toEqual({ queries: [], rows: [] });
  });

  it('is one row past every limit for a chain that grows with no if', () => {
    expect(read(load(`    statement = session.query(Order)\n${Array.from({ length: 3_000 }, (_, i) => `    statement = statement.filter(Order.id != ${i})`).join('\n')}`, 'return statement.all()'))).toEqual({ queries: ['load: read'], rows: ['dynamic-table-name'] });
  });
});

describe('a class chosen by a condition', () => {
  it.each<[string, string, string]>([
    ['select', 'session.execute(select(Order if id else Item))', 'read ~items ~orders'],
    ['a column of select', 'session.execute(select(Order.id if id else Item.id))', 'read ~items ~orders'],
    ['get', 'session.get(Order if id else Item, 1)', 'read ~items ~orders'],
    ['or', 'session.execute(select(Order or Item))', 'read ~items ~orders'],
    ['or in get', 'session.get(Order or Item, 1)', 'read ~items ~orders'],
    ['insert', 'session.execute(insert(Order if id else Item))', 'write ~items ~orders'],
    ['update', 'session.execute(update(Order if id else Item).values(id=1))', 'write ~items ~orders'],
    ['delete', 'session.execute(delete(Order if id else Item))', 'delete ~items ~orders'],
    ['or in delete', 'session.execute(delete(Order or Item))', 'delete ~items ~orders'],
    ['a Table', 'session.execute(delete(stock if id else Item))', 'delete ~items ~stock'],
    ['three', 'session.execute(select(Order if id else (Item if id else stock)))', 'read ~items ~orders ~stock'],
    ['query', 'session.query(Order if id else Item).all()', 'read ~items ~orders'],
    ['the delete of a query', 'session.query(Order if id else Item).delete()', 'delete ~items ~orders'],
    ['a class or nothing', 'session.execute(select(Order, Item if id else None))', 'read orders ~items'],
    // Unchanged: what is there whatever the condition gives is certain.
    ['the same one both times', 'session.execute(select(Order if id else Order))', 'read orders'],
    ['a condition in SQL of the one table', 'session.execute(select(Order).where(Order.id == 1 if id else Order.id == 2))', 'read orders'],
    ['a delete of the same one', 'session.execute(delete(Order if id else Order))', 'delete orders'],
    ['two of them, both read', 'session.execute(select(Order, Item))', 'read items orders'],
    ['and in SQL', 'session.execute(select(Order).where((Order.id == 1) & (Item.id == 1)))', 'read items orders'],
  ])('is a guess for each: %s', (_, call, found) => reads(`def load(session: Session, id):\n    return ${call}`, `load: ${found}`));

  it('is the same where a name is given either', () => {
    const chosen = (call: string): string => `def load(session: Session, id):\n    if id:\n        model = Order\n    else:\n        model = Item\n    return session.${call}`;
    reads(chosen('execute(select(model))'), 'load: read ~items ~orders');
    reads(chosen('execute(delete(model))'), 'load: delete ~items ~orders');
    reads(chosen('get(model, 1)'), 'load: read ~items ~orders');
    reads('def load(session: Session, id):\n    model = Order\n    return session.execute(delete(model))', 'load: delete orders');
  });

  it('stays a guess with more conditions on it', () => {
    reads('def load(session: Session, id):\n    statement = select(Order if id else Item)\n    if id > 1:\n        statement = statement.limit(1)\n    return session.execute(statement)', 'load: read ~items ~orders');
  });

  it('is a row beside the one that is known, where the other is not', () => {
    const other = (call: string): string => `def load(session: Session, model):\n    return session.execute(${call})`;
    expect(read(other('select(model or Order)'))).toEqual({ queries: ['load: read ~orders'], rows: ['dynamic-table-name'] });
    expect(read(other('delete(model or Order)'))).toEqual({ queries: ['load: delete ~orders'], rows: ['dynamic-table-name'] });
  });
});

describe('cls in a method of a class', () => {
  const animals = (body: string, under = 'class Dog(Animal):\n    __tablename__ = "dogs"'): string => `class Animal(Base):\n    __tablename__ = "animals"\n    @classmethod\n    def own(cls, session: Session, id):\n        return ${body}\n${under}`;
  const ALONE = 'class Dog(Base):\n    __tablename__ = "dogs"';
  const SAME = 'class Dog(Animal):\n    pass';
  const FULL = 'class Dog(Animal):\n    __tablename__ = "dogs"\n    __mapper_args__ = {"concrete": True}';

  it.each<[string, string, string]>([
    ['delete', 'session.execute(delete(cls))', 'delete'],
    ['update', 'session.execute(update(cls).values(id=1))', 'write'],
    ['the delete of a query', 'session.query(cls).filter(cls.id == id).delete()', 'delete'],
    ['the table of it', 'session.execute(delete(cls.__table__))', 'delete'],
  ])('may be one built on it, with a table of its own: %s', (_, body, op) => {
    expect(read(animals(body))).toEqual({ queries: [`Animal.own: ${op}`], rows: ['dynamic-table-name'] });
    // Unchanged where every class it may be has the one table.
    reads(animals(body, ALONE), `Animal.own: ${op} animals`);
    reads(animals(body, SAME), `Animal.own: ${op} animals`);
  });

  it.each<[string, string]>([
    ['select', 'session.execute(select(cls))'],
    ['get', 'session.get(cls, id)'],
    ['a column', 'session.execute(select(cls.id))'],
  ])('is read from the tables all of them have, and is a row for the rest: %s', (_, body) => {
    expect(read(animals(body))).toEqual({ queries: ['Animal.own: read animals'], rows: ['dynamic-table-name'] });
    expect(read(animals(body, FULL))).toEqual({ queries: ['Animal.own: read'], rows: ['dynamic-table-name'] });
    reads(animals(body, ALONE), 'Animal.own: read animals');
    reads(animals(body, SAME), 'Animal.own: read animals');
  });

  it.each<[string, string, string]>([
    ['add(cls())', '    @classmethod\n    def own(cls, session: Session, id):\n        session.add(cls())', 'write'],
    ['merge(cls())', '    @classmethod\n    def own(cls, session: Session, id):\n        session.merge(cls(id=id))', 'write'],
    ['cls() in a variable', '    @classmethod\n    def own(cls, session: Session, id):\n        one = cls()\n        session.add(one)', 'write'],
    ['cls() on one of two ways', '    @classmethod\n    def own(cls, session: Session, id):\n        one = Animal() if id else cls()\n        session.add(one)', 'write'],
    ['cls() in a list', '    @classmethod\n    def own(cls, session: Session, id):\n        session.add_all([cls(), cls()])', 'write'],
    ['add(self)', '    def own(self, session: Session):\n        session.add(self)', 'write'],
    ['merge(self)', '    def own(self, session: Session):\n        session.merge(self)', 'write'],
    ['delete(self)', '    def own(self, session: Session):\n        session.delete(self)', 'delete'],
  ])('is as open for an object of it: %s', (_, method, op) => {
    const source = (under: string): string => `class Animal(Base):\n    __tablename__ = "animals"\n${method}\n${under}`;
    expect(read(source(FULL))).toEqual({ queries: [`Animal.own: ${op}`], rows: ['dynamic-table-name'] });
    // One that shares the table of its parent is in that too, and in its own.
    expect(read(source('class Dog(Animal):\n    __tablename__ = "dogs"'))).toEqual({ queries: [`Animal.own: ${op} animals`], rows: ['dynamic-table-name'] });
    reads(source(ALONE), `Animal.own: ${op} animals`);
    reads(source(SAME), `Animal.own: ${op} animals`);
  });

  it('is certain for an object that is made of the class by its name', () => {
    reads(`class Animal(Base):\n    __tablename__ = "animals"\n    @classmethod\n    def own(cls, session: Session):\n        session.add(Animal())\n${FULL}`, 'Animal.own: write animals');
  });

  it('is the class it is called on where it makes an object that asks', () => {
    const source = (made: string): string => `class Store:\n    model = Item\n    @classmethod\n    def of(cls, session):\n        return cls(session)\n    def base(self):\n        return select(self.model)\nclass Orders(Store):\n    model = Order\ndef load(session: Session, given):\n    statement = ${made}.base()\n    if given:\n        statement = statement.where(Order.id == given)\n    session.execute(statement)`;
    reads(source('Orders.of(session)'), 'load: read orders');
    reads(source('Orders(session)'), 'load: read orders');
  });

  it('goes on with the method of its parent, by the order of the class that runs', () => {
    const source = (made: string, orders: string, more = ''): string => `class Store:\n    def __init__(self, session):\n        self.session = session\n    @classmethod\n    def of(cls, session):\n        return cls(session)\n    def base(self):\n        return select(self.model)\nclass Kept(Store):\n    def base(self, every=False):\n        statement = super().base()\n        if not every:\n            statement = statement.where(self.model.id == 1)\n        return statement\n${more}class Orders(${orders}):\n    model = Order\ndef load(session: Session, handed):\n    session.execute(${made}.base())`;
    reads(source('Orders.of(session)', 'Kept'), 'load: read orders');
    reads(source('Orders(session)', 'Kept'), 'load: read orders');
    // The next of `Kept` in the order of `Orders` is no parent of `Kept`.
    const beside = 'class Joined(Store):\n    def base(self):\n        return select(Item)\n';
    expect(read(source('Orders(session)', 'Kept, Joined', beside))).toEqual({ queries: ['load: read items ~orders', '~Store.base: read orders'], rows: [] });
    reads(source('Orders(session)', 'Kept', beside), 'load: read orders', '~Joined.base: read items');
  });

  it('goes on with no parent for certain where the class that runs is not known', () => {
    // For one `Joined` the next is `Beside`, and for a `Kept` it is `Store`.
    const source = (made: string): string => `class Store:\n    def base(self):\n        return select(Order)\nclass Kept(Store):\n    def base(self):\n        return super().base()\nclass Beside(Store):\n    def base(self):\n        return select(Item)\nclass Joined(Kept, Beside):\n    pass\ndef load(session: Session, handed: Kept):\n    session.execute(${made}.base())`;
    expect(read(source('handed')).queries).toContain('load: ?');
    expect(read(source('Kept()')).queries).toContain('load: read orders');
    expect(read(source('Joined()')).queries).toContain('load: read items');
  });

  it('is begun by one function and goes on through another', () => {
    const source = (run: string, begun = 'select(Order)'): string => `def begin():\n    return ${begun}\ndef narrow(statement, only):\n    if only:\n        statement = statement.where(Order.id == 1)\n    return statement\ndef load(session: Session, keep, given):\n    statement = begin()\n    if given:\n        statement = narrow(statement, given)\n    statement = statement.order_by(Order.id)\n    ${run}`;
    reads(source('session.execute(statement)'), 'load: read orders');
    // Handed on to what is not read, it is drawn all the same.
    reads(source('keep.page(statement)'), '~load: read orders');
    // Two functions in is one too many.
    expect(read(`def first():\n    return select(Order)\n${source('session.execute(statement)', 'first()')}`).queries).toContain('load: ?');
  });

  it('is in no table for certain that one of several built on it is not in', () => {
    expect(read(animals('session.execute(select(cls))', `class Cat(Animal):\n    __tablename__ = "cats"\n${FULL}`)).queries).toEqual(['Animal.own: read']);
  });

  it('has a Table of its own, which one built on it may give another', () => {
    const own = (under: string): string => `class Animal(Base):\n    __table__ = Table("animals", Base.metadata)\n    @classmethod\n    def own(cls, session: Session):\n        session.execute(delete(cls.__table__))\n${under}`;
    for (const under of ['__table__ = Table("dogs", Base.metadata)', '__tablename__ = "dogs"']) {
      expect(read(own(`class Dog(Animal):\n    ${under}`))).toEqual({ queries: ['Animal.own: delete'], rows: ['dynamic-table-name'] });
    }
    reads(own(ALONE), 'Animal.own: delete animals');
  });

  it('is no class that is certain for what was loaded by it', () => {
    expect(read(animals('session.delete(session.get(cls, id))', FULL)).queries).toEqual(['Animal.own: delete', 'Animal.own: read']);
  });

  it('is the class it is called on where that is seen', () => {
    const source = (name: string, change = 'select(cls)'): string => `class Animal(Base):\n    __tablename__ = "animals"\n    @classmethod\n    def every(cls):\n        return ${change}\nclass Dog(Animal):\n    __tablename__ = "dogs"\n    __mapper_args__ = {"concrete": True}\ndef load(session: Session):\n    return session.execute(${name}.every())`;
    reads(source('Dog'), 'load: read dogs');
    reads(source('Animal'), 'load: read animals');
    reads(source('Dog', 'delete(cls)'), 'load: delete dogs');
  });

  it.each(['self.__class__', 'type(self)'])('is not taken for the class it is written in: %s', (own) => {
    const source = `class Animal(Base):\n    __tablename__ = "animals"\n    def own(self, session: Session):\n        return session.execute(delete(${own}))\nclass Dog(Animal):\n    __tablename__ = "dogs"`;
    expect(read(source)).toEqual({ queries: ['Animal.own: delete'], rows: ['dynamic-table-name'] });
  });
});

describe('a class whose table was not read', () => {
  const REFUND = 'class Named(DeclarativeBase):\n    @declared_attr.directive\n    def __tablename__(cls):\n        return plural(cls.__name__)\nclass Refund(Named):\n    order_id: Mapped[int]\nclass Fee(Named):\n    refunds: Mapped[list[Refund]] = relationship()\n';
  const rowsOf = (source: string): readonly string[] => graphOf({ 'main.py': `${HEAD}from sqlalchemy.orm import declared_attr\n${REFUND}${source}` }).unresolved.map(({ line, symbol, message }) => `${line - HEAD.split('\n').length} ${symbol}: ${/(\d+) quer/.exec(message ?? '')?.[1] ?? message ?? ''}`);

  it('is one row at the class with the number of queries, which stay', () => {
    const source = [
      'def load(session: Session, id, refund: Refund):',
      '    session.execute(select(Refund))',
      '    session.execute(select(Order).join(Refund, Refund.order_id == Order.id))',
      '    session.query(Refund).filter(Refund.id == id).all()',
      '    session.get(Refund, id)',
      '    session.add(refund)',
      '    session.add_all([Refund(), Refund()])',
      '    session.delete(session.get(Refund, 2))',
      '    session.execute(delete(Refund.__table__))',
      '    session.execute(select(Fee.id).join(Fee.refunds))',
      '    return update(Refund)',
    ].join('\n');
    expect(rowsOf(source)).toEqual(['5 Refund: 11', '7 Fee: 1']);
    expect(read(`from sqlalchemy.orm import declared_attr\n${REFUND}${source}`).queries).toEqual(['load: delete', 'load: delete', 'load: read', 'load: read', 'load: read', 'load: read', 'load: read', 'load: read orders', 'load: write', 'load: write', 'load: write']);
  });

  it('does not take the row of a statement whose cause is the statement', () => {
    expect(rowsOf('def load(session: Session, id):\n    session.execute(select(Refund, id))\n    session.execute(select(id))')).toEqual(['5 Refund: 1', expect.stringMatching(/^10 .*what id is/), expect.stringMatching(/^11 .*what id is/)]);
  });

  it('says the number in the hint too, which is all that doctor and cant_follow show', () => {
    const hintsOf = (source: string): readonly (string | undefined)[] => graphOf({ 'main.py': `${HEAD}from sqlalchemy.orm import declared_attr\n${REFUND}${source}` }).unresolved.map(({ hint }) => hint);
    const one = 'def load(session: Session):\n    session.execute(select(Refund))';
    expect(hintsOf(one)).toEqual([expect.stringMatching(/is told of the 1 query that names Refund\.$/)]);
    expect(hintsOf(`${one}\n    session.get(Refund, 1)`)).toEqual([expect.stringMatching(/is told of the 2 queries that name Refund\.$/)]);
  });

  it('is no row where nobody asks for it', () => expect(rowsOf('')).toEqual([]));

  it('says what it changes is not known, where another table is joined to it', () => {
    expect(read(`from sqlalchemy.orm import declared_attr\n${REFUND}def load(session: Session):\n    session.query(Refund).join(Order).delete()`)).toEqual({ queries: ['load: delete', 'load: read orders'], rows: ['dynamic-table-name'] });
  });
});

describe('what is a session', () => {
  it.each<[string, string]>([
    ['by its annotation', 'def load(session: AsyncSession):\n    return session.execute(select(Order))'],
    ['by an annotation behind Depends', 'def load(session: Annotated[AsyncSession, Depends(get_session)]):\n    return session.execute(select(Order))'],
    ['or none', 'def load(session: Session | None = None):\n    return session.execute(select(Order))'],
    ['made in a with', 'engine = create_engine(os.environ["URL"])\ndef load():\n    with Session(engine) as session:\n        return session.execute(select(Order))'],
    ['made by a maker', 'Local = sessionmaker()\ndef load():\n    session = Local()\n    return session.execute(select(Order))'],
    ['made by a maker, in a with', 'Local = async_sessionmaker()\nasync def load():\n    async with Local() as session:\n        return await session.execute(select(Order))'],
    ['given by a dependency', 'Local = sessionmaker()\ndef get_session():\n    with Local() as session:\n        yield session\ndef load(session=Depends(get_session)):\n    return session.execute(select(Order))'],
    ['kept by a class', 'class Orders:\n    def __init__(self, session: Session):\n        self.session = session\ndef load(orders: Orders):\n    return orders.session.execute(select(Order))'],
    ['kept by a class a dependency makes, by its annotation', 'def get_session():\n    return registry["session"]\nclass Orders:\n    def __init__(self, session: Session = Depends(get_session)):\n        self.session = session\ndef load(orders: Annotated[Orders, Depends()]):\n    return orders.session.execute(select(Order))'],
    ['a connection of an engine','engine = create_engine("sqlite://")\ndef load():\n    with engine.connect() as connection:\n        return connection.execute(select(Order))'],
    ['a transaction of an engine', 'engine = create_async_engine("sqlite://")\nasync def load():\n    async with engine.begin() as connection:\n        await connection.execute(select(Order))'],
    ['a type of the service made of it', 'from typing import NewType\nReading = NewType("Reading", AsyncSession)\nWriting = NewType("Writing", Reading)\ndef load(session: Writing):\n    return session.execute(select(Order))'],
    ['handed over or made', 'def load(session: Session | None = None):\n    session = session or Session()\n    return session.execute(select(Order))'],
    ['made where none is handed over', 'def load(session: Session | None = None):\n    if session is None:\n        session = Session()\n    return session.execute(select(Order))'],
    ['the one handed over or a new one, by a function', 'from contextlib import contextmanager\nLocal = sessionmaker()\n@contextmanager\ndef using(session: Session | None = None):\n    if session:\n        yield session\n    else:\n        with Local() as made:\n            yield made\ndef load(given: Session | None = None):\n    with using(given) as session:\n        return session.execute(select(Order))'],
    ['given by a function that says so', 'def open_one() -> Session:\n    return registry["session"]\ndef load():\n    return open_one().execute(select(Order))'],
    ['a class of the service built on it','class Own(AsyncSession):\n    pass\ndef load(session: Own):\n    return session.execute(select(Order))'],
  ])('%s', (_, source) => reads(source, 'load: read orders'));

  it.each<[string, string]>([
    ['a name alone', 'def load(session, order: Order):\n    session.add(order)\n    session.delete(order)\n    session.get(Order, 1)'],
    ['one it was before', 'def load(session: Session):\n    session = cache.current()\n    session.add(Order())\n    return session.get(Order, 1)'],
    ['one of two things', 'def load(session: Session, cache):\n    if cache:\n        session = cache.current()\n    session.add(Order())'],
    ['one of two things in one line', 'def load(cache):\n    session = Session() if cache else cache.current()\n    session.add(Order())'],
    ['what a decorator changes','@changed\ndef open_one():\n    return Session()\ndef load():\n    session = open_one()\n    session.add(Order())'],
    ['a dict', 'def load():\n    session = {}\n    return session.get(Order)'],
    ['a session of requests', 'import requests\ndef load(session: requests.Session):\n    return session.get("http://orders/items")'],
    ['a class of the service', 'class Cache:\n    def get(self, key):\n        return key\n    def add(self, key):\n        return key\ndef load(session: Cache):\n    session.add(Order())\n    return session.get(Order)'],
    ['a set', 'def load():\n    session = set()\n    session.add(Order())'],
    ['a class of another package', 'from tools import Session as Other\ndef load(session: Other):\n    session.add(Order())'],
  ])('is not %s', (_, source) => reads(source));

  it('has a method the service wrote over it read where it is written', () => {
    reads('class Own(Session):\n    def add(self, each):\n        return None\ndef load(session: Own):\n    session.add(Order())');
  });
});

describe('SQL as text', () => {
  it.each<[string, string, readonly string[]]>([
    ['text()', 'def load(session: Session):\n    session.execute(text("SELECT * FROM orders WHERE id = :id"), {"id": 1})', ['read orders']],
    ['a join', 'def load(session: Session):\n    session.execute(text("""\n        SELECT o.id FROM orders o\n        JOIN items i ON i.order_id = o.id\n    """))', ['read items orders']],
    ['text in a variable', 'ALL = text("SELECT * FROM orders")\ndef load(session: Session):\n    session.execute(ALL)', ['read orders']],
    ['asyncpg', 'async def load(connection: asyncpg.Connection, id):\n    return await connection.fetchrow("SELECT * FROM orders WHERE id = $1", id)', ['read orders']],
    ['a pool of asyncpg', 'async def load():\n    pool = await asyncpg.create_pool(os.environ["URL"])\n    async with pool.acquire() as connection:\n        await connection.execute("UPDATE orders SET paid = true")', ['write orders']],
    ['psycopg', 'def load():\n    with psycopg.connect(os.environ["URL"]) as connection:\n        with connection.cursor() as cursor:\n            cursor.execute("DELETE FROM orders WHERE id = %s", (1,))', ['delete orders']],
    ['sqlite3', 'def load():\n    connection = sqlite3.connect("shop.db")\n    connection.execute("INSERT INTO orders (id) VALUES (?)", (1,))', ['write orders']],
    ['databases', 'database = databases.Database("sqlite://")\nasync def load():\n    return await database.fetch_all("SELECT * FROM orders")', ['read orders']],
    ['databases, a statement', 'database = databases.Database("sqlite://")\nasync def load():\n    return await database.fetch_all(select(Order))', ['read orders']],
    ['a value put in', 'def load(connection: sqlite3.Connection, id):\n    connection.execute(f"SELECT * FROM orders WHERE id = {id}")', ['read orders']],
    ['two in a list', 'def load(connection: sqlite3.Connection):\n    connection.execute("SELECT * FROM orders o, items i WHERE i.order_id = o.id")', ['read items orders']],
    ['one put in place of another', 'def load(connection: sqlite3.Connection):\n    connection.execute("INSERT INTO orders (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET id = 2")', ['write orders']],
    ['a lock', 'def load(connection: psycopg.Connection):\n    connection.execute("SELECT * FROM orders FOR UPDATE SKIP LOCKED")', ['read orders']],
    ['a part of a date', 'def load(connection: psycopg.Connection):\n    connection.execute("SELECT extract(year FROM made) FROM orders")', ['read orders']],
    ['a word in a comment', 'def load(connection: psycopg.Connection):\n    connection.execute("SELECT * FROM orders -- from old_orders\\n WHERE id = 1")', ['read orders']],
    ['a word in a string', 'def load(connection: psycopg.Connection):\n    connection.execute("SELECT * FROM orders WHERE note = \'copied from paper\'")', ['read orders']],
    ['what it changes and what it reads', 'def load(connection: sqlite3.Connection):\n    connection.execute("INSERT INTO orders (id) SELECT id FROM drafts")', ['read drafts', 'write orders']],
    ['no table', 'def load(session: Session):\n    session.execute(text("SELECT 1"))', []],
    ['a table that is made', 'def load(connection: sqlite3.Connection):\n    connection.execute("CREATE TABLE orders (id int)")', []],
    ['what the database says of itself', 'def load(connection: psycopg.Connection):\n    connection.execute("SELECT column_name FROM information_schema.columns c")\n    connection.execute("SELECT 1 FROM pg_class JOIN orders o ON true")', ['read orders']],
    ['a setting', 'def load(connection: sqlite3.Connection):\n    connection.execute("PRAGMA foreign_keys = ON")', []],
  ])('%s', (_, source, found) => reads(source, ...found.map((each) => `load: ${each}`)));

  it.each<[string, string, string]>([
    ['a table put in', 'def load(session: Session, table):\n    session.execute(text(f"SELECT * FROM {table}"))', 'sql-parse-failed'],
    ['text from elsewhere', 'def load(connection: sqlite3.Connection):\n    connection.execute(open("all.sql").read())', 'sql-parse-failed'],
    ['a copy', 'def load(connection: psycopg.Connection):\n    connection.execute("COPY orders FROM STDIN")', 'unknown-db-operation'],
    ['a MERGE that is not whole', 'def load(connection: psycopg.Connection):\n    connection.execute("MERGE INTO orders")', 'unknown-db-operation'],
    ['a WITH that leads nowhere', 'def load(connection: psycopg.Connection):\n    connection.execute("WITH gone AS (SELECT id FROM orders)")', 'unknown-db-operation'],
  ])('is a row for %s', (_, source, reason) => {
    const { queries, rows } = read(source);
    expect(queries).toEqual(['load: ?']);
    expect(rows).toEqual([reason]);
  });

  // As the reader of TypeScript reads each of them (R251, R253).
  it.each<[string, string, readonly string[]]>([
    ['MERGE', 'MERGE INTO orders USING items ON true WHEN MATCHED THEN DELETE', ['read items', 'write orders']],
    ['WITH and INSERT', 'WITH new AS (SELECT id FROM drafts) INSERT INTO orders (id) SELECT id FROM new', ['read drafts', 'write orders']],
    ['WITH and UPDATE', 'WITH paid AS (SELECT id FROM payments) UPDATE orders SET paid = true FROM paid WHERE paid.id = orders.id', ['read payments', 'write orders']],
    ['a change inside a WITH', 'WITH gone AS (DELETE FROM items RETURNING id) SELECT * FROM orders', ['delete items', 'read orders']],
    ['a change inside a WITH alone', 'WITH gone AS (DELETE FROM items RETURNING id) SELECT * FROM gone', ['delete items']],
    ['a table written and read', 'INSERT INTO orders (id) SELECT id + 1 FROM orders', ['read orders', 'write orders']],
    ['an upsert', 'INSERT INTO orders (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET id = 2', ['write orders']],
    ['REPLACE', 'REPLACE INTO orders (id) VALUES (1)', ['write orders']],
    ['two after a comma', 'SELECT * FROM orders, items', ['read items orders']],
    ['one filled as it is made', 'CREATE TABLE archive AS SELECT * FROM orders', ['read orders', 'write archive']],
    ['several statements', 'DELETE FROM items; INSERT INTO orders (id) VALUES (1)', ['delete items', 'write orders']],
    ['one behind a comment', '-- all of them\\nSELECT * FROM orders', ['read orders']],
    ['one in parentheses', '(SELECT id FROM orders) UNION (SELECT id FROM items)', ['read items orders']],
    ['one beside the database\'s own', 'SELECT 1 FROM orders o, pg_class c', ['read orders']],
    ['one that is only described', 'EXPLAIN SELECT * FROM orders', []],
  ])('%s', (_, sql, found) => {
    reads(`def load(connection: psycopg.Connection):\n    connection.execute("${sql}")`, ...found.map((each) => `load: ${each}`));
  });

  it('draws what a statement does besides under its own id with a number, the change first', () => {
    const graph = graphOf({ 'main.py': `${HEAD}def load(connection: psycopg.Connection):\n    connection.execute("WITH gone AS (DELETE FROM items RETURNING id) INSERT INTO orders (id) SELECT id FROM orders")` });
    const [first, ...more] = graph.nodes.filter(({ type }) => type === 'db_query');
    expect([first, ...more].map((each) => [each?.label, each?.id.replace(first?.id ?? '', '')])).toEqual([['write orders', ''], ['delete items', '@2'], ['read orders', '@3']]);
  });

  it('is two of one table where rows of it are put into it by from_select', () => reads(inSession('insert(Order).from_select(["id"], select(Order.id))'), 'load: read orders', 'load: write orders'));

  it('is no statement in a condition',() => reads(inSession('select(Order).where(text("id > 1"))'), 'load: read orders'));
});

describe('a row', () => {
  it('says that a field set on a row that was loaded is written by commit()', () => {
    const load = 'def pay(session: Session, id):\n    order = session.get(Order, id)\n    order.paid = True\n';
    expect(read(`${load}    session.commit()`)).toEqual({ queries: ['pay: read orders'], rows: ['unknown-db-operation (info)'] });
    // Added again by its name, it is written there.
    expect(read(`${load}    session.add(order)\n    session.commit()`)).toEqual({ queries: ['pay: read orders', 'pay: write orders'], rows: [] });
    expect(read(load)).toEqual({ queries: ['pay: read orders'], rows: [] });
  });

  it('says that a query of the module has no function', () => {
    expect(read('engine = create_engine("sqlite://")\nwith Session(engine) as session:\n    session.execute(select(Order))')).toEqual({ queries: [], rows: ['db-call-at-module-level'] });
  });

  it('is not made for a migration', () => {
    const migration = 'from alembic import op\nimport sqlalchemy as sa\ndef upgrade():\n    connection = op.get_bind()\n    connection.execute(sa.text("UPDATE orders SET paid = false"))\n    sa.text("DELETE FROM orders")';
    expect(read('', { 'migrations/first.py': migration })).toEqual({ queries: [], rows: [] });
  });
});

describe('what is written', () => {
  it('says how the table was read', () => {
    const graph = graphOf({ 'main.py': `${HEAD}def load(session: Session):\n    session.execute(select(Order))\n    session.execute(text("DELETE FROM items"))\n    session.execute(select(stock))` });
    const [order, items, stock] = graph.nodes.filter(({ type }) => type === 'db_query').sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    expect(order).toMatchObject({ label: 'read orders', file: 'main.py', meta: { op: 'read', table: 'orders', tables: ['orders'], package: 'sqlalchemy', method: 'execute', receiver: 'session', source: 'entity-arg' } });
    expect(items).toMatchObject({ label: 'delete items', meta: { source: 'sql-parse' } });
    expect(stock).toMatchObject({ label: 'read stock', meta: { source: 'string-arg' } });
  });

  it('holds no address of a database and no text of a statement', () => {
    const graph = graphOf({
      'main.py': [
        HEAD,
        'engine = create_engine("postgresql://keeper:hunter2@db.internal/shop")',
        'def load(table):',
        '    with create_engine("postgresql://keeper:hunter2@db.internal/shop").connect() as connection:',
        '        connection.execute(text(f"SELECT \'topsecret\' FROM {table}"))',
        '        connection.execute(text("SELECT \'topsecret\' FROM orders"))',
        '    create_engine("postgresql://keeper:hunter2@db.internal/shop").connect().execute(table)',
        '    psycopg.connect("postgresql://keeper:hunter2@db.internal/shop").execute(table["topsecret"])',
      ].join('\n'),
    });
    expect(graph.nodes.filter(({ type }) => type === 'db_query')).toHaveLength(4);
    expect(JSON.stringify(graph)).not.toMatch(/keeper|hunter2|db\.internal|topsecret/);
  });
});

it('reads SQL with the reader of the core, and is built on no other extractor', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const { dependencies } = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')) as { readonly dependencies: Record<string, string> };
  expect(Object.keys(dependencies).filter((name) => /ts-morph|typescript|adapters-|extractor-/.test(name))).toEqual([]);
  const files = readdirSync(here).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));
  expect(files.filter((name) => /from '(?:ts-morph|@flowatlas\/(?!core'))/.test(readFileSync(join(here, name), 'utf8')))).toEqual([]);
});
