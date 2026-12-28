/**
 * The tables a service reads and writes (P441), written as the TypeScript
 * reader writes them: a `db_query` where a statement is run, with an edge to
 * each table it names.
 *
 * A query is one where what it is called on is known to be a session, a
 * connection or an engine of SQLAlchemy or SQLModel, or a connection of
 * `asyncpg`, `psycopg`, `sqlite3` or `databases`: by an annotation, or by what
 * made it. A `get`, an `add` or a `delete` of anything else is nothing at all.
 * What such a session is asked and was not read is a row.
 *
 * A statement that is built and not seen run is drawn where it is built, as a
 * best guess that it runs. Nothing of an address of a database, or of the text
 * of a statement, is kept.
 */
import { makeLeafId, makeTableId, type Confidence, type DbOp, type GraphBuilder } from '@flowatlas/core';
import type { Calls } from './calls.js';
import { isBefore } from './definitions.js';
import type { ClassInfo, FunctionInfo } from './meaning.js';
import type { Modules } from './modules.js';
import { written } from './requests.js';
import { importsOf, namesBoundIn, namesIn } from './scope.js';
import { callersWithin, expressionsIn, toldAt, type Place, type Thing, type Values } from './settings.js';
import { callsIn, Statements, type Lost, type Statement } from './statements.js';
import { lastOf } from './survey.js';
import type { Tables } from './tables.js';
import { walk, type CallExpression, type Expression, type Position, type Statement as Line } from './syntax/index.js';

const TABLE_HINT = 'Name the class or the Table where the statement is made, or annotate what is handed to the session with its class. A query whose table is not read answers nobody who asks what uses that table.';
const TEXT_HINT ='Write the statement as one text, with a parameter for each value that changes, and no name of a table put in as the program runs.';
const CHANGE_HINT = 'Nothing to change in the code: the write is made by commit(), which names no table. Look for it by the class of what is changed.';
const MODULE_HINT = 'The query runs when the module is imported, so there is no function to record it under. Move it into one to make it visible.';

const OF = (paths: string, names: string, after = ''): RegExp => new RegExp(`^(?:${paths})\\.(?:${names})${after}$`);
const ORM = String.raw`sqlalchemy\.orm(?:\.session|\.scoping)?|sqlalchemy\.ext\.asyncio(?:\.session|\.scoping)?`;
const SESSION = OF(`${ORM}|sqlmodel(?:\\.orm\\.session|\\.ext\\.asyncio\\.session)?`, 'Session|AsyncSession|scoped_session|async_scoped_session');
const MADE_SESSION = OF(ORM, 'sessionmaker|async_sessionmaker|scoped_session|async_scoped_session', String.raw`(?:\.begin)?\(\)`);
const ENGINES = String.raw`sqlalchemy(?:\.engine(?:\.base|\.create)?|\.future|\.ext\.asyncio(?:\.engine)?)?|sqlmodel`;
const ENGINE = OF(ENGINES, 'create_engine|create_async_engine|engine_from_config|async_engine_from_config|Engine|AsyncEngine');
const CONNECTION = OF(ENGINES, 'Connection|AsyncConnection');
const MADE_CONNECTION = OF(ENGINES, 'create_engine|create_async_engine|engine_from_config|async_engine_from_config|Engine|AsyncEngine', String.raw`\.(?:connect|begin)\(\)`);
const OF_SESSION = new RegExp(`^(?:${ORM}|sqlmodel(?:\\.\\w+)*)\\.\\w+(?:\\(\\))?\\.connection\\(\\)$`);
const DRIVERS: readonly (readonly [string, RegExp])[] = [
  ['asyncpg', /^asyncpg(?:\.connection|\.pool)?\.(?:connect|Connection|create_pool|Pool|PoolConnectionProxy)(?:\.acquire\(\))?$/],
  ['psycopg', /^psycopg\.(?:connect|(?:Async)?Connection(?:\.connect)?)(?:\.cursor\(\))?$|^psycopg\.(?:Async)?Cursor$/],
  ['psycopg2', /^psycopg2(?:\.extensions)?\.(?:connect|connection)(?:\.cursor\(\))?$|^psycopg2\.extensions\.cursor$/],
  ['sqlite3', /^sqlite3\.(?:connect|Connection)(?:\.cursor\(\))?$|^sqlite3\.Cursor$/],
  ['databases', /^databases(?:\.core)?\.Database(?:\.connection\(\))?$/],
];
/** What runs a text of SQL, by the driver. */
const DRIVER_RUNS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['asyncpg', new Set(['execute', 'executemany', 'fetch', 'fetchrow', 'fetchval', 'cursor'])],
  ['psycopg', new Set(['execute', 'executemany', 'stream'])],
  ['psycopg2', new Set(['execute', 'executemany'])],
  ['sqlite3', new Set(['execute', 'executemany'])],
  ['databases', new Set(['execute', 'execute_many', 'fetch_all', 'fetch_one', 'fetch_val', 'iterate'])],
]);

const RUNS: ReadonlySet<string> = new Set(['execute', 'scalar', 'scalars', 'stream', 'stream_scalars', 'exec']);
const GETS: ReadonlySet<string> = new Set(['get', 'get_one']);
const KEEPS: ReadonlyMap<string, DbOp> = new Map([
  ['add', 'write'],
  ['merge', 'write'],
  ['add_all', 'write'],
  ['bulk_save_objects', 'write'],
  ['delete', 'delete'],
]);
const KEEPS_MANY: ReadonlySet<string> = new Set(['add_all', 'bulk_save_objects']);
const IN_BULK: ReadonlySet<string> = new Set(['bulk_insert_mappings', 'bulk_update_mappings']);
/** What runs a `session.query(…)`. */
const ENDS: ReadonlyMap<string, DbOp> = new Map([
  ...['all', 'first', 'one', 'one_or_none', 'scalar', 'count', 'get'].map((each) => [each, 'read'] as const),
  ['update', 'write'],
  ['delete', 'delete'],
]);
const DRIVEN: ReadonlySet<string> = new Set([...DRIVER_RUNS.values()].flatMap((each) => [...each]));

/** One of what a statement gives, where that is an object of the class it is of. */
const ONE: ReadonlySet<string> = new Set(['first', 'one', 'one_or_none']);
const ONE_OF_ROWS: ReadonlySet<string> = new Set(['scalar_one', 'scalar_one_or_none', 'scalar']);
/** Make an object of a model from something else. */
const FROM_DATA: ReadonlySet<string> = new Set(['model_validate', 'parse_obj', 'from_orm', 'model_construct', 'construct', 'model_copy', 'copy']);

type Kind = 'session' | 'connection' | 'engine' | 'driver';

interface Database {
  readonly kind: Kind;
  readonly package: string;
}

export interface QueryWriting {
  readonly service: string;
  readonly builder: GraphBuilder;
  readonly modules: Modules;
}

/** What is drawn for one query. */
interface Query {
  readonly op: DbOp | null;
  /** Each table, and whether it is certain. */
  readonly tables: ReadonlyMap<string, boolean>;
  readonly source: Statement['source'];
  readonly package: string;
  readonly method: string;
  readonly receiver: string;
  readonly isBuiltOnly?: true;
}

/** A statement that is not seen run, and the function that builds it. */
interface Built {
  readonly info: FunctionInfo;
  readonly call: CallExpression;
  readonly at: Place;
  readonly statement: Statement;
}

/** The class with a table an object is of, `isOpen` where it may be of one built on that: `self`, and `cls()`. */
interface Entity {
  readonly info: ClassInfo;
  readonly isOpen?: true;
}

/** What is given back by running a statement: rows, or the first of each. */
interface Result {
  readonly statement: Statement;
  readonly isScalars: boolean;
}

/** What would be drawn for a call; no statement where it was not read. */
interface Reading {
  readonly statement: Statement | undefined;
  readonly by: Pick<Query, 'package' | 'method' | 'receiver'>;
}

const MAX_DEPTH = 12;
/** Callers past this many are not gone through. */
const MAX_CALLERS = 200;

export class Queries {
  readonly #statements: Statements;
  readonly #ids = new Map<string, number>();
  /** The calls of every statement that is drawn. */
  readonly #drawn = new Set<CallExpression>();
  /** The classes whose table was not read, each with the calls that ask for it. */
  readonly #hidden = new Map<ClassInfo, Set<CallExpression>>();
  readonly #migrations = new Map<string, boolean>();
  #depth = 0;
  /** Where what would be drawn is put, while it is only read. */
  #readings: Reading[] | undefined;

  constructor(
    private readonly values: Values,
    private readonly tables: Tables,
    private readonly calls: Calls,
    private readonly options: QueryWriting,
  ) {
    this.#statements = new Statements(values, tables, (expression, place) => this.#databaseOf(expression, place)?.kind === 'session');
  }

  write(): void {
    const { functions, bodies, asking } = this.values;
    if (![...bodies.values()].some((body) => body.some(isOfDatabase))) return;
    // These questions are asked beside those about requests, with as many steps of their own.
    asking.grow((asking.limit - asking.taken) / 5);
    const all = functions.filter(({ file }) => !this.#isMigration(file));
    /** Those not read to their end: the one the steps ran out in is one of them. */
    const left = new Set<FunctionInfo>();
    for (const info of all) {
      if (!asking.isOver) this.#runs(info);
      if (asking.isOver) left.add(info);
    }
    const built = all.flatMap((info) => {
      // One with no line left that may build a statement is read already.
      const lines = left.has(info) ? [] : this.#unseen(info);
      const found = lines.length === 0 || asking.isOver ? [] : this.#built(info, lines);
      if (lines.length > 0 && asking.isOver) left.add(info);
      return found;
    });
    // One that goes on from what another function gives back holds that.
    const inside = new Set(built.flatMap(({ call, statement }) => [...callsIn(statement.calls)].filter((each) => each !== call)));
    for (const each of built) if (!inside.has(each.call)) this.#drawBuilt(each);
    for (const [file, body] of bodies) if (!this.#isMigration(file) && !asking.isOver) this.#module(file, body);
    for (const [info, queries] of this.#hidden) this.#hiding(info, queries.size);
    const first = all.find((each) => left.has(each));
    if (first === undefined) return;
    this.#row('dynamic-table-name', first.file, first.fn, `${first.label}(…)`, `The values of this service depend on each other in more ways than one reading goes through, so queries were not looked for, or not to the end, in ${left.size} of its ${all.length} functions, ${first.label} the first, nor in the lines outside them.`, TABLE_HINT);
  }

  /** One row for all the queries whose table is that of a class that was not read: the cause is the class. */
  #hiding(info: ClassInfo, count: number): void {
    const mapped = this.tables.of(info);
    const [what, those] = count === 1 ? ['1 query that names it has', `1 query that names ${info.name}`] : [`${count} queries that name it have`, `${count} queries that name ${info.name}`];
    // `doctor` and `cant_follow` show the hint alone, so it says how many too.
    const hint = `Write the name of the table out in the class, \`__tablename__ = "orders"\`. Until then nobody who asks what uses that table is told of the ${those}.`;
    this.#row('dynamic-table-name', info.file, info.statement, info.name, `The table of ${info.name} was not read, so ${what} no table for it here: ${'why' in mapped ? mapped.why : ''}.`, hint);
  }

  /** A migration of Alembic changes the tables themselves, once, and is no part of what the service does. */
  #isMigration(file: string): boolean {
    const known = this.#migrations.get(file) ?? (this.values.bodies.get(file) ?? []).some((each) => importsOf(each).some(([, path]) => path === 'alembic' || path.startsWith('alembic.')));
    this.#migrations.set(file, known);
    return known;
  }

  #row(reason: string, file: string, { line }: Position, symbol: string, message: string, hint: string, level?: 'info'): void {
    this.options.builder.addUnresolved({ file, line, reason, message, hint, symbol: symbol.slice(0, 80), ...(level === undefined ? {} : { level }) });
  }

  // What a thing is.

  /** The session, connection or engine an expression is, where that is known. */
  #databaseOf(expression: Expression, place: Place): Database | undefined {
    return this.values.asking.ask(() => this.#findDatabase(expression, place), undefined);
  }

  #findDatabase(expression: Expression, place: Place): Database | undefined {
    const thing = this.values.of(expression, place);
    const found = this.#databaseIn(thing);
    if (found !== undefined || thing.is !== 'unread' || thing.type !== undefined) return found;
    if (this.#depth >= MAX_DEPTH) return undefined;
    this.values.asking.spend();
    this.#depth += 1;
    try {
      return this.#waysToDatabase(expression, place);
    } finally {
      this.#depth -= 1;
    }
  }

  /** The same where it is one of several, each of which has to be one: `session = session or Session(engine)`. */
  #waysToDatabase(expression: Expression, place: Place): Database | undefined {
    switch (expression.kind) {
      case 'await':
      case 'named':
        return this.#findDatabase(expression.value, place);
      case 'name':
        return sameOf(this.values.waysTo(expression, place).map((each) => (each === undefined ? undefined : each === 'handed' ? this.#handedDatabase(expression.id, place) : this.#findDatabase(each.value, each.place))));
      case 'binary':
        return expression.operator === 'or' ? sameOf([expression.left, expression.right].map((each) => this.#findDatabase(each, place))) : undefined;
      case 'other': {
        const [yes, , no] = expression.children;
        return expression.what === 'ConditionalExpression' && yes !== undefined && no !== undefined ? sameOf([yes, no].map((each) => this.#findDatabase(each, place))) : undefined;
      }
      case 'call': {
        const by = this.values.of(expression.callee, place);
        if (by.is !== 'function') return undefined;
        const { info, self } = by;
        const { returns } = info.fn;
        const said = returns === undefined ? undefined : this.#databaseIn(this.values.typeOf(returns, info.reads));
        if (said !== undefined || !this.values.isClear(info)) return said;
        const inside = this.values.placeOfCall(info, { call: expression, place }, self);
        return sameOf(this.values.returnsOf(info).map((each) => this.#findDatabase(each, inside)));
      }
      default:
        return undefined;
    }
  }

  #handedDatabase(name: string, { info }: Place): Database | undefined {
    const annotation = annotationOf(name, info);
    return annotation === undefined ? undefined : this.#databaseIn(this.values.typeOf(annotation.value, annotation.info.reads));
  }

  #databaseIn(thing: Thing): Database | undefined {
    const path = thing.is === 'made' ? thing.path : thing.is === 'unread' ? thing.type : undefined;
    if (path !== undefined) return databaseAt(path);
    // `Session | AsyncSession`: what is asked of it says that it is none of the others.
    if (thing.is === 'unread' && thing.types !== undefined) {
      // One of them that nothing is known of may be anything, a cache.
      if (thing.types.some((each) => each.is === 'unread' && each.type === undefined)) return undefined;
      const known = thing.types.flatMap((each) => this.#databaseIn(each) ?? []);
      return known.find(({ kind }) => kind === 'session') ?? sameOf(known);
    }
    if (thing.is !== 'object') return undefined;
    // `class AsyncSession(sqlalchemy.ext.asyncio.AsyncSession)`, of the service's own.
    return this.options.modules.isBuiltOn(thing.info, (each) => SESSION.test(each)) ? { kind: 'session', package: 'sqlalchemy' } : undefined;
  }

  /** The session or the like a method is called on, but for a method the service wrote over it, which is read where it is written. */
  #askedOf(call: CallExpression, place: Place): Database | undefined {
    const { callee } = call;
    if (callee.kind !== 'attribute') return undefined;
    const found = this.#databaseOf(callee.object, place);
    if (found === undefined) return undefined;
    const thing = this.values.of(callee.object, place);
    return thing.is === 'object' && this.values.hasMethod(thing, callee.name) ? undefined : found;
  }

  /** The class with a table an expression is an object of: one made here, handed over with its type, or loaded. */
  #entityOf(expression: Expression, place: Place): Entity | undefined {
    return this.values.asking.ask(() => this.#findEntity(expression, place) ?? this.#asked(expression, place), undefined);
  }

  /** `if isinstance(row, Order): session.delete(row)`: what a name is asked to be on the way to its line, where the `if` gives it nothing else. */
  #asked(expression: Expression, place: Place): Entity | undefined {
    if (expression.kind !== 'name' || place.info === undefined || place.shadowed?.has(expression.id) === true || this.values.isRebound(expression.id, place.info)) return undefined;
    const { id } = expression;
    const isParameter = place.info.fn.parameters.some(({ name }) => name === id);
    if (!isParameter && this.values.stateOf(expression, place) === undefined) return undefined;
    const tests: Expression[] = [];
    walk(place.info.fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind !== 'if' || !isWithin(expression, node)) return true;
      const branch = node.branches.find(({ body }) => body.some((each) => isWithin(expression, each)));
      if (branch !== undefined && !namesBoundIn([node]).includes(id)) tests.push(branch.test);
      return true;
    });
    const found = tests.flatMap(allTrueIn).flatMap((test) => {
      if (test.kind !== 'call' || test.callee.kind !== 'name' || test.callee.id !== 'isinstance') return [];
      const [on, as, more] = test.args;
      if (on?.kind !== 'name' || on.id !== id || as === undefined || more !== undefined) return [];
      const asking = this.values.of(test.callee, place);
      const thing = this.values.of(as, place);
      return asking.is === 'package' && asking.path === 'builtins.isinstance' && thing.is === 'class' ? [this.#asEntity({ info: thing.info })] : [];
    });
    return onlyOf(found);
  }

  /** `isMade` where it is known to be of the class itself, which one that was loaded or handed over is not. */
  #asEntity({ info, isOpen }: Entity, isMade = false): Entity | undefined {
    if (!this.tables.isMapped(info)) return undefined;
    return isOpen === true || (!isMade && this.tables.mayBeUnder(info)) ? { info, isOpen: true } : { info };
  }

  #tablesOf({ info, isOpen }: Entity): ReturnType<Tables['ofAny']> {
    return isOpen === true ? this.tables.ofAny(info) : this.tables.of(info);
  }

  #findEntity(expression: Expression, place: Place): Entity | undefined {
    this.values.asking.spend();
    const thing = this.values.of(expression, place);
    if (thing.is === 'object') return this.#asEntity(thing, thing.made !== undefined || thing.isExact === true);
    if (thing.is !== 'unread' || this.#depth >= MAX_DEPTH) return undefined;
    this.#depth += 1;
    try {
      switch (expression.kind) {
        case 'await':
        case 'named':
          return this.#findEntity(expression.value, place);
        case 'call':
          return this.#loadedBy(expression, place);
        case 'name':
          return onlyOf(this.values.waysTo(expression, place).map((each) => (each === undefined ? undefined : each === 'handed' ? this.#handedAs(expression.id, place) : this.#findEntity(each.value, each.place))));
        case 'binary':
          return expression.operator === 'or' ? onlyOf([this.#findEntity(expression.left, place), this.#findEntity(expression.right, place)]) : undefined;
        case 'other': {
          const [yes, , no] = expression.children;
          return expression.what === 'ConditionalExpression' && yes !== undefined && no !== undefined ? onlyOf([this.#findEntity(yes, place), this.#findEntity(no, place)]) : undefined;
        }
        default:
          return undefined;
      }
    } finally {
      this.#depth -= 1;
    }
  }

  /** The class a parameter is annotated with. */
  #handedAs(name: string, { info }: Place): Entity | undefined {
    const annotation = annotationOf(name, info);
    const thing = annotation === undefined ? undefined : this.values.typeOf(annotation.value, annotation.info.reads);
    return thing?.is === 'object' ? this.#asEntity(thing) : undefined;
  }

  /** The class of what a call gives back: `session.get(Order, id)`, `session.scalar(select(Order))`, `find(id)` with its type. */
  #loadedBy(call: CallExpression, place: Place): Entity | undefined {
    const ofStatement = (statement: Statement | undefined): Entity | undefined => (statement?.entity === undefined ? undefined : this.#asEntity({ info: statement.entity }));
    const { callee, args } = call;
    const by = this.values.of(callee, place);
    if (by.is === 'function') {
      const { returns, async: isLater } = by.info.fn;
      const thing = returns === undefined || (by.info.decorated && !isLater) ? undefined : this.values.typeOf(returns, by.info.reads);
      return thing?.is === 'object' ? this.#asEntity(thing) : undefined;
    }
    if (callee.kind !== 'attribute') return undefined;
    const { object, name } = callee;
    const on = this.values.of(object, place);
    if (FROM_DATA.has(name) && (on.is === 'class' || on.is === 'object')) return this.#asEntity(on);
    const [first] = args;
    if (this.#askedOf(call, place)?.kind === 'session' && first !== undefined) {
      if (name === 'merge') return this.#findEntity(first, place);
      const thing = GETS.has(name) ? this.values.of(first, place) : undefined;
      if (thing?.is === 'class') return this.#asEntity(thing);
      return name === 'scalar' ? ofStatement(this.#statements.of(first, place)) : undefined;
    }
    if (ONE.has(name) || name === 'get') {
      const query = this.#statements.of(object, place);
      if (query?.isQuery === true) return ofStatement(query);
    }
    const result = ONE.has(name) || ONE_OF_ROWS.has(name) ? this.#resultOf(object, place) : undefined;
    return result !== undefined && (result.isScalars ? ONE.has(name) : ONE_OF_ROWS.has(name)) ? ofStatement(result.statement) : undefined;
  }

  /** What running a statement gave: `await session.execute(statement)`, and `.scalars()` of that. */
  #resultOf(expression: Expression, place: Place): Result | undefined {
    if (expression.kind === 'await') return this.#resultOf(expression.value, place);
    if (expression.kind === 'name') {
      const given = this.values.givenTo(expression, place);
      const [only] = given;
      return given.length !== 1 || only === undefined || only === 'handed' ? undefined : this.#resultOf(only.value, only.place);
    }
    if (expression.kind !== 'call' || expression.callee.kind !== 'attribute') return undefined;
    const { name, object } = expression.callee;
    if (name === 'unique' || name === 'scalars') {
      const inner = this.#askedOf(expression, place) === undefined ? this.#resultOf(object, place) : undefined;
      if (inner !== undefined) return { ...inner, isScalars: inner.isScalars || name === 'scalars' };
    }
    const [first] = expression.args;
    if (!RUNS.has(name) || first === undefined || this.#askedOf(expression, place) === undefined) return undefined;
    const statement = this.#statements.of(first, place);
    return statement === undefined ? undefined : { statement, isScalars: name === 'scalars' || name === 'exec' || name === 'stream_scalars' };
  }

  // Where queries are.

  #runs(info: FunctionInfo): void {
    const place = this.values.placeOf(info);
    expressionsIn(info.fn.body, place, (each, at) => {
      if (each.kind === 'call') this.#run(each, at, info);
    });
    this.#changed(info, place);
  }

  /** What a module runs as it is imported, which no function is to be drawn from. */
  #module(file: string, body: readonly Line[]): void {
    expressionsIn(body, this.values.moduleOf(file), (each, at) => {
      if (each.kind === 'call') this.#run(each, at, undefined);
    });
  }

  #run(call: CallExpression, place: Place, info: FunctionInfo | undefined): void {
    if (info === undefined || !this.#runForCallers(call, place, info)) this.#runAt(call, place, info);
  }

  /**
   * `def wipe(model): session.execute(delete(model))`: what it is on is what
   * each caller hands it, and is drawn from there; from the function itself
   * where all of them hand it the same. False where no caller says it.
   */
  #runForCallers(call: CallExpression, place: Place, info: FunctionInfo): boolean {
    const isAsked = (each: (typeof info.fn.parameters)[number]): boolean => each.annotation === undefined || /^type$/i.test(lastOf(each.annotation.kind === 'subscript' ? each.annotation.object : each.annotation));
    if (call.callee.kind !== 'attribute' || !(RUNS.has(call.callee.name) || GETS.has(call.callee.name) || KEEPS.has(call.callee.name))) return false;
    if (!info.fn.parameters.slice(info.owner === undefined || info.marks.includes('staticmethod') ? 0 : 1).some(isAsked)) return false;
    const [here, more] = this.#readAt(call, place, info);
    if (here?.statement?.lost?.why === undefined || more !== undefined) return false;
    const { callers, over } = callersWithin(this.values.callersOf(info), MAX_CALLERS);
    if (callers.length === 0 || over > 0) return false;
    const told = callers.map((by) => {
      const [found] = by.isUnsure === true ? [] : this.#readAt(call, { ...this.values.placeOfCall(info, by, by.self), ...(place.shadowed === undefined ? {} : { shadowed: place.shadowed }) }, info);
      const statement = found?.statement === undefined || found.statement.lost !== undefined || found.statement.tables.size === 0 ? undefined : found.statement;
      return { by, query: found?.by, statement, said: statement === undefined ? undefined : JSON.stringify([statement.op, [...statement.tables], [...(statement.also ?? [])], statement.beside ?? []]) };
    });
    const [first] = told.filter(({ said }) => said !== undefined);
    if (first?.statement === undefined || first.query === undefined) return false;
    if (told.every(({ said }) => said === first.said)) {
      this.#draw(first.statement, call, place, info, first.query);
      return true;
    }
    const { isCertain, lost, split } = toldAt(told);
    for (const [at, { by, query, statement, said }] of told.entries()) {
      // One call on two objects that run the same runs it once.
      if (statement === undefined || query === undefined || told.findIndex((other) => other.by.call === by.call && other.said === said) < at) continue;
      this.#draw(isCertain(by) ? statement : guessed(statement), by.call, by.place, by.place.info, query, true);
    }
    // Where one call may be on one of several, the function itself says so.
    return lost === 0 && split === undefined;
  }

  /** What is drawn for a call at a place, with none of it drawn. */
  #readAt(call: CallExpression, place: Place, info: FunctionInfo): readonly Reading[] {
    const readings: Reading[] = [];
    this.#readings = readings;
    try {
      this.#runAt(call, place, info);
    } finally {
      this.#readings = undefined;
    }
    return readings;
  }

  #runAt(call: CallExpression, place: Place, info: FunctionInfo | undefined): void {
    const { callee, args, keywords } = call;
    if (callee.kind !== 'attribute') return;
    const { name, object } = callee;
    if (ENDS.has(name)) {
      const query = this.#statements.of(object, place);
      if (query?.isQuery === true) {
        this.#ended(query, name, call, place, info);
        return;
      }
    }
    if (!RUNS.has(name) && !DRIVEN.has(name) && !GETS.has(name) && !KEEPS.has(name) && !IN_BULK.has(name)) return;
    const on = this.#askedOf(call, place);
    if (on === undefined) return;
    const by = { package: on.package, method: name, receiver: written(object).slice(0, 80) };
    const [first = keywords.find((each) => ['statement', 'query', 'sql', 'operation', 'clause', 'object_', 'entity', 'instance', 'instances', 'mapper'].includes(each.name ?? ''))?.value] = args;
    const isRun = on.kind === 'driver' ? DRIVER_RUNS.get(on.package)?.has(name) === true : RUNS.has(name);
    if (isRun) this.#statement(first, call, place, info, by, on.kind === 'driver' && on.package !== 'databases');
    if (isRun || on.kind !== 'session') return;
    if (GETS.has(name) || IN_BULK.has(name)) this.#ofClass(first, GETS.has(name) ? 'read' : 'write', call, place, info, by);
    const op = KEEPS.get(name);
    if (op !== undefined) this.#kept(first, op, call, place, info, by);
  }

  /** `session.execute(statement)`. */
  #statement(said: Expression | undefined, call: CallExpression, place: Place, info: FunctionInfo | undefined, by: Pick<Query, 'package' | 'method' | 'receiver'>, isOfText: boolean): void {
    // `await prepared.execute()` of nothing, or of a list put in: there is no statement to name.
    const value = said?.kind === 'starred' ? undefined : said;
    const thing = value === undefined ? undefined : this.values.of(value, place);
    const isHanded = value?.kind === 'name' && thing?.is === 'unread' && thing.asked !== undefined && thing.asked.of === place.info?.id;
    const statement = value === undefined || (isHanded && isOfText) ? undefined : isOfText || this.#isText(value, place) ? this.#statements.textOf(value, place, by.package, call) : this.#statements.of(value, place);
    if (statement !== undefined) {
      this.#draw(statement, call, place, info, by);
      return;
    }
    if (this.#readings !== undefined) {
      this.#readings.push({ statement: undefined, by });
      return;
    }
    const text = `${by.receiver}.${by.method}(…)`;
    const stop = value === undefined ? '…' : written(this.#statements.beginningOf(value, place));
    this.#emit(info, call, place, { ...by, op: null, tables: new Map(), source: 'entity-arg' });
    if (isHanded) this.#row('dynamic-table-name', place.file, call, text, `${text} runs a statement ${info?.label ?? 'it'} is handed, so no table is recorded here: each statement built in this service is drawn where it is built.`, 'Nothing to change in the code: look for a query by the function that builds it.', 'info');
    else this.#row('dynamic-table-name', place.file, call, text, `The table ${text} is on was not read: what it runs is not a statement this follows, which is one written in place, in a variable, or given back by one function of this service${stop === '…' ? '' : `: it begins with ${stop}`}.`, TABLE_HINT);
  }

  /** Whether what is run is text of its own, `connection.execute("…")`. */
  #isText(said: Expression, place: Place): boolean {
    const thing = this.values.of(said, place);
    return thing.is === 'value' || said.kind === 'string' || said.kind === 'fstring';
  }

  /** Draws a statement that is run, or a row for what of it was not read. `isByCaller` where it is drawn from a call of the function that runs it. */
  #draw(statement: Statement, call: CallExpression, place: Place, info: FunctionInfo | undefined, by: Pick<Query, 'package' | 'method' | 'receiver'>, isByCaller = false): void {
    if (this.#readings !== undefined) {
      this.#readings.push({ statement, by });
      return;
    }
    const { op, tables, lost, sql, source } = statement;
    // `SELECT 1`, `select(func.now())`: read in full, and on no table.
    if (tables.size === 0 && lost === undefined) return;
    const calls = callsIn(statement.calls);
    for (const each of calls) this.#drawn.add(each);
    if (info === undefined) {
      this.#ofModule(call, place, by);
      return;
    }
    // The function that is called may not get to it.
    const how = { ...by, source, ...(isByCaller ? { isBuiltOnly: true as const } : {}) };
    this.#emit(info, call, place, { ...how, op: calls.size === 0 || sql?.is === 'unread' ? null : op, tables });
    for (const each of besideOf(statement, isByCaller)) this.#emit(info, call, place, { ...how, ...each });
    if (lost !== undefined) this.#lost(statement, call, place, by);
  }

  #lost({ tables, lost, sql }: Statement, call: CallExpression, place: Place, { receiver, method }: Pick<Query, 'method' | 'receiver'>): void {
    for (const each of lost?.classes ?? []) {
      const known = this.#hidden.get(each) ?? new Set();
      this.#hidden.set(each, known);
      known.add(call);
    }
    // The class has a row of its own, for all that ask for it.
    if (lost?.why === undefined) return;
    const text = receiver === '' ? `${method}(…)` : `${receiver}.${method}(…)`;
    const reason = sql?.is === 'unread' ? sql.reason : 'dynamic-table-name';
    const what = tables.size === 0 ? `The table ${text} is on was not read` : `Not every table ${text} is on was read, beside ${[...tables.keys()].join(', ')}`;
    this.#row(reason, place.file, call, text, `${what}: ${lost.why}.`, sql === undefined ? TABLE_HINT : TEXT_HINT);
  }

  #ofModule(call: CallExpression, { file }: Place, { receiver, method }: Pick<Query, 'method' | 'receiver'>): void {
    const text = `${receiver}.${method}`;
    this.#row('db-call-at-module-level', file, call, text, `${text}(…) runs as the module is imported, by no function, so it has nothing to be drawn from.`, MODULE_HINT);
  }

  /** `session.query(Order)….all()`, `.update(…)`, `.delete()`. */
  #ended(query: Statement, name: string, call: CallExpression, place: Place, info: FunctionInfo | undefined): void {
    const op = ENDS.get(name) ?? 'read';
    const by = { package: query.package, method: name, receiver: 'query' };
    // Nothing is certain of any: the class it is of is chosen by a condition.
    const isChosen = query.lost === undefined && ![...query.tables.values()].includes(true);
    if (op === 'read' || query.tables.size === 0 || isChosen) {
      this.#draw({ ...query, op }, call, place, info, by);
      return;
    }
    // It changes the table of the class it is of, and reads the others it names.
    const mapped = query.entity === undefined ? undefined : this.tables.of(query.entity);
    if (mapped !== undefined && 'why' in mapped) {
      this.#draw({ ...query, op, tables: new Map(), also: query.tables }, call, place, info, by);
      return;
    }
    const [only, more] = query.tables.keys();
    const own = mapped?.own ?? (more === undefined && query.lost === undefined ? only : undefined);
    if (own === undefined) {
      this.#draw({ ...query, op, tables: new Map(), lost: { why: query.lost?.why ?? 'it names several tables, and which one it changes was not read', classes: query.lost?.classes ?? [] } }, call, place, info, by);
      return;
    }
    const ancestors = mapped?.all ?? [own];
    const also = new Map([...query.tables].filter(([each]) => !ancestors.includes(each)));
    this.#draw({ ...query, op, tables: new Map([[own, true]]), ...(also.size === 0 ? {} : { also }) }, call, place, info, by);
  }

  /** `session.get(Order, id)`, `session.bulk_insert_mappings(Order, rows)`. */
  #ofClass(said: Expression | undefined, op: DbOp, call: CallExpression, place: Place, info: FunctionInfo | undefined, by: Pick<Query, 'package' | 'method' | 'receiver'>): void {
    const found = said === undefined ? undefined : this.#statements.sourcesOf(said, place);
    const all = new Map([...[...(found?.tables ?? [])].map((each) => [each, true] as const), ...[...(found?.sometimes ?? [])].map((each) => [each, false] as const)]);
    const lost = found?.lost ?? (all.size === 0 ? { why: 'the class it is asked for was not read', classes: [] } : undefined);
    this.#draw({ op, tables: all, columns: new Set(), source: 'entity-arg', package: by.package, method: by.method, calls: [call], ...(lost === undefined ? {} : { lost }) }, call, place, info, by);
  }

  /** `session.add(order)`, `session.delete(order)`: the table is that of the class of what it is handed. */
  #kept(said: Expression | undefined, op: DbOp, call: CallExpression, place: Place, info: FunctionInfo | undefined, by: Pick<Query, 'package' | 'method' | 'receiver'>): void {
    const entities = said === undefined ? [undefined] : KEEPS_MANY.has(by.method) ? this.#entitiesIn(said, place) : [this.#entityOf(said, place)];
    const known = new Set<string>();
    const classes = new Set<ClassInfo>();
    let why: string | undefined;
    for (const each of entities) {
      const mapped = each === undefined ? undefined : this.#tablesOf(each);
      if (mapped === undefined) continue;
      if ('own' in mapped) for (const table of mapped.all) known.add(table);
      else if (mapped.of !== undefined) classes.add(mapped.of);
      else {
        // `self`, `cls()`: what every class it may be of is in, and the rest is not known.
        why = mapped.why;
        for (const table of mapped.shared ?? []) known.add(table);
      }
    }
    if (entities.length === 0) return;
    const what = said === undefined ? 'what it is handed' : KEEPS_MANY.has(by.method) ? `what is in ${written(said)}` : `the class of ${written(said)}`;
    if (entities.includes(undefined)) why = `${what} was not read as one with a table`;
    const lost: Lost = { ...(why === undefined ? {} : { why }), classes: [...classes] };
    this.#draw({ op, tables: new Map([...known].map((each) => [each, true])), columns: new Set(), source: 'entity-arg', package: by.package, method: by.method, calls: [call], ...(why !== undefined || classes.size > 0 ? { lost } : {}) }, call, place, info, by);
  }

  /** The classes of the objects in a list that is written out, or made of one expression for each. */
  #entitiesIn(said: Expression, place: Place): readonly (Entity | undefined)[] {
    if (said.kind === 'list' || said.kind === 'tuple' || said.kind === 'set') return said.items.map((each) => this.#entityOf(each, place));
    if (said.kind === 'other' && /Comprehension/.test(said.what)) {
      const [each] = said.children;
      const bound = said.children.slice(1).flatMap((child) => (child.kind === 'name' || child.kind === 'tuple' ? namesIn(child) : []));
      return [each === undefined ? undefined : this.#entityOf(each, { ...place, shadowed: new Set([...(place.shadowed ?? []), ...bound]) })];
    }
    if (said.kind !== 'name') return [undefined];
    const given = this.values.givenTo(said, place);
    const [only] = given;
    if (given.length !== 1 || only === undefined || only === 'handed' || only.value.kind === 'name') return [undefined];
    const { isLost, isOpen, isLonger, added } = this.values.handling.of(place, said.id, new Set());
    return isLost || isOpen || isLonger === true || added.size > 0 ? [undefined] : this.#entitiesIn(only.value, only.place);
  }

  /** The calls of a function that may build a statement and are in none that is drawn. */
  #unseen(info: FunctionInfo): readonly Pick<Built, 'call' | 'at'>[] {
    const found: Pick<Built, 'call' | 'at'>[] = [];
    expressionsIn(info.fn.body, this.values.placeOf(info), (each, at) => {
      if (each.kind === 'call' && Statements.mayBe(each) && !this.#drawn.has(each)) found.push({ call: each, at });
    });
    return found;
  }

  /** Statements a function builds and that are not seen run: later lines first, since those hold what is above. */
  #built(info: FunctionInfo, found: readonly Pick<Built, 'call' | 'at'>[]): readonly Built[] {
    const order = found.map((each, i) => ({ ...each, i })).sort((a, b) => b.call.line - a.call.line || a.i - b.i);
    const seen = new Set<CallExpression>();
    return order.flatMap(({ call, at }): Built[] => {
      if (seen.has(call)) return [];
      // What a function of the service gives back is drawn in that function.
      const statement = this.values.of(call.callee, at).is === 'function' ? undefined : this.#statements.of(call, at);
      if (statement === undefined) return [];
      for (const each of callsIn(statement.calls)) seen.add(each);
      const isText = statement.sql?.is === 'unread' && !statement.sql.isStatement;
      return isText || (statement.tables.size === 0 && statement.lost === undefined) ? [] : [{ info, call, at, statement }];
    });
  }

  #drawBuilt({ info, call, at, statement }: Built): void {
    const { sql, source, lost, op, tables } = statement;
    const by = { package: statement.package, method: statement.method, receiver: '', source, isBuiltOnly: true as const };
    this.#emit(info, call, at, { ...by, op: sql?.is === 'unread' ? null : op, tables });
    for (const each of besideOf(statement)) this.#emit(info, call, at, { ...by, ...each });
    if (lost !== undefined) this.#lost(statement, call, at, by);
  }

  /** `order = session.get(Order, id); order.paid = True; session.commit()`: a write no call names. */
  #changed(info: FunctionInfo, place: Place): void {
    const sets: { readonly name: Extract<Expression, { kind: 'name' }>; readonly text: string }[] = [];
    const kept = new Set<string>();
    let isCommitted = false;
    walk(info.fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      const targets = node.kind === 'assignment' && node.value !== undefined ? node.targets : node.kind === 'augmented' ? [node.target] : [];
      for (const each of targets) if (each.kind === 'attribute' && each.object.kind === 'name') sets.push({ name: each.object, text: written(each) });
      if (node.kind !== 'call' || node.callee.kind !== 'attribute') return true;
      const { name, object } = node.callee;
      const [first] = node.args;
      if (name === 'commit') isCommitted ||= this.#databaseOf(object, place)?.kind === 'session';
      if (KEEPS.has(name) && first?.kind === 'name') kept.add(first.id);
      return true;
    });
    if (!isCommitted) return;
    for (const { name, text } of sets) {
      // One that is handed to the session by its name is drawn there.
      if (kept.has(name.id) || !this.#isLoaded(name, place)) continue;
      const entity = this.#entityOf(name, place);
      const mapped = entity === undefined ? undefined : this.#tablesOf(entity);
      if (mapped === undefined || !('own' in mapped)) continue;
      this.#row('unknown-db-operation', info.file, name, `${info.label}(…)`, `${info.label} sets ${text} on a row it loaded from ${mapped.own} and commits, which writes it: no call names that, so no write is recorded.`, CHANGE_HINT, 'info');
      return;
    }
  }

  /** Whether a name holds what a call gave back, and no object made here. */
  #isLoaded(name: Extract<Expression, { kind: 'name' }>, place: Place): boolean {
    return this.values.givenTo(name, place).some((each) => each !== undefined && each !== 'handed' && this.values.of(each.value, each.place).is === 'unread');
  }

  #emit(from: FunctionInfo | undefined, at: CallExpression, place: Place, { op, tables, source, package: of, method, receiver, isBuiltOnly }: Query): void {
    if (from === undefined) return;
    const { builder, service } = this.options;
    const { file } = place;
    const base = makeLeafId('db_query', service, file, at.line, at.column);
    // A chain of calls begins where each of them does, and one of them may ask twice.
    const had = this.#ids.get(base) ?? 0;
    this.#ids.set(base, had + 1);
    const id = had === 0 ? base : `${base}@${had + 1}`;
    const names = [...tables.keys()];
    const [table = null] = names;
    builder.addNode({
      id,
      type: 'db_query',
      label: `${op ?? 'access'} ${table ?? '?'}`,
      repo: service,
      file,
      line: at.line,
      meta: { op, table, tables: names, package: of, method, ...(receiver === '' ? {} : { receiver }), source: table === null && source !== 'sql-parse' ? 'none' : source },
    });
    const asks: Confidence = isBuiltOnly === true || table === null || op === null ? 'heuristic' : 'static';
    builder.addEdge({ from: this.calls.ensure(from), to: id, type: 'calls', confidence: asks, file, line: at.line });
    for (const [name, isCertain] of tables) {
      const to = makeTableId(service, name);
      builder.addNode({ id: to, type: 'table', label: name, repo: service });
      builder.addEdge({ from: id, to, type: 'queries', confidence: isCertain ? 'static' : 'heuristic', file, line: at.line });
    }
  }
}

const databaseAt = (path: string): Database | undefined => {
  const from = path.split('.')[0] ?? '';
  if (SESSION.test(path) || MADE_SESSION.test(path)) return { kind: 'session', package: from };
  if (CONNECTION.test(path) || MADE_CONNECTION.test(path) || OF_SESSION.test(path)) return { kind: 'connection', package: from };
  if (ENGINE.test(path)) return { kind: 'engine', package: from };
  const driver = DRIVERS.find(([, test]) => test.test(path))?.[0];
  return driver === undefined ? undefined : { kind: 'driver', package: driver };
};

/** What the function a name is a parameter of says it is. */
const annotationOf = (name: string, from: FunctionInfo | undefined): { readonly value: Expression; readonly info: FunctionInfo } | undefined => {
  for (let info = from; info !== undefined; info = info.outer) {
    const found = info.fn.parameters.find((each) => each.name === name);
    if (found !== undefined) return found.annotation === undefined ? undefined : { value: found.annotation, info };
  }
  return undefined;
};

/** The one kind of thing all ways lead to; none where one of them is not known. */
const sameOf = (all: readonly (Database | undefined)[]): Database | undefined => {
  const [first, ...rest] = all;
  return first !== undefined && rest.every((each) => each?.kind === first.kind && (first.kind !== 'driver' || each.package === first.package)) ? first : undefined;
};

/** The class all ways lead to, and one built on it where that is so on any of them. */
const onlyOf = (all: readonly (Entity | undefined)[]): Entity | undefined => {
  const [first, ...rest] = all;
  return first !== undefined && rest.every((each) => each?.info.id === first.info.id) ? (all.find((each) => each?.isOpen === true) ?? first) : undefined;
};

/** What a statement does beside what it is, each drawn as a query of its own; no table of it is certain where `isGuessed`. */
const besideOf = ({ beside = [], also }: Statement, isGuessed = false): readonly Pick<Query, 'op' | 'tables'>[] => [
  ...beside.map(({ op, tables }) => ({ op, tables: new Map(tables.map((each) => [each, !isGuessed])) })),
  ...(also === undefined ? [] : [{ op: 'read' as const, tables: also }]),
];

/** The same statement, with no table of it certain. */
const guessed = ({ tables, also, ...more }: Statement): Statement => ({ ...more, tables: new Map([...tables.keys()].map((each) => [each, false])), ...(also === undefined ? {} : { also: new Map([...also.keys()].map((each) => [each, false])) }) });

/** What is true where all of a condition is. */
const allTrueIn = (test: Expression): readonly Expression[] => (test.kind === 'binary' && test.operator === 'and' ? [...allTrueIn(test.left), ...allTrueIn(test.right)] : [test]);

const isWithin = (at: Position, line: Line): boolean => !isBefore(at, line) && at.line <= line.endLine;

const PACKAGES: ReadonlySet<string> = new Set(['sqlalchemy', 'sqlmodel', ...DRIVER_RUNS.keys()]);

/** Whether a line brings in a package this reads, so that a service with none is not gone through. */
const isOfDatabase = (line: Line): boolean => importsOf(line).some(([, path]) => PACKAGES.has(path.split('.')[0] ?? '')) || (line.kind === 'try' || line.kind === 'if' || line.kind === 'function' || line.kind === 'class' ? holdsImport(line) : false);

const holdsImport = (line: Line): boolean => {
  let isFound = false;
  walk([line], (node) => {
    if (node.kind === 'import' || node.kind === 'from-import') isFound ||= importsOf(node).some(([, path]) => PACKAGES.has(path.split('.')[0] ?? ''));
    return !isFound;
  });
  return isFound;
};
