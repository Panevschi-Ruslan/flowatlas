/**
 * RabbitMQ, by `aio-pika` and `pika` (P440): what is published on an exchange
 * under a key, and what a queue takes through its bindings.
 *
 * It is written as the TypeScript reader writes it (P411, P417, R201). A
 * publish is on the channel of its key, with the exchange beside it; on the
 * default exchange the key is the name of a queue. A consumer of a queue takes
 * from the channel of the queue's own name, and from what each binding routes
 * to it by the type of the exchange. What is declared and bound is kept on the
 * node of the repository, for the linker to read beside what other services
 * declare and bind.
 */
import {
  CONSUMED_QUEUE_META,
  EXCHANGE_FACTS_META,
  EXCHANGE_UNDECLARED_META,
  FANOUT_VIA,
  makeRepoId,
  type DeclaredExchange,
  type RecordedExchangeBinding,
  type RecordedQueueBinding,
  type SubscriptionPattern,
  type UndeclaredBinding,
} from '@flowatlas/core';
import { knownAs, pathOfThing, TRANSPORTS, type Known } from './brokers.js';
import { argumentAt, isOpenCall, notSaid, type Asking, type BrokerReading, type Found } from './broker-reading.js';
import { askedIn, type Name } from './channel-names.js';
import { NAME_HINT, type Channels, type Subscribed } from './channels.js';
import { handlerOf } from './handlers.js';
import type { FunctionInfo } from './meaning.js';
import type { MessageTypes } from './message-types.js';
import type { Publishers, Publishing } from './publishing.js';
import { written } from './requests.js';
import type { Asked, Located, Place, Thing } from './settings.js';
import type { Position } from './syntax/index.js';

const { adapter: ADAPTER, channelKind: CHANNEL_KIND } = TRANSPORTS.rabbit;

type Route = 'pattern' | 'exact' | 'every' | 'headers';
const ROUTES: Readonly<Record<string, Route>> = { topic: 'pattern', direct: 'exact', fanout: 'every', headers: 'headers' };
const WORDS = { delimiter: '.', one: '*', many: '#', manyAt: 'anywhere', manyMayBeEmpty: true } as const;

const BINDING_HINT = "Write the binding's exchange and key as text or as constants, so that what the binding routes to the queue is read by the exchange's type.";
const HEADERS_HINT = "Which messages reach the handler is decided by the headers a publish sets and the binding's arguments, not by the key; check them where the join matters.";

/** A queue: by its name, or by what declared one the broker names. */
export interface Queue {
  readonly key: string;
  readonly name?: string;
  /** The setting its name is the default of. */
  readonly variable?: string;
  readonly text: string;
}

/** An exchange as a call names it: `null` where one is written and not read, and nothing where it is the default one. */
export type Exchange = { readonly name: string } | null | undefined;

export interface Binding {
  readonly queue: Queue | undefined;
  readonly exchange: Exchange;
  readonly exchangeText: string;
  /** Nothing where it is written and not read. */
  readonly key: string | undefined;
  readonly keyText: string;
  readonly file: string;
  readonly line: number;
}

export interface Consumer {
  readonly queue: Queue | undefined;
  /** Why the queue was not read. */
  readonly name: Name;
  readonly known: Known;
  readonly handler: FunctionInfo | undefined;
  readonly type: string | undefined;
  readonly file: string;
  readonly at: Position;
  readonly text: string;
  readonly spelling: string;
  readonly isHeuristic: boolean;
}

interface Declared {
  readonly type?: string;
  readonly why?: string;
}

const quoted = (text: string): string => `'${text}'`;

export class Rabbit {
  readonly #exchanges = new Map<string, Declared[]>();
  readonly #bindings: Binding[] = [];
  readonly #exchangesBound: RecordedExchangeBinding[] = [];
  readonly #byQueue = new Map<string, Binding[]>();
  /** What `queue_unbind` and `unbind` take away. */
  readonly #undone: Binding[] = [];
  readonly #consumers: Consumer[] = [];
  #isUndeclared = false;

  constructor(
    private readonly reading: BrokerReading,
    private readonly channels: Channels,
    private readonly types: MessageTypes,
    private readonly publishers: Publishers,
  ) {}

  // What is said to be there.

  declare(name: string, type: Declared): void {
    if (name !== '') this.#exchanges.set(name, [...(this.#exchanges.get(name) ?? []), type]);
  }

  bind(binding: Binding): void {
    this.#bindings.push(binding);
    if (binding.queue === undefined) return;
    const beside = this.#byQueue.get(binding.queue.key);
    if (beside === undefined) this.#byQueue.set(binding.queue.key, [binding]);
    else beside.push(binding);
  }

  consume(consumer: Consumer): void {
    this.#consumers.push(consumer);
  }

  read({ calls, loops, kept }: Found, isOver: (info: FunctionInfo | undefined) => boolean): void {
    for (const each of calls) {
      if (isOver(each.info)) continue;
      const known = this.reading.knownAt(each.on, each.place)?.known;
      if (known !== undefined && known.transport !== 'rabbit') continue;
      switch (each.method) {
        case 'exchange_declare':
        case 'declare_exchange':
          if (known?.role === 'rabbit') this.#declared(each);
          break;
        case 'publish':
        case 'basic_publish':
          this.#publish(each);
          break;
        case 'queue_bind':
        case 'bind':
          for (const binding of this.#boundBy(each)) this.bind(binding);
          this.#between(each);
          break;
        case 'exchange_bind':
          this.#between(each);
          break;
        case 'queue_unbind':
        case 'unbind':
          this.#undone.push(...this.#boundBy(each));
          break;
        case 'basic_consume':
        case 'consume':
        case 'iterator':
        case 'basic_get':
        case 'get':
          this.#consumed(each, kept.get(each.call) ?? new Set());
          break;
        default:
      }
    }
    for (const { iterable, names, place, info } of loops) {
      if (isOver(info)) continue;
      const found = this.reading.knownAt(iterable, place);
      if (found?.known.role !== 'queue') continue;
      const { queue, name } = this.#queueOf({ value: iterable, place });
      this.#consumers.push({ queue, name, known: found.known, handler: info, type: info === undefined ? undefined : this.types.received(info, new Set(names), found.known.client), file: place.file, at: iterable, text: written(iterable), spelling: 'iterator', isHeuristic: false });
    }
  }

  #declared({ call, method, place, info }: Asking): void {
    const name = argumentAt(call, place, 0, method === 'exchange_declare' ? 'exchange' : 'name');
    const passive = argumentAt(call, place, 99, 'passive');
    // Asks whether it is there, and says nothing of its type.
    if (name === undefined || (passive !== undefined && !(passive.value.kind === 'constant' && passive.value.text === 'False'))) return;
    const type = argumentAt(call, place, 1, method === 'exchange_declare' ? 'exchange_type' : 'type');
    for (const said of this.reading.namesOf(name, info)) if (said.name.is === 'known') this.declare(said.name.name, isOpenCall(call) && type === undefined ? { why: 'its type is put together as the program runs' } : this.typeOf(type));
  }

  /** `"topic"`, `ExchangeType.TOPIC`; one that is not written is `direct`. */
  typeOf(type: Located | undefined): Declared {
    if (type === undefined) return { type: 'direct' };
    const thing = this.reading.values.of(type.value, type.place);
    const [, member] = thing.is === 'package' ? (/\.ExchangeType\.(\w+?)(?:\.value)?$/.exec(thing.path) ?? []) : [];
    const name = member ?? this.#textOf(type);
    return name === undefined ? { why: `its type is ${written(type.value)}, which is not read` } : { type: name.toLowerCase().replaceAll('_', '-') };
  }

  #textOf(located: Located): string | undefined {
    const name = this.reading.nameAt(located);
    return name.is === 'known' ? name.name : undefined;
  }

  // What is published.

  #publish(asked: Asking): void {
    const { call, on, method } = asked;
    this.publishers.draw(asked, (place) => {
      const values = this.reading.values;
      const thing = values.of(on, place);
      const known = this.reading.knownAt(on, place, method)?.known;
      const ask = thing.is === 'unread' ? thing.asked : undefined;
      const isPika = known?.role === 'rabbit' && method === 'basic_publish';
      if (!isPika && (known?.role !== 'exchange' || method !== 'publish')) return { known: undefined, name: this.reading.nameAt(argumentAt(call, place, 1, 'routing_key')), isWhole: false, asks: [ask] };
      const key = this.reading.nameAt(argumentAt(call, place, 1, 'routing_key'), isOpenCall(call));
      const written = isPika ? this.#exchangeNamed(argumentAt(call, place, 0, 'exchange')) : this.#exchangeOf(thing);
      const body = isPika ? argumentAt(call, place, 2, 'body') : this.#bodyOf(argumentAt(call, place, 0, 'message'));
      return publishing({ known, thing, key, exchange: written.exchange, message: body, asks: [ask, askedIn(key), written.asked] });
    });
  }

  /** `Message(b"…")` is what is in it. */
  #bodyOf(message: Located | undefined): Located | undefined {
    const thing = message === undefined ? undefined : this.reading.values.of(message.value, message.place);
    return thing?.is === 'made' && /^aio_pika(?:\.message)?\.Message$/.test(thing.path) ? argumentAt(thing.call, thing.place, 0, 'body') : message;
  }

  #exchangeNamed(located: Located | undefined): { readonly exchange: Exchange; readonly asked?: Asked | undefined } {
    const name = this.reading.nameAt(located);
    if (name.is === 'none') return { exchange: undefined };
    return name.is === 'known' ? { exchange: { name: name.name } } : { exchange: null, asked: askedIn(name) };
  }

  /** The exchange a thing is: by the name it was declared or asked for with. */
  #exchangeOf(thing: Thing): { readonly exchange: Exchange; readonly asked?: Asked | undefined } {
    if (thing.is === 'made') {
      const name = argumentAt(thing.call, thing.place, 0, 'name');
      return name === undefined ? { exchange: null } : this.#exchangeNamed(name);
    }
    if (pathOfThing(thing)?.endsWith('.default_exchange') === true) return { exchange: undefined };
    return { exchange: null, asked: thing.is === 'unread' ? thing.asked : undefined };
  }

  // What is bound and consumed.

  /** The queue a call names or is on: by its name, or by what declared it. */
  #queueOf(located: Located | undefined): { readonly queue: Queue | undefined; readonly name: Name } {
    if (located === undefined) return { queue: undefined, name: { is: 'none' } };
    const { value, place } = located;
    const thing = this.reading.values.of(value, place);
    const isDeclared = thing.is === 'made' && (knownAs(thing.path)?.role === 'queue' || thing.path.endsWith('.queue_declare'));
    if (isDeclared) {
      const name = this.reading.nameAt(argumentAt(thing.call, thing.place, 0, 'name', 'queue'));
      const text = written(value);
      if (name.is === 'known') return { queue: { key: `name ${name.name}`, name: name.name, text: quoted(name.name), ...(name.variable === undefined ? {} : { variable: name.variable }) }, name };
      const key = this.reading.keyOf(value, place, thing);
      return { queue: key === undefined ? undefined : { key, text }, name };
    }
    const name = this.reading.nameAt(located);
    if (name.is === 'known') return { queue: { key: `name ${name.name}`, name: name.name, text: quoted(name.name), ...(name.variable === undefined ? {} : { variable: name.variable }) }, name };
    // `result.method.queue` of pika: the name of what was declared.
    const from = this.#declaration(located);
    return from === undefined ? { queue: undefined, name } : this.#queueOf(from);
  }

  #declaration({ value, place }: Located): Located | undefined {
    if (value.kind === 'attribute' && value.name === 'queue' && value.object.kind === 'attribute' && value.object.name === 'method') {
      const on = { value: value.object.object, place };
      const thing = this.reading.values.of(on.value, place);
      return thing.is === 'made' && thing.path.endsWith('.queue_declare') ? on : undefined;
    }
    if (value.kind !== 'name') return undefined;
    const [only, more] = this.reading.values.waysTo(value, place);
    return only === undefined || only === 'handed' || more !== undefined || only.value.kind === 'name' ? undefined : this.#declaration(only);
  }

  /** What a call binds, or takes away: both are handed the same. */
  #boundBy({ call, on, method, place, info }: Asking): readonly Binding[] {
    const isPika = method.startsWith('queue_');
    const role = isPika ? 'rabbit' : 'queue';
    const { all } = this.reading.each(info, place, (at) => {
      const thing = this.reading.values.of(on, at);
      const isKnown = this.reading.knownAt(on, at, method)?.known.role === role;
      const { queue, name } = this.#queueOf(isPika ? argumentAt(call, at, 0, 'queue') : { value: on, place: at });
      const exchange = argumentAt(call, at, isPika ? 1 : 0, 'exchange');
      const thingOf = exchange === undefined ? undefined : this.reading.values.of(exchange.value, exchange.place);
      const isThing = thingOf !== undefined && knownAs(pathOfThing(thingOf) ?? '')?.role === 'exchange';
      const said = isThing ? this.#exchangeOf(thingOf) : this.#exchangeNamed(exchange);
      const key = argumentAt(call, at, isPika ? 2 : 1, 'routing_key');
      // Where no key is written, the library takes the name of the queue.
      const isLeftOut = key === undefined ? !isOpenCall(call) : this.reading.values.of(key.value, key.place).is === 'none';
      const named = isLeftOut ? name : this.reading.nameAt(key, true);
      const text = named.is === 'known' ? named.name : named.is === 'none' && !isLeftOut ? '' : undefined;
      return {
        isKnown,
        binding: {
          queue,
          exchange: said.exchange,
          exchangeText: said.exchange == null ? (exchange === undefined ? '…' : written(exchange.value)) : quoted(said.exchange.name),
          key: text,
          keyText: text === undefined ? (key === undefined ? '…' : written(key.value)) : quoted(text),
          file: place.file,
          line: call.line,
        },
        isWhole: isKnown && queue !== undefined && said.exchange !== null && text !== undefined,
        asks: [thing.is === 'unread' ? thing.asked : undefined, askedIn(name), said.asked, askedIn(named)],
      };
    }, ({ binding }) => binding);
    // Which of several is made is not known, and none of them is said.
    return all.flatMap(({ value, isCertain }) => (value.isKnown && value.binding.exchange !== undefined ? [isCertain ? value.binding : { ...value.binding, exchange: null, key: undefined }] : []));
  }

  /** One exchange bound to another: by pika on its channel, by aio-pika on the one bound. */
  #between({ call, on, method, place }: Asking): void {
    const isPika = method === 'exchange_bind';
    if (!isPika && (method !== 'bind' || this.reading.knownAt(on, place, method)?.known.role !== 'exchange')) return;
    const nameOf = (located: Located | undefined): string | null => {
      if (located === undefined) return null;
      const thing = this.reading.values.of(located.value, located.place);
      const isThing = knownAs(pathOfThing(thing) ?? '')?.role === 'exchange';
      return (isThing ? this.#exchangeOf(thing) : this.#exchangeNamed(located)).exchange?.name ?? null;
    };
    const to = isPika ? argumentAt(call, place, 0, 'destination') : { value: on, place };
    const from = argumentAt(call, place, isPika ? 1 : 0, isPika ? 'source' : 'exchange');
    this.#exchangesBound.push({ adapter: ADAPTER, from: nameOf(from), to: nameOf(to) });
  }

  /** Where a binding is taken away again, whenever that runs; what of it was not read may be this one. */
  #undoneAt({ queue, exchange, key }: Binding): string | undefined {
    const found = this.#undone.find(
      (each) =>
        (each.queue === undefined || queue === undefined || each.queue.key === queue.key) &&
        (each.exchange == null || exchange == null || each.exchange.name === exchange.name) &&
        (each.key === undefined || key === undefined || each.key === key),
    );
    return found === undefined ? undefined : `${found.file}:${found.line}`;
  }

  #consumed({ call, on, method, place, info }: Asking, names: ReadonlySet<string>): void {
    const text = `${written(call.callee)}(…)`;
    const isHanded = method === 'basic_consume' || method === 'consume';
    const { all, split } = this.reading.each(info, place, (at) => {
      const thing = this.reading.values.of(on, at);
      const known = this.reading.knownAt(on, at, method)?.known;
      const isPika = known?.role === 'rabbit' && known.client === 'pika';
      const isKnown = isPika ? method !== 'get' && method !== 'iterator' : known?.role === 'queue' && method !== 'basic_consume' && method !== 'basic_get';
      const { queue, name } = this.#queueOf(isPika ? argumentAt(call, at, 0, 'queue') : { value: on, place: at });
      // `channel.consume(queue)` of pika is looped over, and `queue.consume(f)` of aio-pika is handed a function.
      const handler = !isHanded || (isPika && method === 'consume') ? undefined : argumentAt(call, at, isPika ? 1 : 0, 'on_message_callback', 'callback');
      const by = handler === undefined ? undefined : handlerOf(handler, this.reading.values);
      const asked = handler === undefined || by !== undefined ? undefined : this.reading.values.of(handler.value, at);
      return { known: isKnown ? known : undefined, queue, name, isPika, handler, by, isWhole: isKnown && queue !== undefined && (handler === undefined || by !== undefined), asks: [thing.is === 'unread' ? thing.asked : undefined, askedIn(name), asked?.is === 'unread' ? asked.asked : undefined] };
    }, ({ queue, by }) => [queue, by?.id]);
    if (split !== undefined) this.channels.row('channel-dynamic', place.file, call, text, notSaid(split, text), NAME_HINT);
    for (const { value: { known, queue, name, isPika, handler, by, }, by: caller } of all) {
      if (known === undefined) continue;
      const own = handler === undefined ? info : by;
      const messages = handler === undefined ? (isPika ? bodyAmong(names) : names) : own === undefined ? new Set<string>() : messageOf(own, isPika);
      const type = own === undefined ? undefined : this.types.received(own, messages, known.client);
      const site = caller === undefined ? { file: place.file, at: call, text } : { file: caller.place.file, at: caller.call, text: `${written(caller.call.callee)}(…)` };
      this.consume({ queue, name, known, handler: own, type, ...site, spelling: method, isHeuristic: caller !== undefined });
    }
  }

  // Drawing.

  /** What is read of the type of each exchange, where every declaration agrees. */
  #types(): ReadonlyMap<string, Declared> {
    return new Map(
      [...this.#exchanges].map(([name, all]) => {
        const named = [...new Set(all.flatMap(({ type }) => type ?? []))].sort();
        const [type, more] = named;
        const why = more === undefined ? all.find((each) => each.type === undefined)?.why : `it is declared as ${named.join(' and ')}`;
        return [name, why !== undefined || type === undefined ? { why: why ?? 'no type is written' } : { type }];
      }),
    );
  }

  write(): void {
    const types = this.#types();
    for (const each of this.#consumers) this.#consumer(each, types);
    this.#facts(types);
  }

  #consumer({ queue, name, known, handler, type, file, at, text, spelling, isHeuristic }: Consumer, types: ReadonlyMap<string, Declared>): void {
    const symbol = handler?.label ?? text;
    const own = queue?.name;
    const to: Subscribed[] = own === undefined ? [] : [{ channel: own, isEntry: true, isHeuristic, ...(queue?.variable === undefined ? {} : { variable: queue.variable }) }];
    if (own !== undefined && queue?.variable !== undefined) this.channels.rowOfName(name, file, at, text, 'consumes');
    const exchanges = new Set<string>();
    const undeclared: UndeclaredBinding[] = [];
    let isUnread = false;
    let isKeyUnread = false;
    const bindings = queue === undefined ? [] : (this.#byQueue.get(queue.key) ?? []);
    const said = queue?.text ?? 'it';
    for (const each of bindings) {
      const place = `${each.file}:${each.line}`;
      const lost = (what: string, more: { readonly sites?: number; readonly meta?: Record<string, unknown> } = {}): void =>
        this.channels.row('queue-binding-unread', file, at, symbol, `${symbol} consumes the queue ${said}, which ${place} binds ${what}`, BINDING_HINT, { level: 'info', ...more });
      const beside = own === undefined ? {} : { queue: own };
      const undoneAt = this.#undoneAt(each);
      if (undoneAt !== undefined) lost(`on the exchange ${each.exchangeText} by the key ${each.keyText}, and ${undoneAt} takes that away again: when each runs is not known, so it is joined as a guess`);
      const add = (channel: string, meta: Record<string, unknown>, pattern?: SubscriptionPattern): void => void to.push({ channel, isEntry: own === undefined, isHeuristic: isHeuristic || undoneAt !== undefined, meta, ...(pattern === undefined ? {} : { pattern }) });
      if (each.exchange === null || each.exchange === undefined) {
        isUnread = true;
        lost(each.key === undefined ? `on the exchange ${each.exchangeText} by the key ${each.keyText}, neither of which is read: it is joined to nothing` : `on the exchange ${each.exchangeText}, which is not read: its key is joined as a name, and as a pattern only as a guess`);
        isKeyUnread ||= each.key === undefined;
        if (each.key === undefined || each.key === '') continue;
        const assumed = `the exchange the queue ${said} is bound on (${each.exchangeText}) is not read`;
        const pattern = isWords(each.key) ? segments(each.key, { adapter: ADAPTER }, assumed) : undefined;
        add(each.key, { binding: { ...beside, key: each.key } }, pattern);
        continue;
      }
      const { name: exchange } = each.exchange;
      const declared = types.get(exchange);
      const route = declared?.type === undefined ? undefined : ROUTES[declared.type];
      const why = declared === undefined ? 'it is declared nowhere this reads' : declared.type === undefined ? declared.why : undefined;
      const assumed = route !== undefined ? undefined : why === undefined ? `the exchange ${exchange} is of the type ${declared?.type ?? '?'}, which routes in a way this does not read` : `the type of the exchange ${exchange} is not read: ${why}`;
      if (each.key === undefined && route !== 'every') {
        // Of an exchange declared nowhere here the linker says it, once every service is read.
        isKeyUnread ||= declared !== undefined;
        if (declared === undefined) {
          this.#isUndeclared = true;
          undeclared.push({ exchange, key: null, keyText: each.keyText, at: place, ...beside });
        }
        const consumer = handler === undefined ? undefined : `consumer:${handler.id}`;
        lost(`on the exchange ${exchange} by the key ${each.keyText}, which is not read: it is joined to nothing`, declared === undefined && consumer !== undefined ? { sites: 1, meta: { [EXCHANGE_UNDECLARED_META]: exchange, at: place, consumer } } : {});
        continue;
      }
      exchanges.add(exchange);
      if (route === 'headers') this.channels.row('exchange-by-headers', file, at, symbol, `${symbol} consumes the queue ${said}, bound on the exchange ${exchange}, which routes by the message's headers: it is joined by its key as written.`, HEADERS_HINT, { level: 'info' });
      if (route === 'every') {
        add(`# (exchange ${exchange})`, { binding: { ...beside, exchange } }, { ...segments('#', { adapter: ADAPTER, exchange }), via: FANOUT_VIA } as SubscriptionPattern);
        continue;
      }
      const key = each.key ?? '';
      if (declared === undefined) {
        this.#isUndeclared = true;
        undeclared.push({ exchange, key, ...beside });
      }
      const meta = { binding: { ...beside, exchange, key }, ...(declared === undefined ? { [EXCHANGE_UNDECLARED_META]: exchange } : {}) };
      // A publish with no key is one to the exchange, and to nothing narrower.
      const address = key === '' ? exchange : key;
      // A pattern of a topic exchange is no name, and is drawn apart from a key that is spelled the same; a guess keeps the key's own channel.
      if (route === 'exact' || route === 'headers' || !isWords(address)) add(address, meta);
      else add(route === 'pattern' ? `${address} (exchange ${exchange})` : address, meta, segments(address, { adapter: ADAPTER, exchange }, assumed));
    }
    if (own === undefined && to.length === 0) {
      this.channels.rowOfName(name, file, at, text, 'consumes');
      this.channels.takesUnread(handler, known);
    }
    if (to.length === 0) return;
    const all = [...exchanges].sort();
    const [first, more] = all;
    this.channels.consume({
      handler,
      file,
      at,
      text,
      spelling,
      known,
      to,
      type,
      takesMore: isKeyUnread,
      meta: {
        ...(first === undefined ? (isUnread ? { exchange: null } : {}) : more === undefined ? { exchange: first } : { exchanges: all }),
        ...(own === undefined ? {} : { [CONSUMED_QUEUE_META]: own }),
        ...(undeclared.length === 0 ? {} : { [EXCHANGE_UNDECLARED_META]: undeclared }),
      },
    });
  }

  /** What the service says of its exchanges and bindings, for the linker to read beside what the others say. */
  #facts(types: ReadonlyMap<string, Declared>): void {
    const exchanges = [...types]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([exchange, { type, why }]): DeclaredExchange => {
        const route = type === undefined ? undefined : ROUTES[type];
        return { adapter: ADAPTER, exchange, ...(type === undefined ? {} : { type }), ...(route === undefined ? {} : { route }), ...(why === undefined ? {} : { why }) };
      });
    // The linker takes each of these for one that is there, so one that may be gone is not among them.
    const bindings = this.#bindings.filter((each) => this.#undoneAt(each) === undefined).flatMap(({ queue, exchange, exchangeText, key, keyText, file, line }): RecordedQueueBinding[] =>
      queue?.name === undefined ? [] : [{ adapter: ADAPTER, queue: queue.name, exchange: exchange?.name ?? null, exchangeText, key: key ?? null, keyText, file, line }],
    );
    const between = this.#exchangesBound;
    if (exchanges.length === 0 && bindings.length === 0 && between.length === 0 && !this.#isUndeclared) return;
    const facts = { ...(exchanges.length === 0 ? {} : { exchanges }), ...(bindings.length === 0 ? {} : { bindings }), spellings: [{ adapter: ADAPTER, channelKind: CHANNEL_KIND, ...WORDS }], ...(between.length === 0 ? {} : { between }) };
    const { builder, service } = this.channels.options;
    builder.addNode({ id: makeRepoId(service), type: 'repo', label: service, repo: service, meta: { [EXCHANGE_FACTS_META]: facts } });
  }
}

const isWords = (key: string): boolean => key.split('.').some((word) => word === '*' || word === '#');

const segments = (text: string, scope: { readonly adapter: string; readonly exchange?: string }, assumed?: string): SubscriptionPattern =>
  ({ kind: 'segments', text, ...WORDS, scope, ...(assumed === undefined ? {} : { assumed }) }) as SubscriptionPattern;

/** What a publish under a key is on: the key, or the exchange where the key says nothing. */
export const publishing = ({ known, thing, key, exchange, message, asks }: Omit<Publishing, 'name' | 'exchange' | 'isWhole'> & { readonly key: Name; readonly exchange: Exchange }): Publishing => {
  const name: Name = key.is === 'none' && exchange != null ? { is: 'known', name: exchange.name, via: 'const' } : key;
  return {
    known,
    ...(thing === undefined ? {} : { thing }),
    name,
    ...(exchange === undefined ? {} : { exchange: exchange?.name ?? null }),
    message,
    isWhole: name.is !== 'unread' && exchange !== null,
    asks,
  };
};

/** `for method, properties, body in channel.consume(…)`: the last of the three pika gives. */
const bodyAmong = (names: ReadonlySet<string>): ReadonlySet<string> => {
  const [, , body] = names;
  return new Set(body === undefined || names.size > 3 ? [] : [body]);
};

/** What a function that is handed messages calls one: the body, of the four pika hands over. */
const messageOf = ({ fn, owner, marks }: FunctionInfo, isPika: boolean): ReadonlySet<string> => {
  const own = owner === undefined || marks.includes('staticmethod') ? fn.parameters : fn.parameters.slice(1);
  const name = own[isPika ? 3 : 0]?.name;
  return new Set(name === undefined ? [] : [name]);
};
