import type { BrokerAdapter, DescriptionCondition, NameLocator, SegmentsPattern } from '@flowatlas/core';

export interface ConsumerPattern {
  /** Decorator that marks the method as receiving. */
  decorator: string;
  /**
   * Decorator on the class the channel is read from instead of the method's own.
   *
   * A worker class is bound to one channel and its methods handle units of work
   * within it, so the channel is stated once, above the class.
   */
  classDecorator?: string;
  /**
   * Where that decorator writes the channel, tried in order.
   *
   * The same vocabulary a publishing call is described with, because a decorator
   * is a call written with an `@` and a name in its options object is in the same
   * place whichever of the two wrote it. It is what replaced three fields that
   * each named one place — an argument, a key of an argument, the class's
   * decorator — with one list that can name all three and say which to try first.
   */
  channel: readonly NameLocator[];
  /**
   * Where the decorator names the exchange its binding is on (P411), for a
   * transport whose subscriptions bind on one: `@RabbitSubscribe({ exchange })`.
   */
  exchange?: readonly NameLocator[];
  /** Argument naming one unit of work, when the transport has them. */
  nameArgIndex?: number;
  /**
   * Which of the handler's parameters the payload arrives in. The first by
   * default.
   *
   * A transport that hands a handler more than the message - the connection it
   * arrived on, the raw frame - passes them in a fixed order, and the message
   * is not always first.
   */
  payloadArg?: number;
  /**
   * A parameter decorator that marks the payload wherever it is written.
   *
   * Where a transport lets a handler name its parameters rather than order
   * them, the decorator is the statement and the position is an accident of how
   * the author wrote the list. Asked first, with `payloadArg` as the answer for
   * a handler that declares its parameters plainly.
   */
  payloadDecorator?: string;
  /**
   * Where the payload sits inside that parameter. Empty - the default - is the
   * whole of it.
   *
   * The receiving half of the same fact a publishing call states: a queue hands
   * its handler the library's envelope and the message is one property in, so a
   * handler taking the envelope on purpose is not a receiver missing every
   * field of the message (R133).
   */
  payloadPath?: readonly string[];
  kind: string;
  /** Values the call or decorator must write for the pattern to apply (P121). */
  where?: readonly DescriptionCondition[];
  /** The rule a compiled pattern came from, `pattern:<id>`, recorded on what it draws (P121). */
  describedBy?: string;
}

/**
 * An adapter plus the shapes its consumers are written in.
 *
 * The published interface carries the decorator names; how each of those
 * decorators says which channel it listens to differs per transport, and that
 * detail belongs here rather than in the core.
 */
/**
 * A call that starts receiving, for transports where that is a call rather than
 * a decorator.
 */
export interface SubscriberPattern {
  /**
   * Method that begins listening, in every spelling a client of it is written
   * with.
   *
   * One verb is not one name. The same subscription is `psubscribe` in one
   * client of a transport and `pSubscribe` in the next major version of
   * another, and matching is exact, so a description holding one of the two
   * read the other as nothing at all - not as a degraded answer, as a channel
   * with one end, which joins nothing and says nothing about it (R135).
   *
   * So the spellings are stated here rather than known by the reader. A reader
   * that ignored case would be a rule nobody wrote down, applying to every
   * transport at once, including a bus a project wrote itself where `send` and
   * `Send` may well be two different methods; here the description says which
   * names mean the same call, and only the descriptions that need it pay for
   * it. A single name is the shorthand and reads exactly as it always did.
   */
  method: string | readonly string[];
  /** Shorthand for `channel: [{ kind: 'argument', index }]`, as on a publish. */
  channelArg: number;
  /** Where the channel is written, when it is not one plain argument. */
  channel?: readonly NameLocator[];
  /**
   * Argument holding the handler, when the same call takes one. Counted from
   * the end where it is negative: `-1` is the last, for a call whose earlier
   * arguments are optional (`queue.process('job', 5, handler)`).
   */
  handlerArg?: number;
  /**
   * The class whose construction starts receiving, in place of a method:
   * `new Worker('mail', processor)` (P271). The channel and the handler are
   * the constructor's arguments, and the class is the transport's where it is
   * imported from one of `receiverPackages`.
   */
  constructs?: string;
  /** Argument naming the one unit of work the handler takes, where it is a string. */
  nameArg?: number;
  /** Where the message sits in what the handler is handed, as on a decorated handler (R133). */
  payloadPath?: readonly string[];
  /**
   * The verb takes a name even on a transport whose subscriptions are spelled
   * as patterns (`subscriptionSpelling`): Redis's plain and sharded verbs,
   * beside the pattern verb whose argument is a glob (P409).
   */
  byName?: true;
  /**
   * Every argument from `channelArg` up to the first function names a
   * channel (R200): `subscribe('a', 'b')` and `psubscribe('a*', 'b*')` on a
   * client that takes each name or pattern as an argument of its own. The
   * handler is the function that follows them, where one does.
   */
  restChannels?: true;
  /**
   * The channel argument is a queue, which the bindings of the transport's
   * exchange routing feed (P417): `channel.consume(queue, onMessage)` takes
   * what is sent to the queue by its name and what each
   * `bindQueue(queue, exchange, key)` routes to it from an exchange.
   */
  bindsQueue?: true;
  /** Method that registers a handler separately, e.g. an event listener. */
  listenerMethod?: string;
  /**
   * The function a call hands over is told the subscription's outcome rather
   * than each message (R207), on a client from one of `packages`:
   * `redis.subscribe('a', (err, count) => …)`, whose messages arrive at the
   * `listenerMethod` listener as they do for a call with no function. Where
   * the receiver's package is not read, a function whose first parameter has
   * one of `parameters`' names is one; any other is a row, never a guess.
   */
  completion?: {
    readonly packages: readonly string[];
    readonly parameters: readonly string[];
  };
  /**
   * A call on the same receiver, after the subscription, that hands over the
   * handler as one property of an options object (P412): `consumer.run({
   * eachMessage })` after `consumer.subscribe({ topics })`. The properties
   * are tried in order; the handler is handed every message of every topic
   * the receiver subscribes to.
   */
  runner?: {
    readonly method: string;
    readonly arg: number;
    readonly handlers: readonly string[];
    /**
     * Where the topic sits in what each handler property is handed, for a
     * handler that chooses on it (R200): `eachBatch` is handed a batch, whose
     * topic is `batch.topic`. A property not named here reads `topic`.
     */
    readonly topicAt?: Readonly<Record<string, readonly string[]>>;
  };
  /** Event name that listener is registered for. */
  listenerEvent?: string;
  /**
   * An options object the call takes, and what its properties say (P410):
   * `nc.subscribe('orders.*', { queue: 'workers', callback })` hands over the
   * handler as one property and names the group its subscribers share as
   * another. A handler found here is read as one handed to `handlerArg` is;
   * none written there leaves the subscription to whatever reads it - a loop
   * over it, a listener - as it was.
   */
  options?: {
    /** The argument the options object is. */
    readonly arg: number;
    /** The property holding the handler. */
    readonly handler?: string;
    /** The property naming the group whose members share the messages. */
    readonly group?: string;
  };
  /**
   * Restricts the pattern to receivers of one of these declared types, for a bus
   * a project wrote itself: there is no package to point at, so the type as
   * written at the call site is the only thing that tells this call apart from
   * any other method named `subscribe`.
   */
  receiverType?: string | string[];
  receiverPackages?: string[];
  kind: string;
  /** Values the call or decorator must write for the pattern to apply (P121). */
  where?: readonly DescriptionCondition[];
  /** The rule a compiled pattern came from, `pattern:<id>`, recorded on what it draws (P121). */
  describedBy?: string;
}

/**
 * A part of the channel name that the class states rather than the call.
 *
 * A socket gateway declares a namespace once and every event in it is addressed
 * within that namespace, so `order:updated` on two namespaces is two channels
 * and not one. Without this they would collapse onto one node and join two
 * services that never speak — the failure the whole channel side is built to
 * avoid. It is written here rather than on the call pattern because it belongs
 * to the class: publishing and receiving in the same gateway share it.
 */
export interface ChannelPrefix {
  /** Decorator on the class that declares the endpoint. */
  classDecorator: string;
  /** Property of that decorator's options object holding the name. */
  optionKey: string;
  /** What goes between the prefix and the name the call writes. */
  separator: string;
  /**
   * How a value of the transport carries its endpoint, for code that states it
   * on the value rather than on a class.
   *
   * A server with no gateway says its namespace once, as the value `of(…)`
   * returns, and every handler registered on that value and every publish made
   * through it is addressed within it; a browser says it as the address its
   * socket was opened on. Both are the same fact — this value is on that
   * endpoint — and both ends of a channel have to arrive at it the same way or
   * they land on two nodes with one end each (R102).
   */
  carriedBy?: EndpointCarrier;
}

/**
 * The calls that give a transport's value its endpoint, and the one event that
 * hands a connection over on it.
 *
 * Only a call or a property the transport itself declares is read: `to(room)`
 * keeps the endpoint of whatever it was called on, and `sockets.get(id)` on a
 * map says nothing about any endpoint, which is why the packages are part of the
 * description rather than an afterthought.
 */
export interface EndpointCarrier {
  /** Packages whose declarations are the transport's own. */
  readonly packages: readonly string[];
  /**
   * Functions and methods that open or select an endpoint, by the name they
   * are declared with. The first argument is the address; none is the root.
   * Every other call or property of the transport keeps its receiver's.
   */
  readonly opens: readonly string[];
  /**
   * The names each package exports a function that opens an endpoint under,
   * read from its import where the package is not installed and the checker
   * cannot say which declaration a name is (R210): `io`, `connect` and the
   * default export of a browser client are one function. `default` stands for
   * a default import.
   */
  readonly exports?: Readonly<Record<string, readonly string[]>>;
  /**
   * Events whose listener is handed a connection on the endpoint of the value
   * the listener was registered on.
   */
  readonly connection: readonly string[];
}

/**
 * The transports of a framework that carries several, which a client or a
 * server says it is registered with (P410).
 *
 * One framework's client and handler shapes - `client.emit(...)`,
 * `@EventPattern(...)` - are written the same whichever transport carries
 * them, so the shapes alone cannot say which description a call belongs to.
 * The transport the client was registered with (`ClientsModule.register([{
 * name, transport }])`, `ClientProxyFactory.create({ transport })`) and the
 * one the server was created with (`createMicroservice(App, { transport })`)
 * can. A description that claims a transport here reads the shared shapes only
 * where that transport is read; one with `otherwise` reads them where no
 * description claims what is read, or nothing is.
 */
export interface RegisteredTransport {
  /** The framework's names for the transports this description carries: `NATS`, `MQTT`. */
  readonly names: readonly string[];
  /** Whether the shared shapes are read here where no description claims the transport, or it is not read. */
  readonly otherwise: boolean;
  /**
   * The option of a server's options, or of a handler decorator's extras,
   * naming the group whose members share the messages: `queue` on a NATS
   * server, where every subscription joins one queue group.
   */
  readonly groupOption?: string;
}

/**
 * A transport's pattern syntax, one row per kind of core's
 * `SubscriptionPattern` (P407): the values a reader fills a pattern of that
 * kind with, the text and the scope aside.
 *
 * - `segments` (P410): a name split on a character, whole segments
 *   wildcards - NATS, MQTT. A name is a pattern where a segment is one.
 * - `glob` (P409): a pattern over characters, `*` `?` `[..]` `[^..]` and
 *   `\` escapes - Redis. A name is a pattern where it holds one of them.
 * - `regex` (P412): a regular expression the code writes as one - a
 *   literal, a `const` holding one, `new RegExp` with arguments it states -
 *   beside names written as strings - Kafka. A string is never a pattern.
 */
export type PatternSpelling =
  | ({ readonly kind: 'segments' } & Pick<SegmentsPattern, 'delimiter' | 'one' | 'many' | 'manyAt' | 'manyMayBeEmpty' | 'hiddenFirst'>)
  | { readonly kind: 'glob' }
  | { readonly kind: 'regex' };

/**
 * How a subscription on this transport writes a pattern (P410, P409): the
 * pattern syntax, the prefix that makes a subscription shared, and the option
 * that turns patterns on for the framework's handlers where the transport
 * has one.
 */
export interface SubscriptionSpelling {
  readonly pattern: PatternSpelling;
  /**
   * The boolean option of a framework server's options (or a handler's
   * extras) without which its handlers' names are names, not patterns:
   * `wildcards` on Redis. Absent: a handler's name is read by `pattern` as
   * any subscription's is.
   */
  readonly handlersOption?: string;
  /**
   * The prefix of a shared subscription, followed by the group and the
   * filter: `$share/workers/orders/#` is `orders/#`, its messages shared
   * by the members of `workers`.
   */
  readonly sharedPrefix?: string;
  /**
   * Where a subscription binds on an exchange (P411): its key is read by the
   * exchange's type, and a pattern is scoped to that exchange.
   */
  readonly exchange?: ExchangeRouting;
}

/**
 * How a transport that routes through exchanges reads a binding's key (P411):
 * what each type of exchange makes of it, and where an exchange's type is
 * declared. An exchange whose type is not read keeps its keys as names, and a
 * key holding a wildcard is joined as a pattern only as a guess, saying so.
 */
export interface ExchangeRouting {
  /** What each type of exchange does with a binding's key; a type not listed is one this does not read. */
  readonly types: Readonly<Record<string, ExchangeRoute>>;
  /** Module calls handed the exchanges in their options: `Module.forRoot({ exchanges: [{ name, type }] })`. */
  readonly modules: readonly ExchangeModule[];
  /** Calls that declare one exchange: `channel.assertExchange(name, type)`. */
  readonly calls: readonly ExchangeCall[];
  /**
   * The options of a server of the framework's transport that bind its
   * handlers' patterns on an exchange, where the spelling's `handlersOption`
   * turns them on.
   */
  readonly server?: ExchangeServer;
  /**
   * Calls that bind a queue to an exchange by a key (P417):
   * `channel.bindQueue(queue, exchange, key)`. A subscription that reads a
   * queue (`bindsQueue`) takes what each binding of its queue routes.
   */
  readonly bindings?: readonly QueueBindingCall[];
  /**
   * Calls that declare a queue and answer its name (P417):
   * `const { queue } = await channel.assertQueue('jobs')`; an empty name asks
   * the broker to choose one.
   */
  readonly queues?: readonly QueueDeclarationCall[];
  /**
   * How one exchange is bound to another (R254): the call,
   * `channel.bindExchange(to, from, key)`, and the option of a module that
   * lists such bindings.
   */
  readonly between?: { readonly method: string; readonly toArg: number; readonly fromArg: number; readonly option: string };
}

export interface QueueBindingCall {
  readonly method: string;
  readonly queueArg: number;
  readonly exchangeArg: number;
  readonly keyArg: number;
  readonly receiverPackages: readonly string[];
}

export interface QueueDeclarationCall {
  readonly method: string;
  readonly nameArg: number;
  /** The property of the answer holding the queue's name. */
  readonly answers: string;
  readonly receiverPackages: readonly string[];
}

/**
 * What an exchange's type makes of a binding's key: a pattern (`pattern`), a
 * name compared whole (`exact`), nothing - every publish to the exchange
 * reaches every binding (`every`) - or nothing the code states, the message's
 * headers deciding (`headers`).
 */
export type ExchangeRoute = 'pattern' | 'exact' | 'every' | 'headers';

export interface ExchangeModule {
  /** The module class: `RabbitMQModule`. */
  readonly class: string;
  /** Its static methods taking the options, or a factory answering them in `useFactory`. */
  readonly methods: readonly string[];
  /** The option listing the exchanges, and each entry's name and type. */
  readonly list: string;
  readonly name: string;
  readonly type: string;
  /** The option naming the type of an entry that names none, and the type where it is not written either. */
  readonly defaultType: { readonly option: string; readonly otherwise: string };
}

export interface ExchangeCall {
  readonly method: string;
  readonly nameArg: number;
  readonly typeArg: number;
  readonly receiverPackages: readonly string[];
}

export interface ExchangeServer {
  /** The framework's name for the transport: `RMQ`. */
  readonly transport: string;
  /** The option naming the exchange, and the one whose value it falls back on (the queue). */
  readonly exchange: string;
  readonly exchangeFallback: string;
  /** The option naming its type, and the type where it is not written. */
  readonly type: string;
  readonly defaultType: string;
  /** Where the framework's own dispatch lets the many-segments wildcard stand. */
  readonly manyAt: 'anywhere' | 'end';
}

export interface BrokerSpec extends BrokerAdapter {
  consumerPatterns: ConsumerPattern[];
  /** The framework transports whose shared client and handler shapes this description reads (P410). */
  registeredTransport?: RegisteredTransport;
  /** How a subscription writes a pattern and a shared group on this transport (P410). */
  subscriptionSpelling?: SubscriptionSpelling;
  /**
   * A bus of one's own whose description says no `subscriptionSpelling`
   * (R222): a subscription's whole `*` segment is taken as a one-segment
   * wildcard, saying the reading is assumed.
   */
  guessesPatterns?: true;
  subscriberPatterns?: SubscriberPattern[];
  channelPrefix?: ChannelPrefix;
  /**
   * The kind a publishing call takes when it hands over somewhere to reply.
   *
   * Absent for a transport where publishing is always one-way. Where it is set,
   * the same method is a publish or a request depending on whether the call site
   * passes a callback, and the two are not the same thing on a graph.
   */
  acknowledgedKind?: string;
  /**
   * Names the transport keeps for itself.
   *
   * A socket signals `connect` and `disconnect` on the same channel mechanism it
   * carries application events on. Recording those as channels would fill the
   * graph with one node per repository that nobody publishes to and nothing can
   * be said about — the library talking to itself, drawn as architecture.
   */
  reservedChannels?: readonly string[];
  /**
   * A bus that lives inside one process (P408): its channels are the
   * service's own, and its names may be patterns where a setting says so.
   */
  inProcess?: InProcessBus;
  /**
   * Methods on the receiver of one of `subscriberPatterns` that take every
   * channel the bus carries, handed only the function to run (P369): an
   * emitter's `onAny(listener)`.
   */
  everyChannelMethods?: readonly string[];
}

/**
 * Where a bus that lives in one process keeps the setting that turns patterns
 * on and the character its names are split on, and how its patterns are
 * spelled (P408).
 *
 * The settings are read off the calls that make the bus: a module's static
 * call (`Module.forRoot({ … })`) and a construction (`new Bus({ … })`), each
 * handed the options as its first argument, from one of `packages`.
 */
export interface InProcessBus {
  readonly packages: readonly string[];
  readonly settingsAt: readonly InProcessSettingsSite[];
  /** The option that turns patterns on, a boolean. */
  readonly wildcardKey: string;
  /** The option naming the separator, a string. */
  readonly delimiterKey: string;
  /** What the bus does where an option is not written. */
  readonly defaults: { readonly wildcard: boolean; readonly delimiter: string };
  /** The spelling of a pattern once patterns are on: the core's segments row. */
  readonly pattern: {
    readonly one: string;
    readonly many: string;
    readonly manyAt: 'anywhere' | 'end';
    readonly manyMayBeEmpty: boolean;
    /** How the bus walks a name against a pattern, where not the backtracking reading (core's `walk`). */
    readonly walk?: 'single-pass';
  };
  /**
   * With patterns on, the bus never registers a listener on a token (a
   * symbol): it keeps listeners by the segments of their names, and a token
   * has none. A publish of a token is still one segment to its patterns.
   */
  readonly tokenListenersNeedPatternsOff?: boolean;
  /**
   * A list handed where a name goes is one name: with patterns on, its
   * entries are the name's segments; with them off, the list's text, its
   * entries joined by `offJoiner`.
   */
  readonly listName?: { readonly offJoiner: string };
}

export type InProcessSettingsSite =
  | { readonly kind: 'static-call'; readonly class: string; readonly method: string }
  | { readonly kind: 'construct'; readonly class: string };
