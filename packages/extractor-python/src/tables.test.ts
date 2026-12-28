import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-tables-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
/** The tables of `select(Order)`, and the reasons and words of the rows beside them. */
const tablesOf = (source: string, more: Record<string, string> = {}, asked = 'select(Order)'): { readonly tables: readonly string[]; readonly rows: readonly string[] } => {
  made += 1;
  const dir = join(scratch, String(made));
  const main = `${HEAD}${source}\n\ndef load(session: Session):\n    return session.execute(${asked})`;
  for (const [file, content] of Object.entries({ 'requirements.txt': 'sqlalchemy==2.0.30', 'main.py': main, ...more })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  const { graph } = extractPythonRepo({ rootDir: dir, service: 'catalog' });
  return {
    tables: graph.nodes.filter(({ type }) => type === 'table').map(({ label }) => label).sort(),
    rows: graph.unresolved.map(({ reason, message }) => `${reason}: ${message}`),
  };
};

const HEAD = [
  'from sqlalchemy import Column, ForeignKey, Integer, MetaData, Table, select',
  'from sqlalchemy.orm import DeclarativeBase, Mapped, MappedAsDataclass, Session, declarative_base, declared_attr, mapped_column, relationship',
  'class Base(DeclarativeBase):',
  '    pass',
  '',
].join('\n');

describe('the table of a class', () => {
  it.each<[string, string, readonly string[]]>([
    ['__tablename__ of 2.0', 'class Order(Base):\n    __tablename__ = "orders"\n    id: Mapped[int] = mapped_column(primary_key=True)', ['orders']],
    ['declarative_base() of 1.4', 'Old = declarative_base()\nclass Order(Old):\n    __tablename__ = "orders"\n    id = Column(Integer, primary_key=True)', ['orders']],
    ['declarative_base() of the older package', 'from sqlalchemy.ext.declarative import declarative_base as old\nOld = old()\nclass Order(Old):\n    __tablename__ = "orders"', ['orders']],
    ['generate_base() of a registry', 'from sqlalchemy.orm import registry\nmappers = registry()\nOld = mappers.generate_base()\nclass Order(Old):\n    __tablename__ = "orders"', ['orders']],
    ['a base that is Any to a type checker', 'from typing import TYPE_CHECKING, Any\nif TYPE_CHECKING:\n    Old = Any\nelse:\n    Old = declarative_base()\nclass Order(Old):\n    __tablename__ = "orders"', ['orders']],
    ['a dataclass','class Data(MappedAsDataclass, DeclarativeBase):\n    pass\nclass Order(Data):\n    __tablename__ = "orders"', ['orders']],
    ['a schema beside it', 'class Order(Base):\n    __tablename__ = "orders"\n    __table_args__ = {"schema": "sales"}', ['orders']],
    ['a name in a constant', 'NAME = "orders"\nclass Order(Base):\n    __tablename__ = NAME', ['orders']],
    ['a Table of its own', 'class Order(Base):\n    __table__ = Table("orders", Base.metadata)', ['orders']],
    ['a name made of the class', 'class Named(DeclarativeBase):\n    @declared_attr.directive\n    def __tablename__(cls) -> str:\n        return cls.__name__.lower()\nclass Order(Named):\n    pass', ['order']],
    ['a mixin with that name', 'class Named:\n    @declared_attr\n    def __tablename__(cls):\n        return cls.__name__.lower()\nclass Order(Named, Base):\n    pass', ['order']],
    ['SQLModel, by its name', 'from sqlmodel import SQLModel\nclass Order(SQLModel, table=True):\n    id: int', ['order']],
    ['SQLModel, a name of its own', 'from sqlmodel import SQLModel\nclass Order(SQLModel, table=True):\n    __tablename__ = "orders"', ['orders']],
    ['SQLModel, on a base with no table', 'from sqlmodel import SQLModel\nclass OrderBase(SQLModel):\n    id: int\nclass Order(OrderBase, table=True):\n    pass', ['order']],
    ['joined to the class it is built on', 'class Paper(Base):\n    __tablename__ = "papers"\nclass Order(Paper):\n    __tablename__ = "orders"', ['orders', 'papers']],
    ['kept in the table of the class it is built on', 'class Paper(Base):\n    __tablename__ = "papers"\nclass Order(Paper):\n    pass', ['papers']],
    ['with a table for itself', 'class Paper(Base):\n    __tablename__ = "papers"\nclass Order(Paper):\n    __tablename__ = "orders"\n    __mapper_args__ = {"concrete": True}', ['orders']],
  ])('%s', (_, source, tables) => expect(tablesOf(source)).toEqual({ tables, rows: [] }));

  it.each<[string, string, string]>([
    ['a name another function works out', 'class Named(DeclarativeBase):\n    @declared_attr.directive\n    def __tablename__(cls) -> str:\n        return plural(cls.__name__)\nclass Order(Named):\n    pass', 'worked out by a function'],
    ['a name put together', 'import os\nclass Order(Base):\n    __tablename__ = os.environ["PREFIX"] + "orders"', 'not written out'],
    ['a name under a condition', 'import sys\nclass Order(Base):\n    if sys.argv:\n        __tablename__ = "orders"\n    else:\n        __tablename__ = "old_orders"', 'depends on a condition'],
    ['no name', 'class Order(Base):\n    id: Mapped[int]', 'says no __tablename__'],
    ['an abstract class', 'class Order(Base):\n    __abstract__ = True\n    __tablename__ = "orders"', 'abstract'],
    ['a model with no table', 'from sqlmodel import SQLModel\nclass Order(SQLModel):\n    id: int', 'no table=True'],
    ['a class nothing maps', 'class Order:\n    __tablename__ = "orders"', 'not known to be a class with a table'],
  ])('is a row for %s', (_, source, why) => {
    const { tables, rows } = tablesOf(source);
    expect(tables).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(/^dynamic-table-name: /);
    expect(rows[0]).toContain(why);
  });

  it('is followed to another module', () => {
    const models = 'from sqlalchemy.orm import DeclarativeBase\nclass Base(DeclarativeBase):\n    pass\nclass Order(Base):\n    __tablename__ = "orders"';
    expect(tablesOf('from models import Order', { 'models.py': models }).tables).toEqual(['orders']);
    expect(tablesOf('import models', { 'models.py': models }, 'select(models.Order.id)').tables).toEqual(['orders']);
  });

  it('is that of a Table by its name', () => {
    expect(tablesOf('orders = Table("orders", MetaData(), Column("id", Integer))', {}, 'select(orders.c.id)')).toEqual({ tables: ['orders'], rows: [] });
    const lost = tablesOf('import os\norders = Table(os.environ["NAME"], MetaData())', {}, 'select(orders)');
    expect(lost.tables).toEqual([]);
    expect(lost.rows).toHaveLength(1);
  });
});

describe('what a relationship leads to', () => {
  const ITEM = 'class Item(Base):\n    __tablename__ = "items"\n    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"))\n';
  const ORDER = `${ITEM}class Order(Base):\n    __tablename__ = "orders"\n`;
  const joined = (line: string): readonly string[] => tablesOf(`${line.includes('links') ? 'links = Table("order_items", Base.metadata)\n' : ''}${ORDER}    items${line}`, {}, 'select(Order).join(Order.items)').tables;

  it.each<[string, string]>([
    ['the class', ' = relationship(Item)'],
    ['its name', ' = relationship("Item", back_populates="order")'],
    ['a function that gives it', ' = relationship(lambda: Item)'],
    ['the annotation', ': Mapped[list["Item"]] = relationship()'],
    ['the annotation as text', ': "Mapped[list[Item]]" = relationship()'],
  ])('by %s', (_, line) => expect(joined(line)).toEqual(['items', 'orders']));

  it('holds the table between the two', () => {
    expect(joined(' = relationship(Item, secondary=links)')).toEqual(['items', 'order_items', 'orders']);
    expect(joined(' = relationship("Item", secondary="order_items")')).toEqual(['items', 'order_items', 'orders']);
  });

  it('draws nothing by itself, and nor does a foreign key', () => expect(tablesOf(`${ORDER}    items = relationship(Item)`).tables).toEqual(['orders']));

  it('is a row where it was not read', () => {
    const { tables, rows } = tablesOf(`${ORDER}    items = related("Item")`, {}, 'select(Order).join(Order.items)');
    expect(tables).toEqual(['orders']);
    expect(rows.join()).toContain('where items of Order leads was not read');
  });
});
