/**
 * FastStream (P440): a function is handed what comes on the channels its
 * decorator names, and what it gives back goes to those of another; its Kafka,
 * RabbitMQ and Redis brokers alike.
 *
 * A name with `{…}` in it stands for more than one channel, in the spelling of
 * each broker, and a router may put a prefix in front of its own names: both
 * are rows.
 */
import { pathOfThing, type Known } from './brokers.js';
import { argumentAt, isOpenCall, type BrokerReading, type Found } from './broker-reading.js';
import { askedIn, type Name } from './channel-names.js';
import { NAME_HINT, type Channels, type Subscribed } from './channels.js';
import type { FunctionInfo } from './meaning.js';
import type { MessageTypes } from './message-types.js';
import type { Publishers, Publishing } from './publishing.js';
import { publishing, type Exchange, type Queue, type Rabbit } from './rabbit.js';
import { written } from './requests.js';
import type { Located, Place, Thing } from './settings.js';
import { lastOf } from './survey.js';
import type { CallExpression, Expression } from './syntax/index.js';

type Made = Extract<Thing, { is: 'made' }>;

const QUEUE = /^faststream\.rabbit(?:\.\w+)*\.RabbitQueue$/;
const EXCHANGE = /^faststream\.rabbit(?:\.\w+)*\.RabbitExchange$/;
const PUBSUB = /^faststream\.redis(?:\.\w+)*\.PubSub$/;

const isTrue = (located: Located | undefined): boolean => located?.value.kind === 'constant' && located.value.text === 'True';

export class FastStream {
  constructor(
    private readonly reading: BrokerReading,
    private readonly channels: Channels,
    private readonly types: MessageTypes,
    private readonly publishers: Publishers,
    private readonly rabbit: Rabbit,
  ) {}

  write({ calls }: Found, isOver: (info: FunctionInfo | undefined) => boolean): void {
    for (const info of this.reading.values.functions) if (info.fn.decorators.length > 0 && !isOver(info)) this.#decorated(info);
    for (const each of calls) {
      if (each.method !== 'publish' || isOver(each.info)) continue;
      this.publishers.draw(each, (place) => {
        const values = this.reading.values;
        const thing = values.of(each.on, place);
        const known = this.reading.knownAt(each.on, place, each.method)?.known;
        const ask = thing.is === 'unread' ? thing.asked : undefined;
        const message = argumentAt(each.call, place, 0, 'message');
        if (known?.role === 'publisher' && thing.is === 'made') return this.#sending(known, thing.call, thing.place, message, 0, thing);
        if (known?.role !== 'broker') return { known: undefined, name: { is: 'none' }, isWhole: false, asks: [ask] };
        return this.#sending(known, each.call, place, message, 1, thing);
      });
    }
  }

  /** Where the decorators of a function are read. */
  #around({ outer, owner, file }: FunctionInfo): Place {
    const { values } = this.reading;
    return outer !== undefined ? values.placeOf(outer) : owner !== undefined ? values.placeIn(owner) : values.moduleOf(file);
  }

  #decorated(info: FunctionInfo): void {
    const place = this.#around(info);
    for (const decorator of info.fn.decorators) {
      const { callee } = decorator.kind === 'call' ? decorator : { callee: undefined };
      if (decorator.kind === 'call' && callee?.kind === 'attribute' && (callee.name === 'subscriber' || callee.name === 'publisher')) {
        const known = this.reading.knownAt(callee.object, place)?.known;
        const [may] = known === undefined ? this.reading.maybeAt(callee.object, place) : [];
        if (may !== undefined) {
          this.channels.row('channel-dynamic', info.file, decorator, `${written(callee)}(…)`, `${info.label} is on one of several things, ${may.path} among them, and nothing here says which, so its channel was not read.`, 'Nothing to do where the others only stand in for it. To have it read, make the broker in one place.');
        } else if (known?.role === 'router') {
          this.channels.row('channel-dynamic', info.file, decorator, `${written(callee)}(…)`, `${info.label} is on a router of FastStream, whose names may be given a prefix where it is included, so its channel was not read.`, 'Nothing to change in the code: look for the function by its name, or put it on the broker itself.');
        } else if (known?.role === 'broker') {
          if (callee.name === 'subscriber') this.#subscriber(info, known, decorator, place);
          else this.#returned(info, known, decorator, place, decorator);
        }
        continue;
      }
      // `@paid`, where `paid = broker.publisher("orders.paid")`.
      if (decorator.kind !== 'name' && decorator.kind !== 'attribute') continue;
      const found = this.reading.knownAt(decorator, place);
      if (found?.known.role === 'publisher' && found.thing.is === 'made') this.#returned(info, found.known, found.thing.call, found.thing.place, decorator);
    }
  }

  /** What a function gives back is what is published. */
  #returned(info: FunctionInfo, known: Known, call: CallExpression, place: Place, at: Expression): void {
    const { name, exchange } = this.#sending(known, call, place, undefined, 0);
    const payload = info.fn.returns === undefined ? undefined : this.types.given(info.fn.returns, info.reads);
    this.channels.publish({ from: info, at, text: `@${written(at)}`, method: 'publisher', known, name, ...(exchange === undefined ? {} : { exchange }), payload, isHeuristic: false });
  }

  /** What a call of `publish`, or of `publisher`, sends to; `from` is the place of the first name among what it is handed. */
  #sending(known: Known, call: CallExpression, place: Place, message: Located | undefined, from: 0 | 1, thing?: Thing): Publishing {
    const isOpen = isOpenCall(call);
    const more = { known, message, ...(thing === undefined ? {} : { thing }) };
    if (known.transport !== 'rabbit') {
      const located = argumentAt(call, place, from, known.transport === 'kafka' ? 'topic' : 'channel');
      const other = argumentAt(call, place, 99, 'list', 'stream');
      // A list and a stream of Redis are no channels: nothing is told of what comes, it is asked for.
      if (located === undefined && other !== undefined) return { known: undefined, name: { is: 'none' }, isWhole: true, asks: [] };
      const name = this.#plain(this.reading.nameAt(this.#inside(located, PUBSUB), isOpen));
      return { ...more, name, isWhole: name.is !== 'unread', asks: [askedIn(name)] };
    }
    const routing = this.reading.nameAt(argumentAt(call, place, 99, 'routing_key'));
    const queue = this.#madeOf(argumentAt(call, place, from, 'queue'), QUEUE);
    const key = this.#plain(routing.is === 'none' ? (queue.made === undefined ? this.reading.nameAt(queue.located, isOpen) : this.#routingOf(queue.made)) : routing);
    const exchange = this.#exchange(argumentAt(call, place, from + 1, 'exchange'));
    return publishing({ ...more, key, exchange, asks: [askedIn(key)] });
  }

  #subscriber(info: FunctionInfo, known: Known, call: CallExpression, place: Place): void {
    const text = `@${written(call.callee)}`;
    const base = { handler: info, file: info.file, at: call, text, spelling: 'subscriber', known };
    const isMany = argumentAt(call, place, 99, 'batch') !== undefined;
    const type = isMany ? undefined : this.#handed(info);
    if (known.transport === 'rabbit') {
      const { made, located } = this.#madeOf(argumentAt(call, place, 0, 'queue'), QUEUE);
      const name = this.#plain(this.reading.nameAt(made === undefined ? located : this.reading.argumentOf(made, 0, 'name'), isOpenCall(call)));
      const queue: Queue | undefined = name.is === 'known' ? { key: `name ${name.name}`, name: name.name, text: `'${name.name}'`, ...(name.variable === undefined ? {} : { variable: name.variable }) } : undefined;
      const handed = argumentAt(call, place, 1, 'exchange');
      const exchange = this.#exchange(handed);
      if (queue !== undefined && exchange !== undefined) {
        const key = made === undefined ? name : this.#routingOf(made);
        const said = key.is === 'known' ? key.name : undefined;
        this.rabbit.bind({ queue, exchange, exchangeText: exchange === null ? written(handed?.value ?? call) : `'${exchange.name}'`, key: said, keyText: said === undefined ? '…' : `'${said}'`, file: info.file, line: call.line });
      }
      this.rabbit.consume({ queue, name, ...base, type, isHeuristic: false });
      return;
    }
    const names: { readonly name: Name; readonly isPattern: boolean }[] = [];
    if (known.transport === 'redis') {
      const located = argumentAt(call, place, 0, 'channel');
      if (located === undefined && argumentAt(call, place, 99, 'list', 'stream') !== undefined) return;
      const { made } = this.#madeOf(located, PUBSUB);
      names.push({ name: this.#plain(this.reading.nameAt(this.#inside(located, PUBSUB), isOpenCall(call))), isPattern: made !== undefined && isTrue(this.reading.argumentOf(made, 1, 'pattern')) });
    } else {
      const pattern = argumentAt(call, place, 99, 'pattern');
      if (pattern !== undefined) names.push({ name: this.reading.nameAt(pattern), isPattern: true });
      for (const each of call.args) names.push({ name: each.kind === 'starred' ? { is: 'unread', why: 'its topics are a list put in as the program runs' } : this.#plain(this.reading.nameAt({ value: each, place })), isPattern: false });
      if (names.length === 0) names.push({ name: { is: 'none' }, isPattern: false });
    }
    const to = names.flatMap(({ name, isPattern }): Subscribed[] => {
      this.channels.rowOfName(name, info.file, call, text, 'consumes');
      if (name.is !== 'known') return [];
      const more = { isEntry: true, isHeuristic: false, ...(name.variable === undefined ? {} : { variable: name.variable }) };
      if (!isPattern) return [{ channel: name.name, ...more }];
      const found = this.reading.patternOf(known, name.name);
      if (found === undefined) this.channels.row('channel-dynamic', info.file, call, text, `${text} subscribes by ${name.name}, which is written in a way only Python reads, so it is joined to no channel.`, NAME_HINT);
      return found === undefined ? [] : [{ ...found, ...more }];
    });
    if (to.length < names.length) this.channels.takesUnread(info, known);
    if (to.length > 0) this.channels.consume({ ...base, to, type: to.length === 1 ? type : undefined });
  }

  /** What an exchange is, by its name or by an object of the library; both declare it. */
  #exchange(located: Located | undefined): Exchange {
    const { made } = this.#madeOf(located, EXCHANGE);
    const name = this.reading.nameAt(made === undefined ? located : this.reading.argumentOf(made, 0, 'name'));
    if (name.is === 'none') return undefined;
    if (name.is !== 'known') return null;
    const passive = made === undefined ? undefined : this.reading.argumentOf(made, 99, 'passive', 'declare');
    if (passive === undefined) this.rabbit.declare(name.name, this.rabbit.typeOf(made === undefined ? undefined : this.reading.argumentOf(made, 1, 'type')));
    return { name: name.name };
  }

  /** The key a queue is bound under: its own, or its name. */
  #routingOf(made: Made): Name {
    const key = this.reading.nameAt(this.reading.argumentOf(made, 99, 'routing_key'));
    return key.is === 'none' ? this.reading.nameAt(this.reading.argumentOf(made, 0, 'name')) : key;
  }

  #madeOf(located: Located | undefined, path: RegExp): { readonly made?: Made; readonly located: Located | undefined } {
    const thing = located === undefined ? undefined : this.reading.values.of(located.value, located.place);
    return thing?.is === 'made' && path.test(pathOfThing(thing) ?? '') ? { made: thing, located } : { located };
  }

  /** The name an object of the library is made with; the value itself where it is none. */
  #inside(located: Located | undefined, path: RegExp): Located | undefined {
    const { made } = this.#madeOf(located, path);
    return made === undefined ? located : this.reading.argumentOf(made, 0, 'channel', 'name');
  }

  /** `orders.{id}` is a pattern in the words of the broker. */
  #plain(name: Name): Name {
    return name.is === 'known' && /[{}]/.test(name.name) ? { is: 'unread', why: 'a part of it in braces stands for any word' } : name;
  }

  /** The model a function is handed as the message: its one parameter that nothing else fills. */
  #handed({ fn, owner, marks, reads }: FunctionInfo): string | undefined {
    const { modules } = this.reading;
    const own = owner === undefined || marks.includes('staticmethod') ? fn.parameters : fn.parameters.slice(1);
    const [only, more] = own.filter(({ annotation, default: value }) => {
      if (value !== undefined || annotation === undefined) return value === undefined;
      if (annotation.kind === 'subscript' && lastOf(annotation.object) === 'Annotated') return false;
      const type = modules.follow(reads.of(annotation));
      return !(type.kind === 'import' && /^(?:faststream|logging)\./.test(type.path)) && !(type.kind === 'annotated' && type.type !== undefined);
    });
    return only?.annotation === undefined || more !== undefined ? undefined : this.types.annotated(only.annotation, reads);
  }
}
