/**
 * What a statement of SQLAlchemy or SQLModel reads or writes (P441), wherever
 * it is written: in place, in a variable over several lines, or by a function
 * of the service that gives it back, one step away.
 *
 * `Statements.of(expression, place)` is the one question. A statement has the
 * tables it has on every way through the code; those it has on some of them
 * are told apart, and where the ways have none in common it has none. What a
 * part of it is and was not read is said in `lost`, and the rest still holds.
 *
 * A statement made on many lines, `query = query.where(…)` under one `if` after
 * another, is read from the first of them on: each line goes on from what was
 * found before it, so a hundred of them are a hundred steps.
 *
 * Which tables a `SELECT` names is by
 * https://docs.sqlalchemy.org/en/20/orm/queryguide/select.html: those of its
 * columns, of its joins, and of the columns in its conditions.
 */
import type { DbOp } from '@flowatlas/core';
import type { Keep } from './asking.js';
import { definitionsAt, type Definition, type State } from './definitions.js';
import type { ClassInfo } from './meaning.js';
import { isSuper, type Located, type Place, type Thing, type Values } from './settings.js';
import { sqlIn, type Asked, type SqlReading } from './sql-text.js';
import { isStatement, walk, type CallExpression, type Expression, type Statement as Line } from './syntax/index.js';
import type { Tables } from './tables.js';

/** Why not every table is known: by what is written where it is asked for, and by classes whose own table was not read, which are the cause wherever they are named. */
export interface Lost {
  readonly why?: string;
  readonly classes: readonly ClassInfo[];
}

/** The calls something is put together with. Each part holds those before it as they are, since a statement of many lines would copy them for each. */
export type Parts = readonly (CallExpression | Parts)[];

export interface Statement {
  /** `null` where it is one of several that do not do the same. */
  readonly op: DbOp | null;
  /** Each table, and whether it is there on every way. */
  readonly tables: ReadonlyMap<string, boolean>;
  /** What one that changes a table reads beside it, in the same way. */
  readonly also?: ReadonlyMap<string, boolean>;
  /** What a text changes besides, by another operation: `WITH gone AS (DELETE FROM a …) SELECT … FROM b`. */
  readonly beside?: readonly Asked[];
  /** Those that are there for a column alone, which another list of columns takes away. */
  readonly columns: ReadonlySet<string>;
  readonly lost?: Lost;
  /** One of several that have nothing in common, or that were not all read. Its calls are those made on whichever it is: each of the others is drawn where it is built. */
  readonly isSplit?: true;
  readonly source: 'entity-arg' | 'string-arg' | 'sql-parse';
  readonly package: string;
  /** `select`, `insert`, as called. */
  readonly method: string;
  /** Every call it is put together with. */
  readonly calls: Parts;
  /** The class it gives objects of, where it is of one. */
  readonly entity?: ClassInfo;
  /** `session.query(…)`, which is run by a method of its own. */
  readonly isQuery?: true;
  readonly sql?: SqlReading;
}

/** What a question gives in the middle of its own answer: a loop that adds to a statement. */
const AGAIN: unique symbol = Symbol('again');
type Answer = Statement | typeof AGAIN | undefined;

/** The tables some expressions name, and why not all of them are known. */
export interface Sources {
  readonly tables: ReadonlySet<string>;
  readonly sometimes: ReadonlySet<string>;
  readonly calls: Parts;
  readonly lost?: Lost;
}

/** What a statement that changes a table changes: one, or one of several. */
interface Target {
  readonly tables: ReadonlyMap<string, boolean>;
  readonly source: Statement['source'];
  readonly entity?: ClassInfo;
  readonly lost?: Lost;
}

/** What a name may be at a line, by the ways there. */
interface Step {
  readonly state: State;
  readonly name: string;
}

const FROM = String.raw`^(?:sqlalchemy(?:\.(?:future|sql|orm|sql\.expression|dialects\.\w+(?:\.dml)?))?|sqlmodel(?:\.sql\.expression)?)`;
const MAKES = new RegExp(String.raw`${FROM}\.(select|insert|update|delete|exists|union|union_all|intersect|intersect_all|except_|except_all|text)$`);
/** Put sources together, or give one another name. */
const JOINS = new RegExp(String.raw`${FROM}\.(join|outerjoin)$`);
const RENAMES = new RegExp(String.raw`${FROM}\.(aliased|alias|lateral|with_polymorphic)$`);

const CHANGING: ReadonlyMap<string, DbOp> = new Map([
  ['insert', 'write'],
  ['update', 'write'],
  ['delete', 'delete'],
]);
const SET_OPERATIONS: ReadonlySet<string> = new Set(['union', 'union_all', 'intersect', 'intersect_all', 'except_', 'except_all']);
const JOIN_METHODS: ReadonlySet<string> = new Set(['join', 'outerjoin']);
const JOIN_BOTH: ReadonlySet<string> = new Set(['join_from', 'outerjoin_from']);
const ADD_COLUMNS: ReadonlySet<string> = new Set(['add_columns', 'add_column', 'add_entity', 'column']);
const OTHER_COLUMNS: ReadonlySet<string> = new Set(['with_only_columns', 'with_entities']);
const CONDITIONS: ReadonlySet<string> = new Set(['where', 'filter', 'having']);
const VALUES: ReadonlySet<string> = new Set(['values', 'ordered_values', 'on_conflict_do_update', 'on_duplicate_key_update']);
/** Leave the tables of a statement as they are. */
const SAME: ReadonlySet<string> = new Set(
  (
    'filter_by order_by group_by limit offset slice distinct options execution_options with_for_update params populate_existing enable_eagerloads autoflush yield_per with_hint with_statement_hint prefix_with suffix_with fetch ' +
    'correlate correlate_except subquery cte alias scalar_subquery as_scalar label exists self_group with_labels set_label_style unique_params bindparams columns reset_joinpoint enable_assertions ' +
    'values returning on_conflict_do_update on_conflict_do_nothing on_duplicate_key_update ordered_values return_defaults inline lateral add_cte with_session sql_expression'
  ).split(' '),
);
/** Methods a statement goes on by, so that no other call is looked at. */
const GOES_ON: ReadonlySet<string> = new Set([...SAME, ...CONDITIONS, ...OTHER_COLUMNS, ...ADD_COLUMNS, ...JOIN_BOTH, ...JOIN_METHODS, ...SET_OPERATIONS, 'select_from', 'from_select', 'from_statement', 'select', 'insert', 'update', 'delete', 'query', 'text']);

/** How many functions a statement is followed into. */
const MAX_STEPS = 1;
/** How many parts are asked for inside each other. What is worked out is kept, so this holds the stack alone: the steps of a question hold the work. */
const MAX_DEPTH = 120;
/** How many calls of one chain are asked for inside each other; a longer one is read from its beginning. */
const MAX_CHAIN = 10;
/** How many names and functions a list of conditions is followed through. */
const MAX_LISTS = 3;
/** How often a loop is gone round before what it leaves has to be the same. */
const MAX_ROUNDS = 8;

/** Whether what a source names has to be read: a column of a list has, a value a function is handed need not, and a condition is full of others. */
type Need = 'all' | 'inside' | 'some';

const several = 'it is one of several statements, on tables that are not the same';

/** An answer that was not reached within the steps of one question. */
const TOO_FAR: unique symbol = Symbol('too far');

/** What was worked out, by where it is asked. */
class Known {
  readonly expressions = new WeakMap<Place, Keep<Expression, Answer>>();
  readonly states = new WeakMap<Place, Keep<State, Answer>>();
  readonly sources = new WeakMap<Place, Readonly<Record<Need, Keep<Expression, Sources>>>>();
}

export class Statements {
  #known = new Known();
  /** What a loop leaves as far as it was gone round, for what is inside it. */
  readonly #rounds: { readonly place: Place; readonly answers: Map<State, Answer> }[] = [];
  /** Those that take more steps than one question has. */
  readonly #tooFar = new Map<Expression, Statement | undefined>();
  /** What the names of a function are given, by its body. */
  readonly #givenBy = new WeakMap<readonly Line[], ReadonlyMap<string, readonly Expression[]>>();
  #steps = 0;
  /** How many functions in each place is, of those a statement was followed into. */
  readonly #stepsTo = new WeakMap<Place, number>();
  #depth = 0;

  constructor(
    private readonly values: Values,
    private readonly tables: Tables,
    /** Whether an expression is a session of a database. */
    private readonly isSession: (expression: Expression, place: Place) => boolean,
  ) {}

  /** Whether a call may be one a statement is made or goes on by, by its name alone. */
  static mayBe({ callee }: CallExpression): boolean {
    return callee.kind === 'name' || (callee.kind === 'attribute' && GOES_ON.has(callee.name));
  }

  /** What a chain of calls begins with, through each name that was given one thing: where one that was not read is to be looked for. */
  beginningOf(expression: Expression, place: Place): Expression {
    let at: Located = { value: expression, place };
    for (let step = 0; step < MAX_DEPTH; step += 1) {
      const { value } = at;
      if (value.kind === 'await' || value.kind === 'named') at = { value: value.value, place: at.place };
      else if (value.kind === 'call' && value.callee.kind === 'attribute' && GOES_ON.has(value.callee.name)) at = { value: value.callee.object, place: at.place };
      else if (value.kind === 'name') {
        const here = at.place;
        const [only, more] = this.values.asking.ask(() => this.values.waysTo(value, here), []);
        if (only === undefined || only === 'handed' || more !== undefined) return value;
        at = only;
      } else return value;
    }
    return at.value;
  }

  /** What a statement does; `undefined` where an expression is not known for one. */
  of(expression: Expression, place: Place): Statement | undefined {
    if (this.#tooFar.has(expression)) return this.#tooFar.get(expression);
    const found = this.values.asking.ask<Answer | typeof TOO_FAR>(() => this.#of(expression, place), TOO_FAR);
    if (found !== TOO_FAR) return found === AGAIN ? undefined : found;
    const known = this.#unfinished(expression, place);
    this.#tooFar.set(expression, known);
    return known;
  }

  /** The tables an expression names for a source: a class, a `Table`, a column of either. */
  sourcesOf(expression: Expression, place: Place): Sources {
    return this.values.asking.ask(() => this.#gather([expression], place, 'all'), { ...none(), lost: because('what it names takes more steps to say than are given to one question') });
  }

  /** What a statement that changes a table changes: that of the class alone, whatever it is built on. */
  #targetOf(expression: Expression, place: Place): Target {
    const ways = this.#choicesOf(expression, place).map((each) => this.#targetAt(each.value, each.place));
    const [first, ...rest] = ways;
    if (first === undefined || rest.length === 0) return first ?? this.#targetAt(expression, place);
    const lost = ways.reduce<Lost | undefined>((all, each) => both(all, each.lost), undefined);
    return { tables: onAll(ways.map(({ tables }) => tables)), source: first.source, ...(rest.every(({ entity }) => entity === first.entity) && first.entity !== undefined ? { entity: first.entity } : {}), ...(lost === undefined ? {} : { lost }) };
  }

  #targetAt(expression: Expression, place: Place): Target {
    const thing = this.values.of(expression, place);
    if (thing.is === 'class') {
      const mapped = this.#mappedOf(thing);
      const entity = this.tables.classOf(thing);
      return { tables: 'own' in mapped ? certain([mapped.own]) : new Map(), source: 'entity-arg', ...(entity === undefined ? {} : { entity }), ...('own' in mapped ? {} : { lost: lostBy(mapped) }) };
    }
    const table = this.tables.tableIn(expression, place);
    if (table !== undefined) return { tables: certain([table]), source: 'string-arg' };
    const hidden = this.tables.hiddenIn(expression, place);
    const why = this.tables.isTable(thing) ? 'the name of its Table is not written out' : whyOf(thing, 'the table it is on was not read');
    return { tables: new Map(), source: 'entity-arg', lost: hidden === undefined ? because(why) : { classes: [hidden] } };
  }

  /** Each thing an expression may be by a condition: `A if new else B`, `given or A`, and a name given either under an `if`. */
  #choicesOf(value: Expression, place: Place): readonly Located[] {
    this.values.asking.spend();
    const own = [{ value, place }];
    const chosen = chosenIn(value);
    if (this.#depth >= MAX_DEPTH || (chosen === undefined && (value.kind !== 'name' || this.values.of(value, place).is !== 'unread'))) return own;
    const ways = chosen?.map((each) => ({ value: each, place })) ?? (value.kind === 'name' ? this.values.waysTo(value, place) : []);
    if (ways.length === 0 || ways.some((each) => each === undefined || each === 'handed')) return own;
    this.#depth += 1;
    try {
      return (ways as readonly Located[]).flatMap((each) => this.#choicesOf(each.value, each.place));
    } finally {
      this.#depth -= 1;
    }
  }

  #mappedOf(thing: Extract<Thing, { is: 'class' }>): ReturnType<Tables['ofAny']> {
    return thing.isOpen === true ? this.tables.ofAny(thing.info) : this.tables.of(thing.info);
  }

  #of(expression: Expression, place: Place): Answer {
    this.values.asking.spend();
    if (this.#depth >= MAX_DEPTH) {
      // What asked this has no answer for its own depth: another may ask it from nearer.
      this.values.asking.rest();
      return undefined;
    }
    const known: Keep<Expression, Answer> = this.#known.expressions.get(place) ?? new Map();
    this.#known.expressions.set(place, known);
    this.#depth += 1;
    try {
      return this.values.asking.kept(known, expression, () => this.#read(expression, place), AGAIN);
    } finally {
      this.#depth -= 1;
    }
  }

  // Statements made on more than one line.

  /** What a name of a function holds, read from the first line that gives it something. */
  #atLine(state: State, name: string, place: Place): Answer {
    for (const round of [...this.#rounds].reverse()) if (round.place === place && round.answers.has(state)) return round.answers.get(state);
    const known: Keep<State, Answer> = this.#known.states.get(place) ?? new Map();
    this.#known.states.set(place, known);
    if (!known.has(state)) {
      const { order, isLoop } = this.#leadingTo([{ state, name }], place, (step) => {
        this.values.asking.spend();
        return !known.has(step.state);
      });
      if (isLoop) return this.values.asking.kept(known, state, () => this.#settled(order, state, place), AGAIN);
      for (const step of order.slice(0, -1)) this.values.asking.kept(known, step.state, () => this.#leftBy(step, place), AGAIN);
    }
    return this.values.asking.kept(known, state, () => this.#leftBy({ state, name }, place), AGAIN);
  }

  /**
   * What has to be known before some names are, each after what it goes on
   * from; and whether one of them goes on from itself, in a loop.
   */
  #leadingTo(from: readonly Step[], place: Place, isAsked: (step: Step) => boolean): { readonly order: readonly Step[]; readonly isLoop: boolean } {
    const order: Step[] = [];
    const seen = new Map<State, 'open' | 'done'>();
    let isLoop = false;
    const line: { readonly step: Step; readonly before: readonly Step[]; next: number }[] = [];
    const open = (step: Step): void => {
      if (seen.get(step.state) === 'open') isLoop = true;
      if (seen.has(step.state) || !isAsked(step)) return;
      seen.set(step.state, 'open');
      line.push({ step, before: this.#beforeOf(step, place), next: 0 });
    };
    for (const each of from) {
      open(each);
      for (let last = line.at(-1); last !== undefined; last = line.at(-1)) {
        const next = last.before[last.next];
        last.next += 1;
        if (next !== undefined) {
          open(next);
          continue;
        }
        seen.set(last.step.state, 'done');
        order.push(last.step);
        line.pop();
      }
    }
    return { order, isLoop };
  }

  #beforeOf({ state, name }: Step, place: Place): readonly Step[] {
    if (state.how === 'either') return state.of.map((each) => ({ state: each, name }));
    return state.how === 'value' ? this.#namesUnder(state.value, place) : [];
  }

  /** The names a chain of calls begins with. */
  #namesUnder(value: Expression, place: Place): readonly Step[] {
    return rootsOf(value).flatMap((root) => {
      const state = this.values.stateOf(root, place);
      return state === undefined ? [] : [{ state, name: root.id }];
    });
  }

  /** What one line leaves a name with, or any of several ways. */
  #leftBy({ state, name }: Step, place: Place): Answer {
    switch (state.how) {
      case 'either':
        return this.#merged(state.of.map((each) => this.#atLine(each, name, place)));
      case 'value': {
        const found = this.#of(state.value, place);
        // What a name is before it is given anything.
        return found === undefined && this.values.of(state.value, place).is === 'none' ? AGAIN : found;
      }
      case 'before': {
        const handed = this.values.handedOf(name, place);
        if (handed === undefined) return AGAIN;
        if (handed === 'handed') return undefined;
        // It is written in the function that calls, and is as few steps away as that.
        const steps = this.#steps;
        this.#steps = this.#stepsTo.get(handed.place) ?? 0;
        try {
          return this.#of(handed.value, handed.place);
        } finally {
          this.#steps = steps;
        }
      }
      default:
        return undefined;
    }
  }

  /** What a loop leaves: gone round until that is the same as the time before. */
  #settled(order: readonly Step[], state: State, place: Place): Answer {
    const known = this.#known;
    const answers = new Map<State, Answer>(order.map((each) => [each.state, AGAIN]));
    this.#rounds.push({ place, answers });
    try {
      for (let round = 0; round < MAX_ROUNDS; round += 1) {
        // Nothing found in one round holds in the next.
        this.#known = new Known();
        let isSame = true;
        for (const step of order) {
          this.values.asking.spend();
          const found = this.#leftBy(step, place);
          isSame &&= isSameAs(found, answers.get(step.state));
          answers.set(step.state, found);
        }
        if (isSame) return answers.get(state);
      }
      return undefined;
    } finally {
      this.#rounds.pop();
      this.#known = known;
    }
  }

  /**
   * A statement that is known for one and takes more steps than there are: all
   * of it is one thing that was not read, and no line of it is another. No
   * steps are counted here, so its names are gone through once each, with all
   * they are given in the function, and not the ways from one line to the next.
   */
  #unfinished(expression: Expression, place: Place): Statement | undefined {
    const given = place.info === undefined ? undefined : this.#givenIn(place.info.fn.body);
    const values: Expression[] = [expression];
    const names = new Set<string>();
    // It grows as it is gone through.
    for (const value of values) {
      for (const { id } of rootsOf(value)) {
        if (names.has(id)) continue;
        names.add(id);
        for (const each of given?.get(id) ?? []) values.push(each);
      }
    }
    const calls: CallExpression[] = [];
    let isQuery = false;
    let isMade = false;
    for (const value of values) {
      for (const call of callsUnder(value)) {
        calls.push(call);
        const { callee } = call;
        // A method of a statement is asked nothing: there are as many as lines.
        if (callee.kind === 'attribute' && callee.name !== 'query' && GOES_ON.has(callee.name) && !CHANGING.has(callee.name) && callee.name !== 'select' && callee.name !== 'text') continue;
        if (callee.kind === 'attribute' && callee.name === 'query') isQuery ||= this.isSession(callee.object, place);
        const by = this.values.of(callee, place);
        isMade ||= by.is === 'package' && MAKES.test(by.path);
      }
    }
    if (!isMade && !isQuery) return undefined;
    return { op: null, tables: new Map(), columns: new Set(), source: 'entity-arg', package: 'sqlalchemy', method: isQuery ? 'query' : 'select', calls, isSplit: true, lost: because('it is put together on more lines than one question goes through'), ...(isQuery ? { isQuery } : {}) };
  }

  /** Every value the names of a function are given in it. */
  #givenIn(body: readonly Line[]): ReadonlyMap<string, readonly Expression[]> {
    const known = this.#givenBy.get(body);
    if (known !== undefined) return known;
    const given = new Map<string, Expression[]>();
    const add = (target: Expression, value: Expression | undefined): void => {
      if (target.kind !== 'name' || value === undefined) return;
      const own = given.get(target.id) ?? [];
      given.set(target.id, own);
      own.push(value);
    };
    walk(body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'assignment') for (const each of node.targets) add(each, node.value);
      if (node.kind === 'named') add(node.target, node.value);
      return true;
    });
    this.#givenBy.set(body, given);
    return given;
  }

  #read(expression: Expression, place: Place): Answer {
    switch (expression.kind) {
      case 'await':
      case 'named':
        return this.#of(expression.value, place);
      case 'call':
        this.#beginning(expression, place);
        return this.#called(expression, place);
      case 'name': {
        const state = this.values.stateOf(expression, place);
        if (state !== undefined) return this.#atLine(state, expression.id, place);
        return this.#merged(this.values.waysTo(expression, place).map((each) => (each === undefined || each === 'handed' ? undefined : this.#of(each.value, each.place))));
      }
      case 'attribute': {
        const thing = this.values.of(expression, place);
        return thing.is === 'made' ? this.#of(thing.call, thing.place) : undefined;
      }
      case 'other': {
        const chosen = expression.what === 'ConditionalExpression' ? chosenIn(expression) : undefined;
        return chosen === undefined ? undefined : this.#merged(chosen.map((each) => this.#of(each, place)));
      }
      default:
        return undefined;
    }
  }

  /** Reads a long chain from its beginning, a few calls at a time: `select(Order).where(…).where(…)`, with fifty of them. */
  #beginning(call: CallExpression, place: Place): void {
    const chain = callsUnder(call);
    for (let at = chain.length - MAX_CHAIN; at > 0; at -= MAX_CHAIN) {
      const inner = chain[at];
      if (inner !== undefined) this.#of(inner, place);
    }
  }

  /** The one statement several ways give. */
  #merged(all: readonly Answer[]): Answer {
    const ways = all.filter((each) => each !== AGAIN) as (Statement | undefined)[];
    const [first] = ways;
    if (ways.length === 0) return AGAIN;
    if (ways.length === 1) return first;
    const known = ways.filter((each) => each !== undefined);
    const [one, ...rest] = known;
    if (one === undefined) return undefined;
    const isUnread = known.length < ways.length;
    const isSame = rest.every((each) => each.op === one.op && each.source === one.source && isSameBeside(each, one));
    const tables = onAll(known.map((each) => each.tables));
    const split = known.filter(({ isSplit }) => isSplit === true);
    // Nothing on every way: which table it is on is decided as the program runs.
    const isApart = (tables.size > 0 || split.length > 0) && ![...tables.values()].includes(true) && !(split.length === 0 && isChoice(known));
    if (isUnread || !isSame || isApart) {
      const why = split.find(({ lost }) => lost !== undefined)?.lost ?? because(isUnread ? 'one of the things it may be was not read' : several);
      // What was put to whichever it is may be there; what each is of is drawn with that one.
      const added = new Map(split.flatMap((each) => [...each.tables.keys()].map((name) => [name, false] as const)));
      return { ...lostOf(one), op: rest.every((each) => each.op === one.op) ? one.op : null, tables: added, columns: new Set(), calls: split.map(({ calls }) => calls), isSplit: true, lost: why };
    }
    const also = onAll(known.map((each) => each.also ?? new Map()));
    const lost = known.reduce<Lost | undefined>((found, each) => both(found, each.lost), undefined);
    const { entity, lost: _, isSplit: __, ...shared } = one;
    return {
      ...shared,
      tables,
      ...(also.size === 0 ? {} : { also }),
      columns: new Set(known.flatMap(({ columns }) => [...columns]).filter((name) => known.every((each) => !each.tables.has(name) || each.columns.has(name)))),
      calls: known.map(({ calls }) => calls),
      ...(lost === undefined ? {} : { lost }),
      ...(entity !== undefined && rest.every((each) => each.entity === entity) ? { entity } : {}),
    };
  }

  #called(call: CallExpression, place: Place): Answer {
    const { callee } = call;
    if (callee.kind === 'attribute' && isSuper(callee.object)) {
      const above = this.values.aboveOf(callee.name, place);
      return above === undefined ? undefined : this.#given(above, call, place, 0);
    }
    if (callee.kind === 'attribute' && !GOES_ON.has(callee.name)) {
      const by = this.values.of(callee, place);
      return by.is === 'function' ? this.#given(by, call, place) : undefined;
    }
    const by = this.values.of(callee, place);
    if (by.is === 'package') {
      const name = MAKES.exec(by.path)?.[1];
      return name === undefined ? undefined : this.#made(name, by.path.split('.')[0] ?? '', call, place);
    }
    if (by.is === 'function') return this.#given(by, call, place);
    if (callee.kind !== 'attribute') return undefined;
    const { object, name } = callee;
    if (name === 'query' && this.isSession(object, place)) return this.#selecting('query', 'sqlalchemy', call, place, { isQuery: true });
    const on = this.#of(object, place);
    if (on === AGAIN) return AGAIN;
    if (on !== undefined) return this.#next(on, name, call, place);
    // `orders.insert()`: the methods of a `Table`.
    const table = CHANGING.has(name) || name === 'select' ? this.tables.tableIn(object, place) : undefined;
    if (table === undefined) return undefined;
    const op = CHANGING.get(name) ?? 'read';
    return { op, tables: new Map([[table, true]]), columns: new Set(op === 'read' ? [table] : []), source: 'string-arg', package: 'sqlalchemy', method: name, calls: [call] };
  }

  /** What a function of the service gives back, one step in; a method that goes on with that of its parent is no further step. */
  #given(by: Extract<Thing, { is: 'function' }>, call: CallExpression, place: Place, step = 1): Answer {
    const { info, self } = by;
    const given = this.values.returnsOf(info);
    if (this.#steps + step > MAX_STEPS || info.decorated || given.length === 0) return undefined;
    this.#steps += step;
    try {
      const inside = this.values.placeOfCall(info, { call, place }, self);
      this.#stepsTo.set(inside, this.#steps);
      const found = this.#merged(given.map((each) => this.#of(each, inside)));
      return found === undefined || found === AGAIN ? found : { ...found, calls: [found.calls, call] };
    } finally {
      this.#steps -= step;
    }
  }

  /** `select(…)`, `insert(…)`, `text(…)`: a statement as it begins. */
  #made(name: string, from: string, call: CallExpression, place: Place): Answer {
    const op = CHANGING.get(name);
    if (op !== undefined) {
      const said = call.args[0] ?? call.keywords.find((each) => each.name === 'table')?.value;
      const target: Target = said === undefined || said.kind === 'starred' ? { tables: new Map(), source: 'entity-arg', lost: because('the table it is on was not read') } : this.#targetOf(said, place);
      return { op, columns: new Set<string>(), package: from, method: name, calls: [call], ...target };
    }
    if (name === 'text') return this.textOf(call.args[0] ?? call.keywords.find((each) => each.name === 'text')?.value, place, from, call);
    return this.#selecting(name, from, call, place);
  }

  /** SQL as text, on no table where it is a part of a statement or on none. */
  textOf(value: Expression | undefined, place: Place, from: string, call: CallExpression): Statement {
    const thing: Thing = value === undefined ? { is: 'unread' } : this.values.of(value, place);
    const sql = sqlIn(thing);
    if (sql.is === 'nothing') return { columns: new Set(), source: 'sql-parse', package: from, method: 'text', calls: [call], sql, op: 'read', tables: new Map() };
    const base = { columns: new Set<string>(), source: 'sql-parse' as const, package: from, method: 'text', calls: [call], sql };
    if (sql.is === 'unread') return { ...base, op: 'read', tables: new Map(), lost: because(sql.why) };
    const also = sql.beside.find(({ op }) => op === 'read');
    const beside = sql.beside.filter((each) => each !== also);
    return { ...base, op: sql.op, tables: certain(sql.tables), ...(also === undefined ? {} : { also: certain(also.tables) }), ...(beside.length === 0 ? {} : { beside }) };
  }

  #selecting(name: string, from: string, call: CallExpression, place: Place, more: { readonly isQuery?: true } = {}): Statement {
    // `select([orders.c.id])` of 1.3 has its columns in one list.
    const items = call.args.flatMap((each) => (each.kind === 'list' ? each.items : [each]));
    const found = this.#gather(items, place, 'all');
    const [only] = items;
    const thing = items.length === 1 && only !== undefined ? this.values.of(only, place) : undefined;
    const entity = thing?.is === 'class' ? this.tables.classOf(thing) : undefined;
    const isOfTable = found.tables.size > 0 && thing !== undefined && this.tables.isTable(thing);
    const tables = tablesOf(found);
    return {
      op: 'read',
      tables,
      columns: new Set(SET_OPERATIONS.has(name) || name === 'exists' ? [] : tables.keys()),
      source: isOfTable ? 'string-arg' : 'entity-arg',
      package: from,
      method: name,
      calls: [call, found.calls],
      ...(found.lost === undefined ? {} : { lost: found.lost }),
      ...(entity === undefined ? {} : { entity }),
      ...more,
    };
  }

  /** A statement with one more method called on it. */
  #next(on: Statement, name: string, call: CallExpression, place: Place): Answer {
    const same: Statement = { ...on, calls: [on.calls, call] };
    // `query.update(…)` and `query.delete()` run it; so do all that are not named here.
    if (on.isQuery === true && CHANGING.has(name)) return undefined;
    if (on.sql !== undefined) return same;
    if (on.op !== 'read' && on.op !== null) return this.#changing(same, name, call, place);
    if (JOIN_METHODS.has(name)) return this.#adding(same, this.#joined(call, place), 'from');
    if (JOIN_BOTH.has(name)) return this.#adding(same, this.#gather(call.args.slice(0, 2), place, 'all'), 'from');
    if (name === 'select_from' || SET_OPERATIONS.has(name)) return this.#adding(same, this.#gather(call.args, place, 'all'), 'from', true);
    if (name === 'from_statement') {
      const [said] = call.args;
      const inner = said === undefined ? undefined : this.#of(said, place);
      if (inner === undefined || inner === AGAIN || inner.op !== 'read') return { ...same, tables: new Map(), columns: new Set(), lost: because('the statement it takes its rows from was not read') };
      return { ...same, tables: inner.tables, columns: new Set(), ...(inner.beside === undefined ? {} : { beside: inner.beside }), ...(inner.lost === undefined ? {} : { lost: inner.lost }), calls: [same.calls, inner.calls] };
    }
    if (ADD_COLUMNS.has(name)) return this.#adding(same, this.#gather(call.args, place, 'all'), 'columns');
    if (OTHER_COLUMNS.has(name)) {
      const kept = new Map([...on.tables].filter(([table]) => !on.columns.has(table)));
      const { entity: _, ...rest } = same;
      const isKept = call.keywords.some((each) => each.name === 'maintain_column_froms');
      return this.#adding({ ...rest, tables: isKept ? on.tables : kept, columns: new Set() }, this.#gather(call.args.flatMap((each) => (each.kind === 'list' ? each.items : [each])), place, 'all'), 'columns');
    }
    if (CONDITIONS.has(name)) return this.#adding(same, this.#gather(call.args, place, 'some'), 'from', true);
    return same;
  }

  /** `update(Order).where(…).values(…)`, `insert(Order).from_select(…)`: what the change reads beside what it changes. */
  #changing(on: Statement, name: string, { args, keywords }: CallExpression, place: Place): Statement {
    const isFrom = name === 'from_select';
    if (!isFrom && !CONDITIONS.has(name) && !VALUES.has(name)) return on;
    const found = isFrom ? this.#gather(args.slice(1), place, 'all') : this.#gather([...args, ...keywords.map(({ value }) => value)], place, 'some');
    // The rows of `insert(Order).from_select(…)` may be of the table they go to, which is then read as well (R253).
    const also = new Map([...[...tablesOf(found)].filter(([table]) => isFrom || !on.tables.has(table)), ...(on.also ?? [])]);
    const lost = both(on.lost, found.lost);
    return { ...on, ...(also.size === 0 ? {} : { also }), calls: [on.calls, found.calls], ...(lost === undefined ? {} : { lost }) };
  }

  #adding(on: Statement, found: Sources, as: 'from' | 'columns', isCondition = false): Statement {
    const tables = new Map(on.tables);
    for (const each of found.sometimes) if (!tables.has(each)) tables.set(each, false);
    for (const each of found.tables) tables.set(each, true);
    const added = new Set([...found.tables, ...found.sometimes]);
    // What is joined is joined to what the columns are of; a condition only holds what it names itself.
    const columns = as === 'columns' ? new Set([...on.columns, ...[...added].filter((each) => !on.tables.has(each))]) : new Set(isCondition ? [...on.columns].filter((each) => !added.has(each)) : []);
    const lost = both(on.lost, found.lost);
    return { ...on, tables, columns, calls: [on.calls, found.calls], ...(lost === undefined ? {} : { lost }) };
  }

  /** `.join(Item)`, `.join(Order.items)`, `.join(Item, Order.items)`. */
  #joined({ args, keywords }: CallExpression, place: Place): Sources {
    const [target = keywords.find(({ name }) => name === 'target')?.value, on = keywords.find(({ name }) => name === 'onclause')?.value] = args;
    if (target === undefined) return { ...none(), lost: because('what it joins was not read') };
    const by = this.#relation(target, place);
    const found = by === undefined ? this.#gather([target], place, 'all') : by;
    // A relationship of many to many has a table of its own between the two.
    const through = on === undefined ? undefined : this.#relation(on, place);
    return through === undefined ? found : this.#together([found, through]);
  }

  /** What `Order.items` leads to; `undefined` where an expression is no attribute of a class with a table, or a column of it. */
  #relation(value: Expression, place: Place): Sources | undefined {
    if (value.kind === 'call' && value.callee.kind === 'attribute' && (value.callee.name === 'of_type' || value.callee.name === 'and_')) {
      const by = this.#relation(value.callee.object, place);
      return by === undefined || value.callee.name === 'and_' ? by : this.#together([by, this.#gather(value.args, place, 'all')]);
    }
    if (value.kind !== 'attribute') return undefined;
    const info = this.#classOf(value.object, place);
    if (info === undefined) return undefined;
    const to = this.tables.relation(info, value.name);
    if (to === undefined) return { ...none(), lost: because(`where ${value.name} of ${info.name} leads was not read`) };
    return { ...none(), tables: new Set(to.tables), ...(to.hidden.length === 0 ? {} : { lost: { classes: to.hidden } }) };
  }

  /** The class with a table an expression is, under another name too: `aliased(Order)`. */
  #classOf(value: Expression, place: Place): ClassInfo | undefined {
    const thing = this.values.of(value, place);
    // What a class leads to is what those built on it lead to.
    if (thing.is === 'class') return this.tables.isMapped(thing.info) ? thing.info : undefined;
    const [first] = thing.is === 'made' && RENAMES.test(thing.path) ? thing.call.args : [];
    return first === undefined || thing.is !== 'made' ? undefined : this.#classOf(first, thing.place);
  }

  #together(all: readonly Sources[]): Sources {
    const [only] = all;
    if (all.length === 1 && only !== undefined) return only;
    const lost = all.reduce<Lost | undefined>((found, each) => both(found, each.lost), undefined);
    return {
      tables: new Set(all.flatMap(({ tables }) => [...tables])),
      sometimes: new Set(all.flatMap(({ sometimes }) => [...sometimes])),
      calls: all.flatMap(({ calls }) => (calls.length === 0 ? [] : [calls])),
      ...(lost === undefined ? {} : { lost }),
    };
  }

  #gather(all: readonly Expression[], place: Place, need: Need): Sources {
    return this.#together(all.map((each) => this.#source(each, place, need)));
  }

  /** The tables one expression names. */
  #source(value: Expression, place: Place, need: Need): Sources {
    this.values.asking.spend();
    if (this.#depth >= MAX_DEPTH) {
      this.values.asking.rest();
      return { ...none(), lost: because('it is put together of more parts than this follows') };
    }
    const known = this.#known.sources.get(place) ?? { all: new Map(), inside: new Map(), some: new Map() };
    this.#known.sources.set(place, known);
    this.#depth += 1;
    try {
      // One that adds to itself in a loop adds nothing by that.
      return this.values.asking.kept<Expression, Sources>(known[need], value, () => this.#named(value, place, need), none());
    } finally {
      this.#depth -= 1;
    }
  }

  #named(value: Expression, place: Place, need: Need): Sources {
    const unread = (why: string): Sources => (need === 'all' ? { ...none(), lost: because(why) } : none());
    const chosen = chosenIn(value);
    if (chosen !== undefined) return this.#agreed(chosen.map((each) => ({ value: each, place })), need);
    switch (value.kind) {
      case 'string':
      case 'fstring':
      case 'number':
      case 'constant':
        return none();
      case 'starred': {
        const inner = value.value;
        if (inner.kind === 'list' || inner.kind === 'tuple') return this.#gather(inner.items, place, need);
        return need === 'some' ? this.#spread(inner, place, need) : unread('a part of what it is on is a list put in as the program runs');
      }
      case 'list':
      case 'tuple':
      case 'set':
        // `Order.id.in_([*ids])`: values, and no conditions.
        return this.#gather(need === 'some' ? value.items.filter((each) => each.kind !== 'starred') : value.items, place, need);
      case 'dict':
        return this.#gather(value.entries.map((each) => each.value), place, need === 'all' ? 'inside' : need);
      case 'binary':
        return this.#gather([value.left, value.right], place, need === 'all' ? 'inside' : need);
      case 'name':
      case 'attribute':
        return this.#pathed(value, place, need);
      case 'subscript': {
        const items = this.values.itemsOf(value, place);
        return items === undefined ? this.#source(value.object, place, need) : this.#agreed(items, need);
      }
      case 'call':
        return this.#calledSource(value, place, need);
      case 'other':
        return /Comprehension/.test(value.what) ? unread('a part of what it is on is a list put in as the program runs') : this.#gather(value.children, place, need === 'all' ? 'inside' : need);
      default:
        return unread('a part of what it is on was not read');
    }
  }

  /**
   * What is in a list of conditions that is made on more than one line,
   * `conditions.append(Order.paid)`, or by a function of the service.
   */
  #listed(list: Expression, place: Place, steps = MAX_LISTS): Listed {
    this.values.asking.spend();
    const chosen = chosenIn(list);
    if (chosen !== undefined) return allOf(chosen.map((each) => this.#listed(each, place, steps)), false);
    switch (list.kind) {
      case 'list':
      case 'tuple':
      case 'set':
        return { items: list.items.map((value) => ({ value, place, isThere: true })), isWhole: true };
      case 'binary':
        return list.operator === '+' ? allOf([list.left, list.right].map((each) => this.#listed(each, place, steps)), true) : UNLISTED;
      case 'other':
        return /Comprehension/.test(list.what) ? { items: list.children.flatMap((each) => (isStatement(each) ? [] : [{ value: each, place, isThere: true }])), isWhole: true } : UNLISTED;
      case 'call': {
        const by = this.values.of(list.callee, place);
        if (by.is !== 'function' || steps === 0 || !this.values.isClear(by.info)) return UNLISTED;
        const inside = this.values.placeOfCall(by.info, { call: list, place }, by.self);
        const given = this.values.returnsOf(by.info);
        return given.length === 0 ? UNLISTED : allOf(given.map((each) => this.#listed(each, inside, steps - 1)), given.length === 1);
      }
      case 'name':
        break;
      default:
        return UNLISTED;
    }
    const ways = steps === 0 ? [] : this.values.waysTo(list, place);
    if (ways.length === 0) return UNLISTED;
    const isAddedTo = ways.includes(undefined) && this.values.stateOf(list, place) !== undefined;
    const known = new Map<Definition, Listed>();
    /** `conditions += […]`: what it was, and that. */
    const begun = (each: Definition): Listed => {
      const had = known.get(each);
      if (had !== undefined) return had;
      this.values.asking.spend();
      // One added in a loop to what it was is that and no more.
      known.set(each, { items: [], isWhole: true });
      const added = each.how === 'added' ? allOf([allOf(each.to.map(begun), each.to.length === 1), this.#listed(each.value, place, steps - 1)], true) : UNLISTED;
      const found = each.how === 'value' ? this.#listed(each.value, place, steps - 1) : added;
      known.set(each, found);
      return found;
    };
    const given = isAddedTo
      ? definitionsAt(place.info?.fn.body ?? [], list.id, list).map(begun)
      : ways.map((each) => (each === undefined || each === 'handed' || each.value === list ? UNLISTED : this.#listed(each.value, each.place, steps - 1)));
    const more: Listed[] = [];
    let isLess = false;
    const isIt = (value: Expression | undefined): boolean => value?.kind === 'name' && value.id === list.id;
    walk(place.info?.fn.body ?? [], (node) => {
      this.values.asking.spend(1 / 8);
      // Under another name, or in the hands of another function, it may be given more.
      if (node.kind === 'assignment' && isIt(node.value)) more.push(UNLISTED);
      if (node.kind !== 'call') return true;
      const { callee, args } = node;
      if (args.some(isIt) && this.values.of(callee, place).is !== 'package') more.push(UNLISTED);
      if (callee.kind !== 'attribute' || !isIt(callee.object)) return true;
      const [first, second] = args;
      const one = callee.name === 'append' || callee.name === 'add' ? first : callee.name === 'insert' ? second : undefined;
      if (one !== undefined) more.push({ items: [{ value: one, place, isThere: false }], isWhole: true });
      isLess ||= callee.name === 'pop' || callee.name === 'remove' || callee.name === 'clear';
      if (callee.name === 'extend' && first !== undefined) more.push(this.#listed(first, place, steps - 1));
      return true;
    });
    // What it began with stays in it, unless something is taken out.
    return allOf([allOf(given, given.length === 1 && !isLess), allOf(more, false)], true);
  }

  /** What is in a list that is put in a condition, `where(*conditions)`. */
  #spread(list: Expression, place: Place, need: Need): Sources {
    const { items, isWhole } = this.#listed(list, place);
    const found = items.map(({ value, place: at, isThere }) => {
      const each = this.#source(value, at, need);
      return isThere ? each : maybe(each);
    });
    return this.#together([...found, ...(isWhole ? [] : [{ ...none(), lost: because(`what else is in ${list.kind === 'name' ? list.id : 'a list of conditions'} was not read`) }])]);
  }

  #pathed(value: Extract<Expression, { kind: 'name' | 'attribute' }>, place: Place, need: Need): Sources {
    const table = this.tables.tableIn(value, place);
    if (table !== undefined) return { ...none(), tables: new Set([table]) };
    const thing = this.values.of(value, place);
    if (thing.is === 'class') {
      const mapped = this.#mappedOf(thing);
      if ('own' in mapped) return { ...none(), tables: new Set(mapped.all) };
      const shared = { ...none(), tables: new Set(mapped.shared) };
      // An enumeration in a condition is no table that was not read.
      return need === 'some' && !this.tables.isMapped(thing.info) ? shared : { ...shared, lost: lostBy(mapped) };
    }
    const hidden = this.tables.hiddenIn(value, place);
    if (hidden !== undefined) return { ...none(), lost: { classes: [hidden] } };
    if (this.tables.isTable(thing)) return { ...none(), lost: because('the name of its Table is not written out') };
    const statement = this.#of(value, place);
    if (statement !== undefined && statement !== AGAIN) return sourcesIn(statement, need);
    if (value.kind === 'attribute') {
      // A column: `Order.id`, `orders.c.id`, `recent.c.total`.
      const on = this.#source(value.object, place, 'all');
      if (on.tables.size > 0 || on.sometimes.size > 0) return on;
      // A column of a class whose table was not read, or of one of several classes.
      if (on.lost !== undefined && (on.lost.why === undefined || this.#isOfClasses(value.object, place))) return on;
    }
    if (thing.is === 'made') return thing.call === (value as Expression) ? none() : this.#source(thing.call, thing.place, need);
    // A class of a package that is not read, or a column of one: it may have a table, and a constant or a function has none.
    if (thing.is === 'package' && need === 'all' && !OF_SQL.test(thing.path) && /\.[A-Z][A-Z0-9_]*[a-z]\w*(?:\.|$)/.test(thing.path)) return { ...none(), lost: because(`${thing.path} is of a package that is not read`) };
    if (thing.is === 'value' || thing.is === 'none' || thing.is === 'package' || thing.is === 'dict') return none();
    if (value.kind === 'name') {
      const given = this.values.givenTo(value, place);
      const known = given.filter((each) => each !== undefined && each !== 'handed');
      // A value a function of SQL is handed need not be a column.
      if (need !== 'all' && known.length < given.length) return none();
      if (known.length === given.length && given.length > 0) return this.#agreed(known, need);
      return need === 'all' ? { ...none(), lost: because(whyOf(thing, `what ${value.id} is was not read`)) } : none();
    }
    return need === 'some' ? none() : { ...none(), lost: because(whyOf(thing, `what ${value.name} is of was not read`)) };
  }

  /** Whether an expression is a class with a table, and only which one is not known. */
  #isOfClasses(value: Expression, place: Place): boolean {
    const thing = this.values.of(value, place);
    const all = thing.is === 'unread' ? (thing.types ?? []) : [thing];
    return all.some((each) => each.is === 'class' && this.tables.isMapped(each.info));
  }

  /** What each of several ways names: a table on all of them, or on some, of which one is read each time. */
  #agreed(given: readonly (Located | undefined)[], need: Need): Sources {
    // The last of them goes on from those above it.
    const ways = [...given].reverse().map((each) => (each === undefined ? { ...none(), ...(need === 'all' ? { lost: because('what it is taken from may hold more than what is written there') } : {}) } :this.#source(each.value, each.place, need)));
    const [first] = ways;
    if (first === undefined || ways.length === 1) return first ?? none();
    const all = this.#together(ways);
    const always = new Set([...all.tables].filter((each) => ways.every(({ tables }) => tables.has(each))));
    return { ...all, tables: always, sometimes: new Set([...all.sometimes, ...all.tables].filter((each) => !always.has(each))) };
  }

  #calledSource(call: CallExpression, place: Place, need: Need): Sources {
    const { callee, args, keywords } = call;
    const statement = this.#of(call, place);
    if (statement !== undefined && statement !== AGAIN) return sourcesIn(statement, need);
    const inner = need === 'all' ? 'inside' : need;
    const handed = [...args, ...keywords.map(({ value }) => value)];
    const by = this.values.of(callee, place);
    if (by.is === 'package') {
      const table = this.tables.tableIn(call, place);
      if (table !== undefined) return { ...none(), tables: new Set([table]) };
      if (JOINS.test(by.path)) return this.#together([this.#gather(args.slice(0, 1), place, 'all'), this.#joined({ ...call, args: args.slice(1) }, place)]);
      if (RENAMES.test(by.path)) return this.#gather(args.slice(0, 1), place, need === 'some' ? 'some' : 'all');
      // `func.count(Order.id)`, `case((Order.paid, 1), else_=0)`; what a function of another package makes of it is not known.
      if (OF_SQL.test(by.path)) return this.#gather(handed, place, inner);
    }
    if (callee.kind === 'attribute' && by.is !== 'function' && by.is !== 'package') {
      if (JOIN_METHODS.has(callee.name)) return this.#together([this.#source(callee.object, place, 'all'), this.#joined(call, place)]);
      // `session.get(Order, id).id`, `query.first().id`: what was loaded is a value, and its table is no part of this.
      if (!this.#isOfSql(callee.object, place)) return need === 'all' ? { ...none(), lost: because('a part of what it is on is given by a call that is not read') } : none();
      // `Order.items.any(…)`, which asks another table.
      const through = callee.name === 'any' || callee.name === 'has' ? this.#relation(callee.object, place) : undefined;
      const asked = through === undefined || through.lost !== undefined ? [] : [through];
      return this.#together([this.#source(callee.object, place, need), ...asked, this.#gather(handed, place, inner)]);
    }
    // `where(is_open(user))`: a condition that a function of the service gives.
    if (need === 'some' && by.is === 'function' && this.#steps < MAX_STEPS && this.values.isClear(by.info)) {
      const inside = this.values.placeOfCall(by.info, { call, place }, by.self);
      this.#steps += 1;
      try {
        return this.#agreed(this.values.returnsOf(by.info).map((each) => ({ value: each, place: inside })), need);
      } finally {
        this.#steps -= 1;
      }
    }
    return need === 'all' ? { ...none(), lost: because('a part of what it is on is given by a function') } : none();
  }

  /** Whether an expression is a part of a statement still, a column or a condition, and nothing a statement that ran gave back. */
  #isOfSql(value: Expression, place: Place): boolean {
    if (value.kind === 'binary') return true;
    if (value.kind === 'call') {
      const statement = this.#of(value, place);
      if (statement !== undefined && statement !== AGAIN) return statement.isQuery !== true;
      const by = this.values.of(value.callee, place);
      if (by.is === 'package') return OF_SQL.test(by.path);
      return value.callee.kind === 'attribute' && this.#isOfSql(value.callee.object, place);
    }
    if (value.kind !== 'name' && value.kind !== 'attribute' && value.kind !== 'subscript') return value.kind === 'other';
    const { tables, sometimes, lost } = this.#source(value, place, 'all');
    return tables.size > 0 || sometimes.size > 0 || (lost !== undefined && lost.classes.length > 0);
  }
}

/** The names a chain of calls may begin with. */
const rootsOf = (value: Expression): readonly Extract<Expression, { kind: 'name' }>[] => {
  let root = value;
  for (;;) {
    if (root.kind === 'await' || root.kind === 'named') root = root.value;
    else if (root.kind === 'call' && root.callee.kind === 'attribute' && GOES_ON.has(root.callee.name)) root = root.callee.object;
    else break;
  }
  if (root.kind === 'name') return [root];
  return (chosenIn(root) ?? []).flatMap(rootsOf);
};

/** The calls of a chain, the last of them first, and what it begins with where that is a call too. */
const callsUnder = (value: Expression): readonly CallExpression[] => {
  const calls: CallExpression[] = [];
  const left: Expression[] = [value];
  for (let each = left.pop(); each !== undefined; each = left.pop()) {
    if (each.kind === 'await' || each.kind === 'named') left.push(each.value);
    else if (each.kind === 'call') {
      calls.push(each);
      if (each.callee.kind === 'attribute' && GOES_ON.has(each.callee.name)) left.push(each.callee.object);
    } else left.push(...(chosenIn(each) ?? []));
  }
  return calls;
};

/** Every call of a statement, each once. */
export const callsIn = (parts: Parts): ReadonlySet<CallExpression> => {
  const calls = new Set<CallExpression>();
  const seen = new Set<Parts>();
  const left: Parts[] = [parts];
  for (let each = left.pop(); each !== undefined; each = left.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    for (const part of each) {
      if (isParts(part)) left.push(part);
      else calls.add(part);
    }
  }
  return calls;
};

const isParts = (part: CallExpression | Parts): part is Parts => Array.isArray(part);

/** What an expression is one of: `A if new else B`, `given or A`. */
const chosenIn = (value: Expression): readonly Expression[] | undefined => {
  if (value.kind === 'binary') return value.operator === 'or' ? [value.left, value.right] : undefined;
  if (value.kind !== 'other' || value.what !== 'ConditionalExpression') return undefined;
  const [yes, , no] = value.children;
  return yes === undefined || no === undefined ? undefined : [yes, no];
};

const because = (why: string): Lost => ({ why, classes: [] });

const lostBy = ({ why, of }: { readonly why: string; readonly of?: ClassInfo }): Lost => (of === undefined ? because(why) : { classes: [of] });

const both = (one: Lost | undefined, other: Lost | undefined): Lost | undefined => {
  if (one === undefined || other === undefined || one === other) return one ?? other;
  const why = one.why ?? other.why;
  return { ...(why === undefined ? {} : { why }), classes: [...new Set([...one.classes, ...other.classes])] };
};

/** Whether each of these is on one of the same tables, and no more is known of any: a class chosen by a condition. */
const isChoice = (ways: readonly Statement[]): boolean => {
  const [first, ...rest] = ways.map(({ tables }) => tables);
  if (first === undefined || [first, ...rest].some((each) => [...each.values()].includes(true))) return false;
  return [...first.keys()].some((name) => rest.every((each) => each.has(name)));
};

const isSameMap = (one: ReadonlyMap<string, boolean> = new Map(), other: ReadonlyMap<string, boolean> = new Map()): boolean => one.size === other.size && [...one].every(([name, is]) => other.get(name) === is);

const isSameBeside = (one: Statement, other: Statement): boolean => one.beside === other.beside || JSON.stringify(one.beside) === JSON.stringify(other.beside);

/** Whether two answers say the same, but for the calls. */
const isSameAs = (one: Answer, other: Answer): boolean => {
  if (one === other) return true;
  if (one === undefined || other === undefined || one === AGAIN || other === AGAIN) return false;
  return (
    one.op === other.op &&
    one.source === other.source &&
    one.entity === other.entity &&
    one.isSplit === other.isSplit &&
    one.lost?.why === other.lost?.why &&
    one.lost?.classes.length === other.lost?.classes.length &&
    isSameMap(one.tables, other.tables) &&
    isSameMap(one.also, other.also) &&
    isSameBeside(one, other) &&
    one.columns.size === other.columns.size &&
    [...one.columns].every((each) => other.columns.has(each))
  );
};

/** What makes a part of a statement. */
const OF_SQL = /^(?:sqlalchemy|sqlmodel|geoalchemy2)\./;

/** What is left of a statement that is one of several. */
const lostOf = ({ sql: _, entity: __, also: ___, beside: ____, ...rest }: Statement): Omit<Statement, 'sql' | 'entity' | 'also' | 'beside'> => rest;

const certain = (tables: readonly string[]): ReadonlyMap<string, boolean> => new Map(tables.map((each) => [each, true]));

/** The tables several ways have, and whether all of them do. */
const onAll = (ways: readonly ReadonlyMap<string, boolean>[]): ReadonlyMap<string, boolean> => new Map([...new Set(ways.flatMap((each) => [...each.keys()]))].map((name) => [name, ways.every((each) => each.get(name) === true)]));

/** What is in a list: `isThere` for what is in it each time, `isWhole` where nothing else can be. */
interface Listed {
  readonly items: readonly (Located & { readonly isThere: boolean })[];
  readonly isWhole: boolean;
}

const UNLISTED: Listed = { items: [], isWhole: false };

/** Several lists as one: put together, or where it is not `isEach`, one of them each time. */
const allOf = (all: readonly Listed[], isEach: boolean): Listed => ({ items: all.flatMap(({ items }) => (isEach ? items : items.map((each) => ({ ...each, isThere: false })))), isWhole: all.every(({ isWhole }) => isWhole) });

/** The same where it need not be there. */
const maybe = ({ tables, sometimes, ...rest }: Sources): Sources => ({ ...rest, tables: new Set(), sometimes: new Set([...sometimes, ...tables]) });

const none = (): Sources => ({ tables: new Set(), sometimes: new Set(), calls: [] });

const tablesOf = ({ tables, sometimes }: Sources): Map<string, boolean> => new Map([...[...tables].map((each) => [each, true] as const), ...[...sometimes].filter((each) => !tables.has(each)).map((each) => [each, false] as const)]);

/** A statement as a part of another. One that changes a table is not read from, and a text in a condition names no table of it. */
const sourcesIn = ({ op, tables, calls, lost, sql }: Statement, need: Need): Sources => {
  if (op !== 'read' && op !== null) return { ...none(), lost: because('it reads what another statement changed') };
  if (sql?.is === 'unread' && need !== 'all') return { ...none(), calls };
  return {
    tables: new Set([...tables].flatMap(([name, isAlways]) => (isAlways ? [name] : []))),
    sometimes: new Set([...tables].flatMap(([name, isAlways]) => (isAlways ? [] : [name]))),
    calls,
    ...(lost === undefined ? {} : { lost }),
  };
};

const whyOf = (thing: Thing, otherwise: string): string => (thing.is === 'unread' && thing.why !== undefined ? thing.why : otherwise);
