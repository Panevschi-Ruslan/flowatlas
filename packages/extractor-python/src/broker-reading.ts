/**
 * What the readings of all the libraries that send messages ask alike (P440):
 * every call and loop of the service that may be of one, which thing of the
 * library it is on, and what a name is for each that calls the function it is
 * written in, one level up and no further.
 */
import type { SubscriptionPattern } from '@flowatlas/core';
import { knownAs, knownOf, pathOfThing, TRANSPORTS, type Known } from './brokers.js';
import { askedIn, nameOf, type Name } from './channel-names.js';
import type { ClassInfo, FunctionInfo } from './meaning.js';
import { atPlace } from './message-types.js';
import type { Modules } from './modules.js';
import { written } from './requests.js';
import { namesIn } from './scope.js';
import { callersWithin, expressionsIn, toldAt, type Asked, type Caller, type Located, type Place, type Thing, type Values } from './settings.js';
import { walk, type CallExpression, type Expression, type Statement } from './syntax/index.js';

/** Callers past this many are not gone through. */
const MAX_CALLERS = 200;
/** Names a list goes by before it is written out. */
const MAX_STEPS = 4;

/** What a regular expression of Python has that one of JavaScript has not, or reads another way. */
const NOT_OURS = /\(\?(?![:=!])|\\[AZ]|\\N\{|\[\[|&&|--|~~|\|\||\{,/;

/** A call of a method, by a name one of the libraries has. */
export interface Asking {
  readonly call: CallExpression;
  readonly on: Expression;
  readonly method: string;
  readonly place: Place;
  readonly info: FunctionInfo | undefined;
}

export interface Loop {
  readonly iterable: Expression;
  readonly names: readonly string[];
  readonly place: Place;
  readonly info: FunctionInfo | undefined;
}

export interface Found {
  readonly calls: Asking[];
  readonly loops: Loop[];
  /** Calls of something by its bare name, or by a path: what makes a consumer is one of them. */
  readonly makes: { readonly call: CallExpression; readonly place: Place; readonly info: FunctionInfo | undefined }[];
  /** The names what a call gives is kept under: `message = await consumer.getone()`. */
  readonly kept: Map<CallExpression, Set<string>>;
}

/** One name as one way there says it. */
export interface Said {
  readonly name: Name;
  readonly isHeuristic: boolean;
}

/** What a place says, and what of it a caller would have to say. */
export interface Read {
  readonly isWhole: boolean;
  readonly asks: readonly (Asked | undefined)[];
}

export interface InContext<T> {
  readonly value: T;
  readonly place: Place;
  /** The call that says it, where the function itself does not. */
  readonly by?: Caller;
  /** By the rule of {@link toldAt}. */
  readonly isCertain: boolean;
}

export const argument = ({ args, keywords }: CallExpression, at: number, ...names: readonly string[]): Expression | undefined => {
  const placed = args.slice(0, at + 1).some(({ kind }) => kind === 'starred') ? undefined : args[at];
  return placed ?? keywords.find(({ name }) => name !== undefined && names.includes(name))?.value;
};

export const argumentAt = (call: CallExpression, place: Place, at: number, ...names: readonly string[]): Located | undefined => {
  const value = argument(call, at, ...names);
  return value === undefined ? undefined : { value, place };
};

/** Whether a call hands more than what is written in it. */
export const isOpenCall = ({ args, keywords }: CallExpression): boolean => args.some(({ kind }) => kind === 'starred') || keywords.some(({ name }) => name === undefined);

/** That a function has more callers than are gone through. */
export const leftOut = (over: number, of: string): string => `${over === 1 ? 'one call' : `${over} calls`} of ${of} ${over === 1 ? 'was' : 'were'} left out, since only the first ${MAX_CALLERS} are read`;

/** That an object is made that a method is not seen called on. */
export const notMet = ({ name }: ClassInfo, text: string, what: string): string => `${text} is read for the calls of its method that are seen, and none of them is on one of the objects of ${name}, which may ${what}.`;

/** That a method is called on what may be one of several objects, which do not say the same. */
export const notSaid = ({ call }: Caller, text: string): string => `${written(call.callee)}(…) may be on one of several objects, so ${text} is read for each of them, and which of them it is is not known.`;

/** The call under an `await`. */
export const callIn = (value: Expression): CallExpression | undefined => (value.kind === 'await' ? callIn(value.value) : value.kind === 'call' ? value : undefined);

export class BrokerReading {
  readonly #numbers = new WeakMap<object, number>();
  #count = 0;

  constructor(
    readonly values: Values,
    readonly modules: Modules,
  ) {}

  /** Adds what a body has of these methods and of loops. */
  scan(body: readonly Statement[], place: Place, info: FunctionInfo | undefined, methods: ReadonlySet<string>, makers: ReadonlySet<string>, found: Found): void {
    const keep = (value: Expression | undefined, target: Expression | undefined): void => {
      const call = value === undefined ? undefined : callIn(value);
      if (call === undefined || target === undefined) return;
      found.kept.set(call, new Set([...(found.kept.get(call) ?? []), ...namesIn(target)]));
    };
    expressionsIn(body, place, (each, at) => {
      if (each.kind === 'named') keep(each.value, each.target);
      if (each.kind !== 'call') return;
      const { callee } = each;
      const last = callee.kind === 'attribute' ? callee.name : callee.kind === 'name' ? callee.id : '';
      if (makers.has(last)) found.makes.push({ call: each, place: at, info });
      if (callee.kind === 'attribute' && methods.has(callee.name)) found.calls.push({ call: each, on: callee.object, method: callee.name, place: at, info });
    });
    walk(body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'assignment') for (const target of node.targets) keep(node.value, target);
      if (node.kind === 'for') {
        found.loops.push({ iterable: node.iterable, names: namesIn(node.target), place, info });
        keep(node.iterable, node.target);
      }
      return true;
    });
  }

  /** Which thing of a library an expression is, and the thing itself. A method the service wrote over is read where it is written. */
  knownAt(on: Expression, place: Place, method?: string): { readonly known: Known; readonly thing: Thing } | undefined {
    const thing = this.values.of(on, place);
    const known = knownOf(thing, this.modules);
    if (known === undefined || (method !== undefined && thing.is === 'object' && this.values.hasMethod(thing, method))) return undefined;
    return { known, thing };
  }

  /** What something may be among the things of the libraries, where it is one of several and nothing says which. */
  maybeAt(on: Expression, place: Place): readonly { readonly known: Known; readonly path: string }[] {
    const thing = this.values.of(on, place);
    if (thing.is !== 'unread' || thing.type !== undefined) return [];
    return (thing.among ?? []).flatMap((path) => {
      const known = knownAs(path);
      return known === undefined ? [] : [{ known, path: path.replaceAll('()', '') }];
    });
  }

  /** What a function is handed, as each caller hands it: the things of a library where the function itself does not say. */
  knownByCallers(on: Expression, { place, info }: Pick<Asking, 'place' | 'info'>): readonly { readonly known: Known; readonly thing: Thing; readonly place: Place; readonly by: Caller }[] {
    const thing = this.values.of(on, place);
    if (info === undefined || thing.is !== 'unread' || (thing.asked === undefined && info.owner === undefined)) return [];
    if (thing.asked !== undefined && thing.asked.of !== info.id && info.owner === undefined) return [];
    return this.#callersOf(info).callers.flatMap((by) => {
      const at = this.placeBy(info, by, place);
      const found = this.knownAt(on, at);
      return found === undefined ? [] : [{ ...found, place: at, by }];
    });
  }

  #callersOf(info: FunctionInfo): ReturnType<typeof callersWithin> {
    const { callers, over } = callersWithin(this.values.callersOf(info), MAX_CALLERS);
    return { callers: callers.filter(({ isUnsure }) => isUnsure !== true), over };
  }

  placeBy(info: FunctionInfo, by: Caller, place: Place): Place {
    return atPlace(place, this.values.placeOfCall(info, by, by.self));
  }

  /**
   * What is read at a place, or once for each caller where the function is
   * handed what decides it. Where no caller says it either, the place itself
   * is all there is, with what they say of it beside; `left` counts the callers
   * that do not say it, and `over` those that were not asked. `unmet` is the
   * class of an object that says it and that no caller is seen calling it on,
   * and `split` a call on what may be of classes that say it differently, by
   * what `saidOf` takes from each.
   */
  each<T extends Read>(info: FunctionInfo | undefined, place: Place, readAt: (place: Place) => T, saidOf: (value: T) => unknown): { readonly all: readonly InContext<T>[]; readonly left: number; readonly over: number; readonly partly?: readonly InContext<T>[]; readonly unmet?: ClassInfo; readonly split?: Caller } {
    const here = readAt(place);
    const asks = here.asks.flatMap((each) => (each === undefined ? [] : [each.of]));
    const own = { all: [{ value: here, place, isCertain: true }], left: 0, over: 0 };
    // What an object keeps may be one of several things here, and one for each that calls.
    if (here.isWhole || info === undefined || !(asks.includes(info.id) || info.owner !== undefined)) return own;
    const { callers, over } = this.#callersOf(info);
    const read = callers.map((by) => {
      const at = this.placeBy(info, by, place);
      return { value: readAt(at), place: at, by };
    });
    if (!read.some(({ value }) => value.isWhole)) return { ...own, partly: read.map((each) => ({ ...each, isCertain: false })) };
    const told = read.map((each) => ({ ...each, said: each.value.isWhole ? JSON.stringify(saidOf(each.value)) : undefined }));
    const { isCertain, lost: left, split } = toldAt(told);
    const unmet = left > 0 || asks.includes(info.id) ? undefined : this.values.unmetBy(info, callers);
    // One call on two objects that say the same says it once.
    const seen = new Map<CallExpression, Set<string>>();
    const once = told.flatMap(({ value, place: at, by, said }): readonly InContext<T>[] => {
      const had = seen.get(by.call) ?? new Set();
      seen.set(by.call, had);
      if (said === undefined || had.has(said)) return [];
      had.add(said);
      return [{ value, place: at, by, isCertain: isCertain(by) }];
    });
    return { all: once, left, over, ...(unmet === undefined ? {} : { unmet }), ...(split === undefined ? {} : { split }) };
  }

  /** One name, or each a caller gives it. */
  namesOf(located: Located, info: FunctionInfo | undefined): readonly Said[] {
    const { all, left, over, unmet, split } = this.each(info, located.place, (place) => {
      const name = this.nameAt({ value: located.value, place });
      return { name, isWhole: name.is !== 'unread', asks: [askedIn(name)] };
    }, ({ name }) => name);
    const said = all.map(({ value: { name }, by }) => ({ name, isHeuristic: by !== undefined }));
    const unread = (why: string): Said => ({ name: { is: 'unread', why }, isHeuristic: true });
    return [
      ...said,
      ...(left === 0 ? [] : [unread(`${left === 1 ? 'one of its callers does' : `${left} of its callers do`} not say it in a form that is read`)]),
      ...(unmet === undefined ? [] : [unread(`an object of ${unmet.name} is made that no call is seen on, and it may say another`)]),
      ...(split === undefined ? [] : [unread(`${written(split.call.callee)}(…) may be on one of several objects, which do not say the same`)]),
      ...(over === 0 ? [] : [unread(leftOut(over, `the function ${written(located.value)} is handed to`))]),
    ];
  }

  /** What a name is; `queue.name` is that of the queue. `isOpen` where it may be among what a call hands without writing it. */
  nameAt(located: Located | undefined, isOpen = false): Name {
    if (located === undefined && isOpen) return { is: 'unread', why: 'what it is called with is put together as the program runs' };
    if (located?.value.kind === 'attribute' && located.value.name === 'name') {
      const on = this.values.of(located.value.object, located.place);
      const role = knownAs(pathOfThing(on) ?? '')?.role;
      if (on.is === 'made' && (role === 'queue' || role === 'exchange')) return nameOf(this.argumentOf(on, 0, 'name'), this.values);
    }
    return nameOf(located, this.values);
  }

  /** What the call that made a thing was handed. */
  argumentOf(thing: Extract<Thing, { is: 'made' }>, at: number, ...names: readonly string[]): Located | undefined {
    const value = argument(thing.call, at, ...names);
    return value === undefined ? undefined : { value, place: thing.place };
  }

  /** What is in a list, a tuple or a set written out, under whatever name; `undefined` where that is not all there is. */
  itemsOf({ value, place }: Located, left = MAX_STEPS): readonly Located[] | undefined {
    if (value.kind === 'list' || value.kind === 'tuple' || value.kind === 'set') {
      const items = value.items.map((item) => (item.kind === 'starred' ? this.itemsOf({ value: item.value, place }, left - 1) : [{ value: item, place }]));
      return items.some((each) => each === undefined) ? undefined : items.flatMap((each) => each ?? []);
    }
    if (value.kind !== 'name' || left <= 0 || this.modules.survey.isChanged(value.id)) return undefined;
    const [only, more] = this.values.waysTo(value, place);
    return only === undefined || only === 'handed' || more !== undefined ? undefined : this.itemsOf(only, left - 1);
  }

  /** The channels a subscription by a pattern takes, and what they are drawn as; nothing where the pattern has no equal here. */
  patternOf({ transport, client }: Known, text: string): { readonly channel: string; readonly pattern: SubscriptionPattern } | undefined {
    const scope = { adapter: TRANSPORTS[transport].adapter };
    if (transport === 'redis') return { channel: text, pattern: { kind: 'glob', text, scope } };
    if (NOT_OURS.test(text)) return undefined;
    // `re.match` begins where a topic does, whatever the expression says; librdkafka looks for it anywhere, and its `^` says where.
    const source = client === 'confluent-kafka' || (text.startsWith('^') && !text.includes('|')) ? text : `^(?:${text})`;
    try {
      new RegExp(source);
    } catch {
      return undefined;
    }
    return { channel: `/${source}/`, pattern: { kind: 'regex', source, flags: '', scope } };
  }

  /** What tells one consumer from another; nothing where that is not known. */
  keyOf(on: Expression, place: Place, thing: Thing): string | undefined {
    if (thing.is === 'made') return `made ${this.#numberOf(thing.call)} ${this.#numberOf(thing.place)}`;
    if (thing.is === 'object') return `object ${thing.info.id}`;
    if (thing.is !== 'unread') return undefined;
    if (thing.asked !== undefined) return `handed ${thing.asked.of} ${thing.asked.name}`;
    const { info } = place;
    if (on.kind === 'attribute' && on.object.kind === 'name' && info?.owner !== undefined && on.object.id === info.fn.parameters[0]?.name) return `kept ${info.owner.id} ${on.name}`;
    // One of two, made in the branches of a condition: the same two wherever the function names it.
    if (on.kind !== 'name') return undefined;
    const ways = this.values.waysTo(on, place).map((each) => (each === undefined || each === 'handed' ? undefined : this.#numberOf(each.value)));
    return ways.length === 0 || ways.includes(undefined) ? undefined : `either ${ways.join(' ')}`;
  }

  #numberOf(of: object): number {
    const known = this.#numbers.get(of);
    if (known !== undefined) return known;
    this.#count += 1;
    this.#numbers.set(of, this.#count);
    return this.#count;
  }
}
