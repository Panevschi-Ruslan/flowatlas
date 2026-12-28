/**
 * What an annotation says a value is (P438), without a side: whether it is
 * received or sent is asked later, since the two are not written the same.
 *
 * Every name is looked up in closed lists. What is on none of them is
 * `unknown`, which claims nothing, so a type this does not know can never be
 * found to disagree with anything.
 */
import { amongOf, type ClassInfo, type Reads } from './meaning.js';
import type { Modules } from './modules.js';
import { parseModule, type CallExpression, type Expression } from './syntax/index.js';

/** A value whose two forms are not the same, or that is taken in more forms than one. */
export type ScalarName = 'string' | 'number' | 'boolean' | 'moment' | 'time' | 'duration' | 'decimal' | 'plain';

/** An expression, and what it is read by. */
export interface Placed {
  readonly value: Expression;
  readonly reads: Reads;
}

export type Kind =
  | { readonly is: 'scalar'; readonly name: ScalarName; readonly strict?: true; /** The class of Python's own it is, by which an encoder of the service names it. */ readonly of: string }
  | { readonly is: 'null' }
  | { readonly is: 'literal'; readonly values: readonly (string | number | boolean)[] }
  | { readonly is: 'array'; readonly of: Kind; /** It is a set, whose items have no numbers. */ readonly isSet?: true }
  | { readonly is: 'record'; readonly of: Kind }
  | { readonly is: 'union'; readonly members: readonly Kind[] }
  | { readonly is: 'class'; readonly info: ClassInfo; readonly args: readonly Kind[] }
  | { readonly is: 'variable'; readonly key: string }
  /** `Annotated[T, …]` with something in it that is looked at where the field is read. */
  | { readonly is: 'annotated'; readonly of: Kind; readonly with: readonly Placed[] }
  /** `ClassVar[T]`, `Final[T]`, `Required[T]`, `InitVar[T]`. */
  | { readonly is: 'marked'; readonly mark: Mark; readonly of: Kind }
  | { readonly is: 'upload' }
  | { readonly is: 'framework' }
  /** `why` where something was there and was not read, and `missing` where a class was not found. */
  | { readonly is: 'unknown'; readonly why?: string; readonly missing?: { readonly text: string; readonly file: string; readonly line: number } };

export type Mark = 'ClassVar' | 'Final' | 'Required' | 'NotRequired' | 'InitVar';

export const ANY: Kind = { is: 'unknown' };
const NULL: Kind = { is: 'null' };

/** Type variables by the names a class or a function declares for itself: `class Page[T]`. */
export type Variables = ReadonlyMap<string, Kind>;

const NONE: Variables = new Map();

/** An alias of an alias, or a text in a text, past this is not followed. */
const MAX_DEPTH = 24;

const scalars = (name: ScalarName, names: string, strict = false): [string, Kind][] =>
  names.split(' ').map((each) => [each, { is: 'scalar', name, of: each.slice(each.indexOf(':') + 1), ...(strict ? { strict: true as const } : {}) }]);

/** What a name of a package stands for on its own, by the package and the name. */
const PLAIN: ReadonlyMap<string, Kind> = new Map([
  ...scalars('string', 'builtins:str typing:Text typing:LiteralString pydantic:constr'),
  ...scalars('string', 'pydantic:StrictStr', true),
  ...scalars('number', 'builtins:int builtins:float pydantic:conint pydantic:confloat pydantic:PositiveInt pydantic:NegativeInt pydantic:NonNegativeInt pydantic:NonPositiveInt pydantic:PositiveFloat pydantic:NegativeFloat pydantic:NonNegativeFloat pydantic:NonPositiveFloat pydantic:FiniteFloat'),
  ...scalars('number', 'pydantic:StrictInt pydantic:StrictFloat', true),
  ...scalars('boolean', 'builtins:bool'),
  ...scalars('boolean', 'pydantic:StrictBool', true),
  ...scalars('moment', 'datetime:datetime datetime:date pydantic:PastDate pydantic:FutureDate pydantic:PastDatetime pydantic:FutureDatetime pydantic:AwareDatetime pydantic:NaiveDatetime'),
  ...scalars('time', 'datetime:time'),
  ...scalars('duration', 'datetime:timedelta'),
  ...scalars('decimal', 'decimal:Decimal pydantic:condecimal'),
  // Text both ways, and taken from nothing else.
  ...scalars(
    'plain',
    'builtins:bytes uuid:UUID pathlib:Path pathlib:PurePath pathlib:PurePosixPath ipaddress:IPv4Address ipaddress:IPv6Address ipaddress:IPv4Network ipaddress:IPv6Network ipaddress:IPv4Interface ipaddress:IPv6Interface ' +
      'pydantic:conbytes pydantic:EmailStr pydantic:NameEmail pydantic:AnyUrl pydantic:AnyHttpUrl pydantic:HttpUrl pydantic:FileUrl pydantic:FtpUrl pydantic:WebsocketUrl pydantic:AnyWebsocketUrl ' +
      'pydantic:PostgresDsn pydantic:MySQLDsn pydantic:MariaDBDsn pydantic:RedisDsn pydantic:MongoDsn pydantic:KafkaDsn pydantic:AmqpDsn pydantic:NatsDsn pydantic:CockroachDsn pydantic:ClickHouseDsn pydantic:SnowflakeDsn ' +
      'pydantic:UUID1 pydantic:UUID3 pydantic:UUID4 pydantic:UUID5 pydantic:UUID6 pydantic:UUID7 pydantic:UUID8 pydantic:SecretStr pydantic:SecretBytes pydantic:StrictBytes pydantic:FilePath pydantic:DirectoryPath pydantic:NewPath ' +
      'pydantic:IPvAnyAddress pydantic:IPvAnyInterface pydantic:IPvAnyNetwork pydantic:Base64Bytes pydantic:Base64Str pydantic:Base64UrlBytes pydantic:Base64UrlStr pydantic:PaymentCardNumber',
  ),
  ['fastapi:UploadFile', { is: 'upload' }],
  ...'Request HTTPConnection WebSocket BackgroundTasks SecurityScopes Response JSONResponse ORJSONResponse UJSONResponse HTMLResponse PlainTextResponse RedirectResponse StreamingResponse FileResponse'
    .split(' ')
    .map((each): [string, Kind] => [`fastapi:${each}`, { is: 'framework' }]),
]);

const ARRAYS: ReadonlySet<string> = new Set(
  'builtins:list builtins:set builtins:frozenset typing:List typing:Set typing:FrozenSet typing:AbstractSet typing:MutableSet typing:Sequence typing:MutableSequence typing:Collection typing:Iterable typing:Deque typing:deque pydantic:conlist pydantic:conset pydantic:confrozenset'.split(' '),
);
const RECORDS: ReadonlySet<string> = new Set('builtins:dict typing:Dict typing:Mapping typing:MutableMapping typing:DefaultDict typing:defaultdict typing:OrderedDict'.split(' '));
const MARKS: ReadonlyMap<string, Mark> = new Map([
  ['typing:ClassVar', 'ClassVar'],
  ['typing:Final', 'Final'],
  ['typing:Required', 'Required'],
  ['typing:NotRequired', 'NotRequired'],
  ['dataclasses:InitVar', 'InitVar'],
]);

/** Whose `to_camel` it is matters, since the two versions do not agree on it. */
const KEPT_WHOLE: ReadonlySet<string> = new Set(['pydantic.alias_generators', 'pydantic.utils']);
const SAME: ReadonlyMap<string, string> = new Map([
  ['typing_extensions', 'typing'],
  ['collections', 'typing'],
  ['starlette', 'fastapi'],
]);

/** `pydantic:Field` for a name of a package, wherever in the package it is imported from; `first` where that is `pydantic.v1`. */
export interface PackageName {
  readonly name: string;
  readonly first: boolean;
}

export const packageNameOf = (path: string): PackageName => {
  const first = path.startsWith('pydantic.v1.');
  const whole = first ? `pydantic.${path.slice('pydantic.v1.'.length)}` : path;
  const last = whole.lastIndexOf('.');
  if (last === -1) return { name: `module:${whole}`, first };
  const [from, name] = [whole.slice(0, last), whole.slice(last + 1)];
  if (KEPT_WHOLE.has(from)) return { name: whole, first };
  const [top = ''] = whole.split('.');
  return { name: `${SAME.get(top) ?? top}:${name}`, first };
};

export class Annotations {
  readonly #texts = new Map<string, Expression | undefined>();

  constructor(readonly modules: Modules) {}

  /** The package and the name an expression is of, where it is one of another package or of Python's own. */
  named(value: Expression, reads: Reads): PackageName | undefined {
    if (value.kind === 'name' && reads.isFree(value.id)) return { name: `builtins:${value.id}`, first: false };
    if (value.kind !== 'name' && value.kind !== 'attribute') return undefined;
    // `try: from typing import Literal` and `except ImportError: from typing_extensions import Literal` are one name.
    const all = amongOf(reads.of(value)).map((each) => this.modules.follow(each));
    const names = all.map((each) => (each.kind === 'import' && this.modules.isOutside(each) ? packageNameOf(each.path) : undefined));
    const [only] = names;
    return only !== undefined && names.every((each) => each?.name === only.name) ? only : this.#aliased(value, reads);
  }

  /** `Model = pydantic.BaseModel`, where the module that has it says so. */
  #aliased(value: Expression, reads: Reads): PackageName | undefined {
    const given = this.valueOf(value, reads);
    return given === undefined || (given.value.kind !== 'name' && given.value.kind !== 'attribute') || given.value === value ? undefined : this.named(given.value, given.reads);
  }

  /** The class of this service an expression names. */
  classOf(value: Expression, reads: Reads): ClassInfo | undefined {
    if (value.kind !== 'name' && value.kind !== 'attribute') return undefined;
    const found = this.modules.follow(reads.of(value));
    return found.kind === 'class' ? found.info : undefined;
  }

  /** What a name of a module is given once, wherever that module is. */
  valueOf(value: Expression, reads: Reads): (Placed & { readonly name: string }) | undefined {
    const path = pathOf(value);
    const [front = ''] = path?.split('.') ?? [];
    if (path === undefined || reads.isLocal(front)) return undefined;
    const found = this.modules.valueOf(reads.file, path);
    const there = found === undefined ? undefined : this.modules.readsOf(found.file);
    return found === undefined || there === undefined ? undefined : { value: found.value, reads: there, name: found.name };
  }

  read(value: Expression, reads: Reads, variables: Variables = NONE, depth = MAX_DEPTH): Kind {
    if (depth === 0) return { is: 'unknown', why: 'it is built of more names than this follows' };
    const next = (each: Expression): Kind => this.read(each, reads, variables, depth - 1);
    switch (value.kind) {
      case 'constant':
        return value.text === 'None' ? NULL : ANY;
      case 'string': {
        const inside = value.bytes ? undefined : this.#text(value.value, value.line);
        return inside === undefined ? { is: 'unknown', why: 'the text it is written as was not read' } : next(inside);
      }
      case 'binary':
        return value.operator === '|' ? unionOf([next(value.left), next(value.right)]) : { is: 'unknown', why: 'it is worked out' };
      case 'subscript':
        return this.#subscript(value.object, value.indexes, reads, variables, depth);
      case 'call':
        return this.#call(value, reads, variables, depth);
      case 'name':
      case 'attribute':
        return this.#name(value, reads, variables, depth);
      default:
        return { is: 'unknown', why: 'it is worked out' };
    }
  }

  /** What a text says, on the line it is written on: a row names that line, and two notes are told apart by theirs. */
  #text(text: string, line: number): Expression | undefined {
    const key = `${line} ${text}`;
    if (this.#texts.has(key)) return this.#texts.get(key);
    const found = expressionOf(text, line);
    this.#texts.set(key, found);
    return found;
  }

  #name(value: Expression, reads: Reads, variables: Variables, depth: number): Kind {
    const own = value.kind === 'name' && !reads.isLocal(value.id) ? variables.get(value.id) : undefined;
    if (own !== undefined) return own;
    const info = this.classOf(value, reads);
    if (info !== undefined) return { is: 'class', info, args: [] };
    if (this.#isShadowed(value, reads)) return this.#known(`builtins:${value.id}`, []);
    const known = this.named(value, reads);
    if (known !== undefined) return this.#known(known.name, []);
    const given = this.valueOf(value, reads);
    if (given !== undefined) {
      if (given.value.kind === 'call' && this.named(given.value.callee, given.reads)?.name === 'typing:TypeVar') return { is: 'variable', key: `${given.reads.file}:${given.name}` };
      return this.read(given.value, given.reads, NONE, depth - 1);
    }
    return this.#lost(value, reads);
  }

  /** A name that is no class and no type here: not found, where nothing says what it is, and unread where something does. */
  #isShadowed(value: Expression, reads: Reads): value is Extract<Expression, { kind: 'name' }> {
    return value.kind === 'name' && (ARRAYS.has(`builtins:${value.id}`) || RECORDS.has(`builtins:${value.id}`) || PLAIN.has(`builtins:${value.id}`)) && !reads.isFree(value.id) && this.modules.follow(reads.of(value)).kind === 'function';
  }

  #lost(value: Expression, reads: Reads): Kind {
    const text = pathOf(value) ?? '…';
    const found = this.modules.follow(reads.of(value));
    const why = `${text} was not read as a type`;
    return found.kind === 'import' ? { is: 'unknown', why, missing: { text, file: reads.file, line: value.line } } : { is: 'unknown', why };
  }

  #known(name: string, args: readonly Kind[]): Kind {
    const plain = PLAIN.get(name);
    if (plain !== undefined) return plain;
    if (ARRAYS.has(name)) return { is: 'array', of: args[0] ?? ANY, ...(/set$/i.test(name) ? { isSet: true as const } : {}) };
    if (RECORDS.has(name)) return { is: 'record', of: args[1] ?? ANY };
    const mark = MARKS.get(name);
    if (mark !== undefined) return { is: 'marked', mark, of: args[0] ?? ANY };
    if (name === 'builtins:tuple' || name === 'typing:Tuple') return { is: 'unknown', why: 'a tuple of a fixed length is not compared' };
    if (name === 'typing:Any' || name === 'builtins:object') return ANY;
    // Of another package, or of Python's own and not data: it says nothing here, and nobody has to do anything about it.
    const [from = '', own = name] = name.split(':');
    return { is: 'unknown', why: from === 'builtins' ? `${own} is no type of JSON` : `${own} is of another package` };
  }

  #subscript(object: Expression, indexes: readonly Expression[], reads: Reads, variables: Variables, depth: number): Kind {
    const next = (each: Expression): Kind => this.read(each, reads, variables, depth - 1);
    const items = indexes.length === 1 && indexes[0]?.kind === 'tuple' ? indexes[0].items : indexes;
    const [first, second] = items;
    if (first === undefined) return ANY;
    const info = this.classOf(object, reads);
    if (info !== undefined) return { is: 'class', info, args: items.map(next) };
    const known = this.#isShadowed(object, reads) ? { name: `builtins:${object.id}` } : this.named(object, reads);
    if (known === undefined) {
      const alias = this.valueOf(object, reads);
      return alias === undefined ? this.#lost(object, reads) : { is: 'unknown', why: `${pathOf(object) ?? 'it'} is an alias with a type of its own put in` };
    }
    switch (known.name) {
      case 'typing:Optional':
        return unionOf([next(first), NULL]);
      case 'typing:Union':
        return unionOf(items.map(next));
      case 'typing:Annotated':
        return { is: 'annotated', of: next(first), with: items.slice(1).map((each) => ({ value: each, reads })) };
      case 'typing:Literal':
        return this.#literal(items, reads);
      case 'typing:ReadOnly':
        return next(first);
      case 'builtins:tuple':
      case 'typing:Tuple':
        // One of a fixed length holds a type in each place, which the other side writes in ways of its own.
        return items.length === 2 && second?.kind === 'constant' && second.text === '...' ? { is: 'array', of: next(first) } : this.#known(known.name, []);
      default:
        return this.#known(known.name, ARRAYS.has(known.name) || RECORDS.has(known.name) || MARKS.has(known.name) ? items.map(next) : []);
    }
  }

  #literal(items: readonly Expression[], reads: Reads): Kind {
    const values: (string | number | boolean)[] = [];
    let isNullable = false;
    for (const each of items) {
      const value = literalOf(each);
      if (value === null) isNullable = true;
      else if (value !== undefined) values.push(value);
      else {
        // `Literal[Color.RED]`, or a `Literal` of a `Literal` by its name.
        const inner = this.valueOf(each, reads);
        const kind = inner === undefined ? undefined : this.read(inner.value, inner.reads);
        if (kind?.is !== 'literal') return { is: 'unknown', why: 'a value of its Literal was not read' };
        values.push(...kind.values);
      }
    }
    const said: Kind = { is: 'literal', values: [...new Set(values)] };
    if (values.length === 0) return isNullable ? NULL : ANY;
    return isNullable ? unionOf([said, NULL]) : said;
  }

  /** `conint(gt=0)`, `conlist(Item, min_length=1)`, `NewType("OrderId", int)`. */
  #call({ callee, args, keywords }: CallExpression, reads: Reads, variables: Variables, depth: number): Kind {
    const name = this.named(callee, reads)?.name;
    if (name === undefined) return { is: 'unknown', why: 'it is made by a call that was not read' };
    if (name === 'typing:NewType') return args[1] === undefined ? ANY : this.read(args[1], reads, variables, depth - 1);
    if (!/^pydantic:con[a-z]+$/.test(name)) return ANY;
    const item = args[0] ?? keywords.find((each) => each.name === 'item_type')?.value;
    const made = this.#known(name, item === undefined ? [] : [this.read(item, reads, variables, depth - 1)]);
    const strict = keywords.find((each) => each.name === 'strict')?.value;
    return made.is === 'scalar' && strict?.kind === 'constant' && strict.text === 'True' ? { ...made, strict: true } : made;
  }
}

/** What an annotation written as text says, on the line it is written on. */
export const expressionOf = (text: string, line: number): Expression | undefined => {
  try {
    const { body, broken } = parseModule(`${'\n'.repeat(line - 1)}(${text})\n`);
    const [only] = body;
    return broken.length === 0 && body.length === 1 && only?.kind === 'expression' ? only.value : undefined;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return undefined;
  }
};

/** `a.b.c`, where it is only names. */
export const pathOf = (value: Expression): string | undefined => {
  if (value.kind === 'name') return value.id;
  if (value.kind !== 'attribute') return undefined;
  const on = pathOf(value.object);
  return on === undefined ? undefined : `${on}.${value.name}`;
};

/** A value written out; `null` for `None`, and `undefined` for one that is not. */
export const literalOf = (value: Expression): string | number | boolean | null | undefined => {
  switch (value.kind) {
    case 'string':
      return value.bytes ? undefined : value.value;
    case 'number': {
      const read = Number(value.text.replace(/_/g, ''));
      return Number.isFinite(read) && !/^0[xob]/i.test(value.text) ? read : undefined;
    }
    case 'constant':
      return value.text === 'True' ? true : value.text === 'False' ? false : value.text === 'None' ? null : undefined;
    default:
      return undefined;
  }
};

/** A union with the unions in it opened, and no member twice. */
export const unionOf = (members: readonly Kind[]): Kind => {
  const flat = members.flatMap((each) => (each.is === 'union' ? each.members : [each]));
  const seen = new Set<string>();
  const kept = flat.filter((each) => {
    const key = keyOf(each);
    return seen.has(key) ? false : seen.add(key) !== undefined;
  });
  return kept.length === 1 && kept[0] !== undefined ? kept[0] : { is: 'union', members: kept };
};

/** What tells one kind from another. */
export const keyOf = (kind: Kind): string => {
  switch (kind.is) {
    case 'scalar':
      return `${kind.name}/${kind.of}${kind.strict === true ? '!' : ''}`;
    case 'literal':
      return JSON.stringify(kind.values);
    case 'array':
      return `${kind.isSet === true ? 'set' : 'array'}<${keyOf(kind.of)}>`;
    case 'record':
      return `record<${keyOf(kind.of)}>`;
    case 'union':
      return `(${kind.members.map(keyOf).join('|')})`;
    case 'class':
      return `${kind.info.id}<${kind.args.map(keyOf).join(',')}>`;
    case 'variable':
      return `$${kind.key}`;
    case 'annotated':
      return `@${keyOf(kind.of)}${kind.with.map(({ value, reads }) => `${reads.file}:${value.line}:${value.column}`).join(',')}`;
    case 'marked':
      return `${kind.mark}<${keyOf(kind.of)}>`;
    default:
      return kind.is;
  }
};

/** A kind with its type variables filled in; one with nothing for it says nothing. */
export const filled = (kind: Kind, by: ReadonlyMap<string, Kind>): Kind => {
  switch (kind.is) {
    case 'variable':
      return by.get(kind.key) ?? ANY;
    case 'array':
    case 'record':
    case 'marked':
    case 'annotated':
      return { ...kind, of: filled(kind.of, by) };
    case 'union':
      return unionOf(kind.members.map((each) => filled(each, by)));
    case 'class':
      return kind.args.length === 0 ? kind : { ...kind, args: kind.args.map((each) => filled(each, by)) };
    default:
      return kind;
  }
};

// Whether nothing of it was read and it could be anything: `Any`, or a type that is on no list.
export const isUnknown = (kind: Kind): boolean => (kind.is === 'unknown' ? true : kind.is === 'annotated' || kind.is === 'marked' ? isUnknown(kind.of) : false);
