/**
 * What a value is, asked where it is used (P439): text, text with holes in it,
 * or a variable of the environment with what stands in for it.
 *
 * `Values.of(expression, place)` is the one question. It follows names to what
 * they were given, by the lines before the place that asks; the objects of the
 * service to what they were made with; and settings to the variable they are
 * read from. What several ways through the code give differently, or nothing
 * here wrote, is a hole: it is never one of them picked.
 *
 * It asks the walk of the modules (`meaning.ts`) only what a name of a module
 * stands for, and changes nothing the walk found.
 */
import type { BasePathDropped } from '@flowatlas/core';
import { expressionOf, literalOf, pathOf } from './annotations.js';
import { Asking, type Keep } from './asking.js';
import { mayEnd } from './catching.js';
import { Handling, Writes, type Write } from './changed.js';
import { borrowedIn, definitionsAfter, definitionsAt, definitionsIn, definitionsSince, isBefore, isInFunction, isSameDefinition, loopedOver, stateAt, type Definition, type State } from './definitions.js';
import { asksIn, isCalledAbove, isMadeByName, makingOf, setsIn, supersIn } from './making.js';
import type { ClassInfo, Dependency, FunctionInfo, Meaning, Reads } from './meaning.js';
import { isKept, mentionsAround, mentionsIn, type How } from './mentions.js';
import { pathOn, type Home, type Modules } from './modules.js';
import type { ModuleRoutes } from './routes.js';
import { namesBoundIn, namesIn } from './scope.js';
import { OUTSIDE, SettingsClasses, type Within } from './settings-classes.js';
import { lastOf } from './survey.js';
import { swallows } from './swallowing.js';
import { childrenOf, isStatement, walk, type CallExpression, type Expression, type FunctionStatement, type Position, type Statement } from './syntax/index.js';

/** A parameter nobody here is seen handing a value, and the function it is of. */
export interface Asked {
  readonly name: string;
  readonly of: string;
}

export type Part =
  | { readonly is: 'text'; readonly text: string }
  /** A variable of the environment. `also` are those read where it is not set, in order. */
  | { readonly is: 'setting'; readonly key: string; readonly default?: string; readonly also?: readonly string[]; /** What of the path in it the join drops: all of it, or its last part (R248). */ readonly dropped?: BasePathDropped }
  /** `isChoice` where it is one of several things that are read. */
  | { readonly is: 'hole'; readonly asked?: Asked; readonly isChoice?: true; readonly why?: string };

export type Library = 'httpx' | 'httpx2' | 'requests' | 'aiohttp';

/** `mayBeNone` where one of the ways to it gives nothing instead, which only `or` asks. */
export type Thing = Something & { readonly mayBeNone?: true };

type Something =
  /** `isMember` where it is one of an enumeration, whose text is not the same in every version; `isNumber` where it is no text at all. */
  | { readonly is: 'value'; readonly parts: readonly Part[]; readonly isMember?: true; readonly isNumber?: true }
  | { readonly is: 'none' }
  /** Something of another package, by its path; `builtins.str` for Python's own. */
  | { readonly is: 'package'; readonly path: string }
  /** What a call of another package gave back. */
  | { readonly is: 'made'; readonly path: string; readonly call: CallExpression; readonly place: Place }
  | { readonly is: 'function'; readonly info: FunctionInfo; readonly self?: Thing }
  /** `isOpen` where it may be one built on it: `cls` in a method of a class. */
  | { readonly is: 'class'; readonly info: ClassInfo; readonly isOpen?: true }
  /**
   * `within` where it is a model inside a class of settings. One that nobody
   * is seen making may be of a class built on its own, but for `isExact`.
   * `isOpen` where the code itself runs for those too: `self`, and `cls()`.
   */
  | { readonly is: 'object'; readonly info: ClassInfo; readonly made?: Made; readonly within?: WithinModel; readonly isExact?: true; readonly isOpen?: true }
  /** `base` is what its addresses are put behind; `isTest` where it asks the application itself. */
  | { readonly is: 'client'; readonly library: Library; readonly base: Thing; readonly isTest: boolean }
  /** `config`, of `starlette.config.Config` or `decouple`: called with the name of a setting. */
  | { readonly is: 'reader'; readonly prefix: string | undefined }
  | { readonly is: 'dict'; readonly value: Extract<Expression, { kind: 'dict' }>; readonly place: Place }
  /**
   * `type` where only that is known of it, by its path in another package; `why` where there is more to say than that it was not read.
   * `among` where it is one of several things, some of which send requests or messages: what those are, so that a call on it is not passed over.
   * `types` where it is said to be of one of several.
   */
  | { readonly is: 'unread'; readonly asked?: Asked; readonly isChoice?: true; readonly type?: string; readonly why?: string; readonly among?: readonly string[]; readonly types?: readonly Thing[] };

/** `defaults` is the object that stands in where the environment says nothing; `unread` where what that holds is not read. */
interface WithinModel extends Within {
  readonly defaults?: Made | 'unread';
}

/** An expression, and where it stands. */
export interface Located {
  readonly value: Expression;
  readonly place: Place;
}

/** What an object was made with, or a function called with. */
export interface Made {
  readonly named: ReadonlyMap<string, Located>;
  readonly placed: readonly Located[];
  /** A `*` or a `**` hands more. */
  readonly isOpen: boolean;
  /** The calls it was handed through, its own among them. */
  readonly via?: ReadonlySet<CallExpression>;
}

/** Where an expression is read: a module, the body of a class, or a function, called by somebody or by nobody known. */
export interface Place {
  readonly file: string;
  readonly reads: Reads;
  readonly info?: FunctionInfo;
  readonly owner?: ClassInfo;
  readonly self?: Thing;
  readonly given?: Made;
  /** Names a comprehension or a lambda around the expression gives a meaning of its own. */
  readonly shadowed?: ReadonlySet<string>;
}

/** A call written somewhere in the service. */
export interface Called {
  readonly call: CallExpression;
  readonly place: Place;
}

/** One of those, as a caller of a function. */
export interface Caller extends Called {
  readonly self?: Thing;
  /** Whether it runs the function takes more steps to say than a question has. */
  readonly isUnsure?: true;
  /** Whether the call may be on an object that runs another function, so that this one may not run. */
  readonly mayRunOther?: true;
}

/** `super()`, with nothing handed. */
export const isSuper = (value: Expression): boolean => value.kind === 'call' && value.callee.kind === 'name' && value.callee.id === 'super' && value.args.length === 0 && value.keywords.length === 0;

/** Whether a method goes on with one of a class above it. */
const asksAbove = ({ fn }: FunctionInfo): boolean => {
  let isFound = false;
  walk(fn.body, (node) => {
    isFound ||= !isStatement(node) && isSuper(node);
    return !isFound;
  });
  return isFound;
};

/** The first so many calls, each with every object it may be on, and how many are left out. */
export const callersWithin = (all: readonly Caller[], most: number): { readonly callers: readonly Caller[]; readonly over: number } => {
  const calls = new Set(all.map(({ call }) => call));
  if (calls.size <= most) return { callers: all, over: 0 };
  const taken = new Set([...calls].slice(0, most));
  return { callers: all.filter(({ call }) => taken.has(call)), over: calls.size - most };
};

/** What was read for one object a call may be on; nothing where that was not read. */
export interface Told {
  readonly by: Caller;
  readonly said: string | undefined;
}

/**
 * The one rule of what is drawn at a call: it is certain only if every object
 * that can be there was read, and all give the same. `lost` counts the calls
 * with one that was not read, and `split` is one with several that differ.
 */
export const toldAt = (read: readonly Told[]): { readonly isCertain: (by: Caller) => boolean; readonly lost: number; readonly split?: Caller } => {
  const each = new Map<CallExpression, Told[]>();
  for (const one of read) {
    const beside = each.get(one.by.call);
    if (beside === undefined) each.set(one.by.call, [one]);
    else beside.push(one);
  }
  const isLost = (all: readonly Told[]): boolean => all.some(({ said }) => said === undefined);
  const isSplit = (all: readonly Told[]): boolean => new Set(all.flatMap(({ said }) => said ?? [])).size > 1;
  const calls = [...each.values()];
  const split = calls.find(isSplit)?.[0]?.by;
  return {
    isCertain: ({ call }) => {
      const all = each.get(call) ?? [];
      return all.length > 0 && !isLost(all) && !isSplit(all) && !all.some(({ by }) => by.mayRunOther === true);
    },
    lost: calls.filter(isLost).length,
    ...(split === undefined ? {} : { split }),
  };
};

const UNREAD: Thing = { is: 'unread' };
/** The answer to a question that ran out of steps. */
const SPENT: Thing = { is: 'unread', why: 'what it is depends on itself in more ways than this goes through' };
const UNORDERED: Thing = { is: 'unread', why: 'its class is built on several, in an order that was not worked out' };
const NONE: Thing = { is: 'none' };
const HOLE: Part = { is: 'hole' };
const NOTHING: Made = { named: new Map(), placed: [], isOpen: false };
/** What a function is handed that runs again inside itself. */
const ANYTHING: Made = { named: new Map(), placed: [], isOpen: true };
/** What an object holds that somebody may have made in a way that is not read. */
const BY_ANYONE: Extract<Thing, { is: 'unread' }> = { is: 'unread', why: 'its class is used where it may be made with something else' };
/** The makings of a class where they are asked for in the middle of finding them. */
const MIDWAY: readonly Made[] = [];

const MAX_DEPTH = 24;
/** Ways through a function past this many are not compared. */
const MAX_WAYS = 6;
/** Imports of names that are imported again, each from one place or another. */
const MAX_IMPORTS = 5;
/** How many functions a thing is followed back through that hand it on. */
const MAX_CALLS = 3;
/** Calls inside calls past this many are read with nothing known of what they are handed. */
const MAX_VIA = 8;
/** Text longer than this is no address. */
const MAX_TEXT = 10_000;

export const textThing = (text: string): Thing => ({ is: 'value', parts: [{ is: 'text', text }] });

const CLIENTS: ReadonlyMap<string, Library> = new Map([
  ['httpx.Client', 'httpx'],
  ['httpx.AsyncClient', 'httpx'],
  ['httpx._client.Client', 'httpx'],
  ['httpx._client.AsyncClient', 'httpx'],
  ['httpx2.Client', 'httpx2'],
  ['httpx2.AsyncClient', 'httpx2'],
  ['requests.Session', 'requests'],
  ['requests.session', 'requests'],
  ['requests.sessions.Session', 'requests'],
  ['aiohttp.ClientSession', 'aiohttp'],
  ['aiohttp.client.ClientSession', 'aiohttp'],
]);
const TEST_CLIENTS: ReadonlySet<string> = new Set(['fastapi.testclient.TestClient', 'starlette.testclient.TestClient']);
const TEST_TRANSPORTS: ReadonlySet<string> = new Set(['httpx.ASGITransport', 'httpx.WSGITransport', 'httpx.MockTransport', 'httpx2.ASGITransport', 'httpx2.WSGITransport', 'httpx2.MockTransport']);

const ENVIRON: ReadonlySet<string> = new Set(['os.environ', 'os.environb']);
const GETENV: ReadonlySet<string> = new Set(['os.getenv', 'os.environ.get', 'os.environ.setdefault', 'decouple.config', 'decouple.AutoConfig.__call__']);
const READERS: ReadonlySet<string> = new Set(['starlette.config.Config', 'decouple.Config', 'decouple.AutoConfig']);

/** Give back the address they are handed. */
const SAME: ReadonlySet<string> = new Set(['builtins.str', 'httpx.URL', 'httpx2.URL', 'yarl.URL','pydantic.AnyHttpUrl', 'pydantic.HttpUrl', 'pydantic.AnyUrl', 'os.fspath']);
/** Give back another object of the same class, with some of its fields as they are handed. */
const REPLACES: ReadonlySet<string> = new Set(['dataclasses.replace', 'copy.replace', 'attr.evolve', 'attrs.evolve']);
const COPIES: ReadonlySet<string> = new Set(['copy.copy', 'copy.deepcopy']);
/** Methods that leave the text of an address as it is. */
const SAME_METHODS: ReadonlySet<string> = new Set(['unicode_string', 'get_secret_value', '__str__', 'geturl', 'human_repr']);
const URLJOIN: ReadonlySet<string> = new Set(['urllib.parse.urljoin', 'requests.compat.urljoin']);

/** What these make is called for one more thing, whose kind is known: a session of a database (P441). */
const MAKERS: ReadonlySet<string> = new Set(
  ['sqlalchemy.orm', 'sqlalchemy.orm.session', 'sqlalchemy.orm.scoping', 'sqlalchemy.ext.asyncio', 'sqlalchemy.ext.asyncio.session', 'sqlalchemy.ext.asyncio.scoping'].flatMap((from) =>
    ['sessionmaker', 'scoped_session', 'async_sessionmaker', 'async_scoped_session'].map((name) => `${from}.${name}`),
  ),
);

/** Things of a library that sends messages (P440). Which of two of them it is matters: each has topics or a name of its own. */
const OF_BROKER = /^(?:aiokafka|kafka|confluent_kafka|aio_pika|pika|redis|faststream|celery)\./;
/** What such a thing gives is asked about by the call that gave it: its name is what that was handed. */
const GIVES_ONE = /\.(?:channel|declare_exchange|get_exchange|declare_queue|get_queue|queue_declare|iterator|consume|pubsub|listen|publisher)$/;

const placeNumbers = new WeakMap<Place, number>();
let placeCount = 0;
/** The same number for the same place. */
const numberOfPlace = (place: Place): number => {
  const known = placeNumbers.get(place);
  if (known !== undefined) return known;
  placeCount += 1;
  placeNumbers.set(place, placeCount);
  return placeCount;
};

const NEW_TYPE = /^typing(?:_extensions)?\.NewType$/;

/** Decorators that leave what a function gives back as it is, or as a `with` enters it. */
const CLEAR: ReadonlySet<string> = new Set(['contextlib.contextmanager', 'contextlib.asynccontextmanager']);

/** Parts with the text beside text put together. */
export const joinedParts = (parts: readonly Part[]): readonly Part[] => {
  const out: Part[] = [];
  for (const each of parts) {
    const last = out.at(-1);
    if (each.is === 'text' && each.text === '') continue;
    if (each.is === 'text' && last?.is === 'text') out[out.length - 1] = { is: 'text', text: last.text + each.text };
    else out.push(each);
  }
  return out;
};

/** Text made of parts; not read where it is longer than any address, since each step may double it. */
const together = (parts: readonly Part[]): Thing => {
  const joined = joinedParts(parts);
  let size = 0;
  for (const each of joined) size += each.is === 'text' ? each.text.length : 1;
  return size > MAX_TEXT ? UNREAD : { is: 'value', parts: joined };
};

/** The parts of a thing put in the middle of text. */
export const partsOf = (thing: Thing): readonly Part[] => {
  if (thing.is === 'value') return thing.parts;
  if (thing.is === 'unread') return [{ ...HOLE, ...(thing.asked === undefined ? {} : { asked: thing.asked }), ...(thing.isChoice === true ? { isChoice: true as const } : {}), ...(thing.why === undefined ? {} : { why: thing.why }) } as Part];
  return [HOLE];
};

/** The text of a thing, where all of it is read and none of it is the environment's. */
export const textIn = (thing: Thing): string | undefined => {
  if (thing.is !== 'value') return undefined;
  const parts = joinedParts(thing.parts);
  const [only] = parts;
  if (parts.length === 0) return '';
  return parts.length === 1 && only?.is === 'text' ? only.text : undefined;
};

/** The one variable a thing is, with nothing before or after it. */
export const settingIn = (thing: Thing): Extract<Part, { is: 'setting' }> | undefined => {
  const parts = thing.is === 'value' ? joinedParts(thing.parts) : [];
  const [only] = parts;
  return parts.length === 1 && only?.is === 'setting' ? only : undefined;
};

const NUMBER = /^-?\d+(?:\.\d+)?$/;

/** `a + b`: text beside text. Of two that may be numbers it is a sum, which is not read. */
const added = (one: Thing, other: Thing): Thing => {
  const mayBeNumber = (thing: Thing): boolean => (thing.is === 'value' && thing.isNumber === true) || NUMBER.test(settingIn(thing)?.default ?? '');
  return mayBeNumber(one) && mayBeNumber(other) ? UNREAD : together([...partsOf(one), ...partsOf(other)]);
};

const numberThing = (value: number): Thing => ({ is: 'value', parts: [{ is: 'text', text: String(value) }], isNumber: true });

/**
 * What `str(…)` and `f"{…}"` make of a thing. One of a `class Topic(str, Enum)`
 * is `Topic.A` to the one, and to the other what it holds until Python 3.12
 * and `Topic.A` since.
 */
const shownAs = (thing: Thing): Thing => {
  if (thing.is !== 'value') return thing;
  return thing.isMember === true ? { is: 'unread', why: 'it is made of a member of an enumeration, which one version of Python writes by its name and another by its value' } : { is: 'value', parts: thing.parts };
};

/** An enumeration whose members are written as what they hold, in every version. */
const TEXT_ENUM = /(?:^|\.)(?:StrEnum|TextChoices)$/;
const ENUM = /^enum\.(?:\w*Enum|\w*Flag)$/;

const settingThing = (keys: readonly string[], otherwise: Thing): Thing => {
  const [key, ...more] = keys;
  if (key === undefined) return UNREAD;
  const next = settingIn(otherwise);
  const also = [...more, ...(next === undefined ? [] : [next.key, ...(next.also ?? [])])];
  const text = next === undefined ? textIn(otherwise) : next.default;
  return { is: 'value', parts: [{ is: 'setting', key, ...(text === undefined ? {} : { default: text }), ...(also.length === 0 ? {} : { also }) }] };
};

const idOfPlace = (place: Place | undefined): string => (place === undefined ? '' : `${place.file}:${place.info?.id ?? place.owner?.id ?? ''}`);

/** Two things of one key are the same thing. */
const keyOf = (thing: Thing): string => {
  switch (thing.is) {
    case 'value':
      return JSON.stringify(joinedParts(thing.parts));
    case 'package':
      return `package ${thing.path}`;
    case 'made':
      // One call of a function that is called twice makes two consumers, each with the topic it was handed.
      return `made ${thing.path} ${thing.place.file}:${thing.call.line}:${thing.call.column}${OF_BROKER.test(thing.path) ? ` ${numberOfPlace(thing.place)}` : ''}`;
    case 'function':
      return `function ${thing.info.id} ${thing.self === undefined ? '' : keyOf(thing.self)}`;
    case 'class':
      return `class ${thing.info.id}`;
    case 'object': {
      const { defaults } = thing.within ?? {};
      return `object ${thing.info.id} ${thing.within?.prefix ?? ''} ${defaults === 'unread' ? '?' : madeKey(defaults)} ${madeKey(thing.made)}`;
    }
    case 'client':
      return `client ${thing.library} ${String(thing.isTest)} ${keyOf(thing.base)}`;
    case 'reader':
      return `reader ${thing.prefix ?? '?'}`;
    case 'dict':
      return `dict ${thing.place.file}:${thing.value.line}:${thing.value.column}`;
    case 'unread': {
      const { mayBeNone: _, types = [], ...rest } = thing;
      return `unread ${JSON.stringify(rest)} ${types.map(keyOf).join(' ')}`;
    }
    default:
      return thing.is;
  }
};

const madeKey = (made: Made | undefined): string =>
  made === undefined ? '' : [...made.placed, ...made.named.values()].map(({ value, place }) => `${idOfPlace(place)}:${value.line}:${value.column}`).join(',');

/** Whether a thing is what a maker of sessions gave, or something of that. */
const isOfMaker = (thing: Thing): boolean => thing.is === 'unread' && thing.type !== undefined && MAKERS.has(thing.type.split('(', 1)[0] ?? '');

/** One thing several ways through the code may give; a hole where they do not agree. What is nothing on one of them is what it is on the others. */
const agreed = (all: readonly Thing[]): Thing => {
  const some = all.filter(({ is }) => is !== 'none');
  if (some.length === 0) return all.length === 0 ? UNREAD : NONE;
  const one = oneOf(some);
  const mayBeNone = some.length < all.length || some.some((each) => each.mayBeNone === true);
  return !mayBeNone || one.is === 'unread' || one.mayBeNone === true ? one : { ...one, mayBeNone };
};

/** What of a library that sends something a thing is, or may be. */
const senders = (thing: Thing): readonly string[] => {
  if (thing.is === 'client') return [`${thing.library}.Client`];
  const own = thing.is === 'made' ? thing.path : thing.is === 'unread' ? thing.type : undefined;
  return own !== undefined && OF_BROKER.test(own) ? [own] : thing.is === 'unread' ? (thing.among ?? []) : [];
};

/** What is said of a thing without which one it is: the kind of a session, a class; a thing that is not read for one of which nothing is said. */
const typesOf = (thing: Thing): readonly Thing[] => {
  if (thing.is === 'class' || thing.is === 'object') return [thing];
  if (thing.is === 'unread' && thing.types !== undefined) return thing.types;
  const type = thing.is === 'made' ? thing.path : thing.is === 'unread' ? thing.type : undefined;
  return type !== undefined ? [{ is: 'unread', type }] : thing.is === 'unread' && thing.why !== BY_ANYONE.why ? [UNREAD] : [];
};

const saysMore = (thing: Thing): boolean => thing.is === 'class' || thing.is === 'object' || (thing.is === 'unread' && thing.type !== undefined && !thing.type.startsWith('builtins.') && !OF_BROKER.test(thing.type));

const oneOf = (some: readonly Thing[]): Thing => {
  const one = chosenOf(some);
  if (one.is !== 'unread' || one.type !== undefined || one.types !== undefined) return one;
  const types = new Map(some.flatMap(typesOf).map((each) => [keyOf(each), each]));
  return [...types.values()].some(saysMore) ? { ...one, types: [...types.values()].slice(0, MAX_WAYS) } : one;
};

const chosenOf = (some: readonly Thing[]): Thing => {
  const [first, ...rest] = some;
  if (first === undefined) return UNREAD;
  const key = keyOf(first);
  // One of a class built on it on any of the ways is one here.
  // One that is a member of an enumeration, or a number, on any of them is no plain text here.
  if (rest.every((each) => keyOf(each) === key)) return some.find((each) => (each.is === 'value' ? each.isMember === true || each.isNumber === true : (each.is === 'object' || each.is === 'class') && each.isOpen === true)) ?? first;
  // A session says what it is to who asks for one; among other things it is one more that is not read.
  if (some.some(isOfMaker)) return chosenOf(some.map((each) => (isOfMaker(each) ? UNREAD : each)));
  const clients = some.flatMap((each) => (each.is === 'client' ? [each] : []));
  // One of several clients still makes requests; whose, is not known.
  if (first.is === 'client' && clients.length === some.length) return { is: 'client', library: first.library, base: agreed(clients.map(({ base }) => (base.is === 'none' ? UNREAD : base))), isTest: clients.every(({ isTest }) => isTest) };
  const asked = some.flatMap((each) => (each.is === 'unread' && each.asked !== undefined ? [each.asked] : []));
  const why = some.flatMap((each) => (each.is === 'unread' && each.why !== undefined ? [each.why] : []));
  // One of two producers of a library sends messages whichever it is.
  const types = new Set(some.map((each) => (each.is === 'made' ? each.path : each.is === 'unread' ? each.type : undefined)));
  const [type] = types;
  const isOne = types.size === 1 && type !== undefined && OF_BROKER.test(type);
  const among = isOne ? [] : [...new Set(some.flatMap(senders))].slice(0, MAX_WAYS);
  return { is: 'unread', isChoice: true, ...(isOne ? { type } : {}), ...(among.length === 0 ? {} : { among }), ...(asked[0] === undefined ? {} : { asked: asked[0] }), why: why[0] ?? 'it is one of several things, and nothing here says which' };
};

/** A call's arguments, each where it is written. */
const handedBy = (call: CallExpression, place: Place): Made => ({
  placed: call.args.map((value) => ({ value, place })),
  named: new Map(call.keywords.flatMap(({ name, value }) => (name === undefined ? [] : [[name, { value, place }] as const]))),
  isOpen: call.args.some(({ kind }) => kind === 'starred') || call.keywords.some(({ name }) => name === undefined),
});

const argumentIn = (made: Made, at: number, ...names: readonly string[]): Located | undefined => made.placed[at] ?? names.map((name) => made.named.get(name)).find((each) => each !== undefined);

const isMethodOf = ({ owner, marks }: FunctionInfo): boolean => owner !== undefined && !marks.includes('staticmethod');

/** Whether a method hands on all it is handed, and touches none of it: `def __init__(self, *args, **kwargs): super().__init__(*args, **kwargs)`. */
const isForwarding = ({ fn }: FunctionInfo, { args, keywords }: CallExpression): boolean => {
  const own = fn.parameters.slice(1);
  const nameIn = (value: Expression | undefined): string | undefined => (value?.kind === 'starred' ? nameIn(value.value) : value?.kind === 'name' ? value.id : undefined);
  const [placed, more] = args;
  const [named, other] = keywords;
  if (own.length === 0 || more !== undefined || other !== undefined || (placed !== undefined && placed.kind !== 'starred') || (named !== undefined && named.name !== undefined)) return false;
  let uses = 0;
  walk(fn.body, (node) => {
    if (node.kind === 'name' && own.some(({ name }) => name === node.id)) uses += 1;
  });
  return uses === own.length && own.every(({ name, kind }) => (kind === 'rest' ? nameIn(placed) === name : kind === 'keyword-rest' && nameIn(named?.value) === name));
};

type Order = readonly (ClassInfo | typeof OUTSIDE)[];

/** A value of an attribute, and which class in the order gives it. */
interface Placed {
  readonly thing: Thing;
  readonly at: number;
}

interface Making<T = Thing> {
  readonly values: readonly T[];
  readonly maySkip: boolean;
  /** Something may read the attribute while the object is being made. */
  readonly isAsked: boolean;
}

/** A class of another package in the order whose maker is known: what it gives the attribute with what it is handed. */
interface Outside {
  readonly at: number;
  readonly read: (made: Made | undefined) => Thing;
}

const isEmpty = (thing: Thing): boolean => textIn(thing) === '';

/** The values, but for an empty text a class further behind has: that is no address, and stands for none. */
const nearest = (all: readonly Placed[]): readonly Thing[] => {
  const near = Math.min(...all.map(({ at }) => at));
  return all.flatMap(({ thing, at }) => (at > near && isEmpty(thing) ? [] : [thing]));
};

/** The names a comprehension or a lambda binds; more than those where the tree does not tell, which only makes less of it read. */
const boundInside = (expression: Extract<Expression, { kind: 'other' }>): readonly string[] =>
  /Comprehension|Lambda/.test(expression.what) ? expression.children.flatMap((each) => (each.kind === 'name' || each.kind === 'tuple' ? namesIn(each) : [])) : [];

/** Every expression of a body that runs with it, each with the place it is read at. The functions and classes in it are left out. */
export const expressionsIn = (body: readonly Statement[], place: Place, visit: (expression: Expression, place: Place) => void): void => {
  const go = (expression: Expression, at: Place): void => {
    visit(expression, at);
    const bound = expression.kind === 'other' ? boundInside(expression) : [];
    const inner = bound.length === 0 ? at : { ...at, shadowed: new Set([...(at.shadowed ?? []), ...bound]) };
    for (const child of childrenOf(expression)) if (!isStatement(child)) go(child, inner);
  };
  const run = (statements: readonly Statement[]): void => {
    for (const each of statements) {
      if (each.kind === 'function' || each.kind === 'class') continue;
      for (const child of childrenOf(each)) {
        if (isStatement(child)) run([child]);
        else go(child, place);
      }
    }
  };
  run(body);
};

/** A function that may run at a line; `by` where only one of this service that decorates it would run it there. */
interface RunAt {
  readonly name: string;
  readonly at: Position;
  readonly by?: string;
}

/**
 * Every function these statements may run as they run, by the last of its name,
 * in their order: those of a decorator, a default and the body of a class among
 * them, and those handed to a call, `Thread(target=work)`, which may run them.
 */
const callsRunIn = (body: readonly Statement[]): readonly RunAt[] => {
  const found: RunAt[] = [];
  const go = (each: Expression): void => {
    for (const child of childrenOf(each)) if (!isStatement(child)) go(child);
    if (each.kind !== 'call') return;
    for (const handed of [...each.args, ...each.keywords.map(({ value }) => value)]) if (handed.kind === 'name' || handed.kind === 'attribute') found.push({ name: lastOf(handed), at: each });
    found.push({ name: lastOf(each.callee), at: each });
  };
  const run = (statements: readonly Statement[]): void => {
    for (const each of statements) {
      if (each.kind === 'function' || each.kind === 'class') {
        for (const decorator of each.decorators) {
          go(decorator);
          if (decorator.kind !== 'call') found.push({ name: lastOf(decorator), at: decorator });
          const by = decorator.kind === 'call' ? decorator.callee : decorator;
          if (each.kind === 'function' && by.kind === 'name') found.push({ name: each.name, at: decorator, by: by.id });
        }
      }
      if (each.kind === 'function') for (const { default: value } of each.parameters) if (value !== undefined) go(value);
      if (each.kind === 'class') run(each.body);
      if (each.kind !== 'function' && each.kind !== 'class') for (const child of childrenOf(each)) isStatement(child) ? run([child]) : go(child);
    }
  };
  run(body);
  return found;
};

/** The fields a dataclass is made with by place, in their order. */
const namesDeclaredIn = ({ statement }: ClassInfo): readonly string[] =>
  statement.body.flatMap((each) => {
    if (each.kind !== 'assignment' || each.annotation === undefined || lastOf(each.annotation) === 'ClassVar') return [];
    if (each.value?.kind === 'call' && each.value.keywords.some(({ name, value }) => (name === 'init' && literalOf(value) === false) || (name === 'kw_only' && literalOf(value) === true))) return [];
    return each.targets.flatMap((target) => (target.kind === 'name' ? [target.id] : []));
  });

/** Where a name is written that may be that of a class of the service. */
interface Mention {
  readonly expression: Expression;
  readonly how: How;
  readonly place: Place;
}

const lastIn = (path: string): string => path.slice(path.lastIndexOf('.') + 1);

/** Whether the first thing a method is handed is the class. */
const isOfClass = ({ marks, fn, owner }: FunctionInfo): boolean => owner !== undefined && (marks.includes('classmethod') || fn.name === '__new__');

/** What a write from outside is on: objects, classes and clients; `unknown` where that takes more steps to say than a question has. */
type Subjects = readonly Thing[] | 'unknown';

/** What sets an attribute by a name that is worked out, and the names that may be; any where there are none. */
interface AnyWrite {
  readonly write: Write;
  readonly names: ReadonlySet<string> | undefined;
}

/** `%s` and `%d`, by place or by name. */
const PERCENT = /%(?:\((\w+)\))?([-#0-9.+ ]*[a-zA-Z%])/g;
const BRACES = /\{\{|\}\}|\{([^{}]*)\}/g;

export class Values {
  readonly classes: SettingsClasses;
  readonly functions: readonly FunctionInfo[];
  readonly bodies: ReadonlyMap<string, readonly Statement[]>;
  /** Every call written in the service, by the last of the name it calls. */
  readonly #calls = new Map<string, Called[]>();
  /** `global client`: what the functions of a file give a name of it. */
  readonly #globals = new Map<string, { readonly info: FunctionInfo; readonly name: string }[]>();
  /** `nonlocal url`: the functions that give a name of the one they are written in something else, by both. */
  readonly #rebound = new Map<string, FunctionInfo[]>();
  /** `app.state.client = …`, by the last of it. */
  readonly #states = new Map<string, Located[]>();
  /** The functions depended on, and the classes. */
  readonly #depended = new Set<string>();
  readonly #places = new Map<string, Place>();
  /** The steps each question may take, and all of them. */
  readonly asking = new Asking();
  readonly #known = new WeakMap<Place, Keep<unknown, Thing>>();
  /** The functions being run, by where in line. */
  readonly #running = new Map<string, number>();
  readonly #methods = new Map<string, FunctionInfo[]>();
  readonly #writes = new Writes();
  readonly #subjects: Keep<Write, Subjects> = new Map();
  /** None until it is known. */
  #any: readonly AnyWrite[] | undefined;
  readonly #ways: Keep<string, readonly Place[] | undefined> = new Map();
  readonly #callers: Keep<string, readonly Caller[] | undefined> = new Map();  readonly #makings: Keep<string, readonly Made[]> = new Map();
  readonly #attributes: Keep<string, Thing> = new Map();
  readonly #apart: Keep<string, readonly Thing[]> = new Map();
  readonly #handed = new WeakMap<Place, Map<CallExpression, Made>>();
  readonly #ran = new Map<string, Place>();
  readonly #numbers = new WeakMap<object, number>();
  #count = 0;
  readonly #sets = new Map<string, ReadonlyMap<string, readonly (Expression | undefined)[]>>();
  readonly #returns = new Map<string, readonly Expression[]>();
  /** The functions that may give `None` without a word, and those that do not. */
  readonly #giveNothing = new Map<string, boolean>();
  /** What is done to a value between where it is written and where it is used. */
  readonly handling = new Handling(this);
  /** The classes built on each, on however many steps. */
  readonly #under = new Map<string, ClassInfo[]>();
  /** Where a name is written that is that of a class of the service, by the last of it. */
  readonly #mentions = new Map<string, Mention[]>();
  /** All the last names of a class that is imported under another. */
  readonly #aliases = new Map<string, string[]>();
  /** Objects made as the default of a parameter, by the name of the class. */
  readonly #defaults = new Map<string, Called[]>();
  /** `cls(…)`, `type(self)(…)`, `self.__class__(…)`. */
  readonly #likeItself: Called[] = [];
  /** `replace(one, url=…)`, by whatever package. */
  readonly #replacing: Called[] = [];
  readonly #used: Keep<string, boolean> = new Map();
  #nested: Map<string, FunctionInfo[]> | undefined;
  /** Of each module: how often it binds a name, the names inside its lambdas, and the first line that runs each function. */
  readonly #times = new Map<string, ReadonlyMap<string, number>>();
  /** The names of all functions of the service. */
  #names: ReadonlySet<string> | undefined;
  /** Whether a module may have run without giving a name of it anything. */
  readonly #lacks = new Map<string, boolean>();
  /** The functions and the classes of the service by where they are written. */
  readonly #stated: ReadonlyMap<Statement, Thing>;
  readonly #lambdas = new Map<string, ReadonlySet<string>>();
  readonly #earliest = new Map<string, ReadonlyMap<string, Position>>();
  readonly #gives = new Map<string, { readonly own: ReadonlySet<string>; readonly kept: ReadonlySet<string> }>();
  /** Dicts something is put in or taken from, away from where they are written; `any` where one of those took too many steps to find. */
  #touched: ReadonlySet<string> | 'asking' | 'any' = 'asking';
  readonly #bound = new WeakMap<FunctionInfo, { readonly own: ReadonlySet<string>; readonly borrowed: ReadonlySet<string> }>();
  #depth = 0;

  constructor(
    read: readonly ModuleRoutes[],
    private readonly modules: Modules,
  ) {
    this.classes = new SettingsClasses(modules);
    this.functions = read.flatMap(({ functions }) => functions);
    this.bodies = new Map(read.map(({ file, body }) => [file, body]));
    this.#stated = new Map<Statement, Thing>([
      ...this.functions.map((info): [Statement, Thing] => [info.fn, { is: 'function', info }]),
      ...read.flatMap(({ classes }) => classes).map((info): [Statement, Thing] => [info.statement, { is: 'class', info }]),
    ]);
    const classes = read.flatMap((each) => each.classes);
    for (const { name } of classes) this.#mentions.set(lastIn(name), []);
    for (const [name, path] of modules.survey.renamed()) {
      const last = lastIn(path);
      if (!this.#mentions.has(last)) continue;
      this.#aliases.set(last, [...(this.#aliases.get(last) ?? [last]), name]);
      if (!this.#mentions.has(name)) this.#mentions.set(name, []);
    }
    for (const { file, body } of read) this.#index(body, this.moduleOf(file));
    for (const each of classes) {
      this.#index(each.statement.body, this.placeIn(each));
      for (const above of this.classes.lineOf(each).slice(1)) {
        const under = this.#under.get(above.id);
        if (under === undefined) this.#under.set(above.id, [each]);
        else under.push(each);
      }
    }
    for (const info of this.functions) {
      this.#index(info.fn.body, this.placeOf(info));
      this.#indexAround(info);
      if (info.owner !== undefined) this.#methods.set(info.owner.id, [...(this.#methods.get(info.owner.id) ?? []), info]);
      const { own, borrowed } = this.#namesOf(info);
      for (const name of borrowed) {
        if (!own.has(name)) continue;
        const key = `${info.file} ${name}`;
        this.#globals.set(key, [...(this.#globals.get(key) ?? []), { info, name }]);
        // `nonlocal url`: of the nearest function around that has the name.
        for (let around = info.outer; around !== undefined; around = around.outer) {
          const names = this.#namesOf(around);
          if (names.borrowed.has(name) || (!names.own.has(name) && !around.fn.parameters.some((each) => each.name === name))) continue;
          this.#rebound.set(`${around.id} ${name}`, [...(this.#rebound.get(`${around.id} ${name}`) ?? []), info]);
          break;
        }
      }
      for (const { on } of info.depends) {
        const found = on === undefined ? undefined : this.modules.follow(on);
        if (found?.kind === 'class' || found?.kind === 'function') this.#depended.add(found.info.id);
      }
    }
    // Asked before anything else is, each a question of its own, so that none is charged for another.
    this.asking.isDraft = true;
    const some = this.#findAny();
    this.#touched = this.#findTouched();
    // The names a loop goes through may be those of a dict, so what is put in dicts is found first.
    this.#any = some.map((write) => ({ write, names: this.asking.ask(() => this.#keysOf(write), undefined) }));
    this.asking.isDraft = false;
    for (const write of this.#writes.all()) {
      if (this.asking.ask(() => this.#subjectsOf(write), undefined) === undefined) this.#subjects.set(write, { value: 'unknown', rests: undefined });
    }
  }

  /** What stands around the body of a function, which is read where the function is written. */
  #indexAround(info: FunctionInfo): void {
    const place = this.#around(info);
    mentionsAround(info.fn, (expression, how) => this.#mentions.get(lastOf(expression))?.push({ expression, how, place }));
    for (const { default: value } of info.fn.parameters) {
      if (value === undefined) continue;
      walk([value], (each) => {
        if (each.kind !== 'call') return;
        const name = lastOf(each.callee);
        if (this.#mentions.has(name)) this.#defaults.set(name, [...(this.#defaults.get(name) ?? []), { call: each, place }]);
      });
    }
  }

  #index(body: readonly Statement[], place: Place): void {
    this.#writes.note(body, place);
    mentionsIn(body, (expression, how) => this.#mentions.get(lastOf(expression))?.push({ expression, how, place }));
    const own = place.info !== undefined && isOfClass(place.info) ? place.info.fn.parameters[0]?.name : undefined;
    let size = 0;
    expressionsIn(body, place, (each, at) => {
      size += 1;
      if (each.kind !== 'call') return;
      const { callee } = each;
      if (callee.kind === 'name' ? callee.id === own : callee.kind === 'attribute' ? callee.name === '__class__' : callee.kind === 'call' && lastOf(callee.callee) === 'type') this.#likeItself.push({ call: each, place: at });
      const name = lastOf(callee);
      if ((name === 'replace' || name === 'evolve') && each.args.length === 1 && each.keywords.length > 0) this.#replacing.push({ call: each, place: at });
      if (name === '') return;
      const had = this.#calls.get(name);
      if (had === undefined) this.#calls.set(name, [{ call: each, place: at }]);
      else had.push({ call: each, place: at });
    });
    this.asking.grow(size);
    walk(body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      const { value } = node.kind === 'assignment' ? node : { value: undefined };
      if (node.kind !== 'assignment' || value === undefined) return true;
      for (const target of node.targets) {
        if (target.kind === 'attribute' && lastOf(target.object) === 'state') this.#states.set(target.name, [...(this.#states.get(target.name) ?? []), { value, place }]);
      }
      return true;
    });
  }

  /** Whether a name of a function is given something at a time its own lines do not say: it is not its own, or a function inside sets it. */
  isRebound(name: string, info: FunctionInfo): boolean {
    return this.#namesOf(info).borrowed.has(name) || this.#rebound.has(`${info.id} ${name}`);
  }

  /** The names the body of a function gives something, and those it says are not its own. */
  #namesOf(info: FunctionInfo): { readonly own: ReadonlySet<string>; readonly borrowed: ReadonlySet<string> } {
    const known = this.#bound.get(info) ?? { own: new Set(namesBoundIn(info.fn.body)), borrowed: borrowedIn(info.fn.body) };
    this.#bound.set(info, known);
    return known;
  }

  // Places.

  moduleOf(file: string): Place {
    const known = this.#places.get(file);
    if (known !== undefined) return known;
    const reads = this.modules.readsOf(file) ?? { file, of: () => ({ kind: 'unread' }) as Meaning, isFree: () => false, isLocal: () => false };
    const place: Place = { file, reads };
    this.#places.set(file, place);
    return place;
  }

  placeIn(owner: ClassInfo): Place {
    const known = this.#places.get(owner.id);
    if (known !== undefined) return known;
    const place: Place = { file: owner.file, reads: owner.reads, owner };
    this.#places.set(owner.id, place);
    return place;
  }

  /** A function as it runs with nobody known to call it. */
  placeOf(info: FunctionInfo): Place {
    const known = this.#places.get(info.id);
    if (known !== undefined) return known;
    const place: Place = { file: info.file, reads: info.reads, info };
    this.#places.set(info.id, place);
    return place;
  }

  /** A function as one call runs it. */
  placeOfCall(info: FunctionInfo, { call, place }: Called, self?: Thing): Place {
    return this.#placeWith(info, this.#handedTo(call, place), self);
  }

  /** A function as it runs on an object, handed these: one place for the same of each, so that nothing is read twice in it. */
  #placeWith(info: FunctionInfo, given: Made | undefined, self: Thing | undefined): Place {
    if (given === undefined && self === undefined) return this.placeOf(info);
    const key = `${info.id} ${given === undefined ? '' : this.#numberOf(given)} ${self === undefined ? '' : this.#idOf(self)}`;
    const known = this.#ran.get(key);
    if (known !== undefined) return known;
    const place: Place = { ...this.placeOf(info), ...(given === undefined ? {} : { given }), ...(self === undefined ? {} : { self }) };
    this.#ran.set(key, place);
    return place;
  }

  #numberOf(of: object): number {
    const known = this.#numbers.get(of);
    if (known !== undefined) return known;
    this.#count += 1;
    this.#numbers.set(of, this.#count);
    return this.#count;
  }

  /** The same for two things only where they are the same in everything, what they were made with included. */
  #idOf(thing: Thing): string {
    if (thing.is === 'class') return `class ${thing.info.id} ${String(thing.isOpen)}`;
    if (thing.is !== 'object' || thing.within !== undefined) return String(this.#numberOf(thing));
    return `object ${thing.info.id} ${thing.made === undefined ? '' : this.#numberOf(thing.made)} ${String(thing.isExact)} ${String(thing.isOpen)}`;
  }

  /**
   * What a call hands a function or a class of the service. A call that is
   * already on the way here is one that runs inside itself, `Node(key)` in
   * what makes a node: each time round it may be handed something else.
   */
  #handedTo(call: CallExpression, place: Place): Made {
    const own = this.#handed.get(place) ?? new Map<CallExpression, Made>();
    this.#handed.set(place, own);
    const known = own.get(call);
    if (known !== undefined) return known;
    const self = place.self?.is === 'object' ? place.self.made?.via : undefined;
    const via = new Set([...(place.given?.via ?? []), ...(self ?? [])]);
    const made: Made = via.has(call) || via.size >= MAX_VIA ? ANYTHING : { ...handedBy(call, place), via: via.add(call) };
    own.set(call, made);
    return made;
  }

  /** The functions written in one. */
  nestedIn({ id }: FunctionInfo): readonly FunctionInfo[] {
    if (this.#nested === undefined) {
      this.#nested = new Map();
      for (const each of this.functions) {
        if (each.outer === undefined) continue;
        const beside = this.#nested.get(each.outer.id);
        if (beside === undefined) this.#nested.set(each.outer.id, [each]);
        else beside.push(each);
      }
    }
    return this.#nested.get(id) ?? [];
  }

  /**
   * The calls of a function that are seen, and the object each is made on. A
   * call that may be on one of several objects is there once for each of them
   * that runs the function: they may keep other things. One of them that is
   * not known is there as that.
   */
  callersOf(info: FunctionInfo): readonly Caller[] {
    return (this.#calls.get(info.fn.name) ?? []).flatMap((each) => this.asking.ask<readonly Caller[]>(() => this.#callersBy(info, each), [{ ...each, isUnsure: true }]));
  }

  #callersBy(info: FunctionInfo, called: Called): readonly Caller[] {
    const { callee } = called.call;
    if (callee.kind === 'attribute' && isSuper(callee.object)) return this.#fromBelow(info, called);
    const isIt = (each: Thing): each is Extract<Thing, { is: 'function' }> => each.is === 'function' && each.info.id === info.id;
    const one = this.of(callee, called.place);
    const other = (is: boolean): Pick<Caller, 'mayRunOther'> => (is ? { mayRunOther: true } : {});
    if (callee.kind !== 'attribute' || one.is === 'function') {
      if (!isIt(one)) return [];
      const { self } = one;
      return self === undefined ? [called] : this.#selvesOf(info, self, self).map((each): Caller => ({ ...called, self: each, ...other(this.#mayRunOther(info, self)) }));
    }
    const all = this.#eachOf(callee.object, called.place).map((on) => ({ on, self: this.attributesOf(on, callee.name).find(isIt)?.self }));
    const found = all.flatMap(({ on, self }) => (self === undefined ? [] : this.#selvesOf(info, on, self)));
    const isMore = found.length > 0 && all.some(({ on }) => on.is === 'unread');
    const isOther = all.some(({ on, self }) => (self === undefined ? on.is !== 'none' && on.is !== 'unread' : this.#mayRunOther(info, on)));
    return [...found, ...(isMore ? [UNREAD] : [])].map((self): Caller => ({ ...called, self, ...other(isOther) }));
  }

  /** Whether a thing may be of a class that has a method of its own under this name. */
  #mayRunOther(info: FunctionInfo, on: Thing): boolean {
    if ((on.is !== 'object' && on.is !== 'class') || !this.#isOpen(on)) return false;
    return [on.info, ...this.usedUnder(on.info)].some((each) => this.isUsed(each) && this.#memberOf(each, info.fn.name)?.id !== info.id);
  }

  /** What a method runs on, where it is called on a thing: each object there may be of it. */
  #selvesOf(info: FunctionInfo, on: Thing, self: Thing): readonly Thing[] {
    if ((self.is !== 'object' && self.is !== 'class') || (on.is !== 'object' && on.is !== 'class')) return [self];
    const isOfClass = self.is === 'class';
    if (!this.#isOpen(on)) return isOfClass || self.made !== undefined || self.within !== undefined ? [self] : this.#objectsOf([on.info]);
    const used = [on.info, ...this.usedUnder(on.info)].filter((each) => this.isUsed(each) && this.#memberOf(each, info.fn.name)?.id === info.id);
    // Which of so many it is of says nothing.
    if (used.length === 0 || used.length > MAX_WAYS * 4) return [isOfClass ? { is: 'class', info: on.info, isOpen: true } : { is: 'object', info: on.info }];
    return isOfClass ? used.map((each) => ({ is: 'class', info: each })) : this.#objectsOf(used);
  }

  /** An object of each of these classes, or each that is seen made where those are few. */
  #objectsOf(classes: readonly ClassInfo[]): readonly Thing[] {
    const all = classes.flatMap((each): readonly Thing[] => {
      const makings = this.#makingsOf(each);
      return makings.length < 2 ? [{ is: 'object', info: each, isExact: true }] : makings.map((made) => ({ is: 'object', info: each, made }));
    });
    return all.length <= Math.max(MAX_WAYS, classes.length) ? all : classes.map((each) => ({ is: 'object', info: each, isExact: true }));
  }

  /** The things a call may be on, where that is no one thing: what several ways say, or what a loop goes through. */
  #eachOf(on: Expression, place: Place): readonly Thing[] {
    const thing = this.of(on, place);
    if (thing.is !== 'unread') return [thing];
    if (thing.types !== undefined) return [...thing.types, ...(thing.types.length < MAX_WAYS ? [] : [UNREAD])];
    // `for kind in KINDS: kind().go()`.
    if (on.kind === 'call') return this.#eachOf(on.callee, place).map((each) => (each.is === 'class' ? { is: 'object', info: each.info, made: this.#handedTo(on, place) } : UNREAD));
    const body = place.info === undefined ? this.bodies.get(place.file) : place.info.fn.body;
    const list = on.kind === 'name' && body !== undefined ? loopedOver(body, on) : undefined;
    return list === undefined ? [thing] : this.#itemsIn(list, { ...place, shadowed: new Set() });
  }

  /** What is in a list that is written out, or in the values of a dict; and something else where it may be added to. */
  #itemsIn(list: Expression, place: Place): readonly Thing[] {
    const isValues = list.kind === 'call' && list.callee.kind === 'attribute' && list.callee.name === 'values' && list.args.length === 0;
    if (isValues) {
      const on = this.of(list.callee.object, place);
      if (on.is !== 'dict') return [UNREAD];
      return [...on.value.entries.map(({ key, value }) => (key === undefined ? UNREAD : this.of(value, on.place))), ...(this.#isTouched(on, list.callee.object, place) ? [UNREAD] : [])];
    }
    const ways = list.kind === 'name' ? this.waysTo(list, place) : [{ value: list, place }];
    const isLonger = list.kind === 'name' && this.modules.survey.isChanged(list.id);
    const items = ways.flatMap((each): readonly Thing[] => {
      if (each === undefined || each === 'handed' || (each.value.kind !== 'list' && each.value.kind !== 'tuple' && each.value.kind !== 'set')) return [UNREAD];
      return each.value.items.map((item) => (item.kind === 'starred' ? UNREAD : this.of(item, each.place)));
    });
    return [...items, ...(isLonger ? [UNREAD] : [])];
  }

  /** `super().items()`: once for each class whose object comes by it, since the classes above are in another order for each. */
  #fromBelow(info: FunctionInfo, called: Called): readonly Caller[] {
    const from = called.place.info;
    const { owner } = from ?? {};
    if (from === undefined || owner === undefined) return [];
    const isOfClass = from.marks.includes('classmethod');
    const used = [owner, ...this.usedUnder(owner)].filter((each) => {
      if (!this.isUsed(each)) return false;
      const own = this.#memberOf(each, from.fn.name);
      const isRun = own !== undefined && (own.id === from.id || asksAbove(own));
      return isRun && this.aboveOf(info.fn.name, { ...called.place, self: isOfClass ? { is: 'class', info: each } : { is: 'object', info: each, isExact: true } })?.info.id === info.id;
    });
    if (used.length > MAX_WAYS * 4) return [{ ...called, self: isOfClass ? { is: 'class', info: owner, isOpen: true } : { is: 'object', info: owner } }];
    const selves: readonly Thing[] = isOfClass ? used.map((each) => ({ is: 'class', info: each })) : this.#objectsOf(used);
    return selves.map((self): Caller => ({ ...called, self }));
  }

  /** Whether an object has a method of the service under a name, whichever of its classes it is of; so too where that is not known. */
  hasMethod(on: Thing, name: string): boolean {
    return this.attributesOf(on, name).some((each) => each.is === 'function' || each === SPENT);
  }

  // What a thing is.

  of(expression: Expression, place: Place): Thing {
    const had = this.#known.get(place)?.get(expression);
    if (had !== undefined && had.rests === undefined) return had.value;
    return this.asking.ask(
      () => this.#asked(expression, place, () => this.#read(expression, place)),
      SPENT,
      () => this.#known.get(place)?.set(expression, { value: SPENT, rests: undefined }),
    );
  }

  /** Works out what something in a place is. One that asks for itself is not read, there. */
  #asked(key: unknown, place: Place, read: () => Thing): Thing {
    const known: Keep<unknown, Thing> = this.#known.get(place) ?? new Map();
    this.#known.set(place, known);
    if (this.#depth >= MAX_DEPTH && !known.has(key)) {
      this.asking.rest();
      return UNREAD;
    }
    this.asking.spend();
    this.#depth += 1;
    try {
      return this.asking.kept(known, key, read, UNREAD);
    } finally {
      this.#depth -= 1;
    }
  }

  #read(expression: Expression, place: Place): Thing {
    switch (expression.kind) {
      case 'string':
        return expression.bytes ? UNREAD : textThing(expression.value);
      case 'fstring':
        return together(expression.parts.flatMap((part): readonly Part[] => (typeof part === 'string' ? [{ is: 'text', text: part }] : part.kind === 'other' && part.what === 'FormatReplacement' ? [HOLE] : partsOf(shownAs(this.of(part, place))))));
      case 'number':
      case 'constant': {
        const read = literalOf(expression);
        return read === null ? NONE : typeof read === 'number' ? numberThing(read) : UNREAD;
      }
      case 'name':
        return this.#name(expression, place);
      case 'attribute':
        return this.#attribute(expression, place);
      case 'subscript':
        return this.#subscript(expression, place);
      case 'dict':
        return { is: 'dict', value: expression, place };
      case 'await':
      case 'named':
        return this.of(expression.value, place);
      case 'call':
        return this.#called(expression, place);
      case 'binary':
        return this.#binary(expression, place);
      case 'other': {
        const [yes, test, no] = expression.children;
        const made = /^(Dictionary|Array|Set)Comprehension/.exec(expression.what)?.[1];
        if (made !== undefined) return { is: 'unread', type: `builtins.${made === 'Dictionary' ? 'dict' : made === 'Set' ? 'set' : 'list'}` };
        if (expression.what !== 'ConditionalExpression' || yes === undefined || test === undefined || no === undefined) return UNREAD;
        const [given, otherwise] = [this.of(yes, place), this.of(no, place)];
        // `url if url else "http://orders"` is `url or "http://orders"`.
        const asked = this.of(test, place);
        return settingIn(given) !== undefined && keyOf(asked) === keyOf(given) ? this.#either(given, otherwise) : agreed([given, otherwise]);
      }
      default:
        return UNREAD;
    }
  }

  #name(expression: Extract<Expression, { kind: 'name' }>, place: Place): Thing {
    const { id } = expression;
    if (place.shadowed?.has(id) === true) return UNREAD;
    const local = place.info === undefined ? undefined : this.#local(id, expression, place, place.info);
    if (local !== undefined) return local;
    if (place.owner !== undefined && place.info === undefined) {
      const own = this.#inBody(place.owner, id);
      if (own !== undefined) return own;
    }
    return this.#ofModule(id, place, expression);
  }

  /**
   * What a name a module gives more than one value may be at the line that asks,
   * where that is not what it is once all of the module ran. A line of the
   * module, a decorator and a default read what was there by then. A function
   * reads what there is when it runs, which is once the module has run, or
   * sooner where a line of the module calls it.
   *
   * One that is imported and something else as well is always asked here: who
   * goes on through its import would pass over the line and the branch.
   */
  #waysAt(name: string, { file, info, owner, reads }: Place, at: Position | undefined): readonly Definition[] | undefined {
    const body = this.bodies.get(file);
    if (body === undefined || reads.isLocal(name)) return undefined;
    const isMixed = this.modules.isMixed(file, name);
    if (!isMixed && (this.#timesIn(file).get(name) ?? 0) < 2) return undefined;
    const after = this.#leftBy(file, name);
    const last = isMixed && after.length > 0 ? after : undefined;
    const from = info === undefined ? at : this.#earliestOf(info);
    if (from === undefined || (owner !== undefined && isInFunction(body, from))) return last;
    const isLater = info !== undefined || this.#lambdasIn(file).has(`${from.line}:${from.column}`);
    const here = isLater ? definitionsSince(body, name, from) : definitionsAt(body, name, from, isMixed ? undefined : MAX_WAYS + 2);
    const ways = this.#readStars(here, file, name).filter(({ how }) => how !== 'before');
    if (ways.length === 0) return last;
    return ways.length === after.length && ways.every((each) => after.some((other) => isSameDefinition(each, other))) ? last : ways;
  }

  /** What a name of a module may be once all of it ran. */
  #leftBy(file: string, name: string): readonly Definition[] {
    return this.#readStars(definitionsAfter(this.bodies.get(file) ?? [], name), file, name).filter(({ how }) => how !== 'before');
  }

  /** The same definitions with what each `import *` brings in its place: the name, nothing, or something that is not read. */
  #readStars(all: readonly Definition[], file: string, name: string): readonly Definition[] {
    if (!all.some(({ how }) => how === 'starred')) return all;
    const found = new Map<unknown, Definition>();
    const seen = new Set<Definition>();
    const left = [...all].reverse();
    while (left.length > 0) {
      const each = left.pop();
      if (each === undefined || seen.has(each)) continue;
      seen.add(each);
      if (each.how !== 'starred') {
        found.set(each.how === 'imported' ? each.path : each, each);
        continue;
      }
      const brings = this.modules.starBrings(each.path, name, file);
      const path = `${each.path}${each.path.endsWith('.') ? '' : '.'}${name}`;
      if (brings === 'brings') found.set(path, { how: 'imported', path });
      else if (brings === 'may') found.set(each, { how: 'lost' });
      if (brings !== 'brings' || this.#mayLack(each.path, file, name)) left.push(...each.to);
    }
    return [...found.values()];
  }

  /** Whether a module that binds a name may have run without doing so: in a branch, or in a `try`. */
  #mayLack(path: string, file: string, name: string): boolean {
    const [source] = this.modules.locate(path, file);
    if (source === undefined) return true;
    const key = `${source.file} ${name}`;
    const known = this.#lacks.get(key);
    if (known !== undefined) return known;
    // Two modules that import all of each other say nothing more the second time round.
    this.#lacks.set(key, false);
    const lacks = this.#readStars(definitionsAfter(this.bodies.get(source.file) ?? [], name), source.file, name).some(({ how }) => how === 'before');
    this.#lacks.set(key, lacks);
    return lacks;
  }

  /** How often a module binds each of its names. */
  #timesIn(file: string): ReadonlyMap<string, number> {
    const known = this.#times.get(file);
    if (known !== undefined) return known;
    const times = new Map<string, number>();
    for (const name of namesBoundIn(this.bodies.get(file) ?? [])) times.set(name, (times.get(name) ?? 0) + 1);
    this.#times.set(file, times);
    return times;
  }

  /** Where each name inside a lambda of a module is, which reads it later than its line. */
  #lambdasIn(file: string): ReadonlySet<string> {
    const known = this.#lambdas.get(file);
    if (known !== undefined) return known;
    const found = new Set<string>();
    walk(this.bodies.get(file) ?? [], (node) => {
      if (isStatement(node) || node.kind !== 'other' || node.what !== 'LambdaExpression') return true;
      walk(node.children, (inner) => void (inner.kind === 'name' && found.add(`${inner.line}:${inner.column}`)));
      return false;
    });
    this.#lambdas.set(file, found);
    return found;
  }

  /** The first line of its module that may run a function, itself or through others of the module; none where only what comes later does. */
  #earliestOf(info: FunctionInfo): Position | undefined {
    const known = this.#earliest.get(info.file) ?? this.#findEarliest(info.file);
    this.#earliest.set(info.file, known);
    let first: Position | undefined;
    for (let each: FunctionInfo | undefined = info; each !== undefined; each = each.outer) {
      const at = known.get(each.id);
      if (at !== undefined && (first === undefined || isBefore(at, first))) first = at;
    }
    return first;
  }

  /** By the last of the name a call has, whatever it is on: one too many only makes less of what is read certain. */
  #findEarliest(file: string): ReadonlyMap<string, Position> {
    const named = new Map<string, FunctionInfo[]>();
    for (const each of this.functions) {
      if (each.file !== file) continue;
      const name = each.fn.name === '__init__' && each.owner !== undefined ? each.owner.name.slice(each.owner.name.lastIndexOf('.') + 1) : each.fn.name;
      named.set(name, [...(named.get(name) ?? []), each]);
    }
    const found = new Map<string, Position>();
    this.#names ??= new Set(this.functions.map(({ fn }) => fn.name));
    const isOwn = (by: string | undefined): boolean => by === undefined || this.#names?.has(by) === true || this.modules.homeOf(file, by) !== undefined;
    // In the order the lines run, so the first line that gets to a function is the earliest.
    for (const { name, at, by } of callsRunIn(this.bodies.get(file) ?? [])) {
      const left = isOwn(by) ? [name] : [];
      while (left.length > 0) {
        for (const each of named.get(left.pop() ?? '') ?? []) {
          if (found.has(each.id)) continue;
          found.set(each.id, at);
          for (const inner of callsRunIn(each.fn.body)) if (isOwn(inner.by)) left.push(inner.name);
        }
      }
    }
    return found;
  }

  /** A name of the function, or of one it is written in. */
  #local(name: string, at: Position | undefined, place: Place, info: FunctionInfo): Thing | undefined {
    const { body, parameters } = info.fn;
    const { own, borrowed } = this.#namesOf(info);
    const isBound = !borrowed.has(name) && own.has(name);
    const isParameter = parameters.some((each) => each.name === name);
    if (isBound || isParameter) {
      const all = !isBound ? [{ how: 'before' } as const] : at === undefined ? [...definitionsIn(body, name), ...(isParameter ? [{ how: 'before' } as const] : [])] : definitionsAt(body, name, at, MAX_WAYS + 2);
      const written = this.#defined(all, name, place, info);
      const later = (this.#rebound.get(`${info.id} ${name}`) ?? []).flatMap((inner) =>
        definitionsIn(inner.fn.body, name).map((each) => (each.how === 'value' ? this.of(each.value, this.placeOf(inner)) : UNREAD)),
      );
      return later.length === 0 ? written : agreed([written, ...later]);
    }
    if (info.outer === undefined) return undefined;
    // What is around a function is read as it is once all of it ran.
    return this.#local(name, undefined, this.placeOf(info.outer), info.outer);
  }

  /**
   * What a name was given, each where it is written: for what is made on more
   * than one line, `query = query.where(…)` (P441), where {@link of} says only
   * what all of them agree on. `undefined` stands for one no expression says,
   * and `handed` for what a parameter is called with, by nobody known.
   */
  givenTo({ id, line, column }: Extract<Expression, { kind: 'name' }>, place: Place): readonly (Located | 'handed' | undefined)[] {
    if (place.shadowed?.has(id) === true) return [undefined];
    let at: Position | undefined = { line, column };
    let here = place;
    for (let { info } = place; info !== undefined; info = info.outer) {
      const { body, parameters } = info.fn;
      const { own, borrowed } = this.#namesOf(info);
      const isBound = !borrowed.has(id) && own.has(id);
      const isParameter = parameters.some(({ name }) => name === id);
      if (isBound || isParameter) {
        const all: readonly Definition[] = !isBound ? [{ how: 'before' }] : at === undefined ? [...definitionsIn(body, id), { how: 'before' }] : definitionsAt(body, id, at);
        const handed: Located | 'handed' = (here.given === undefined ? undefined : this.#handedFor(id, here.given, info)) ?? 'handed';
        const written = all.flatMap((each) => (each.how === 'before' ? (isParameter ? [handed] : []) : [each.how === 'value' ? { value: each.value, place: here } : undefined]));
        return this.#rebound.has(`${info.id} ${id}`) ? [...written, undefined] : written;
      }
      at = undefined;
      if (info.outer !== undefined) here = this.placeOf(info.outer);
    }
    return this.#givenInModule(id, place, { line, column });
  }

  /** The same without those that are `None`, which is what a name is before it is given anything. */
  waysTo(expression: Extract<Expression, { kind: 'name' }>, place: Place): readonly (Located | 'handed' | undefined)[] {
    return this.givenTo(expression, place).filter((each) => each === undefined || each === 'handed' || (each.value !== expression && this.of(each.value, each.place).is !== 'none'));
  }

  /**
   * What a name of the function itself may be at its line, as the ways there
   * left it, for what is made on many lines: {@link givenTo} writes all of
   * them out for each line that asks. `undefined` where another function has a
   * part in it, and that is to be asked there.
   */
  stateOf({ id, line, column }: Extract<Expression, { kind: 'name' }>, { info, shadowed }: Place): State | undefined {
    if (info === undefined || shadowed?.has(id) === true || this.#rebound.has(`${info.id} ${id}`)) return undefined;
    const { own, borrowed } = this.#namesOf(info);
    return own.has(id) && !borrowed.has(id) ? stateAt(info.fn.body, id, { line, column }) : undefined;
  }

  /** What a parameter is called with, `handed` where nobody known says; `undefined` for a name that is none. */
  handedOf(name: string, { info, given }: Place): Located | 'handed' | undefined {
    if (info?.fn.parameters.some((each) => each.name === name) !== true) return undefined;
    return (given === undefined ? undefined : this.#handedFor(name, given, info)) ?? 'handed';
  }

  #givenInModule(name: string, place: Place, at?: Position, steps = MAX_IMPORTS): readonly (Located | undefined)[] {
    const ways = place.reads.isFree(name) ? undefined : this.#waysAt(name, place, at);
    const home = ways !== undefined ? { file: place.file, name } : place.reads.isFree(name) || place.reads.isLocal(name) ? undefined : this.modules.homeOf(place.file, name);
    if (home === undefined || steps === 0) return [undefined];
    if (home.file !== place.file && this.modules.isMixed(home.file, home.name)) return this.#givenInModule(home.name, this.moduleOf(home.file), undefined, steps - 1);
    const later = [...(this.#globals.get(`${home.file} ${home.name}`) ?? []), ...this.#setInModule(home.file, home.name)].map(() => undefined);
    const written = (ways ?? this.#leftBy(home.file, home.name)).flatMap((each) => {
      const from = each.how === 'imported' ? this.modules.homeAt(each.path, home.file) : undefined;
      if (from !== undefined) return this.#givenInModule(from.name, this.moduleOf(from.file), undefined, steps - 1);
      return [each.how === 'value' ? { value: each.value, place: this.moduleOf(home.file) } : undefined];
    });
    return written.length === 0 ? [undefined] : [...written, ...later];
  }

  /** What an annotation says a value is: an object of a class here, or something of another package by its path. */
  typeOf(annotation: Expression, reads: Reads): Thing {
    return this.asking.ask(() => this.#ofType(annotation, reads, { is: 'unread' }), SPENT) ?? UNREAD;
  }

  /** `info` is the function the name is of; none where it is one of the module. */
  #defined(all: readonly Definition[], name: string, place: Place, info: FunctionInfo | undefined): Thing {
    const isParameter = info?.fn.parameters.some((each) => each.name === name) === true;
    // One of too many, whatever each of them is: a name a hundred lines go on from.
    if (all.filter(({ how }) => how !== 'before' || isParameter).length > MAX_WAYS) {
      const [among] = all.flatMap((each) => (each.how === 'value' && each.value.kind === 'call' ? senders(this.of(each.value, place)) : []));
      return among === undefined ? UNREAD : { is: 'unread', among: [among] };
    }
    const read = all.flatMap((each): Thing[] => {
      switch (each.how) {
        case 'value': {
          const found = this.of(each.value, place);
          // `redis: Redis = app.state.redis`: what is not read is what it is said to be.
          const typed = found.is === 'unread' && each.annotation !== undefined ? this.#ofType(each.annotation, place.reads, found) : undefined;
          return [typed?.is === 'unread' && typed.type !== undefined && OF_BROKER.test(typed.type) ? typed : found];
        }
        case 'added': {
          const to = this.#asked(each.to, place, () => this.#defined(each.to, name, place, info));
          return [added(to, this.of(each.value, place))];
        }
        case 'part': {
          const { value } = each;
          const item = value.kind === 'tuple' || value.kind === 'list' ? value.items[each.at] : undefined;
          return [item === undefined || (value.kind === 'tuple' && value.items.some(({ kind }) => kind === 'starred')) ? UNREAD : this.of(item, place)];
        }
        case 'imported':
          return [this.#imported(each.path, place.file)];
        case 'before':
          return isParameter && info !== undefined ? [this.#parameter(name, place, info)] : [];
        case 'lost':
          // The function that stands in for one that could not be imported.
          return [(info === undefined && each.by !== undefined && this.modules.isMixed(place.file, name) ? this.#stated.get(each.by) : undefined) ?? UNREAD];
        default:
          return [UNREAD];
      }
    });
    return agreed(read);
  }

  /** What an import of a module brings, as that is once the other module ran. */
  #imported(path: string, file: string): Thing {
    const home = this.modules.homeAt(path, file);
    return home === undefined ? this.#ofMeaning({ kind: 'import', path, file }) : this.#ofHome(home);
  }

  #ofHome({ file, name }: Home): Thing {
    const place = this.moduleOf(file);
    return this.#asked(`module ${name}`, place, () => this.#ofModule(name, place));
  }

  /** `names.topic`, where `names` is imported: `names.topic` of that module, or what the thing it is has under that name. */
  #importedOn(path: string, names: readonly string[], file: string): Thing {
    const name = names.at(-1);
    if (name === undefined) return this.#imported(path, file);
    const whole = [path, ...names].join(path.endsWith('.') ? '' : '.');
    return this.modules.locate(whole, file).length > 0 || this.modules.homeAt(whole, file) !== undefined ? this.#imported(whole, file) : this.attributeOf(this.#importedOn(path, names.slice(0, -1), file), name);
  }

  #parameter(name: string, place: Place, info: FunctionInfo): Thing {
    const { parameters } = info.fn;
    const [first] = parameters;
    if (isMethodOf(info) && first?.name === name && info.owner !== undefined) {
      if (info.marks.includes('classmethod') || info.fn.name === '__new__') return place.self?.is === 'class' ? place.self : { is: 'class', info: place.self?.is === 'object' ? place.self.info : info.owner, isOpen: true };
      return place.self ?? { is: 'object', info: info.owner, isOpen: true };
    }
    const parameter = parameters.find((each) => each.name === name);
    if (parameter === undefined || parameter.kind.endsWith('rest')) return UNREAD;
    const { given } = place;
    if (given !== undefined) {
      const handed = this.#handedFor(name, given, info);
      if (handed !== undefined) {
        const read = this.of(handed.value, handed.place);
        // `None` handed for something typed is its absence, and an annotation is no more than that.
        return read.is === 'unread' ? this.#typed(parameter, info, read) : read;
      }
      // What it is annotated with holds for whatever it is.
      if (given.isOpen) return this.#typed(parameter, info, given === ANYTHING ? BY_ANYONE : { is: 'unread' });
    }
    const depends = info.dependsOf(name);
    const [only] = depends;
    if (only !== undefined) {
      const read = depends.length === 1 ? this.#depends(only) : UNREAD;
      if (read.is !== 'unread' || read.type !== undefined) return read;
      // What it is annotated with says so much where what it depends on does not: `session: Session = Depends(get_session)`.
      const typed = this.#typed(parameter, info, { is: 'unread' });
      return typed.is === 'unread' && (typed.type !== undefined || typed.types !== undefined) ? typed : read;
    }
    if (given !== undefined && parameter.default !== undefined) return this.of(parameter.default, this.#around(info));
    return this.#typed(parameter, info, { is: 'unread', asked: { name, of: info.id } });
  }

  /** What a call hands a parameter, where it is known to hand it any. */
  #handedFor(name: string, given: Made, info: FunctionInfo): Located | undefined {
    const placed = (isMethodOf(info) ? info.fn.parameters.slice(1) : info.fn.parameters).filter(({ kind }) => kind.startsWith('positional'));
    const at = placed.findIndex((each) => each.name === name);
    return given.named.get(name) ?? (at === -1 || given.placed.slice(0, at + 1).some(({ value }) => value.kind === 'starred') ? undefined : given.placed[at]);
  }

  /** Where the defaults of a function are read. */
  #around({ outer, owner, file }: FunctionInfo): Place {
    return outer !== undefined ? this.placeOf(outer) : owner !== undefined ? this.placeIn(owner) : this.moduleOf(file);
  }

  /** What a parameter depends on gives. */
  #depends({ on }: Dependency): Thing {
    if (on === undefined) return UNREAD;
    const maker = this.#ofMeaning(on);
    if (maker.is === 'function' || maker.is === 'class') return this.#run(maker, NOTHING);
    const called = maker.is === 'object' ? this.attributeOf(maker, '__call__') : UNREAD;
    return called.is === 'function' ? this.#run(called, NOTHING) : UNREAD;
  }

  /** A thing only an annotation says something of: an object of a class here, or a client whose address is not known. */
  #typed({ annotation }: FunctionStatement['parameters'][number], info: FunctionInfo, otherwise: Extract<Thing, { is: 'unread' }>): Thing {
    if (annotation === undefined) return otherwise;
    return this.#ofType(annotation, info.reads, otherwise) ?? otherwise;
  }

  #ofType(annotation: Expression, reads: Reads, otherwise: Extract<Thing, { is: 'unread' }>, steps = MAX_IMPORTS): Thing | undefined {
    if (steps === 0) return undefined;
    if (annotation.kind === 'binary' && annotation.operator === '|') return this.#ofTypes([annotation.left, annotation.right], reads, otherwise, steps);
    if (annotation.kind === 'subscript') {
      const [first] = annotation.indexes;
      const name = lastOf(annotation.object);
      if (first !== undefined && (name === 'Optional' || name === 'Annotated')) return this.#ofType(first, reads, otherwise, steps);
      if (name === 'Union') return this.#ofTypes(annotation.indexes.flatMap((each) => (each.kind === 'tuple' ? each.items : [each])), reads, otherwise, steps);
      const whole = this.#ofType(annotation.object, reads, otherwise, steps);
      return whole?.is === 'unread' ? whole : undefined;
    }
    if (annotation.kind === 'string') {
      const { value, line, column } = annotation;
      if (/^\w+$/.test(value)) return this.#ofType({ kind: 'name', id: value, line, column }, reads, otherwise, steps);
      const inside = annotation.bytes || !/^[\w\s.,|[\]"']+$/.test(value) ? undefined : expressionOf(value, line);
      return inside === undefined ? undefined : this.#ofType(inside, reads, otherwise, steps - 1);
    }
    if (annotation.kind !== 'name' && annotation.kind !== 'attribute') return undefined;
    if (annotation.kind === 'name' && reads.isFree(annotation.id)) return annotation.id === 'object' ? undefined : { ...otherwise, type: `builtins.${annotation.id}` };
    const found = this.modules.follow(reads.of(annotation));
    const type = found.kind === 'annotated' ? (found.type === undefined ? undefined : this.modules.follow(found.type)) : found;
    if (type?.kind === 'class') return { is: 'object', info: type.info };
    // `AsyncSession = NewType("AsyncSession", …)`: one of them is what it is made of.
    const made = this.of(annotation, this.moduleOf(reads.file));
    const base = made.is === 'made' && NEW_TYPE.test(made.path) ? made.call.args[1] : undefined;
    if (base !== undefined && made.is === 'made') return this.#ofType(base, made.place.reads, otherwise, steps - 1);
    if (type?.kind !== 'import') {
      // `Database = Session | AsyncSession`, and the same as text.
      const path = pathOf(annotation);
      const said = path === undefined || reads.isLocal(path.split('.')[0] ?? '') ? undefined : this.modules.valueOf(reads.file, path);
      const isAlias = said !== undefined && (said.value.kind === 'subscript' || said.value.kind === 'binary' || said.value.kind === 'string');
      return isAlias ? this.#ofType(said.value, this.moduleOf(said.file).reads, otherwise, steps - 1) : undefined;
    }
    const library = CLIENTS.get(type.path);
    if (library !== undefined) return { is: 'client', library, base: otherwise, isTest: false };
    return /^typing(_extensions)?\./.test(type.path) || !this.modules.isOutside(type) ? undefined : { ...otherwise, type: type.path };
  }

  /** `Session | AsyncSession`: the one of them there is beside `None`, or something that is one of them. */
  #ofTypes(all: readonly Expression[], reads: Reads, otherwise: Extract<Thing, { is: 'unread' }>, steps: number): Thing | undefined {
    const some = all.filter((each) => literalOf(each) !== null);
    const [only] = some;
    if (only !== undefined && some.length === 1) return this.#ofType(only, reads, otherwise, steps);
    const found = some.map((each) => this.#ofType(each, reads, otherwise, steps));
    const known = found.flatMap((each): readonly Thing[] => (each === undefined ? [] : each.is === 'unread' && each.types !== undefined ? each.types : [each]));
    // What sends is told from what does not, so that a call on it is no call that is passed over.
    if (known.some((each) => senders(each).length > 0)) return agreed([...known, ...(found.includes(undefined) ? [otherwise] : [])]);
    // `int | str` is as good as nothing said.
    return known.some(saysMore) ? { ...otherwise, types: known } : undefined;
  }

  /** What a name is once the module it is of has run. */
  #ofModule(name: string, place: Place, at?: Position): Thing {
    if (place.reads.isFree(name)) return { is: 'package', path: `builtins.${name}` };
    const ways = this.#waysAt(name, place, at);
    if (ways !== undefined) return agreed([this.#defined(ways, name, this.moduleOf(place.file), undefined), ...this.#laterIn(place.file, name)]);
    const home = place.reads.isLocal(name) ? undefined : this.modules.homeOf(place.file, name);
    if (home !== undefined && home.file !== place.file && this.modules.isMixed(home.file, home.name)) return this.#ofHome(home);
    const written = home === undefined ? undefined : this.modules.valueOf(home.file, home.name);
    const later = this.#laterIn(home?.file ?? place.file, home?.name ?? name, home !== undefined);
    if (written !== undefined) return agreed([this.of(written.value, this.moduleOf(written.file)), ...later]);
    const several = home === undefined ? [] : this.#severalOf(home.file, home.name);
    // `host, topic = read()` is something as well, beside what a function gives it later.
    const isElse = home !== undefined && several.length === 0 && later.length > 0 && this.#leftBy(home.file, home.name).length > 0;
    if (several.length + later.length > 0) return agreed([...(isElse ? [this.#defined(this.#leftBy(home.file, home.name), home.name, this.moduleOf(home.file), undefined)] : several), ...later]);
    return this.#ofMeaning(place.reads.of({ kind: 'name', id: name, line: 1, column: 1 }));
  }

  /** What a name of a module is given at a time no line says: by a function that calls it `global`, and from another module. */
  #laterIn(file: string, name: string, isBound = true): readonly Thing[] {
    return [
      ...(this.#globals.get(`${file} ${name}`) ?? []).flatMap(({ info, name: own }) => definitionsIn(info.fn.body, own).map((each) => (each.how === 'value' ? this.of(each.value, this.placeOf(info)) : UNREAD))),
      ...(isBound ? this.#setInModule(file, name) : []),
    ];
  }

  /** What a name of a module may be once all of it ran, where it is given a value more than once or in a branch. */
  #severalOf(file: string, name: string): readonly Thing[] {
    const all = this.#leftBy(file, name);
    if (!all.some(({ how }) => how === 'value') || all.some(({ how }) => how === 'imported')) return [];
    return all.map((each) => (each.how === 'value' ? this.of(each.value, this.moduleOf(file)) : UNREAD));
  }

  /** `config.URL = …` from another module. */
  #setInModule(file: string, name: string): readonly Thing[] {
    return this.#writes.of(name).flatMap(({ on, value, place }) => {
      const path = pathOf(on);
      const homes = path === undefined ? [] : this.modules.homesOf(place.file, `${path}.${name}`);
      return homes.some((home) => home.file === file && home.name === name) ? [value === undefined ? UNREAD : this.of(value, place)] : [];
    });
  }

  #ofMeaning(meaning: Meaning): Thing {
    const found = this.modules.follow(meaning);
    switch (found.kind) {
      case 'function':
        return { is: 'function', info: found.info };
      case 'class':
        return { is: 'class', info: found.info };
      case 'import':
        return this.modules.isOutside(found) ? { is: 'package', path: found.path } : UNREAD;
      case 'text':
        return textThing(found.text);
      case 'number': {
        const [only] = found.values;
        return found.values.length === 1 && only !== undefined ? numberThing(only) : UNREAD;
      }
      case 'instance': {
        const of = this.modules.follow(found.of);
        return of.kind === 'class' ? { is: 'object', info: of.info } : UNREAD;
      }
      default:
        return UNREAD;
    }
  }

  // Attributes.

  #attribute(expression: Extract<Expression, { kind: 'attribute' }>, place: Place): Thing {
    const { object, name } = expression;
    const path = pathOf(expression);
    const [front = ''] = path?.split('.') ?? [];
    const isLocal = place.shadowed?.has(front) === true || (place.info !== undefined && this.#isLocal(front, place.info));
    const isOfModule = path !== undefined && !isLocal && !place.reads.isLocal(front);
    const ways = isOfModule ? this.#waysAt(front, place, expression) : undefined;
    if (isOfModule && ways === undefined) {
      const written = this.modules.valueOf(place.file, path);
      if (written !== undefined) return this.#ofModule(written.name, this.moduleOf(written.file));
      const home = this.modules.homeOf(place.file, path);
      if (home !== undefined && this.modules.isMixed(home.file, home.name)) return this.#ofHome(home);
      const named = this.modules.follow(place.reads.of(expression));
      // `Order.paid()`: what `cls` is in it is the class it is called on, and not the one it is written in.
      const on = named.kind === 'function' && named.info.marks.includes('classmethod') ? this.of(object, place) : undefined;
      if (named.kind === 'function' && on?.is === 'class') return { is: 'function', info: named.info, self: on };
      if (named.kind === 'function' || named.kind === 'class') return this.#ofMeaning(named);
      // `names.topic`, which the module `names` gives more than once.
      if (home !== undefined) return this.#ofHome(home);
    }
    if (lastOf(object) === 'state') {
      const kept = this.#states.get(name) ?? [];
      if (kept.length > 0) return agreed(kept.map((each) => this.of(each.value, each.place)));
    }
    if (path !== undefined && ways?.some(({ how }) => how === 'imported') === true) return agreed([...this.#onEach(ways, path, this.moduleOf(place.file), undefined), ...this.#laterIn(place.file, front).map((each) => this.#behind(each, path))]);
    if (path !== undefined && isLocal && place.shadowed?.has(front) !== true) {
      const own = this.#importedIn(front, expression, place);
      if (own !== undefined) return agreed(this.#onEach(own.ways, path, own.place, own.info));
    }
    return this.attributeOf(this.of(object, place), name);
  }

  /** What a name a function imports is at a line of it, or of one inside it; `undefined` where it is no import. */
  #importedIn(name: string, at: Position, place: Place): { readonly ways: readonly Definition[]; readonly place: Place; readonly info: FunctionInfo } | undefined {
    let here: Position | undefined = at;
    for (let { info } = place; info !== undefined; info = info.outer) {
      const { own, borrowed } = this.#namesOf(info);
      if (borrowed.has(name) || info.fn.parameters.some((each) => each.name === name)) return undefined;
      if (own.has(name)) {
        const { body } = info.fn;
        const all = (here === undefined ? definitionsIn(body, name) : definitionsAt(body, name, here, MAX_WAYS + 2)).filter(({ how }) => how !== 'before');
        const ways = this.#rebound.has(`${info.id} ${name}`) ? [...all, { how: 'lost' } as const] : all;
        return ways.some(({ how }) => how === 'imported') ? { ways, place: info === place.info ? place : this.placeOf(info), info } : undefined;
      }
      here = undefined;
    }
    return undefined;
  }

  /** `names.topic`, where `names` is one module or another, or a thing of this one: what each of them has there. */
  #onEach(ways: readonly Definition[], path: string, place: Place, info: FunctionInfo | undefined): readonly Thing[] {
    const [front = '', ...names] = path.split('.');
    if (ways.length > MAX_WAYS) return [UNREAD];
    return ways.map((each) => (each.how === 'imported' ? this.#importedOn(each.path, names, place.file) : this.#behind(this.#defined([each], front, place, info), path)));
  }

  /** What is behind the first name of a dotted path, where that is this thing. */
  #behind(thing: Thing, path: string): Thing {
    return path.split('.').slice(1).reduce((at, name) => this.attributeOf(at, name), thing);
  }

  #isLocal(name: string, info: FunctionInfo): boolean {
    const { own, borrowed } = this.#namesOf(info);
    if (borrowed.has(name)) return false;
    if (info.fn.parameters.some((each) => each.name === name) || own.has(name)) return true;
    return info.outer !== undefined && this.#isLocal(name, info.outer);
  }

  /** What a thing has under a name, with all that sets it: in its class, in one built on that, and from outside. */
  attributeOf(on: Thing, name: string): Thing {
    if (on.is !== 'object' && on.is !== 'class') return this.asking.ask(() => agreed(this.attributesOf(on, name)), SPENT);
    return this.asking.ask(() => this.asking.kept(this.#attributes, `${this.#idOf(on)} ${name}`, () => this.#withWrites(on, name), UNREAD), SPENT);
  }

  #withWrites(on: Extract<Thing, { is: 'object' | 'class' }>, name: string): Thing {
    const found = agreed(this.attributesOf(on, name));
    const written = this.#writes.of(name);
    this.asking.spend(1 + (written.length >> 4));
    const named = written.filter((each) => this.#isAbout(each, on));
    // `setattr(one, key, value)` over names nobody reads sets what an object keeps, and is not taken to put a method in another's place.
    const isMethod = found.is === 'function' || this.#memberOf(on.info, name) !== undefined;
    const set = [...named, ...(isMethod ? [] : this.#anyOf(name).filter((each) => this.#isAbout(each, on)))];
    if (set.length === 0) return found;
    const all = set.map(({ value, place }) => (value === undefined ? UNREAD : this.of(value, place)));
    // A class that says nothing of it itself may have others built on it that do.
    const hasOne = this.#hasOwn(on, name) || (on.is === 'object' && this.#isDeclared(on.info, name)) || (this.#isOpen(on) && this.usedUnder(on.info).some((each) => this.#hasOwn({ is: 'class', info: each }, name)));
    const given = agreed([...(hasOne ? [found] : []), ...all]);
    return given.is === 'unread' ? { ...given, why: `${name} is set again from outside the object, and not to one thing that is read` } : given;
  }

  /** The same, each apart where the object may be of one of several classes, and nothing said of what is set from outside. */
  attributesOf(on: Thing, name: string): readonly Thing[] {
    if (on.is !== 'object' && on.is !== 'class') return this.asking.ask(() => [this.#attributeOf(on, name)], [SPENT]);
    return this.asking.ask(() => this.asking.kept(this.#apart, `${this.#idOf(on)} ${name}`, () => this.#ofEach(on, name), [UNREAD]), [SPENT]);
  }

  #ofEach(on: Extract<Thing, { is: 'object' | 'class' }>, name: string): readonly Thing[] {
    this.asking.spend();
    const under = this.#isOpen(on) ? (this.#under.get(on.info.id) ?? []) : [];
    if (!under.some((each) => this.#changes(each, on.info, name))) return [this.#attributeOf(on, name)];
    // One nobody is seen making is what the others are built on, unless none is.
    const all = [on.info, ...under];
    const used = all.filter((each) => this.isUsed(each));
    const among = (used.length > 0 ? used : all).filter((each) => this.#hasOwn({ is: 'class', info: each }, name) || this.#isDeclared(each, name) || each === on.info);
    const known = used.length > 0 || among.length === 1 ? among : among.filter((each) => this.#hasOwn({ is: 'class', info: each }, name));
    if (known.length === 0) return [UNREAD];
    // Which of so many it is of says nothing; what the maker is said to be handed may.
    if (known.length > MAX_WAYS * 4) return [BY_ANYONE, ...(on.is === 'object' ? [this.#attributeOf({ is: 'object', info: on.info, made: ANYTHING }, name)] : [])];
    return known.map((info) => this.#attributeOf(on.is === 'object' ? { is: 'object', info, isExact: true } : { is: 'class', info }, name));
  }

  /** Whether a thing may be of a class built on the one it is said to be of. */
  #isOpen(on: Extract<Thing, { is: 'object' | 'class' }>): boolean {
    return on.is === 'object' ? on.made === undefined && on.isExact !== true && on.within === undefined : on.isOpen === true;
  }

  /** The names the body of a class gives something, and those its methods keep in the object. */
  #givenBy(info: ClassInfo): { readonly own: ReadonlySet<string>; readonly kept: ReadonlySet<string> } {
    const known = this.#gives.get(info.id);
    if (known !== undefined) return known;
    const own = info.statement.body.flatMap((each) =>
      each.kind === 'function' || each.kind === 'class' ? [each.name] : each.kind === 'assignment' && each.value !== undefined ? each.targets.flatMap(namesIn) : [],
    );
    const kept = (this.#methods.get(info.id) ?? []).flatMap((method) => [...this.#setsOf(method).keys()]);
    const given = { own: new Set(own), kept: new Set(kept) };
    this.#gives.set(info.id, given);
    return given;
  }

  /** Whether a class has its own answer to a name of one it is built on: another value, or another way to make what is kept. */
  #changes(info: ClassInfo, above: ClassInfo, name: string): boolean {
    if (this.classes.orderOf(info) === undefined) return true;
    const [line, before] = [this.classes.lineOf(info), this.classes.lineOf(above)];
    // By the order Python looks them up in: another class it is built on may come first.
    const isOther = (gives: (each: ClassInfo) => boolean): boolean => line.find(gives) !== before.find(gives);
    if (isOther((each) => this.#givenBy(each).own.has(name)) || isOther((each) => this.#givenBy(each).kept.has(name))) return true;
    // With the same maker, it may be handed something else where it is made.
    return (before.some((each) => this.#givenBy(each).kept.has(name)) || this.#isDeclared(above, name)) && (isOther((each) => this.#givenBy(each).own.has('__init__')) || this.isUsed(info));
  }

  /** Whether an object is made with a field by its class, which has no maker of its own: a dataclass, a model. */
  #isDeclared(info: ClassInfo, name: string): boolean {
    return this.classes.declaredIn(info, name) !== undefined && this.#memberOf(info, '__init__') === undefined;
  }

  /** The method a class has under a name, by the order Python looks it up in; none where a class that is not read comes first. */
  #memberOf(info: ClassInfo, name: string): FunctionInfo | undefined {
    return this.#firstIn(this.classes.orderOf(info) ?? [], name);
  }

  #firstIn(order: Order, name: string): FunctionInfo | undefined {
    for (const each of order) {
      if (each === OUTSIDE) return undefined;
      const own = each.member(name);
      if (own?.kind === 'function') return own.info;
      if (own !== undefined) return undefined;
    }
    return undefined;
  }

  /**
   * The method `super()` leads to, where the class that runs is known for one:
   * the next in the order of that class, which may be no parent of the one the
   * call is written in.
   */
  aboveOf(name: string, { info, self }: Place): Extract<Thing, { is: 'function' }> | undefined {
    const owner = info?.owner;
    if (owner === undefined || (self?.is !== 'object' && self?.is !== 'class') || self.isOpen === true) return undefined;
    if (self.is === 'object' && self.made === undefined && self.isExact !== true) return undefined;
    const order = this.classes.orderOf(self.info) ?? [];
    const at = order.indexOf(owner);
    const found = at === -1 ? undefined : this.#firstIn(order.slice(at + 1), name);
    return found === undefined ? undefined : { is: 'function', info: found, self };
  }

  /**
   * Whether there may be an object of the class itself: it is made in sight,
   * handed over, kept somewhere, loaded, or said to be there. One that others
   * are built on is only named for them where nobody calls it or holds it. So
   * too while that is being found out.
   */
  isUsed(info: ClassInfo): boolean {
    return this.asking.kept(this.#used, info.id, () => this.#findUsed(info), true);
  }

  /** The classes built on one that an object of it may be of. */
  usedUnder(info: ClassInfo): readonly ClassInfo[] {
    return (this.#under.get(info.id) ?? []).filter((each) => this.isUsed(each));
  }

  /**
   * The class of an object a method is on in none of these calls of it: one
   * that is made and kept for others to call says something they do not.
   */
  unmetBy({ id, fn, owner, marks }: FunctionInfo, callers: readonly Caller[]): ClassInfo | undefined {
    if (owner === undefined || marks.includes('staticmethod') || marks.includes('classmethod')) return undefined;
    const met = new Set<string>();
    for (const { self } of callers) if (self?.is === 'object') met.add(keyOf(self.made === undefined ? { is: 'object', info: self.info } : self));
    return [owner, ...this.usedUnder(owner)].find((info) => {
      if (this.#memberOf(info, fn.name)?.id !== id || met.has(keyOf({ is: 'object', info }))) return false;
      const makings = this.#makingsOf(info);
      return makings.length === 0 ? this.isUsed(info) : makings.some((made) => !met.has(keyOf({ is: 'object', info, made })));
    });
  }

  #findUsed(info: ClassInfo): boolean {
    const isAbove = this.#under.has(info.id);
    // What it says of itself in its own body is said of any other.
    const isOwn = ({ place, how }: Mention): boolean => (how === 'said' || how === 'asked') && (isAbove || (place.info?.owner ?? place.owner)?.id === info.id);
    return this.#depended.has(info.id) || isKept(info.statement) || this.#mentionsOf(info).some((each) => !isOwn(each) && this.#isOf(each, info));
  }

  #mentionsOf(info: ClassInfo): readonly Mention[] {
    const last = lastIn(info.name);
    return (this.#aliases.get(last) ?? [last]).flatMap((name) => this.#mentions.get(name) ?? []);
  }

  /** Whether a name that is that of a class is of this one. */
  #isOf({ expression, place }: Mention, info: ClassInfo): boolean {
    this.asking.spend();
    const [front] = pathOf(expression)?.split('.') ?? [];
    const named = front === undefined || (place.info !== undefined && this.#isLocal(front, place.info)) ? undefined : this.modules.follow(place.reads.of(expression));
    if (named?.kind === 'class') return named.info.id === info.id;
    if (named?.kind === 'import' && this.modules.isOutside(named)) return false;
    const found = this.of(expression, place);
    return found.is === 'class' && found.info.id === info.id;
  }

  /** Whether anything in the service gives a thing the name, but from outside. */
  #hasOwn(on: Extract<Thing, { is: 'object' | 'class' }>, name: string): boolean {
    if (on.is === 'object' && on.made !== undefined && (on.made.named.has(name) || on.made.isOpen || on.made.placed.length > 0)) return true;
    return this.classes.lineOf(on.info).some((each) => {
      const { own, kept } = this.#givenBy(each);
      return own.has(name) || kept.has(name);
    }) || (on.is === 'object' && (on.within !== undefined || this.classes.isSettings(on.info)));
  }

  /** Whether something set from outside is set on this thing, or may be: on one of its class, where the two are not known apart. */
  #isAbout(write: Write, thing: Extract<Thing, { is: 'object' | 'class' }>): boolean {
    const subjects = this.#subjectsOf(write);
    if (subjects === 'unknown') return true;
    return subjects.some((found) => {
      if (found.is !== 'object' && found.is !== 'class') return false;
      if (found.info.id !== thing.info.id && !this.classes.lineOf(thing.info).includes(found.info) && !this.classes.lineOf(found.info).includes(thing.info)) return false;
      if (found.is === 'class') return this.classes.lineOf(thing.info).includes(found.info);
      if (thing.is === 'class') return false;
      return found.made === undefined || thing.made === undefined || keyOf(found) === keyOf(thing);
    });
  }

  /**
   * What sets an attribute of something that is read by a name that is worked
   * out as the program runs, where this may be the one. What each is on is
   * worked out once: it is asked of every attribute there is.
   */
  #anyOf(name: string): readonly Write[] {
    if (this.#any === undefined) {
      this.asking.rest();
      return [];
    }
    return this.#any.flatMap(({ write, names }) => (names === undefined || names.has(name) ? [write] : []));
  }

  #findAny(): readonly Write[] {
    return this.#writes.any.filter((write) => {
      const value = this.asking.ask<Subjects>(() => this.#findSubjects(write), 'unknown');
      this.#subjects.set(write, { value, rests: undefined });
      return value.length > 0;
    });
  }

  /** `for name, value in {"url": …}.items(): setattr(one, name, value)`: the names a write goes through, where they are written out. */
  #keysOf({ key, place }: Write): ReadonlySet<string> | undefined {
    const { info } = place;
    const body = info === undefined ? this.bodies.get(place.file) : info.fn.body;
    if (key?.kind !== 'name' || body === undefined || definitionsAt(body, key.id, key).some(({ how }) => how !== 'lost')) return undefined;
    const loops: Extract<Statement, { kind: 'for' }>[] = [];
    walk(body, (node) => {
      if (node.kind === 'for' && node.line <= key.line && key.line <= node.endLine && namesIn(node.target).includes(key.id)) loops.push(node);
    });
    const [loop, more] = loops;
    if (loop === undefined || more !== undefined) return undefined;
    const { target, iterable } = loop;
    const isItems = iterable.kind === 'call' && iterable.callee.kind === 'attribute' && iterable.callee.name === 'items' && iterable.args.length === 0;
    const named = isItems ? (target.kind === 'tuple' ? target.items[0] : undefined) : target;
    if (named?.kind !== 'name' || named.id !== key.id) return undefined;
    const from = isItems && iterable.callee.kind === 'attribute' ? iterable.callee.object : iterable;
    const items = from.kind === 'list' || from.kind === 'tuple' || from.kind === 'set' ? from.items : undefined;
    const thing = items === undefined ? this.of(from, place) : undefined;
    if (items === undefined && (thing?.is !== 'dict' || this.#isTouchedAnywhere(thing))) return undefined;
    // What is inside it does not matter here, and every name put in it since does.
    const done = from.kind === 'name' && info !== undefined && this.#isLocal(from.id, info) ? this.handling.of(place, from.id, new Set()) : undefined;
    if (done !== undefined && (done.isLost || done.isLonger === true || done.added.size > 0)) return undefined;
    const names = (items ?? (thing?.is === 'dict' ? thing.value.entries.map((each) => each.key) : [])).map((each) => (each === undefined ? undefined : literalOf(each)));
    return names.every((each) => typeof each === 'string') ? new Set(names as string[]) : undefined;
  }

  /** What a write from outside is on: what each caller hands over, where the function was handed it. */
  #subjectsOf(write: Write): Subjects {
    return this.asking.kept(this.#subjects, write, () => this.#findSubjects(write), 'unknown');
  }

  #findSubjects(write: Write): Subjects {
    return this.#handedAs(write.on, write.place)?.filter(({ is }) => is === 'object' || is === 'class' || is === 'client') ?? 'unknown';
  }

  /** What an expression of a function is, for each that calls it where it was handed over, and for each that calls those; nothing in the middle of finding those. */
  #handedAs(on: Expression, place: Place): readonly Thing[] | undefined {
    const found = this.of(on, place);
    const { info } = place;
    if (found.is !== 'unread' || info === undefined || found.asked?.of !== info.id) return [found];
    return this.#placesOf(info, MAX_CALLS)?.map((each) => this.of(on, each));
  }

  /** A function as each of its callers runs it. */
  #placesOf(info: FunctionInfo, left: number): readonly Place[] | undefined {
    return left === 0 ? [] : this.asking.kept(this.#ways, `${info.id} ${left}`, () => this.#findPlaces(info, left), undefined);
  }

  #findPlaces(info: FunctionInfo, left: number): readonly Place[] | undefined {
    const callers = this.asking.kept(this.#callers, info.id, () => (this.#calls.get(info.fn.name) ?? []).flatMap((each) => this.#callersBy(info, each)), undefined);
    const all = callers === undefined ? undefined : callersWithin(callers, MAX_WAYS * 4).callers.map((caller): readonly Place[] | undefined => {
      const own = this.placeOfCall(info, caller, caller.self);
      const { info: from } = caller.place;
      // One that hands over what it was handed itself is asked for as its own callers run it.
      const isHanding = from !== undefined && from !== info && from.fn.parameters.some(({ name }) => [...caller.call.args, ...caller.call.keywords.map(({ value }) => value)].some((each) => each.kind === 'name' && each.id === name));
      const further = isHanding ? this.#placesOf(from, left - 1) : [];
      return further === undefined ? undefined : [own, ...further.map((place) => this.placeOfCall(info, { call: caller.call, place }, caller.self))];
    });
    return all === undefined || all.includes(undefined) ? undefined : all.flatMap((each) => each ?? []).slice(0, MAX_WAYS * 8);
  }

  /** Whether a client is given another base after it is made. */
  isMoved(on: Thing, client: Thing): boolean {
    const key = keyOf(client);
    const isBy = (write: Write): boolean => {
      if (on.is === 'object' || on.is === 'class') return this.#isAbout(write, on);
      const subjects = this.#subjectsOf(write);
      return subjects === 'unknown' || subjects.some((found) => found.is === 'client' && keyOf(found) === key);
    };
    return this.asking.ask(() => [...this.#writes.of('base_url'), ...this.#anyOf('base_url')].some(isBy), true);
  }

  #attributeOf(on: Thing, name: string): Thing {
    switch (on.is) {
      case 'package':
        return { is: 'package', path: `${on.path}.${name}` };
      case 'client':
        return name === 'base_url' ? on.base : { is: 'unread', type: `${on.library}.Client.${name}` };
      case 'class': {
        const found = this.#ofClass(on.info, name);
        return found?.is === 'function' && found.info.marks.includes('classmethod') ? { ...found, self: on } : (found ?? UNREAD);
      }
      case 'value':
        return name === 'value' ? { is: 'value', parts: on.parts, ...(on.isNumber === true ? { isNumber: true } : {}) } : UNREAD;
      case 'object':
        return name === '__class__' ? this.#classOf(on) : this.#ofObject(on, name);
      default:
        if (on.is === 'made') return { is: 'unread', type: `${on.path}.${name}` };
        return on.is === 'unread' ? { is: 'unread', ...(on.among === undefined ? {} : { among: on.among.map((each) => pathOn(each, `.${name}`)) }), ...(on.asked === undefined ? {} : { asked: on.asked }), ...(on.type === undefined ? {} : { type: pathOn(on.type, `.${name}`) }), ...(on.why === undefined ? {} : { why: on.why }) } : UNREAD;
    }
  }

  /** The variable a field of the settings is read from; `computed` where its name is worked out as the program runs. */
  settingOf(on: Thing, name: string): Extract<Part, { is: 'setting' }> | 'computed' | undefined {
    if (on.is !== 'object' || (on.within === undefined && !this.classes.isSettings(on.info))) return undefined;
    const found = this.asking.ask(() => this.#field(on, name), SPENT);
    if (found === undefined || found.is === 'object') return undefined;
    return settingIn(found) ?? (found.is === 'unread' ? 'computed' : undefined);
  }

  /** Where an expression reads the environment itself, by a name it is handed: `os.environ["X"]`, `os.getenv("X")`, `config("X")`. */
  environmentRead(expression: Expression, place: Place): 'os.environ' | 'config' | undefined {
    if (expression.kind === 'subscript') {
      const on = this.of(expression.object, place);
      return on.is === 'package' && ENVIRON.has(on.path) ? 'os.environ' : undefined;
    }
    if (expression.kind !== 'call' || (expression.callee.kind === 'attribute' && !/^(getenv|get|setdefault|config)$/.test(expression.callee.name))) return undefined;
    const by = this.of(expression.callee, place);
    if (by.is === 'reader') return 'config';
    return by.is === 'package' && GETENV.has(by.path) ? (by.path.startsWith('decouple.') ? 'config' : 'os.environ') : undefined;
  }

  #field(on: Extract<Thing, { is: 'object' }>, name: string): Thing | undefined {
    const prefix = on.made?.named.get('_env_prefix');
    const said = prefix === undefined ? undefined : literalOf(prefix.value);
    const own = on.within ?? this.classes.withinOf(on.info);
    const within = own === undefined || prefix === undefined ? own : typeof said === 'string' ? { ...own, prefix: said } : undefined;
    const field = this.classes.fieldOf(on.info, name, within);
    if (field === undefined) return undefined;
    // What the object is made with comes before the environment.
    const given = on.made?.named.get(name);
    if (given !== undefined) return this.of(given.value, given.place);
    // Then the object that stands in for the whole model it is in.
    const { defaults } = on.within ?? {};
    const handed = defaults === undefined || defaults === 'unread' ? undefined : defaults.named.get(name);
    const isLost = defaults === 'unread' || (defaults !== undefined && handed === undefined && (defaults.isOpen || defaults.placed.length > 0));
    const type = this.#ofType(field.annotation, field.info.reads, { is: 'unread' });
    if (type?.is === 'object') {
      if (this.classes.isSettings(type.info)) return type;
      const [key] = field.keys;
      const isChoice = this.classes.lineOf(type.info).some(({ statement }) => statement.bases.some((each) => /Enum$/.test(lastOf(each))));
      if (key !== undefined && within?.delimiter !== undefined && within.levels !== 0 && !isChoice) {
        const front = `${key}${within.delimiter}`;
        const own = isLost ? 'unread' : this.#standingIn(type.info, handed ?? (field.default === undefined ? undefined : { value: field.default.value, place: this.placeIn(field.default.info) }), field.factory, field.info);
        const { defaults: _, ...rest } = { defaults: undefined, ...within };
        return { is: 'object', info: type.info, within: { ...rest, prefix: front, aliasPrefix: front, ...(within.levels === undefined ? {} : { levels: within.levels - 1 }), ...(own === undefined ? {} : { defaults: own }) } };
      }
      // One of an enumeration, or a model whose variable holds all of it as JSON.
      return settingThing(field.keys, UNREAD);
    }
    if (within === undefined && field.keys.length === 0) return UNREAD;
    const otherwise = isLost ? UNREAD : handed !== undefined ? this.of(handed.value, handed.place) : field.default === undefined ? NONE : this.of(field.default.value, this.placeIn(field.default.info));
    return settingThing(field.keys, otherwise);
  }

  /** What the object that stands in for a model was made with: `billing: Remote = Remote(url="…")`. Nothing where its class says it all. */
  #standingIn(info: ClassInfo, value: Located | undefined, factory: Expression | undefined, owner: ClassInfo): Made | 'unread' | undefined {
    if (value !== undefined) {
      const found = this.of(value.value, value.place);
      return found.is === 'object' && found.info.id === info.id && found.made !== undefined ? found.made : found.is === 'none' ? undefined : 'unread';
    }
    if (factory === undefined) return undefined;
    const by = this.of(factory, this.placeIn(owner));
    return by.is === 'class' && by.info.id === info.id ? undefined : 'unread';
  }

  #ofObject(on: Extract<Thing, { is: 'object' }>, name: string): Thing {
    if (on.within !== undefined || this.classes.isSettings(on.info)) {
      const field = this.#field(on, name);
      if (field !== undefined) return field;
    }
    const property = this.#propertyOf(on.info, name);
    if (property !== undefined) return this.#run({ is: 'function', info: property, self: on }, NOTHING);
    const { values, maySkip } = this.#kept(on, name);
    if (values.length === 0) return this.#ofItsClass(on, name) ?? UNREAD;
    const behind = maySkip ? this.#ofItsClass(on, name) : undefined;
    return agreed(behind === undefined || isEmpty(behind) ? values : [...values, behind]);
  }

  /** What an object has where no method gives it anything. */
  #ofItsClass(on: Extract<Thing, { is: 'object' }>, name: string): Thing | undefined {
    // A class with no `__init__` that declares the field is made with it, by name or by place.
    const declared = this.classes.declaredIn(on.info, name);
    if (declared !== undefined && this.#memberOf(on.info, '__init__') === undefined) {
      // Those of what it is built on come first.
      const own = [...new Set([...this.classes.lineOf(on.info)].reverse().flatMap((each) => namesDeclaredIn(each)))];
      const read = (made: Made): Thing => {
        const handed = made.named.get(name) ?? (made.isOpen ? undefined : made.placed[own.indexOf(name)]);
        if (handed !== undefined) return this.of(handed.value, handed.place);
        const { value, info } = declared;
        const found = made.isOpen || value === undefined || value.kind === 'call' ? UNREAD : this.of(value, this.placeIn(info));
        return found.is === 'unread' ? (this.#ofType(declared.annotation, info.reads, found) ?? found) : found;
      };
      if (on.made !== undefined) return read(on.made);
      // A model is made of what comes in, so the few places that write one out do not say what another holds.
      const all = this.modules.isBuiltOn(on.info, (path) => /^(?:pydantic|sqlmodel)\./.test(path)) ? UNREAD : agreed(this.#makingsOf(on.info).map(read));
      return all.is === 'unread' && all.type === undefined ? (this.#ofType(declared.annotation, declared.info.reads, all) ?? all) : all;
    }
    const found = this.#ofClass(on.info, name);
    if (found?.is !== 'function') return found;
    const method:Extract<Thing, { is: 'function' }> = { ...found, self: on };
    return found.info.marks.some((mark) => mark === 'property' || mark === 'cached_property') ? this.#run(method, NOTHING) : method;
  }

  /**
   * `self.client = …`: every value the methods of its classes give an attribute
   * of an object. `maySkip` where making the object may leave it as the class
   * has it, or where it may be read before.
   */
  #kept(on: Extract<Thing, { is: 'object' }>, name: string): Omit<Making, 'isAsked'> {
    const order = this.classes.orderOf(on.info);
    if (order === undefined) return { values: [UNORDERED], maySkip: false };
    const { values, maySkip } = this.#making(on, name, order, 0, on.made);
    return { values: nearest([...values, ...this.#setLater(on, name, order)]), maySkip };
  }

  /** What the makers of a class and of those behind it in the order give an attribute, with what this one is handed. */
  #making(on: Extract<Thing, { is: 'object' }>, name: string, order: Order, at: number, made: Made | undefined, outside?: Outside): Making<Placed> {
    this.asking.spend();
    const level = order[at];
    if (level === undefined || (level === OUTSIDE && outside?.at === at)) {
      return outside === undefined ? { values: [], maySkip: true, isAsked: false } : { values: [{ thing: outside.read(made), at }], maySkip: false, isAsked: false };
    }
    const above = (handed: Made | undefined): Making<Placed> => this.#making(on, name, order, at + 1, handed, outside);
    const init = level === OUTSIDE ? undefined : this.#methods.get(level.id)?.find(({ fn }) => fn.name === '__init__');
    if (level === OUTSIDE || init === undefined) return above(made);
    const own = this.#setBy(init, name, made, on, level).map((thing) => ({ thing, at }));
    const place = this.#placeWith(init, made, on);
    const ups = new Map(supersIn(init).map((call) => [call, above(isForwarding(init, call) ? made : this.#handedTo(call, place))]));
    const { maySkip, over } = makingOf(init, name, ups);
    const isAsked = asksIn(init, name).length > 0 || [...ups.values()].some((each) => each.isAsked);
    // It may run the maker of one it is built on by its name, which is not read: what that sets counts too.
    const byName = maySkip && (ups.size === 0 || isMadeByName(init)) ? above(undefined).values : [];
    return { values: [...own, ...[...ups].flatMap(([call, { values }]) => (over.has(call) ? [] : values)), ...byName], maySkip, isAsked };
  }

  /** What the other methods of these classes give it: any may be called, but one that another stands in for. */
  #setLater(on: Extract<Thing, { is: 'object' }>, name: string, order: Order): readonly Placed[] {
    const before: FunctionInfo[] = [];
    return order.flatMap((level, at) => {
      if (level === OUTSIDE) return [];
      const methods = (this.#methods.get(level.id) ?? []).filter(({ fn }) => fn.name !== '__init__');
      const found = methods.filter(({ fn }) => !before.some((each) => each.fn.name === fn.name) || isCalledAbove(before, fn.name)).flatMap((method) => this.#setBy(method, name, undefined, on, level).map((thing) => ({ thing, at })));
      before.push(...(this.#methods.get(level.id) ?? []));
      return found;
    });
  }

  #setBy(method: FunctionInfo, name: string, made: Made | undefined, on: Extract<Thing, { is: 'object' }>, level: ClassInfo): readonly Thing[] {
    const sets = this.#setsOf(method).get(name) ?? [];
    const read = (given: Made | undefined): Thing[] => sets.map((value) => (value === undefined ? UNREAD : this.of(value, this.#placeWith(method, given, on))));
    const found = read(made);
    if (made !== undefined || level !== on.info || method.fn.name !== '__init__' || !found.some((each) => this.#asks(each))) return found;
    // Nobody said how this one was made: every way it is made that is seen.
    const makings = this.#makingsOf(level);
    return makings.length === 0 || makings.length > MAX_WAYS * 4 ? found : makings.flatMap(read);
  }

  #setsOf(method: FunctionInfo): ReadonlyMap<string, readonly (Expression | undefined)[]> {
    const known = this.#sets.get(method.id) ?? setsIn(method);
    this.#sets.set(method.id, known);
    return known;
  }

  /** Whether a thing has something in it that a caller would have to say. */
  #asks(thing: Thing): boolean {
    if (thing.is === 'client') return this.#asks(thing.base);
    if (thing.is === 'value') return thing.parts.some((each) => each.is === 'hole' && each.asked !== undefined);
    if (thing.is === 'made') return OF_BROKER.test(thing.path) && [...thing.call.args, ...thing.call.keywords.map(({ value }) => value)].some((each) => each.kind !== 'starred' && this.#asks(this.of(each, thing.place)));
    return thing.is === 'unread' && thing.asked !== undefined;
  }

  /** Every way an object of a class is seen made; with nothing where the framework makes it. */
  #makingsOf(info: ClassInfo): readonly Made[] {
    return this.asking.kept(this.#makings, info.id, () => this.#findMakings(info), MIDWAY);
  }

  #findMakings(info: ClassInfo): readonly Made[] {
    const last = lastIn(info.name);
    const calls = (this.#aliases.get(last) ?? [last]).flatMap((name) => [...(this.#calls.get(name) ?? []), ...(this.#defaults.get(name) ?? [])]);
    const written = calls.flatMap(({ call, place }) => {
      const callee = this.of(call.callee, place);
      return callee.is === 'class' && callee.info.id === info.id ? [this.#handedTo(call, place)] : [];
    });
    const line = this.classes.lineOf(info);
    const likeItself = this.#likeItself.flatMap(({ call, place }) => {
      const owner = place.info?.owner;
      const callee = owner === undefined || line.includes(owner) ? this.of(call.callee, place) : UNREAD;
      return callee.is === 'class' && (callee.info.id === info.id || (callee.isOpen === true && line.includes(callee.info))) ? [this.#handedTo(call, place)] : [];
    });
    const replaced = this.#replacing.flatMap(({ call, place }) => {
      const found = this.of(call, place);
      return found.is === 'object' && found.info.id === info.id && found.made !== undefined ? [found.made] : [];
    });
    const all = [...written, ...(this.#depended.has(info.id) ? [NOTHING] : []), ...likeItself, ...replaced];
    // Who holds the class may make one of it with anything: `partial(Remote, url)`, `REMOTES[name](url)`, `Other = Remote`.
    const isHeld = all.length > 0 && (isKept(info.statement) || this.#mentionsOf(info).some((each) => each.how === 'held' && this.#isOf(each, info)));
    return isHeld ? [...all, ANYTHING] : all;
  }

  /** What the body of a class gives a name. */
  #inBody(info: ClassInfo, name: string): Thing | undefined {
    const values: Thing[] = [];
    // One given under a condition may be the last there is, and so may the one before it.
    walk(info.statement.body, (each) => {
      if (each.kind === 'function' || each.kind === 'class' || !isStatement(each)) return false;
      if (each.kind === 'assignment' && each.value !== undefined && each.targets.some((target) => target.kind === 'name' && target.id === name)) values.push(this.of(each.value, this.placeIn(info)));
      if ((each.kind === 'augmented' || each.kind === 'for') && namesIn(each.target).includes(name)) values.push(UNREAD);
      return true;
    });
    return values.length === 0 ? undefined : agreed(values);
  }

  /** What answers for a name of an object whatever is kept under it: a property, which a method that sets it has the name of too. */
  #propertyOf(info: ClassInfo, name: string): FunctionInfo | undefined {
    const member = this.#memberOf(info, name);
    if (member === undefined || member.marks.includes('property')) return member;
    if (member.owner === undefined || !(member.marks.includes('setter') || member.marks.includes('deleter'))) return undefined;
    return this.#methods.get(member.owner.id)?.find(({ fn, marks }) => fn.name === name && marks.includes('property'));
  }

  /** Whether a class is an enumeration whose members are not always written as what they hold. One with `def __str__(self): return self.value` has them so. */
  #isShownByName(info: ClassInfo): boolean {
    if (!this.modules.isBuiltOn(info, (path) => ENUM.test(path)) || this.modules.isBuiltOn(info, (path) => TEXT_ENUM.test(path))) return false;
    const own = this.#memberOf(info, '__str__');
    if (own === undefined) return true;
    const given = this.returnsOf(own);
    const isValue = (each: Expression): boolean => (each.kind === 'call' ? lastOf(each.callee) === 'str' && each.args[0] !== undefined && isValue(each.args[0]) : /^\w+\.(?:value|_value_)$/.test(pathOf(each) ?? ''));
    return given.length === 0 || !given.every(isValue);
  }

  #ofClass(info: ClassInfo, name: string): Thing | undefined {
    const order = this.classes.orderOf(info);
    if (order === undefined) return UNORDERED;
    for (const each of order) {
      if (each === OUTSIDE) continue;
      const own = this.#inBody(each, name);
      if (own !== undefined) return own.is === 'value' && this.#isShownByName(info) ? { ...own, isMember: true } : own;
      if (each.statement.body.some((one) => one.kind === 'function' && one.name === name)) break;
    }
    const member = this.#memberOf(info, name);
    return member === undefined ? undefined : { is: 'function', info: member };
  }

  #subscript(expression: Extract<Expression, { kind: 'subscript' }>, place: Place): Thing {
    const { object, indexes } = expression;
    const [index] = indexes;
    if (index === undefined || indexes.length !== 1) return UNREAD;
    const on = this.of(object, place);
    if (on.is === 'package' && ENVIRON.has(on.path)) return this.#variable({ value: index, place }, undefined, '');
    // `Repository[Order](session)`: a class with a type put in is that class, but for one that is a list of its own members.
    if (on.is === 'class' && !this.modules.isBuiltOn(on.info, (path) => ENUM.test(path))) return on;
    const items =this.itemsOf(expression, place) ?? [undefined];
    if (items.length > MAX_WAYS * 4) return UNREAD;
    // What has a name may be given more than is written there.
    const isOpen = on.is !== 'dict' && object.kind === 'name';
    return agreed([...items.map((each) => (each === undefined ? UNREAD : this.of(each.value, each.place))), ...(isOpen ? [UNREAD] : [])]);
  }

  /**
   * What `things[key]` may be, where `things` is a dict, a list or a tuple that
   * is written out: all that is in it where the key is not known. `undefined`
   * among them stands for something else that may be in it.
   */
  itemsOf({ object, indexes }: Extract<Expression, { kind: 'subscript' }>, place: Place): readonly (Located | undefined)[] | undefined {
    const [index, more] = indexes;
    if (index === undefined || more !== undefined) return undefined;
    const on = this.of(object, place);
    if (on.is === 'dict') {
      const { entries } = on.value;
      const key = textIn(this.of(index, place));
      const said = entries.map((each) => ({ value: { value: each.value, place: on.place }, isMore: each.key === undefined, key: each.key === undefined ? undefined : literalOf(each.key) }));
      // The last under a key takes the place of what is above it, whatever a `**` brought; one whose key is worked out may be the one that is asked for.
      const last = key === undefined ? -1 : said.findLastIndex((each) => each.key === key);
      const left = said.slice(Math.max(last, 0));
      const named = left.filter((each) => !each.isMore && (key === undefined || each.key === undefined || each.key === key));
      const isOpen = named.length === 0 || left.some(({ isMore }) => isMore) || this.#isTouched(on, object, place);
      return [...named.map(({ value }) => value), ...(isOpen ? [undefined] : [])];
    }
    const ways = object.kind === 'name' ? this.waysTo(object, place) : [{ value: object, place }];
    const lists = ways.flatMap((each) => (each !== undefined && each !== 'handed' && (each.value.kind === 'list' || each.value.kind === 'tuple') ? [{ items: each.value.items, place: each.place, isOpen: object.kind === 'name' && each.value.kind === 'list' }] : []));
    if (lists.length === 0 || lists.length < ways.length) return undefined;
    return lists.flatMap(({ items, place: at, isOpen }) => {
      const isWhole = !items.some(({ kind }) => kind === 'starred');
      const one = isWhole && index.kind === 'number' && /^\d+$/.test(index.text) ? items[Number(index.text)] : undefined;
      if (one !== undefined && !isOpen) return [{ value: one, place: at }];
      // A list that has a name may be added to, which only matters where the one thing in it would be taken for certain.
      return [...items.map((value) => ({ value, place: at })), ...(items.length === 0 || (isOpen && items.length === 1) ? [undefined] : [])];
    });
  }

  /** Whether a dict may hold something else than what it was written with. */
  #isTouched(on: Extract<Thing, { is: 'dict' }>, by: Expression, place: Place): boolean {
    if (this.#isTouchedAnywhere(on)) return true;
    if (by.kind !== 'name' || place.info === undefined || !this.#isLocal(by.id, place.info)) return false;
    const { isLost, isOpen, added } = this.handling.of(place, by.id, new Set());
    return isLost || isOpen || added.size > 0;
  }

  /** Whether an entry of it is set or taken away from where it is written. */
  #isTouchedAnywhere(on: Extract<Thing, { is: 'dict' }>): boolean {
    if (this.#touched === 'asking') this.asking.rest();
    return typeof this.#touched === 'string' || this.#touched.has(keyOf(on));
  }

  /** The dicts an entry of which is set or taken anywhere. */
  #findTouched(): ReadonlySet<string> | 'any' {
    const found = new Set<string>();
    for (const { on, place } of this.#writes.entries) {
      const things = this.asking.ask(() => this.#handedAs(on, place), undefined);
      if (things === undefined) return 'any';
      for (const each of things) if (each.is === 'dict') found.add(keyOf(each));
    }
    return found;
  }

  /** `os.getenv(name, otherwise)`. */
  #variable(name: Located | undefined, otherwise: Located | undefined, prefix: string | undefined): Thing {
    const key = name === undefined ? undefined : textIn(this.of(name.value, name.place));
    if (key === undefined || key === '' || prefix === undefined) return UNREAD;
    return settingThing([`${prefix}${key}`], otherwise === undefined ? NONE : this.of(otherwise.value, otherwise.place));
  }

  // Calls.

  #called(call: CallExpression, place: Place): Thing {
    const { callee } = call;
    if (callee.kind === 'attribute') {
      const on = this.of(callee.object, place);
      if (on.is === 'value') return this.#ofText(on, callee.name, call, place);
      if (on.is === 'client') return { is: 'unread', type: `${on.library}.Response` };
    }
    const by = this.of(callee, place);
    const made = by.is === 'function' || by.is === 'class' ? this.#handedTo(call, place) : handedBy(call, place);
    switch (by.is) {
      case 'package':
        return this.#ofPackage(by.path, call, place, made);
      case 'reader':
        return this.#variable(argumentIn(made, 0, 'key', 'option'), argumentIn(made, 2, 'default') ?? made.named.get('default'), by.prefix);
      case 'function':
      case 'class':
        return this.#run(by, made);
      case 'unread':
        if (by.type !== undefined && OF_BROKER.test(by.type) && GIVES_ONE.test(by.type)) return { is: 'made', path: by.type, call, place };
        // What a known thing gives back is no client either.
        if (by.type === undefined) {
          const among = by.among?.filter((each) => GIVES_ONE.test(each)) ?? [];
          return among.length === 0 ? UNREAD : { is: 'unread', among };
        }
        return { is: 'unread', type: pathOn(by.type, '()') };
      case 'made':
        return MAKERS.has(by.path) ? { is: 'unread', type: `${by.path}()` } : UNREAD;
      default:
        return UNREAD;
    }
  }

  #ofPackage(path: string, call: CallExpression, place: Place, made: Made): Thing {
    if (GETENV.has(path)) return this.#variable(argumentIn(made, 0, 'key', 'option'), path.startsWith('decouple.') ? made.named.get('default') : argumentIn(made, 1, 'default'), '');
    if (READERS.has(path)) {
      const prefix = made.named.get('env_prefix');
      const said = prefix === undefined ? '' : textIn(this.of(prefix.value, prefix.place));
      return { is: 'reader', prefix: said };
    }
    const [first] = call.args;
    if (SAME.has(path)) return first === undefined ? UNREAD : this.#withPath(path === 'builtins.str' ? shownAs(this.of(first, place)) : this.of(first, place), made);
    if (COPIES.has(path) || path === 'builtins.type') {
      const on = first === undefined || made.placed.length !== 1 ? UNREAD : this.of(first, place);
      if (on.is !== 'object') return { is: 'made', path, call, place };
      // What is set on a copy is taken to be set on what it is a copy of, which only makes less of it certain.
      return COPIES.has(path) ? on : this.#classOf(on);
    }
    if (REPLACES.has(path)) {
      const on = first === undefined ? UNREAD : this.of(first, place);
      if (on.is !== 'object') return UNREAD;
      const { placed, named, isOpen } = on.made ?? ANYTHING;
      return { is: 'object', info: on.info, made: { placed, named: new Map([...named, ...made.named]), isOpen: isOpen || made.isOpen } };
    }
    if (path === 'typing.cast') return call.args[1] === undefined ? UNREAD : this.of(call.args[1], place);
    if (URLJOIN.has(path)) {
      const [base, url] = [argumentIn(made, 0, 'base'), argumentIn(made, 1, 'url')];
      return base === undefined || url === undefined ? UNREAD : joinedByRule(this.of(base.value, base.place), this.of(url.value, url.place));
    }
    if (TEST_CLIENTS.has(path)) return { is: 'client', library: 'httpx', base: NONE, isTest: true };
    const library = CLIENTS.get(path);
    if (library !== undefined) return this.#client(library, made);
    return { is: 'made', path, call, place };
  }

  /** `type(self)`, `self.__class__`. */
  #classOf(on: Extract<Thing, { is: 'object' }>): Thing {
    return { is: 'class', info: on.info, ...(this.#isOpen(on) ? { isOpen: true as const } : {}) };
  }

  /** `httpx.URL(base, path="/orders")`, `url.copy_with(path=…)`: another path in place of its own. */
  #withPath(on: Thing, made: Made): Thing {
    const path = made.named.get('path');
    if ([...made.named.keys()].some((each) => !['path', 'params', 'query', 'fragment'].includes(each))) return UNREAD;
    if (path === undefined) return on;
    const said = this.of(path.value, path.place);
    const [first] = joinedParts(partsOf(said));
    return first?.is === 'text' && first.text.startsWith('/') && !first.text.startsWith('//') ? joinedByRule(on, said) : UNREAD;
  }

  /** A client as it is made: what its addresses are put behind, and whether it asks the application itself. */
  #client(library: Library, made: Made): Thing {
    const transport = made.named.get('transport');
    const through = transport === undefined ? undefined : this.of(transport.value, transport.place);
    const isTest = library.startsWith('httpx') && (made.named.has('app') || (through?.is === 'made' && TEST_TRANSPORTS.has(through.path)));
    const base = library === 'requests' ? undefined : library === 'aiohttp' ? argumentIn(made, 0, 'base_url') : made.named.get('base_url');
    const read = base === undefined ? (made.isOpen && library !== 'requests' ? UNREAD : NONE) : this.of(base.value, base.place);
    return { is: 'client', library, base: textIn(read) === '' ? NONE : read, isTest };
  }

  /** The client an object is, where its class is built on one. `own` where the class sends its requests its own way. */
  clientOf(thing: Thing): Extract<Thing, { is: 'client' }> | 'own' | undefined {
    if (thing.is === 'client') return thing;
    return thing.is === 'object' ? this.asking.ask(() => this.#clientIn(thing), undefined) : undefined;
  }

  #clientIn(thing: Extract<Thing, { is: 'object' }>): Extract<Thing, { is: 'client' }> | 'own' | undefined {
    const library = [...CLIENTS].find(([path]) => this.modules.isBuiltOn(thing.info, (each) => each === path))?.[1];
    if (library === undefined) return undefined;
    if (this.#memberOf(thing.info, 'request') !== undefined) return 'own';
    const lost = { is: 'client', library, base: UNREAD, isTest: false } as const;
    // One nobody is seen making may be of a class built on this one, which may make it another way.
    const under = thing.made === undefined && thing.isExact !== true && thing.within === undefined ? (this.#under.get(thing.info.id) ?? []) : [];
    if (under.some((each) => this.#givenBy(each).own.has('__init__') || this.#givenBy(each).kept.has('base_url') || this.isUsed(each))) {
      const all = [thing.info, ...under];
      const used = all.filter((each) => this.isUsed(each));
      const found = (used.length > 0 ? used : all).slice(0, MAX_WAYS * 4 + 1).map((info) => this.#clientIn({ is: 'object', info, isExact: true }));
      if (found.length > MAX_WAYS * 4) return lost;
      const one = agreed(found.map((each) => (each === undefined || each === 'own' ? lost : each)));
      return one.is === 'client' ? one : lost;
    }
    const order = this.classes.orderOf(thing.info);
    if (order === undefined) return { ...lost, base: UNORDERED };
    const last = order.findLastIndex((each) => each !== OUTSIDE && this.modules.isBuiltOn(each, (path) => CLIENTS.get(path) === library));
    // The maker of the client itself runs where the classes of the service end.
    const after = order.findIndex((each, i) => each === OUTSIDE && i > last);
    const outside: Outside = { at: after, read: (made) => (made === undefined ? lost : this.#client(library, made)) };
    const makings = thing.made === undefined ? this.#makingsOf(thing.info) : [thing.made];
    // `httpx` keeps what it is handed as `base_url`, which `self.base_url = …` sets as well; the others do not.
    const name = library.startsWith('httpx') ? 'base_url' : '';
    const made = (makings.length === 0 ? [undefined] : makings).flatMap((each) => this.#making(thing, name, order, 0, each, outside).values);
    const set = name === '' ? [] : this.#setLater(thing, name, order);
    const clients = nearest([...made, ...set]).map((each) => (each.is === 'client' ? each : { ...lost, base: each }));
    const kept = name === '' ? this.#kept(thing, 'base_url') : undefined;
    if (kept !== undefined && kept.values.length > 0) return { ...lost, base: this.#ofObject(thing, 'base_url') };
    // One with no address is told from one with, where `self.base_url = …` gives it one.
    const isSet = [...made, ...set].some((each) => each.thing.is !== 'client' && each.thing.is !== 'none');
    const found = agreed(isSet ? clients.filter(({ base }) => base.is !== 'none') : clients);
    return found.is === 'client' ? found : lost;
  }

  /** What a function gives back, or an object of a class, made with these. */
  #run(by: Extract<Thing, { is: 'function' | 'class' }>, made: Made): Thing {
    if (by.is === 'class') return { is: 'object', info: by.info, made, ...(by.isOpen === true ? { isOpen: true } : {}) };
    const { info, self } = by;
    if (!this.isClear(info)) return UNREAD;
    const line = this.#running.get(info.id);
    if (line !== undefined) {
      this.asking.rest(line);
      return UNREAD;
    }
    const given = this.returnsOf(info);
    if (given.length === 0 || given.length > MAX_WAYS) return UNREAD;
    const place = this.#placeWith(info, made, self);
    this.#running.set(info.id, this.asking.here);
    try {
      return agreed([...given.map((each) => this.of(each, place)), ...(this.#mayGiveNothing(info) ? [NONE] : [])]);
    } finally {
      this.#running.delete(info.id);
    }
  }

  /** Whether a function may give `None` without a word: by a bare `return`, or by running to its end. */
  #mayGiveNothing(info: FunctionInfo): boolean {
    const known = this.#giveNothing.get(info.id);
    if (known !== undefined) return known;
    let isBare = false;
    let yields = false;
    walk(info.fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      isBare ||= node.kind === 'return' && node.value === undefined;
      yields ||= node.kind === 'other' && node.what.startsWith('Yield');
      return true;
    });
    const may = !yields && (isBare || mayEnd(info.fn.body, { swallows }));
    this.#giveNothing.set(info.id, may);
    return may;
  }

  /** Whether a function gives its caller what is written in it, whatever decorates it. */
  isClear({ decorated, wrappers }: FunctionInfo): boolean {
    if (!decorated) return true;
    return wrappers.every((each) => {
      const found = this.modules.follow(each);
      return found.kind === 'import' && CLEAR.has(found.path);
    });
  }

  /** What a function gives back, or yields. */
  returnsOf(info: FunctionInfo): readonly Expression[] {
    const known = this.#returns.get(info.id);
    if (known !== undefined) return known;
    const given: Expression[] = [];
    walk(info.fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'return' && node.value !== undefined) given.push(node.value);
      if (node.kind === 'other' && node.what.startsWith('Yield')) given.push(...node.children.filter((each): each is Expression => !isStatement(each)));
      return true;
    });
    this.#returns.set(info.id, given);
    return given;
  }

  // Text.

  #binary({ operator, left, right }: Extract<Expression, { kind: 'binary' }>, place: Place): Thing {
    const from = this.of(left, place);
    if (operator === '+') return added(from, this.of(right, place));
    if (operator === 'or') return this.#either(from, this.of(right, place));
    if (operator !== '%') return UNREAD;
    const text = textIn(from);
    return text === undefined ? UNREAD : this.#percent(text, right, place);
  }

  /** `a or b`. */
  #either(first: Thing, otherwise: Thing): Thing {
    if (first.is === 'none' || textIn(first) === '') return otherwise;
    if (first.mayBeNone === true) {
      const { mayBeNone: _, ...given } = first;
      return agreed([given as Thing, otherwise]);
    }
    const setting = settingIn(first);
    if (setting !== undefined) {
      if (setting.default !== undefined && setting.default !== '') return first;
      return settingThing([setting.key, ...(setting.also ?? [])], otherwise);
    }
    if (first.is === 'unread') return first.asked === undefined ? agreed([first, otherwise]) : first;
    if (first.is === 'value') return first.parts.some((each) => each.is === 'text' && each.text !== '') ? first : UNREAD;
    return agreed([first, otherwise]);
  }

  #percent(text: string, right: Expression, place: Place): Thing {
    const items = right.kind === 'tuple' ? right.items : [right];
    const parts: Part[] = [];
    let from = 0;
    let next = 0;
    for (const match of text.matchAll(PERCENT)) {
      const [whole, name, form = ''] = match;
      parts.push({ is: 'text', text: text.slice(from, match.index) });
      from = match.index + whole.length;
      if (form === '%') {
        parts.push({ is: 'text', text: '%' });
        continue;
      }
      const item = name === undefined ? items[next++] : right.kind === 'dict' ? right.entries.find(({ key }) => key !== undefined && literalOf(key) === name)?.value : undefined;
      parts.push(...(item === undefined || (form !== 's' && form !== 'd') ? [HOLE] : partsOf(shownAs(this.of(item, place)))));
    }
    parts.push({ is: 'text', text: text.slice(from) });
    return together(parts);
  }

  /** `"/orders/{}".format(id)`. */
  #format(text: string, call: CallExpression, place: Place): Thing {
    const made = handedBy(call, place);
    const parts: Part[] = [];
    let from = 0;
    let next = 0;
    for (const match of text.matchAll(BRACES)) {
      const [whole, inside] = match;
      parts.push({ is: 'text', text: text.slice(from, match.index) });
      from = match.index + whole.length;
      if (inside === undefined) {
        parts.push({ is: 'text', text: whole.slice(0, 1) });
        continue;
      }
      const handed = inside === '' ? made.placed[next++] : /^\d+$/.test(inside) ? made.placed[Number(inside)] : made.named.get(inside);
      parts.push(...(handed === undefined || made.isOpen ? [HOLE] : partsOf(shownAs(this.of(handed.value, handed.place)))));
    }
    parts.push({ is: 'text', text: text.slice(from) });
    return together(parts);
  }

  /** A method of text. */
  #ofText(on: Extract<Thing, { is: 'value' }>, name: string, call: CallExpression, place: Place): Thing {
    if (SAME_METHODS.has(name)) return shownAs(on);
    if (name === 'format') {
      const text = textIn(on);
      return text === undefined ? UNREAD : this.#format(text, call, place);
    }
    const [first] = call.args;
    if (name === 'copy_with') return first === undefined ? this.#withPath(on, handedBy(call, place)) : UNREAD;
    if (name === 'join' && first !== undefined) {
      const isMany = first.kind === 'list' || first.kind === 'tuple';
      // `"/".join([a, b])` is of text; `url.join("orders")` of an address.
      if (!isMany) return ORIGIN.test(textIn(on) ?? '') ? joinedByRule(on, this.of(first, place)) : UNREAD;
      if (first.items.some(({ kind }) => kind === 'starred')) return UNREAD;
      return together(first.items.flatMap((each, i) => [...(i === 0 ? [] : on.parts), ...partsOf(this.of(each, place))]));
    }
    if (name === 'strip' && first === undefined) return { is: 'value', parts: on.parts };
    const off = first === undefined ? undefined : textIn(this.of(first, place));
    if (name === 'strip' && off === '/') return trimmedStart(trimmedEnd(on));
    if ((name === 'rstrip' || name === 'removesuffix') && off === '/') return trimmedEnd(on);
    if ((name === 'lstrip' || name === 'removeprefix') && off === '/') return trimmedStart(on);
    return UNREAD;
  }
}

/** Without the `/` it ends with; what a variable holds loses it too, which no join minds. */
const trimmedEnd = (on: Extract<Thing, { is: 'value' }>): Extract<Thing, { is: 'value' }> => {
  const parts = [...joinedParts(on.parts)];
  const last = parts.at(-1);
  if (last?.is === 'text') parts[parts.length - 1] = { is: 'text', text: last.text.replace(/\/+$/, '') };
  if (last?.is === 'setting' && last.default !== undefined) parts[parts.length - 1] = { ...last, default: last.default.replace(/\/+$/, '') };
  return { is: 'value', parts: joinedParts(parts) };
};

const trimmedStart = (on: Extract<Thing, { is: 'value' }>): Extract<Thing, { is: 'value' }> => {
  const [first, ...rest] = joinedParts(on.parts);
  return first?.is === 'text' ? { is: 'value', parts: joinedParts([{ is: 'text', text: first.text.replace(/^\/+/, '') }, ...rest]) } : on;
};

const ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * `urljoin(base, url)`, by RFC 3986, which aiohttp joins by as well: an address
 * of its own replaces the base, a path from the root replaces the base's path,
 * and any other the last part of it.
 *
 * What a variable holds may have a path of its own, which is not known here:
 * the variable is marked with what of it is dropped, and the linker, which
 * knows the value, drops it (R248). Over a base nobody read the path is kept
 * all the same, for what is asked of it is known (R245).
 */
export const joinedByRule = (base: Thing, url: Thing): Thing => {
  const [own, under] = [joinedParts(partsOf(url)), joinedParts(partsOf(base))];
  const [first] = own;
  const text = first?.is === 'text' ? first.text : '';
  if (own.length === 0) return base;
  if (ORIGIN.test(text) || first?.is === 'setting') return url;
  if (first?.is !== 'text' || text.startsWith('//')) return UNREAD;
  // `v1:run` is an address of its own, of the scheme `v1`, and no path of the base (R248).
  if (SCHEME.test(own.map((part) => (part.is === 'text' ? part.text : '0')).join(''))) return UNREAD;
  const [root, ...rest] = under;
  if (root?.is === 'hole') return { is: 'value', parts: joinedParts([root, ...(text.startsWith('/') ? [] : [{ is: 'text', text: '/' } as const]), ...own]) };
  // `${HOST}:8000`: a part of the host, which is no address by itself.
  if (root?.is === 'setting' && rest[0] !== undefined && (rest[0].is !== 'text' || !/^[/?#]/.test(rest[0].text))) return UNREAD;
  const origin = root?.is === 'text' ? ORIGIN.exec(root.text)?.[0] : undefined;
  if (root === undefined || (root.is !== 'setting' && origin === undefined)) return UNREAD;
  const path: readonly Part[] = origin === undefined || root.is !== 'text' ? rest : joinedParts([{ is: 'text', text: root.text.slice(origin.length) }, ...rest]);
  const isDropped = text.startsWith('/') || path.length === 0;
  const front: Part = origin !== undefined ? { is: 'text', text: origin } : root.is === 'setting' && isDropped ? { ...root, dropped: text.startsWith('/') ? 'all' : (root.dropped ?? 'last') } : root;
  if (isDropped) return { is: 'value', parts: joinedParts([front, ...(text.startsWith('/') ? [] : [{ is: 'text', text: '/' } as const]), ...own]) };
  if (text.startsWith('?') || text.startsWith('#')) return { is: 'value', parts: joinedParts([front, ...path, ...own]) };
  const last = path.at(-1);
  const cut = last?.is === 'text' ? last.text.lastIndexOf('/') : -1;
  if (last?.is !== 'text' || cut === -1) return UNREAD;
  return { is: 'value', parts: joinedParts([front, ...path.slice(0, -1), { is: 'text', text: last.text.slice(0, cut + 1) }, ...own]) };
};
