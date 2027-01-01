/**
 * The channels a service publishes to and consumes from (P440), on Kafka,
 * RabbitMQ and Redis: `aiokafka`, `kafka-python`, `confluent-kafka`,
 * `aio-pika`, `pika`, `redis` and FastStream.
 *
 * A `send`, a `publish` or a `subscribe` is one of these where what it is
 * called on is known to be the library's: by an annotation, by what made it,
 * or by what a caller hands over. Anything else is nothing at all. A name is
 * known where one value is possible, and a row otherwise.
 *
 * What reads a consumer is the function that loops over it or asks it for
 * messages. A consumer nothing is seen reading is one all the same, with a
 * row for what is behind it.
 */
import { isOfBroker, pathOfThing, type Known, type Role } from './brokers.js';
import { argument, argumentAt, BrokerReading, callIn, isOpenCall, type Asking, type Found, type Said } from './broker-reading.js';
import { askedIn, nameOf } from './channel-names.js';
import type { Channels, Subscribed } from './channels.js';
import { NAME_HINT } from './channels.js';
import { FastStream } from './faststream.js';
import { handlerOf } from './handlers.js';
import { isBefore } from './definitions.js';
import type { FunctionInfo } from './meaning.js';
import type { MessageTypes } from './message-types.js';
import type { Modules } from './modules.js';
import { Publishers } from './publishing.js';
import { Rabbit } from './rabbit.js';
import { written } from './requests.js';
import { importsIn } from './scope.js';
import type { Located, Place, Thing, Values } from './settings.js';
import { isAfter, lasting, mayBeDropped, type PlacedIn, type Subscribing } from './subscribing.js';
import type { CallExpression, Expression, Position, Statement } from './syntax/index.js';

/** A method that publishes: where it is handed the name, and where the message. */
interface Sends {
  readonly name: readonly [at: number, name: string];
  readonly message?: readonly [at: number, name: string];
}

const SENDS: ReadonlyMap<string, Sends> = new Map([
  ['producer send', { name: [0, 'topic'], message: [1, 'value'] }],
  ['producer send_and_wait', { name: [0, 'topic'], message: [1, 'value'] }],
  ['producer send_batch', { name: [1, 'topic'] }],
  ['producer produce', { name: [0, 'topic'], message: [1, 'value'] }],
  ['redis publish', { name: [0, 'channel'], message: [1, 'message'] }],
] as const);

/** Ask a consumer for what came. */
const READS: ReadonlySet<string> = new Set(['getone', 'getmany', 'poll', 'consume', 'listen', 'get_message']);
const SUBSCRIBES: ReadonlySet<string> = new Set(['subscribe', 'psubscribe']);
const UNSUBSCRIBES: ReadonlySet<string> = new Set(['unsubscribe', 'punsubscribe']);
/** Lines that take something back, of one consumer, past which they are not told apart. */
const MAX_DROPS = 16;
/** Places one consumer is told what to take in, past which each reader is not joined to all of them. */
const MAX_TOLD = 32;
/** Guesses drawn for the readers of such consumers that do not say themselves what they take. */
const MAX_GUESSED = 5000;
const DROP_HINT = 'Read a consumer between the two, or subscribe it only to what it is to take.';
/** What makes a consumer that is handed its topics. */
const MAKERS: ReadonlySet<string> = new Set(['AIOKafkaConsumer', 'KafkaConsumer']);

/** The methods worth asking about, by the package a service imports. */
const METHODS: Readonly<Record<string, readonly string[]>> = {
  aiokafka: ['send', 'send_and_wait', 'send_batch', 'subscribe', 'unsubscribe', 'getone', 'getmany'],
  kafka: ['send', 'subscribe', 'unsubscribe', 'poll'],
  confluent_kafka: ['produce', 'subscribe', 'unsubscribe', 'poll', 'consume'],
  redis: ['publish', 'subscribe', 'psubscribe', 'unsubscribe', 'punsubscribe', 'listen', 'get_message'],
  aio_pika: ['publish', 'declare_exchange', 'bind', 'unbind', 'consume', 'iterator', 'get'],
  pika: ['basic_publish', 'exchange_declare', 'exchange_bind', 'queue_bind', 'queue_unbind', 'basic_consume', 'basic_get', 'consume'],
  faststream: ['publish'],
};
/** Named so by nothing but a library that sends messages. */
const TELLING: ReadonlySet<string> = new Set(['send_and_wait', 'produce', 'publish', 'basic_publish', 'subscribe', 'psubscribe']);

const ROLES: ReadonlySet<Role> = new Set(['consumer', 'pubsub']);

/** One `subscribe`, for the consumer of a key. */
interface Subscription {
  readonly key: string;
  readonly keys: ReadonlySet<string>;
  readonly known: Known;
  readonly call: CallExpression;
  readonly text: string;
  readonly spelling: string;
  readonly info: FunctionInfo | undefined;
  readonly file: string;
  readonly topics: readonly Topic[];
}

/** One `unsubscribe`, for the consumer of a key. */
interface Dropped extends PlacedIn {
  readonly at: CallExpression;
  readonly file: string;
  /** What it takes back; all there is where it names nothing, or something that is not read. */
  readonly names: ReadonlySet<string> | undefined;
}

/** One thing a consumer is told to take, and what is handed the messages of it, where that is said with it. */
interface Topic {
  readonly said: Said;
  readonly isPattern: boolean;
  readonly handler?: Located;
}

/** What makes a function a reader of a consumer. */
interface Reader {
  readonly on: Expression;
  readonly place: Place;
  readonly info: FunctionInfo | undefined;
  readonly at: Position;
  readonly messages: ReadonlySet<string>;
}

/** Where the names a consumer takes are written. */
interface Taking {
  readonly call: CallExpression;
  readonly info: FunctionInfo | undefined;
  /** What made the consumer, and no `subscribe`. */
  readonly isMaker?: true;
  readonly file: string;
  readonly text: string;
  readonly spelling: string;
  readonly topics: readonly Topic[];
}

export class Events {
  readonly #reading: BrokerReading;
  readonly #publishers: Publishers;
  readonly #rabbit: Rabbit;
  readonly #fast: FastStream;
  readonly #found: Found = { calls: [], loops: [], makes: [], kept: new Map() };
  /** By the key of the consumer each is on. */
  readonly #subscriptions = new Map<string, Subscription[]>();
  readonly #dropped = new Map<string, Dropped[]>();
  /** What each `subscribe` names, as one text: every reader of a consumer compares them. */
  readonly #texts = new WeakMap<readonly Topic[], string>();
  /** The consumers something reads: by what tells them apart, and by the call that makes each. */
  readonly #read = new Set<string>();
  readonly #readCalls = new Set<CallExpression>();
  #left: FunctionInfo | undefined;
  #leftCount = 0;
  #guessed = 0;

  constructor(
    private readonly values: Values,
    private readonly modules: Modules,
    private readonly channels: Channels,
    private readonly types: MessageTypes,
  ) {
    this.#reading = new BrokerReading(values, modules);
    this.#publishers = new Publishers(this.#reading, channels, types);
    this.#rabbit = new Rabbit(this.#reading, channels, types, this.#publishers);
    this.#fast = new FastStream(this.#reading, channels, types, this.#publishers, this.#rabbit);
  }

  write(): void {
    const { functions, bodies, asking } = this.values;
    const packages = new Set(this.modules.survey.paths.map((path) => path.split('.')[0] ?? ''));
    const methods = new Set(Object.entries(METHODS).flatMap(([name, all]) => (packages.has(name) ? all : [])));
    this.#beside();
    if (methods.size === 0) return;
    // Asked beside the questions of the other passes, with as many steps of their own.
    asking.grow((asking.limit - asking.taken) / 5);
    for (const info of functions) this.#reading.scan(info.fn.body, this.values.placeOf(info), info, methods, MAKERS, this.#found);
    for (const [file, body] of bodies) this.#reading.scan(body, this.values.moduleOf(file), undefined, methods, MAKERS, this.#found);

    const { calls, loops } = this.#found;
    const readers: Reader[] = [];
    for (const each of calls) {
      if (this.#isOver(each.info)) continue;
      this.#maybe(each);
      if (each.method === 'publish' || SENDS.has(`producer ${each.method}`)) this.#publish(each);
      else if (SUBSCRIBES.has(each.method)) this.#subscribe(each);
      else if (UNSUBSCRIBES.has(each.method)) this.#unsubscribe(each);
      if (READS.has(each.method)) readers.push({ on: each.on, place: each.place, info: each.info, at: each.call, messages: this.#found.kept.get(each.call) ?? new Set() });
    }
    const asked = new Set(calls.map(({ call }) => call));
    for (const { iterable, names, place, info } of loops) {
      if (this.#isOver(info)) continue;
      const called = callIn(iterable);
      // A loop over `pubsub.listen()` is a call of it, which is among those.
      if (called?.callee.kind === 'attribute' && READS.has(called.callee.name)) continue;
      const thing = this.values.of(iterable, place);
      if (thing.is === 'made' && asked.has(thing.call)) this.#found.kept.set(thing.call, new Set([...(this.#found.kept.get(thing.call) ?? []), ...names]));
      else readers.push({ on: iterable, place, info, at: iterable, messages: new Set(names) });
    }
    for (const each of readers) if (!this.#isOver(each.info)) this.#reader(each);
    this.#unread();
    const isOver = (info: FunctionInfo | undefined): boolean => this.#isOver(info);
    this.#rabbit.read(this.#found, isOver);
    if (packages.has('faststream')) this.#fast.write(this.#found, isOver);
    // What a binding routes depends on every exchange that is declared, whoever declares it.
    this.#rabbit.write();
    this.channels.write();
    if (this.#leftCount === 0) return;
    const { file, line, label } = this.#left === undefined ? { file: [...bodies.keys()][0] ?? '', line: 1, label: 'a module' } : { file: this.#left.file, line: this.#left.fn.line, label: this.#left.label };
    this.channels.row('channel-dynamic', file, { line, column: 1 }, `${label}(…)`, `The values of this service depend on each other in more ways than one reading goes through, so ${this.#leftCount} of the places that may publish or consume were not read, one in ${label} the first.`, NAME_HINT);
  }

  /** `import redis` with a `redis.py` of the service beside it: which of the two it is depends on how the program is started. */
  #beside(): void {
    for (const [file, body] of this.values.bodies) {
      for (const each of importsIn(body)) {
        const paths = each.kind === 'import' ? each.names.map(({ name }) => name) : each.kind === 'from-import' && each.level === 0 ? [each.module] : [];
        for (const path of paths) {
          const [library = ''] = path.split('.');
          const own = this.modules.takenFor(library, file);
          if (own === undefined || own === file) continue;
          this.channels.row('channel-dynamic', file, each, `import ${library}`, `${library} is taken for ${own} of this service here, which it is where Python is started in that directory. Started from above it, ${library} is the library, and what this file publishes and consumes through it was not read.`, `Give ${own} a name no library has, or put an __init__.py in its directory where it is a package.`, { level: 'info' });
        }
      }
    }
  }

  /** Whether no question is answered any more; counts what is left for it. */
  #isOver(info: FunctionInfo | undefined): boolean {
    if (!this.values.asking.isOver) return false;
    this.#left ??= info;
    this.#leftCount += 1;
    return true;
  }

  /** A row for a call on one of several things, where one of them sends or takes messages by it. */
  #maybe({ call, on, method, place }: Asking): void {
    const found = this.#reading.maybeAt(on, place).find(({ path }) => METHODS[path.split('.')[0] ?? '']?.includes(method) === true);
    if (found === undefined) return;
    const text = `${written(call.callee)}(…)`;
    this.channels.row('channel-dynamic', place.file, call, text, `${text} is called on one of several things, ${found.path} among them, and nothing here says which, so it is joined to no channel.`, 'Nothing to do where the others only stand in for it. To have it read, make it in one place, and hand it to those that use it.');
  }

  // What is published.

  #publish(asked: Asking): void {
    const { call, on, method, place } = asked;
    const isDrawn = this.#publishers.draw(asked, (at) => {
      const thing = this.values.of(on, at);
      const known = this.#reading.knownAt(on, at, method)?.known;
      const sends = known === undefined ? undefined : SENDS.get(`${known.role} ${method}`);
      const asks = thing.is === 'unread' ? thing.asked : undefined;
      if (sends === undefined) return { known: undefined, name: argument(call, 0) === undefined ? { is: 'none' } : this.#reading.nameAt(argumentAt(call, at, 0, 'topic', 'channel')), isWhole: false, asks: [asks] };
      const name = this.#reading.nameAt(argumentAt(call, at, ...sends.name), isOpenCall(call));
      const message = sends.message === undefined ? undefined : argumentAt(call, at, ...sends.message);
      return { known, thing, name, message, isWhole: name.is !== 'unread', asks: [asks, askedIn(name)] };
    });
    if (!isDrawn) this.#elsewhere(call, on, method, place, `${written(call.callee)}(…)`);
  }

  /** A row for a `publish` on something of one of the libraries this has no name for. */
  #elsewhere(call: CallExpression, on: Expression, method: string, place: Place, text: string): void {
    const type = pathOfThing(this.values.of(on, place));
    if (type === undefined || !TELLING.has(method) || !isOfBroker(type) || this.#reading.knownAt(on, place) !== undefined) return;
    this.channels.row('channel-dynamic', place.file, call, text, `${text} is called on ${type.replaceAll('()', '')}, which is not one of the things this reads of the library, so it is joined to no channel.`, NAME_HINT);
  }

  // What is consumed.

  #subscribe(asked: Asking): void {
    const { call, on, method, place, info } = asked;
    const own = this.#reading.knownAt(on, place, method);
    const thing = this.values.of(on, place);
    const text = `${written(call.callee)}(…)`;
    const base = { call, text, spelling: method, info, file: place.file };
    const ways = this.#reading.knownByCallers(on, asked);
    const handed = ways.flatMap((each) => {
      const key = this.#reading.keyOf(on, each.place, each.thing);
      return key === undefined || !ROLES.has(each.known.role) ? [] : [{ ...each, key }];
    });
    const known = own?.known ?? handed[0]?.known;
    if (known === undefined || !ROLES.has(known.role)) {
      this.#elsewhere(call, on, method, place, text);
      return;
    }
    const key = this.#reading.keyOf(on, place, thing) ?? `alone ${place.file}:${call.line}:${call.column}`;
    const keys = new Set([key, ...handed.map((each) => each.key)]);
    this.#keep({ ...base, known, key, keys, topics: this.#topicsOf(call, method, known, place, info) });
    // The same line is another subscription for each consumer it is handed.
    for (const each of handed) this.#keep({ ...base, known, key: each.key, keys, topics: this.#topicsOf(call, method, known, each.place, undefined).map((topic) => ({ ...topic, said: { ...topic.said, isHeuristic: true } })) });
  }

  #keep(each: Subscription): void {
    const beside = this.#subscriptions.get(each.key);
    if (beside === undefined) this.#subscriptions.set(each.key, [each]);
    else beside.push(each);
  }

  #unsubscribe({ call, on, method, place, info }: Asking): void {
    const own = this.#reading.knownAt(on, place, method);
    const ways = this.#reading.knownByCallers(on, { place, info });
    const known = own?.known ?? ways[0]?.known;
    if (known === undefined || !ROLES.has(known.role)) return;
    const said = known.transport === 'redis' ? this.#channelsOf(call, false, place, info).map(({ said: { name } }) => (name.is === 'known' ? name.name : undefined)) : [];
    const names = said.length === 0 || said.includes(undefined) ? undefined : new Set(said.filter((each) => each !== undefined));
    const dropped: Dropped = { at: call, body: this.#bodyOf(info, place.file), file: place.file, names };
    const keys = new Set([this.#reading.keyOf(on, place, this.values.of(on, place)), ...ways.map((each) => this.#reading.keyOf(on, each.place, each.thing))]);
    for (const key of keys) if (key !== undefined) this.#dropped.set(key, [...(this.#dropped.get(key) ?? []), dropped]);
  }

  #topicsOf(call: CallExpression, method: string, known: Known, place: Place, info: FunctionInfo | undefined): readonly Topic[] {
    if (known.transport === 'redis') return this.#channelsOf(call, method === 'psubscribe', place, info);
    const pattern = argument(call, 1, 'pattern');
    if (pattern !== undefined && known.client !== 'confluent-kafka') {
      const { made } = this.#compiled(pattern, place);
      return this.#reading.namesOf(made, info).map((said) => ({ said, isPattern: said.name.is === 'known' }));
    }
    const topics = argument(call, 0, 'topics');
    if (topics === undefined) return [];
    return this.#namesIn({ value: topics, place }, info).map((said) => ({ said, isPattern: known.client === 'confluent-kafka' && said.name.is === 'known' && said.name.name.startsWith('^') }));
  }

  /** `re.compile("…")` is the text it is made of. */
  #compiled(value: Expression, place: Place): { readonly made: Located } {
    const thing = this.values.of(value, place);
    const [first, more] = thing.is === 'made' && thing.path === 're.compile' ? thing.call.args : [];
    return { made: thing.is === 'made' && first !== undefined && more === undefined ? { value: first, place: thing.place } : { value, place } };
  }

  #namesIn(list: Located, info: FunctionInfo | undefined): readonly Said[] {
    const items = this.#reading.itemsOf(list);
    if (items !== undefined) return items.flatMap((each) => this.#reading.namesOf(each, each.place === list.place ? info : undefined));
    // The function is handed all of them: each caller may write them out.
    const { all } = this.#reading.each(info, list.place, (place) => {
      const found = this.#reading.itemsOf(this.#handed({ value: list.value, place }));
      const thing = this.values.of(list.value, place);
      return { found, isWhole: found !== undefined, asks: [thing.is === 'unread' ? thing.asked : undefined] };
    }, ({ found }) => found?.map((each) => nameOf(each, this.values)));
    const said = all.flatMap(({ value: { found }, by }) => (by === undefined ? [] : (found ?? []).map((each) => ({ name: nameOf(each, this.values), isHeuristic: true }))));
    return said.length > 0 ? said : [{ name: { is: 'unread', why: `${written(list.value)} is a list that is not written out here` }, isHeuristic: false }];
  }

  /** What a caller hands for a name, where it is the name of a parameter. */
  #handed({ value, place }: Located): Located {
    const handed = value.kind === 'name' ? this.values.handedOf(value.id, place) : undefined;
    return handed === undefined || handed === 'handed' ? { value, place } : handed;
  }

  /** `subscribe("a", *more, b=handler, **{"c": handler})` of redis. */
  #channelsOf(call: CallExpression, isPattern: boolean, place: Place, info: FunctionInfo | undefined): readonly Topic[] {
    const topic = (said: Said, handler?: Expression): Topic => ({ said, isPattern: isPattern && said.name.is === 'known' && /[*?[\\]/.test(said.name.name), ...(handler === undefined ? {} : { handler: { value: handler, place } }) });
    return [
      ...call.args.flatMap((each) => (each.kind === 'starred' ? this.#namesIn({ value: each.value, place }, info) : each.kind === 'list' ? this.#namesIn({ value: each, place }, info) : this.#reading.namesOf({ value: each, place }, info)).map((said) => topic(said))),
      ...call.keywords.flatMap(({ name, value }) => {
        if (name !== undefined) return [topic({ name: { is: 'known', name, via: 'literal' }, isHeuristic: false }, value)];
        if (value.kind !== 'dict' || value.entries.some(({ key }) => key === undefined)) return [topic({ name: { is: 'unread', why: 'they are put together as the program runs' }, isHeuristic: false })];
        return value.entries.flatMap(({ key, value: handler }) => (key === undefined ? [] : this.#reading.namesOf({ value: key, place }, info).map((said) => topic(said, handler))));
      }),
    ];
  }

  /** What the call that made a consumer names. */
  #ofMaker(thing: Thing, known: Known, info: FunctionInfo | undefined): Taking | undefined {
    if (thing.is !== 'made' || known.role !== 'consumer' || known.client === 'confluent-kafka' || thing.call.args.length === 0) return undefined;
    const { call, place } = thing;
    const topics = call.args.flatMap((each) => (each.kind === 'starred' ? this.#namesIn({ value: each.value, place }, info) : this.#reading.namesOf({ value: each, place }, info)));
    return { call, info: place.info, isMaker: true, file: place.file, text: `${written(call.callee)}(…)`, spelling: written(call.callee).split('.').at(-1) ?? '', topics: topics.map((said) => ({ said, isPattern: false })) };
  }

  /** What a function that reads a consumer takes: what made the consumer names, and each `subscribe` on it. */
  #reader({ on, place, info, at, messages }: Reader): void {
    const own = this.#reading.knownAt(on, place);
    const thing = this.values.of(on, place);
    const ways = this.#reading.knownByCallers(on, { place, info }).filter(({ known }) => ROLES.has(known.role));
    const known = own?.known ?? ways[0]?.known;
    if (known === undefined || !ROLES.has(known.role)) {
      const may = at === on ? this.#reading.maybeAt(on, place).find((each) => ROLES.has(each.known.role)) : undefined;
      if (may !== undefined) this.channels.row('channel-dynamic', place.file, on, written(on), `${info?.label ?? 'The module'} reads ${written(on)}, which is one of several things, ${may.path} among them, and nothing here says which, so what it takes is joined to no channel.`, NAME_HINT);
      return;
    }
    const isWhole =(each: Taking | undefined): boolean => each?.topics.every(({ said }) => said.name.is !== 'unread') === true;
    const maker = this.#ofMaker(thing, known, thing.is === 'made' ? thing.place.info : undefined);
    // Where the consumer is made of what its class or its function is handed, whoever calls says more.
    const handed = ways.length > 0 && !isWhole(maker) ? ways : thing.is === 'made' && maker !== undefined && !isWhole(maker) ? this.#remade(on, { place, info }) : [];
    const makers = handed.map((each) => this.#ofMaker(each.thing, each.known, undefined));
    const isBetter = makers.some(isWhole);
    const keys = new Set([this.#reading.keyOf(on, place, thing), ...ways.map((each) => this.#reading.keyOf(on, each.place, each.thing))].filter((each): each is string => each !== undefined));
    for (const each of [thing, ...handed.map((way) => way.thing)]) if (each.is === 'made') this.#readCalls.add(each.call);
    for (const each of keys) this.#read.add(each);
    const said = [...keys].flatMap((key) => this.#subscriptions.get(key) ?? []);
    for (const { keys: all } of said) for (const each of all) this.#read.add(each);
    const taken = [
      ...(isBetter ? makers.flatMap((each) => (each === undefined ? [] : [asHeuristic(each)])) : maker === undefined ? [] : [maker]),
      ...said,
    ];
    const text = `${written(on)}`;
    if (taken.length === 0) {
      this.channels.row('channel-dynamic', place.file, on, text, `${info?.label ?? 'The module'} reads ${text}, a consumer of ${known.client}, and what that is subscribed to was not found.`, NAME_HINT);
      return;
    }
    this.#consume(known, this.#holding(known, taken, { at, body: this.#bodyOf(info, place.file) }, keys), info, messages);
  }

  #bodyOf(info: FunctionInfo | undefined, file: string): readonly Statement[] {
    return info?.fn.body ?? this.values.bodies.get(file) ?? [];
  }

  /** What a consumer takes where it is read, that a line before may have taken back as a guess with a row. */
  #holding(known: Known, taken: readonly Taking[], reader: PlacedIn | undefined, keys: ReadonlySet<string>): readonly Taking[] {
    const held = this.#lastOf(known, taken, reader);
    const drops = [...new Set([...keys].flatMap((key) => this.#dropped.get(key) ?? []))].filter((drop) => drop.body !== reader?.body || isBefore(drop.at, reader.at));
    const [one] = drops;
    if (one === undefined) return held;
    if (drops.length > MAX_DROPS) {
      const text = `${written(one.at.callee)}(…)`;
      this.channels.row('channel-dynamic', one.file, one.at, text, `${text} is the first of ${drops.length} lines that take back what the consumer was told to take, more than are told apart here, so all of it is joined as a guess.`, DROP_HINT);
      return held.map(asHeuristic);
    }
    const placeOf = (each: Taking): Subscribing => ({ at: each.call, isMaker: each.isMaker === true, body: this.#bodyOf(each.info, each.file) });
    return held.map((each) => {
      const by = drops.filter((drop) => mayBeDropped(placeOf(each), drop, reader));
      const isAgain = (name: string, drop: Dropped): boolean =>
        held.some((other) => other !== each && other.topics.some(({ said }) => said.name.is === 'known' && said.name.name === name) && isAfter(placeOf(other), drop, reader));
      const isDropped = ({ said: { name } }: Topic): boolean => by.some((drop) => (drop.names === undefined || (name.is === 'known' && drop.names.has(name.name))) && !(name.is === 'known' && isAgain(name.name, drop)));
      const [first] = by;
      if (first === undefined || !each.topics.some(isDropped)) return each;
      const text = `${written(first.at.callee)}(…)`;
      this.channels.row('channel-dynamic', first.file, first.at, text, `${text} may take back what ${each.text} told the consumer to take before anything reads it, so that is joined as a guess.`, DROP_HINT);
      return { ...each, topics: each.topics.map((topic) => (isDropped(topic) ? { ...topic, said: { ...topic.said, isHeuristic: true } } : topic)) };
    });
  }

  #textOf(topics: readonly Topic[]): string {
    const known = this.#texts.get(topics) ?? JSON.stringify(topics.map(({ said: { name }, isPattern }) => [name.is === 'known' ? name.name : null, isPattern]).sort());
    this.#texts.set(topics, known);
    return known;
  }

  /** What a consumer was told to take last, of Kafka. All of it as a guess, with a row, where that is not known. */
  #lastOf(known: Known, taken: readonly Taking[], reader: PlacedIn | undefined): readonly Taking[] {
    const said = taken.filter(({ topics }) => topics.length > 0);
    const calls = new Map(said.map((each) => [each.call, { at: each.call, isMaker: each.isMaker === true, body: this.#bodyOf(each.info, each.file) }]));
    const subscribes = [...calls.values()].filter(({ isMaker }) => !isMaker);
    if (known.transport !== 'kafka' || subscribes.length === 0 || calls.size < 2) return taken;
    // The same again, as after a lost connection, takes the place of nothing.
    const texts = new Set(said.map(({ topics }) => this.#textOf(topics)));
    if (texts.size === 1 && said.every(({ topics }) => topics.every(({ said: { name } }) => name.is === 'known'))) return said.slice(0, 1);
    const last = lasting([...calls.values()], reader);
    if (last !== undefined) return said.filter(({ call }) => call === last);
    if (calls.size > MAX_TOLD) {
      const own = said.filter((each) => reader !== undefined && this.#bodyOf(each.info, each.file) === reader.body);
      // A reader that says nothing itself has all of them, while there are few such readers.
      if (own.length === 0) this.#guessed += said.length;
      const kept = own.length > 0 ? own : this.#guessed > MAX_GUESSED ? said.slice(0, MAX_TOLD) : said;
      const [first] = said;
      if (first !== undefined) this.channels.row('channel-dynamic', first.file, first.call, first.text, `The consumer of ${first.text} is told what to take in ${calls.size} places, and which of them holds where it is read is not known. A function that reads it is joined, as a guess, to what it says itself, or to the others where it says nothing; past ${MAX_GUESSED} of those, to the first ${MAX_TOLD} alone.`, 'Tell a consumer once what it takes, or right before it is read.');
      return kept.map(asHeuristic);
    }
    const by = said.find(({ call }) => call === subscribes.at(-1)?.at);
    if (by !== undefined) this.channels.row('channel-dynamic', by.file, by.call, by.text, `${by.text} takes the place of what the consumer was told to take before, and which of the ${calls.size} times holds where it is read is not known, so all of them are joined as a guess.`, 'Tell a consumer once what it takes, or right before it is read.');
    return said.map(asHeuristic);
  }

  /** A consumer that is kept in an object, as the object is made by each that calls. */
  #remade(on: Expression, { place, info }: { readonly place: Place; readonly info: FunctionInfo | undefined }): readonly { readonly known: Known; readonly thing: Thing; readonly place: Place }[] {
    if (info?.owner === undefined) return [];
    return this.values.callersOf(info).flatMap((by) => {
      if (by.isUnsure === true) return [];
      const at = this.#reading.placeBy(info, by, place);
      const found = this.#reading.knownAt(on, at);
      return found === undefined ? [] : [{ ...found, place: at }];
    });
  }

  #consume(known: Known, taken: readonly Taking[], reader: FunctionInfo | undefined, messages: ReadonlySet<string>): void {
    const [first] = taken;
    if (first === undefined) return;
    const all = taken.flatMap((each) => each.topics.map((topic) => ({ each, topic })));
    if (all.length === 0) this.channels.rowOfName({ is: 'none' }, first.file, first.call, first.text, 'consumes');
    const plain: Subscribed[] = [];
    let by: Taking | undefined;
    for (const { each, topic } of all) {
      const to = this.#subscribed(known, topic, each);
      if (to === undefined) {
        this.channels.takesUnread(topic.handler === undefined ? reader : handlerOf(topic.handler, this.values), known);
        continue;
      }
      if (topic.handler === undefined) {
        plain.push(to);
        by ??= each;
        continue;
      }
      const handler = handlerOf(topic.handler, this.values);
      this.channels.consume({ handler, file: each.file, at: each.call, text: each.text, spelling: each.spelling, known, to: [to], type: undefined });
    }
    if (by === undefined) return;
    // Which topic a message is of is not said where there are several, so neither is what it is.
    const isOne = new Set(plain.map(({ channel }) => channel)).size === 1 && plain.every(({ pattern }) => pattern === undefined) && all.length === plain.length;
    const type = isOne && reader !== undefined ? this.types.received(reader, messages, known.client) : undefined;
    this.channels.consume({ handler: reader, file: by.file, at: by.call, text: by.text, spelling: by.spelling, known, to: plain, type });
  }

  #subscribed(known: Known, { said: { name, isHeuristic }, isPattern }: Topic, { file, call, text }: Taking): Subscribed | undefined {
    this.channels.rowOfName(name, file, call, text, 'consumes');
    if (name.is !== 'known') return undefined;
    const more = { isEntry: true, isHeuristic, ...(name.variable === undefined ? {} : { variable: name.variable }) };
    if (!isPattern) return { channel: name.name, ...more };
    const found = this.#reading.patternOf(known, name.name);
    if (found !== undefined) return { ...found, ...more };
    this.channels.row('channel-dynamic', file, call, text, `${text} subscribes by the regular expression ${name.name}, which is written in a way only Python reads, so it is joined to no channel.`, NAME_HINT);
    return undefined;
  }

  /** Consumers nothing is seen reading. */
  #unread(): void {
    const seen = new Set<CallExpression>();
    for (const { call, place, info } of this.#found.makes) {
      if (this.#readCalls.has(call) || this.#isOver(info)) continue;
      const thing = this.values.of(call, place);
      const known = this.#reading.knownAt(call, place)?.known;
      const taking = known === undefined ? undefined : this.#ofMaker(thing, known, info);
      if (known === undefined || taking === undefined) continue;
      const key = this.#reading.keyOf(call, place, thing);
      const said = key === undefined ? [] : (this.#subscriptions.get(key) ?? []);
      for (const each of said) seen.add(each.call);
      this.#consume(known, this.#holding(known, [taking, ...said], undefined, new Set(key === undefined ? [] : [key])), undefined, new Set());
    }
    for (const [key, all] of this.#subscriptions) {
      if (key.startsWith('either')) continue;
      const own = all.filter(({ call, keys }) => !seen.has(call) && ![...keys].some((each) => this.#read.has(each)));
      for (const { call } of own) seen.add(call);
      const [first] = own;
      if (first !== undefined) this.#consume(first.known, this.#holding(first.known, own, undefined, new Set([key])), undefined, new Set());
    }
  }
}

const asHeuristic = (taking: Taking): Taking => ({ ...taking, topics: taking.topics.map((each) => ({ ...each, said: { ...each.said, isHeuristic: true } })) });
