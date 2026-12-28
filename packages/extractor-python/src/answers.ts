/**
 * What a function reads the answer to a request as (P439): the model made of
 * `response.json()`.
 *
 * A server answers an error with a model of its own, and a program may tell
 * the two apart in more ways than anybody can list. So nothing is worked out
 * here: an answer has a type only where every use the function makes of it is
 * one of a few known ones, one model is made of it, and that where every
 * answer comes by, or in the branch of a plain test for one that went well.
 * Whatever else is done with it leaves it without.
 */
import { isUnknown, literalOf, type Annotations } from './annotations.js';
import { definitionsAt, definitionsIn } from './definitions.js';
import type { FunctionInfo, Reads } from './meaning.js';
import { expressionsIn, type Place, type Values } from './settings.js';
import type { Shapes } from './shapes.js';
import { lastOf } from './survey.js';
import { childrenOf, isStatement, walk, type CallExpression, type Expression, type Statement } from './syntax/index.js';

type Name = Extract<Expression, { kind: 'name' }>;
type If = Extract<Statement, { kind: 'if' }>;

/** Where a statement stands: its place in a body, what holds that body, and the test the body is under. */
interface Seat {
  readonly body: readonly Statement[];
  readonly at: number;
  readonly up?: Seat;
  readonly by?: Statement['kind'];
  readonly test?: Expression;
}

/** A model made of the answer to a request. */
interface Reading {
  readonly type: string;
  readonly seat: Seat;
  /** It is made whenever its statement runs, and given back or kept. */
  readonly isPlain: boolean;
}

/** All a function does with the answers to its requests, by the request. */
interface Uses {
  readonly made: Map<Expression, Reading[]>;
  /** Where each request is made that gives its answer to names alone, or to a model. */
  readonly seats: Map<Expression, Seat>;
  /** What is no known use, or is one only for a model in the branch of the test it is in. */
  readonly others: Map<Expression, (Expression | undefined)[]>;
}

/** What a test says of an answer where it holds, and where it does not. */
interface Verdict {
  readonly yes: 'well' | 'bad' | 'any';
  readonly no: 'well' | 'bad' | 'any';
  readonly on: Name;
}

/** A function with more names than this in it has none of its answers read. */
const MAX_NAMES = 20_000;

export class Answers {
  readonly #known = new WeakMap<FunctionInfo, Uses | undefined>();
  readonly #carried = new Map<Name, ReadonlySet<Expression>>();

  constructor(
    private readonly values: Values,
    private readonly annotations: Annotations,
    private readonly shapes: Shapes,
  ) {}

  /** What the function that makes a request reads its answer as; `null` where that is not certain. */
  of(request: CallExpression, info: FunctionInfo): string | null {
    if (!this.#known.has(info)) this.#known.set(info, this.#usesIn(info));
    const uses = this.#known.get(info);
    const [reading, more] = uses?.made.get(request) ?? [];
    const seat = uses?.seats.get(request);
    if (uses === undefined || seat === undefined || reading === undefined || more !== undefined || !reading.isPlain || isRaise(reading.seat.body.at(-1))) return null;
    const { test } = reading.seat;
    const said = test === undefined ? undefined : this.#toldBy(test, info);
    const asked = this.#carriedBy(said?.on, info);
    const isWell = said?.yes === 'well' && asked.size === 1 && asked.has(request);
    if ((uses.others.get(request) ?? []).some((each) => each === undefined || !isWell || each !== test)) return null;
    return isWell || this.#isOnTheWay(seat, reading.seat, info) ? reading.type : null;
  }

  // What is done with an answer.

  #usesIn(info: FunctionInfo): Uses | undefined {
    const place = this.values.placeOf(info);
    let isAny = false;
    let names = 0;
    expressionsIn(info.fn.body, place, (each) => {
      if (each.kind === 'name') names += 1;
      isAny ||= madeOf(each) !== undefined;
    });
    if (!isAny || names > MAX_NAMES) return undefined;
    const uses: Uses = { made: new Map(), seats: new Map(), others: new Map() };
    const known = new Set<Expression>();
    const used = (name: Name, test?: Expression, isInside = false): void => {
      if (!known.has(name)) for (const each of this.#carriedBy(name, info, isInside)) uses.others.set(each, [...(uses.others.get(each) ?? []), test]);
    };
    /** `r`, `r.json()` or the request itself where it is made a model, given a name, entered or checked. */
    const allow = (value: Expression): void => void known.add(sourceOf(value).value);
    /** What runs at any time, or never. */
    const later = (node: Expression | Statement): void => walk([node], (each) => void (each.kind === 'name' && used(each, undefined, true)));

    const go = (expression: Expression, seat: Seat, isPlain: boolean, test?: Expression): void => {
      if (expression.kind === 'other' && expression.what === 'LambdaExpression') {
        later(expression);
        return;
      }
      const made = madeOf(expression);
      if (made !== undefined) {
        const source = sourceOf(made.from);
        const [only, more] = source.value.kind === 'name' ? this.#carriedBy(source.value, info) : [source.value];
        const type = only?.kind === 'call' && more === undefined && this.#howOf(source, info) === made.how ? this.#ref(made.type, info.reads, made.isMany) : undefined;
        if (only !== undefined && type !== undefined) {
          uses.made.set(only, [...(uses.made.get(only) ?? []), { type, seat, isPlain }]);
          allow(made.from);
        }
      }
      if (expression.kind === 'call' && known.has(expression)) uses.seats.set(expression, seat);
      if (expression.kind === 'name') used(expression, test);
      const isSure = isPlain && !(expression.kind === 'other' || (expression.kind === 'binary' && (expression.operator === 'and' || expression.operator === 'or')));
      for (const child of childrenOf(expression)) if (!isStatement(child)) go(child, seat, isSure, test);
    };

    const run = (body: readonly Statement[], up?: Pick<Seat, 'up' | 'by' | 'test'>): void => {
      for (const [at, each] of body.entries()) step(each, { ...up, body, at });
    };
    const step = (each: Statement, seat: Seat): void => {
      const inside = { up: seat, by: each.kind };
      if (each.kind === 'function' || each.kind === 'class') {
        later(each);
        return;
      }
      if (each.kind === 'with') for (const { value, target } of each.items) if (target === undefined || target.kind === 'name') allow(value);
      if (each.kind === 'assignment' && each.value !== undefined && each.targets.every(({ kind }) => kind === 'name')) allow(each.value);
      if (each.kind === 'expression' && each.value.kind === 'call' && each.value.callee.kind === 'attribute' && each.value.callee.name === 'raise_for_status') allow(each.value.callee.object);
      if (each.kind === 'if') {
        if (this.#isFailing(each, info)) walk([each], (node) => void (node.kind === 'name' && known.add(node)));
        for (const { test, body } of each.branches) {
          go(test, seat, false, test);
          run(body, { ...inside, test });
        }
        run(each.orElse, inside);
        return;
      }
      // `r = …` gives a name another value, and asks nothing of the one it had.
      const given: readonly (Expression | undefined)[] = each.kind === 'assignment' ? each.targets : each.kind === 'with' ? each.items.map(({ target }) => target) : each.kind === 'for' ? [each.target] : [];
      for (const child of childrenOf(each)) {
        if (isStatement(child) || (child.kind === 'name' && given.includes(child))) continue;
        go(child, seat, each.kind === 'return' || each.kind === 'assignment');
      }
      for (const body of bodiesOf(each)) run(body, inside);
    };
    run(info.fn.body);
    return uses;
  }

  /** The requests a name holds the answer to, or the JSON or the text of; every one it is ever given, for what is read at a time no line says. */
  #carriedBy(name: Name | undefined, info: FunctionInfo, isInside = false): ReadonlySet<Expression> {
    if (name === undefined) return new Set();
    const known = this.#carried.get(name);
    if (known !== undefined) return known;
    const found = new Set<Expression>();
    this.#carried.set(name, found);
    const { body } = info.fn;
    for (const each of isInside || this.values.isRebound(name.id, info) ? definitionsIn(body, name.id) : definitionsAt(body, name.id, name)) {
      if (each.how !== 'value') continue;
      const { value } = sourceOf(each.value);
      if (value.kind === 'call') found.add(value);
      if (value.kind === 'name') for (const one of this.#carriedBy(value, info, isInside)) found.add(one);
    }
    return found;
  }

  /** Whether what a model is made of is the JSON of an answer, or its text. */
  #howOf({ value, how }: Source, info: FunctionInfo): 'json' | 'text' | undefined {
    if (how !== undefined || value.kind !== 'name') return how;
    const [only, more] = definitionsAt(info.fn.body, value.id, value);
    return only?.how === 'value' && more === undefined && only.value !== value ? this.#howOf(sourceOf(only.value), info) : undefined;
  }

  // The way there.

  /** Whether every answer that comes back is read there: nothing in between asks anything, but for what raises where it went wrong. */
  #isOnTheWay(from: Seat, to: Seat, info: FunctionInfo): boolean {
    const above = new Map<readonly Statement[], Seat>();
    for (let each: Seat | undefined = to; each !== undefined; each = each.up) above.set(each.body, each);
    const areCalm = (all: readonly Statement[]): boolean => all.every((each) => this.#isCalm(each, info));
    let start = from;
    while (!above.has(start.body)) {
      if (!this.#isOpen(start, info) || start.up === undefined || !areCalm(start.body.slice(start.at + 1))) return false;
      start = start.up;
    }
    let end = to;
    while (end.body !== start.body) {
      if (!this.#isOpen(end, info) || end.up === undefined || !areCalm(end.body.slice(0, end.at))) return false;
      end = end.up;
    }
    if (start.at > end.at || !areCalm(start.body.slice(start.at + 1, end.at))) return false;
    for (let each: Seat | undefined = end; each !== undefined; each = each.up) if (each.by === 'try' || each.by === 'for' || each.by === 'while' || (each.by === 'with' && !this.#isOpen(each, info))) return false;
    return true;
  }

  /** Whether the body a seat is in is that of a `with` that lets every exception through. */
  #isOpen({ up }: Seat, info: FunctionInfo): boolean {
    const by = up?.body[up.at];
    return by?.kind === 'with' && this.#isEntering(by, info);
  }

  /** `with httpx.Client() as c:`, `with c:`, `with c.stream(…) as r:`; `suppress(…)` and whatever else is not known may swallow an exception. */
  #isEntering({ items }: Extract<Statement, { kind: 'with' }>, info: FunctionInfo): boolean {
    const place = this.values.placeOf(info);
    const isClient = (each: Expression): boolean => this.values.clientOf(this.values.of(each, place)) !== undefined;
    return items.every(({ value }) => {
      const own = value.kind === 'await' ? value.value : value;
      if (isClient(own)) return true;
      if (own.kind === 'name') return this.#carriedBy(own, info).size > 0;
      if (own.kind !== 'call') return false;
      if (own.callee.kind === 'attribute' && isClient(own.callee.object)) return true;
      const by = this.values.of(own.callee, place);
      return by.is === 'package' && SENDING.test(by.path);
    });
  }

  #isCalm(each: Statement, info: FunctionInfo): boolean {
    if (each.kind === 'with') return this.#isEntering(each, info) && each.body.every((inner) => this.#isCalm(inner, info));
    if (each.kind === 'if') return this.#isFailing(each, info);
    return CALM.has(each.kind) || (each.kind === 'other' && each.what === 'PassStatement');
  }

  /** `if r.status_code != 200: raise …`. */
  #isFailing({ branches, orElse }: If, info: FunctionInfo): boolean {
    const [only, more] = branches;
    if (only === undefined || more !== undefined || orElse.length > 0 || !isRaise(only.body.at(-1)) || !only.body.slice(0, -1).every(({ kind }) => CALM.has(kind))) return false;
    const said = this.#toldBy(only.test, info);
    return said?.yes === 'bad' && this.#carriedBy(said.on, info).size > 0;
  }

  // The tests that are known.

  #toldBy(test: Expression, info: FunctionInfo): Verdict | undefined {
    if (test.kind === 'other' && test.what === 'NotExpression' && test.children[0] !== undefined) {
      const said = this.#toldBy(test.children[0], info);
      return said === undefined ? undefined : { ...said, yes: said.no, no: said.yes };
    }
    const { asked, operator, other } = test.kind === 'binary' ? { asked: test.left, operator: test.operator, other: test.right } : { asked: test, operator: '', other: undefined };
    if (asked.kind !== 'attribute' || asked.object.kind !== 'name') return undefined;
    const on = asked.object;
    if (other === undefined) {
      if (asked.name === 'ok' || asked.name === 'is_success') return { yes: 'well', no: 'bad', on };
      return /^is_(?:client_|server_)?error$/.test(asked.name) ? { yes: 'bad', no: 'any', on } : undefined;
    }
    if (asked.name !== 'status_code' && asked.name !== 'status') return undefined;
    const codes = (other.kind === 'tuple' || other.kind === 'list' || other.kind === 'set' ? other.items : [other]).map((each) => this.#codeOf(each, info));
    const isWell = codes.every((each) => each === 200 || each === 201);
    const isBad = codes.every((each) => each !== undefined && each >= 400);
    switch (operator) {
      case '==':
      case 'in':
        return isWell ? { yes: 'well', no: 'bad', on } : isBad ? { yes: 'bad', no: 'any', on } : undefined;
      case '!=':
      case 'not in':
        return isWell ? { yes: 'bad', no: 'well', on } : undefined;
      case '>=':
      case '>':
        return isBad || (operator === '>' && codes[0] === 399) ? { yes: 'bad', no: 'any', on } : undefined;
      default:
        return undefined;
    }
  }

  /** `404`, `status.HTTP_404_NOT_FOUND`, `HTTPStatus.NOT_FOUND`, `httpx.codes.NOT_FOUND`. */
  #codeOf(expression: Expression, info: FunctionInfo): number | undefined {
    const read = literalOf(expression);
    if (typeof read === 'number') return read;
    if (expression.kind !== 'attribute') return undefined;
    const said = /^HTTP_(\d{3})_/.exec(expression.name)?.[1];
    if (said !== undefined) return Number(said);
    const thing = this.values.of(expression, this.values.placeOf(info));
    const name = thing.is === 'package' ? NAMED.exec(thing.path)?.[1]?.toUpperCase() : undefined;
    return name === 'OK' ? 200 : name === 'CREATED' ? 201 : name !== undefined && WRONG.has(name) ? 400 : undefined;
  }

  #ref(type: Expression, reads: Reads, isMany: boolean): string | undefined {
    const kind = this.annotations.read(type, reads);
    if (isUnknown(kind) || (kind.is === 'class' && this.shapes.models.of(kind).isModel !== true)) return undefined;
    return this.shapes.refOf(this.shapes.models.sideOf(isMany ? { is: 'array', of: kind } : kind, 'received'), 'received');
  }
}

/** Statements that ask nothing, and leave the function by no way of their own. */
const CALM: ReadonlySet<Statement['kind']> = new Set(['assignment', 'augmented', 'expression', 'import', 'from-import', 'function', 'class']);

/** The functions of a package that send a request themselves. */
const SENDING = /^(?:httpx2?|requests|aiohttp)\.(?:get|post|put|patch|delete|head|options|request|stream)$/;

/** The names Python, `httpx` and `requests` have for a status (https://docs.python.org/3/library/http.html), and those of them that say it went wrong. */
const NAMED = /^(?:http\.HTTPStatus|httpx2?\.codes|requests\.codes)\.(\w+?)(?:\.value)?$/;
const WRONG: ReadonlySet<string> = new Set(
  'BAD_REQUEST UNAUTHORIZED PAYMENT_REQUIRED FORBIDDEN NOT_FOUND METHOD_NOT_ALLOWED NOT_ACCEPTABLE REQUEST_TIMEOUT CONFLICT GONE PRECONDITION_FAILED UNPROCESSABLE_ENTITY UNPROCESSABLE_CONTENT LOCKED TOO_MANY_REQUESTS INTERNAL_SERVER_ERROR NOT_IMPLEMENTED BAD_GATEWAY SERVICE_UNAVAILABLE GATEWAY_TIMEOUT'.split(' '),
);

const isRaise = (each: Statement | undefined): boolean => each?.kind === 'other' && each.what === 'RaiseStatement';

/** The bodies in a statement, each apart. */
const bodiesOf = (each: Statement): readonly (readonly Statement[])[] => {
  if (each.kind === 'try') return [each.body, ...each.handlers.map(({ body }) => body), each.orElse, each.finalBody];
  if (each.kind === 'match') return each.cases.map(({ body }) => body);
  if (each.kind === 'for' || each.kind === 'while') return [each.body, each.orElse];
  return each.kind === 'with' ? [each.body] : [];
};

interface Source {
  readonly value: Expression;
  readonly how: 'json' | 'text' | undefined;
}

/** What an expression takes the JSON or the text of; itself where it does neither. */
const sourceOf = (value: Expression): Source => {
  if (value.kind === 'await') return sourceOf(value.value);
  if (value.kind === 'call' && value.args.length === 0 && value.callee.kind === 'attribute' && value.callee.name === 'json') return { value: sourceOf(value.callee.object).value, how: 'json' };
  if (value.kind === 'attribute' && (value.name === 'text' || value.name === 'content')) return { value: sourceOf(value.object).value, how: 'text' };
  return { value, how: undefined };
};

interface Making {
  readonly type: Expression;
  readonly from: Expression;
  readonly how: 'json' | 'text';
  readonly isMany: boolean;
}

/** `Model(**r.json())`, `Model.model_validate(r.json())`, `TypeAdapter(list[Model]).validate_python(r.json())`, and a list of the first two. */
const madeOf = (expression: Expression): Making | undefined => {
  if (expression.kind === 'other' && /Comprehension/.test(expression.what)) {
    const [element, item, items, more] = expression.children;
    if (element === undefined || item?.kind !== 'name' || items === undefined || more !== undefined) return undefined;
    const each = madeOf(element);
    return each !== undefined && !each.isMany && each.from.kind === 'name' && each.from.id === item.id ? { ...each, from: items, how: 'json', isMany: true } : undefined;
  }
  if (expression.kind !== 'call') return undefined;
  const { callee, args, keywords } = expression;
  const [first] = args;
  if (callee.kind === 'attribute' && first !== undefined) {
    const isAdapter = callee.object.kind === 'call' && lastOf(callee.object.callee) === 'TypeAdapter';
    const type = isAdapter && callee.object.kind === 'call' ? callee.object.args[0] : callee.object;
    const how = (isAdapter ? ADAPTING : CHECKING).get(callee.name);
    return type === undefined || how === undefined ? undefined : { type, from: first, how, isMany: false };
  }
  const [only] = keywords;
  return args.length === 0 && keywords.length === 1 && only !== undefined && only.name === undefined ? { type: callee, from: only.value, how: 'json', isMany: false } : undefined;
};

const CHECKING: ReadonlyMap<string, 'json' | 'text'> = new Map([
  ['model_validate', 'json'],
  ['parse_obj', 'json'],
  ['model_validate_json', 'text'],
  ['parse_raw', 'text'],
]);
const ADAPTING: ReadonlyMap<string, 'json' | 'text'> = new Map([
  ['validate_python', 'json'],
  ['validate_json', 'text'],
]);
