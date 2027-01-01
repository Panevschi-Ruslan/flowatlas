import { hasAnyDependency, type CustomBrokerConfig, type NameLocator } from '@flowatlas/core';
import { awsBrokerAdapters } from './aws.js';
import { eventEmitter } from './event-emitter.js';
import type { BrokerSpec, ConsumerPattern, PatternSpelling, SubscriberPattern } from './types.js';

/**
 * The transports this package knows.
 *
 * Each one is a description rather than a parser: which call publishes, which
 * argument names the channel, and which decorators mark a handler. Adding
 * another transport is another record.
 */

/** The ordinary address: one plain argument, written where the call is. */
const FIRST_ARGUMENT: readonly NameLocator[] = [{ kind: 'argument', index: 0 }];

/**
 * The queue a receiver is bound to, named on whatever provided it.
 *
 * `queue.add('send-email', job)` says which job and not which queue: the queue is
 * the receiver's identity, and it was named once, on the parameter that asked for
 * it. Nothing in the call can be read and nothing is missing — the name is one
 * indirection away.
 */
const QUEUE_OF_RECEIVER: readonly NameLocator[] = [
  { kind: 'provider-decorator', decorator: 'InjectQueue', index: 0 },
  // The queue made where the call is: `new Queue('reports')`, in the call or a
  // `const` before it (P267).
  { kind: 'receiver-constructed-path', class: 'Queue', path: [], index: 0 },
  // One client per queue kept in a registry keyed by the queue:
  // `this.queues[name].add(…)` beside `this.queues[name] = new Queue(name)`.
  // The key is often a parameter, read where the callers decide it (P267).
  { kind: 'receiver-registry-key', class: 'Queue', index: 0 },
];

/** A key of every job of a flow's tree, the parent first and each child after it (P286). */
const FLOW_NODES = (key: string, path?: readonly string[]): NameLocator => ({
  kind: 'argument-tree',
  index: 0,
  key,
  children: 'children',
  ...(path === undefined ? {} : { path }),
});

/**
 * The queue a worker class declares, written either way round.
 *
 * `@Processor('mail')` and `@Processor({ name: 'mail' })` are the same statement,
 * and two locators in one list is how one description reads both without either
 * shape knowing about the other.
 *
 * The property is asked **first**, and the order is the whole of it. A record is
 * itself a legal address on this side of the graph — the framework's own transport
 * matches `send({ cmd: 'sum' })` against a decorator written the same way — so the
 * plain argument does not fail on an options object, it succeeds with the wrong
 * answer: `@Processor({ name: 'reports' })` resolved to a channel called
 * `{"name":"reports"}`, which reads like an answer and is one nothing else can
 * ever write. Asking the narrower locator first is the same lesson the table
 * locators learned from a real repository's query builder.
 */
/**
 * Where the message sits in what a worker's handler is handed.
 *
 * This transport does not hand a handler the job it was sent: it hands it the
 * library's own record of that job - the name, the attempt count, the options -
 * with the message one property in. The publishing call takes the message
 * plainly, so the two ends name two different values, and until the
 * descriptions could say so, comparing them accused a correct handler of
 * requiring every field of a message nobody had sent it (R133).
 */
const JOB_ENVELOPE: readonly string[] = ['data'];

const QUEUE_OF_CLASS: readonly NameLocator[] = [
  { kind: 'argument-property', index: 0, key: 'name' },
  // The same statement as a repository's own worker decorator spells it, over
  // the same library: `@Processor({ queueName: 'cron', scope: Scope.REQUEST })`.
  // Read whole it was the channel `{"queueName":"cron"}`, beside the `cron` the
  // string form of the same decorator landed on (R181).
  { kind: 'argument-property', index: 0, key: 'queueName' },
  { kind: 'argument', index: 0 },
];

/** Two calls every client of the framework's transport layer offers. */
const CLIENT_PROXY_PRODUCERS = [
  { method: 'emit', channelArg: 0, payloadArg: 1, kind: 'event', receiverPackages: ['@nestjs/microservices'] },
  { method: 'send', channelArg: 0, payloadArg: 1, kind: 'rpc', receiverPackages: ['@nestjs/microservices'] },
];

/** Two decorators every handler of that transport layer uses. */
const CLIENT_PROXY_CONSUMERS = [
  { decorator: 'EventPattern', channel: FIRST_ARGUMENT, kind: 'event' },
  { decorator: 'MessagePattern', channel: FIRST_ARGUMENT, kind: 'rpc' },
];

/**
 * The shapes every transport of the framework shares (P410): a call or a
 * handler matched by one of these belongs to the description of the transport
 * its client or server was registered with, not to every description listing
 * it. See `RegisteredTransport`.
 */
const SHARED_BY_TRANSPORTS: ReadonlySet<object> = new Set<object>([...CLIENT_PROXY_PRODUCERS, ...CLIENT_PROXY_CONSUMERS]);

/** Whether a described shape is one every transport of the framework writes the same (P410). */
export const isSharedByTransports = (pattern: object): boolean => SHARED_BY_TRANSPORTS.has(pattern);

/** The framework's transport layer: its clients and its handlers, whichever transport carries them. */
const MICROSERVICES_PACKAGES = ['@nestjs/microservices'];

/**
 * The framework's TCP transport (R185): the one a microservice or a client is
 * on where its options name no transport - the framework's default - or name
 * `Transport.TCP`, and the one the client-proxy shapes are read under where
 * no transport is read at all, the framework's default being the likeliest.
 * A transport written and not read is read here too, with a
 * `nest-transport-unread` row saying so.
 *
 * Its channels are the handlers' patterns - a name or a record the client
 * sends to and a handler is registered under, compared whole, never a topic a
 * broker keeps - so they are drawn as the generic `channel`, and keep the
 * spelling the code writes (`{"cmd":"sum"}` for `{ cmd: 'sum' }`). The
 * server matches a pattern exactly: no wildcard is read in one.
 */
const nestTcp: BrokerSpec = {
  name: 'nestjs-tcp',
  detect: (pkg) => hasAnyDependency(pkg, MICROSERVICES_PACKAGES),
  producerPatterns: [...CLIENT_PROXY_PRODUCERS],
  consumerDecorators: ['EventPattern', 'MessagePattern'],
  consumerPatterns: CLIENT_PROXY_CONSUMERS,
  channelKind: 'channel',
  registeredTransport: { names: ['TCP'], otherwise: true },
};

/** The native Kafka client. */
const KAFKA_PACKAGES = ['kafkajs'];

/**
 * Kafka: the framework's client-proxy shapes where a client or a server is
 * registered with `Transport.KAFKA` (P410) - a transport left out is TCP's,
 * and so is one not read (R185) - and the native client (P412). Its producer
 * sends to the topic an options object names, one topic or one per entry of a
 * batch; its consumer subscribes to topics by name or by a regular expression
 * and is handed every message through the handler its `run` takes. Detected
 * by the native client; a read `Transport.KAFKA` brings it in without it.
 */
const kafka: BrokerSpec = {
  name: 'nestjs-kafka',
  detect: (pkg) => hasAnyDependency(pkg, KAFKA_PACKAGES),
  producerPatterns: [
    ...CLIENT_PROXY_PRODUCERS,
    // `producer.send({ topic, messages: [{ value }] })`.
    {
      method: 'send',
      channelArg: -1,
      channel: [{ kind: 'argument-property', index: 0, key: 'topic' }],
      payload: [{ kind: 'argument-path', index: 0, path: ['messages', '0', 'value'] }],
      kind: 'message',
      receiverPackages: KAFKA_PACKAGES,
    },
    // `producer.sendBatch({ topicMessages: [{ topic, messages }] })`: one publish per entry.
    {
      method: 'sendBatch',
      channelArg: -1,
      channel: [{ kind: 'argument-path', index: 0, path: ['topicMessages', '*', 'topic'] }],
      payload: [{ kind: 'argument-path', index: 0, path: ['topicMessages', '*', 'messages', '0', 'value'] }],
      kind: 'message',
      receiverPackages: KAFKA_PACKAGES,
    },
  ],
  consumerDecorators: ['EventPattern', 'MessagePattern'],
  consumerPatterns: CLIENT_PROXY_CONSUMERS,
  subscriberPatterns: [
    // `consumer.subscribe({ topic })` or `({ topics: [...] })`, each a name
    // or a regular expression; then `consumer.run({ eachMessage })`.
    {
      method: 'subscribe',
      channelArg: -1,
      channel: [
        { kind: 'argument-property', index: 0, key: 'topic' },
        { kind: 'argument-path', index: 0, path: ['topics', '*'] },
      ],
      // A batch's handler is handed the batch, whose topic is `batch.topic` (R200).
      runner: { method: 'run', arg: 0, handlers: ['eachMessage', 'eachBatch'], topicAt: { eachMessage: ['topic'], eachBatch: ['batch', 'topic'] } },
      receiverPackages: KAFKA_PACKAGES,
      kind: 'message',
    },
  ],
  channelKind: 'topic',
  registeredTransport: { names: ['KAFKA'], otherwise: false },
  subscriptionSpelling: { pattern: { kind: 'regex' } },
};

/** The AMQP clients a worker is written on with no framework (P415). */
const AMQP_CLIENTS = ['amqplib', 'amqp-connection-manager'];

const rabbitmq: BrokerSpec = {
  name: 'nestjs-rabbitmq',
  detect: (pkg) => hasAnyDependency(pkg, ['amqplib', 'amqp-connection-manager', '@golevelup/nestjs-rabbitmq']),
  producerPatterns: [
    ...CLIENT_PROXY_PRODUCERS,
    // The channel is addressed in two parts: a group and a key within it.
    {
      method: 'publish',
      channelArg: 1,
      payloadArg: 2,
      exchangeArg: 0,
      kind: 'message',
      receiverPackages: ['@golevelup/nestjs-rabbitmq', 'amqplib', 'amqp-connection-manager'],
    },
    // `channel.sendToQueue(queue, content)`: straight to a queue, by its name (P415).
    { method: 'sendToQueue', channelArg: 0, payloadArg: 1, kind: 'message', receiverPackages: AMQP_CLIENTS },
  ],
  // `channel.consume(queue, onMessage)`: a queue read by its name, the handler
  // its second argument (P415). A queue's name is a name, never a key pattern.
  subscriberPatterns: [
    // The queue is also fed by the bindings read beside it (P417).
    { method: 'consume', channelArg: 0, handlerArg: 1, byName: true, bindsQueue: true, receiverPackages: AMQP_CLIENTS, kind: 'message' },
  ],
  consumerDecorators: ['EventPattern', 'MessagePattern', 'RabbitSubscribe'],
  consumerPatterns: [
    ...CLIENT_PROXY_CONSUMERS,
    {
      decorator: 'RabbitSubscribe',
      channel: [{ kind: 'argument-property', index: 0, key: 'routingKey' }],
      exchange: [{ kind: 'argument-property', index: 0, key: 'exchange' }],
      kind: 'message',
    },
  ],
  channelKind: 'exchange',
  // The framework's shared shapes are read here only where the client or the
  // server is registered with `Transport.RMQ` (P411); elsewhere they are the
  // description's that reads them where no transport is said.
  registeredTransport: { names: ['RMQ'], otherwise: false },
  // A binding's key is read by its exchange's type (P411): on a topic
  // exchange `.` splits it into words, `*` is one word and `#` any number of
  // them, none included, anywhere in the key.
  subscriptionSpelling: {
    pattern: { kind: 'segments', delimiter: '.', one: '*', many: '#', manyAt: 'anywhere', manyMayBeEmpty: true },
    // A server of the framework's RMQ transport binds its handlers' patterns
    // only with `wildcards` on; without it a handler's pattern is a name.
    handlersOption: 'wildcards',
    exchange: {
      types: { topic: 'pattern', direct: 'exact', fanout: 'every', headers: 'headers' },
      modules: [
        {
          class: 'RabbitMQModule',
          methods: ['forRoot', 'forRootAsync'],
          list: 'exchanges',
          name: 'name',
          type: 'type',
          // An entry with no type is the module's default type, `topic` unless it says otherwise.
          defaultType: { option: 'defaultExchangeType', otherwise: 'topic' },
        },
      ],
      calls: [{ method: 'assertExchange', nameArg: 0, typeArg: 1, receiverPackages: AMQP_CLIENTS }],
      // `channel.bindQueue(queue, exchange, key)` on a plain channel, and the
      // name of the queue `assertQueue` answers - the broker's own where it is '' (P417).
      bindings: [{ method: 'bindQueue', queueArg: 0, exchangeArg: 1, keyArg: 2, receiverPackages: AMQP_CLIENTS }],
      queues: [{ method: 'assertQueue', nameArg: 0, answers: 'queue', receiverPackages: AMQP_CLIENTS }],
      between: { method: 'bindExchange', toArg: 0, fromArg: 1, option: 'exchangeBindings' },
      // With `wildcards` on, the server binds each handler's pattern as a key
      // of its exchange (the queue's name where none is written), `topic`
      // unless `exchangeType` says otherwise; its own dispatch lets `#` stand
      // last only.
      server: {
        transport: 'RMQ',
        exchange: 'exchange',
        exchangeFallback: 'queue',
        type: 'exchangeType',
        defaultType: 'topic',
        manyAt: 'end',
      },
    },
  },
};

const bullmq: BrokerSpec = {
  name: 'bullmq',
  detect: (pkg) => hasAnyDependency(pkg, ['bullmq', '@nestjs/bullmq', 'bull', '@nestjs/bull']),
  producerPatterns: [
    // A flow is a tree of jobs, each naming its own queue: `flows.add({ name,
    // queueName, data, children: [{ name, queueName, data }] })` adds a job to
    // every queue the tree names, the parent's and each child's (P286). Read
    // before a queue's own `add`, which the same method name would match.
    {
      method: 'add',
      channelArg: -1,
      channel: [FLOW_NODES('queueName')],
      name: [FLOW_NODES('name')],
      payload: [FLOW_NODES('data')],
      kind: 'job',
      receiverType: 'FlowProducer',
      receiverPackages: ['bullmq'],
    },
    {
      method: 'addBulk',
      channelArg: -1,
      channel: [FLOW_NODES('queueName', ['*'])],
      name: [FLOW_NODES('name', ['*'])],
      payload: [FLOW_NODES('data', ['*'])],
      kind: 'job',
      receiverType: 'FlowProducer',
      receiverPackages: ['bullmq'],
    },
    // The queue itself is the channel, and the receiver is bound to one; the
    // first argument names the unit of work, not the channel.
    {
      method: 'add',
      channelArg: -1,
      channel: QUEUE_OF_RECEIVER,
      nameArg: 0,
      payloadArg: 1,
      kind: 'job',
      receiverPackages: ['bullmq', 'bull', '@nestjs/bullmq', '@nestjs/bull'],
    },
    // Each entry names its own job, often in a list the layer maps from its
    // own: `addBulk(jobs.map(({ data }) => ({ name, data })))` (P271).
    {
      method: 'addBulk',
      channelArg: -1,
      channel: QUEUE_OF_RECEIVER,
      name: [{ kind: 'argument-path', index: 0, path: ['*', 'name'] }],
      payloadArg: 0,
      kind: 'job',
      receiverPackages: ['bullmq', 'bull', '@nestjs/bullmq', '@nestjs/bull'],
    },
    // A job repeated on a schedule is a job of the queue too: the scheduler is
    // handed a template, `{ name, data, opts }`, that it adds on every tick
    // (P267). A template with no name, or none at all, names the job by the
    // scheduler's id, as the library does (P298).
    {
      method: 'upsertJobScheduler',
      channelArg: -1,
      channel: QUEUE_OF_RECEIVER,
      name: [{ kind: 'argument-property', index: 2, key: 'name', otherwise: 0 }],
      payload: [{ kind: 'argument-property', index: 2, key: 'data' }],
      kind: 'job',
      receiverPackages: ['bullmq'],
    },
  ],
  consumerDecorators: ['Process', 'Processor'],
  consumerPatterns: [
    {
      decorator: 'Process',
      classDecorator: 'Processor',
      channel: QUEUE_OF_CLASS,
      nameArgIndex: 0,
      payloadPath: JOB_ENVELOPE,
      kind: 'job',
    },
    // A worker class handles its queue through one method.
    {
      decorator: 'Processor',
      classDecorator: 'Processor',
      channel: QUEUE_OF_CLASS,
      payloadPath: JOB_ENVELOPE,
      kind: 'job',
    },
  ],
  subscriberPatterns: [
    // A worker made where it is needed: `new Worker('mail', async (job) => …)`,
    // or one per queue in a loop over a record of handlers (P271). It takes
    // every job of its queue, so it names none.
    {
      method: 'Worker',
      constructs: 'Worker',
      channelArg: 0,
      handlerArg: 1,
      receiverPackages: ['bullmq'],
      payloadPath: JOB_ENVELOPE,
      kind: 'job',
    },
    // The older library's worker is a call on the queue itself:
    // `queue.process('send-email', 5, handler)`, every argument but the handler
    // optional, the job named where the first is a string (P271).
    {
      method: 'process',
      channelArg: -1,
      channel: QUEUE_OF_RECEIVER,
      handlerArg: -1,
      nameArg: 0,
      receiverPackages: ['bull'],
      payloadPath: JOB_ENVELOPE,
      kind: 'job',
    },
  ],
  channelKind: 'queue',
};

/** The two clients of this transport, named once for all three descriptions. */
const REDIS_PACKAGES = ['ioredis', 'redis'];

/**
 * One subscription verb of this transport, in every spelling it is written in.
 *
 * There are three verbs — the plain one, the pattern one, the sharded one — and
 * each is spelled two ways: one client keeps the wire's own lower case,
 * `psubscribe`, and the current major version of the other camel-cases the
 * prefix, `pSubscribe`. Written out by hand that is six strings and a seventh
 * whenever a client adds a verb, and the description held two of the six, so
 * the pattern subscriptions of the most widely installed client for this
 * transport were read by nothing (R135).
 *
 * Both facts follow from the prefix: the spellings are the prefix on the verb,
 * and the event carrying what arrives is the prefix on `message`. So a fourth
 * verb is one more entry in the list below, and a spelling nobody writes yet is
 * one line here rather than one line per verb.
 */
const subscribeVerb = (prefix: string): SubscriberPattern => ({
  // The second client also declares each command under its wire name in
  // capitals, `PSUBSCRIBE`: the same method by another name (P409).
  method: prefix === ''
    ? ['subscribe', 'SUBSCRIBE']
    : [`${prefix}subscribe`, `${prefix}Subscribe`, `${prefix.toUpperCase()}SUBSCRIBE`],
  // The pattern verb's argument is a glob (the description's spelling); the
  // plain and sharded verbs take a name (P409).
  ...(prefix === 'p' ? {} : { byName: true as const }),
  channelArg: 0,
  // One client takes each channel or pattern as an argument of its own,
  // `subscribe('a', 'b')`; the other a list, read element by element (R200).
  restChannels: true,
  // One client hands the listener to the subscribe call itself, the other
  // registers it separately on the same connection. Both are described, and a
  // call site uses one of them.
  handlerArg: 1,
  listenerMethod: 'on',
  listenerEvent: `${prefix}message`,
  // On the first client the function a call hands over is told how the
  // subscription went, `(err, count)`; the messages still arrive at the
  // listener (R207).
  completion: { packages: ['ioredis'], parameters: ['err', 'error', 'e'] },
  receiverPackages: REDIS_PACKAGES,
  kind: 'message',
});

/**
 * Redis pub/sub: both clients, and the framework's Redis transport - a client
 * registered with `Transport.REDIS`, the handlers of a server created with
 * it (P409). The pattern verb subscribes by a glob over characters, the `:`
 * no boundary; so do the framework's handlers where the server's
 * `wildcards` option is on, as the framework then subscribes each of them
 * with the pattern verb.
 */
const redisPubSub: BrokerSpec = {
  name: 'redis-pubsub',
  detect: (pkg) => hasAnyDependency(pkg, REDIS_PACKAGES),
  producerPatterns: [
    ...CLIENT_PROXY_PRODUCERS,
    { method: 'publish', channelArg: 0, payloadArg: 1, kind: 'message', receiverPackages: REDIS_PACKAGES },
  ],
  consumerDecorators: ['EventPattern', 'MessagePattern'],
  consumerPatterns: CLIENT_PROXY_CONSUMERS,
  // Receiving here is a call, not a decorator: one call names the channel and
  // either that call or another registers what runs when a message arrives.
  subscriberPatterns: ['', 'p', 's'].map(subscribeVerb),
  channelKind: 'channel',
  registeredTransport: { names: ['REDIS'], otherwise: false },
  subscriptionSpelling: { pattern: { kind: 'glob' }, handlersOption: 'wildcards' },
};

/**
 * The types a socket call is made on, at either end of the wire.
 *
 * The server's `Server`, `Namespace`, `Socket` and `BroadcastOperator` all come
 * from `socket.io`; the browser's `Socket` comes from `socket.io-client`. One
 * list, because `emit` and `on` mean the same thing whichever of them is
 * holding the wire — which is the fact this whole description rests on.
 */
const SOCKET_PACKAGES = ['socket.io', 'socket.io-client'];

/**
 * A socket, read from both ends.
 *
 * `socket.emit('order:updated', …)` in a browser and `@SubscribeMessage`
 * in a gateway name the same event, and a name written in two repositories that
 * nothing joins is exactly what a channel is for. So this is one description
 * and not two: the service half uses the decorators, the browser half uses the
 * calls, and both arrive at the same channel node because they resolve the same
 * name the same way.
 *
 * Note what is deliberately absent. A room — `socket.to(room).emit(…)` — names
 * an audience, not a channel; the event is still the channel and the room is
 * ignored, because inventing a channel per room would join services by an
 * addressing detail neither of them agreed on. And `@SubscribeMessage` is not
 * given `acknowledgedKind`'s treatment: the decorator is the same whether or
 * not a handler answers, so nothing at the receiving end says which it is, and
 * a guess there would be a claim the source does not make.
 */
const socketio: BrokerSpec = {
  name: 'socketio',
  detect: (pkg) => hasAnyDependency(pkg, ['@nestjs/websockets', 'socket.io', 'socket.io-client']),
  producerPatterns: [
    { method: 'emit', channelArg: 0, payloadArg: 1, kind: 'event', receiverPackages: SOCKET_PACKAGES },
    // An event one server sends the other servers of its cluster, through the
    // adapter between them (R220): `io.serverSideEmit('config_reload')`, heard
    // on each other server's `io.on('config_reload', …)` - a server's `on`,
    // which the subscription below already reads. A server's call only.
    { method: 'serverSideEmit', channelArg: 0, payloadArg: 1, kind: 'event', receiverPackages: ['socket.io'] },
  ],
  consumerDecorators: ['SubscribeMessage'],
  consumerPatterns: [
    // The connection comes first and the message second, unless the handler
    // marked the message, in which case where it was written says nothing.
    {
      decorator: 'SubscribeMessage',
      channel: FIRST_ARGUMENT,
      payloadArg: 1,
      payloadDecorator: 'MessageBody',
      kind: 'event',
    },
  ],
  // Receiving in a browser is a call, and the same call registers what runs.
  subscriberPatterns: [
    { method: 'on', channelArg: 0, handlerArg: 1, receiverPackages: SOCKET_PACKAGES, kind: 'event' },
    { method: 'once', channelArg: 0, handlerArg: 1, receiverPackages: SOCKET_PACKAGES, kind: 'event' },
  ],
  acknowledgedKind: 'rpc',
  channelPrefix: {
    classDecorator: 'WebSocketGateway',
    optionKey: 'namespace',
    separator: '/',
    // The same endpoint, stated on the value instead of the class: a server's
    // `io.of('/orders')`, a browser's `io(`${base}/orders`)`, and the socket a
    // `connection` listener is handed on either. The emitter the client's
    // socket inherits `on` from is its own package, so it is named too.
    carriedBy: {
      packages: [...SOCKET_PACKAGES, '@socket.io/component-emitter'],
      opens: ['io', 'lookup', 'of', 'socket'],
      // `socket.io-client` exports one opening function as `io`, `connect`
      // and its default; read from the import with nothing installed (R210).
      exports: { 'socket.io-client': ['io', 'connect', 'lookup', 'default'] },
      connection: ['connection', 'connect'],
    },
  },
  reservedChannels: [
    'connect',
    'connect_error',
    'connection',
    'disconnect',
    'disconnecting',
    'error',
    'newListener',
    'removeListener',
  ],
  // Not a kind of its own: the core names the four shapes a channel can have,
  // and a socket event is the plain one — many may listen, nothing queues.
  channelKind: 'channel',
};

/**
 * Nitro's tasks (P258): `runTask('db:migrate', { payload })` runs the task of
 * that name - a file of the server's `tasks/` - and nothing else, so it is a
 * start of the entry the name is the whole address of, as a function invoked
 * by its deployed name is. Written with no import in Nuxt, imported from
 * Nitro's runtime outside it; the name is the first argument and what the
 * task is handed the `payload` of the second.
 */
const nitroTasks: BrokerSpec = {
  name: 'nitro-tasks',
  detect: (pkg) => hasAnyDependency(pkg, ['nuxt', 'nitropack', 'nitro']),
  producerPatterns: [
    {
      method: 'runTask',
      calledAs: 'function',
      channelArg: -1,
      channel: FIRST_ARGUMENT,
      payloadArg: 1,
      payloadPath: ['payload'],
      kind: 'task',
      starts: { entry: 'task' },
    },
  ],
  consumerDecorators: [],
  consumerPatterns: [],
  // A run names no channel, so this is never read.
  channelKind: 'channel',
};

/** The packages of the NATS client: the current split ones and the earlier single one (P410). */
const NATS_PACKAGES = ['nats', '@nats-io/transport-node', '@nats-io/nats-core'];

/**
 * NATS (P410): the framework's NATS transport - a client registered with
 * `Transport.NATS`, the handlers of a server created with it - and the native
 * client. A subject is split on `.`; `*` is one token and `>` one or more,
 * last only. A queue group - the native `{ queue }`, the framework's server
 * `queue` option or a handler's extras - is kept on the consumer: its members
 * share the messages rather than each hearing all of them.
 */
const nats: BrokerSpec = {
  name: 'nats',
  detect: (pkg) => hasAnyDependency(pkg, NATS_PACKAGES),
  producerPatterns: [
    ...CLIENT_PROXY_PRODUCERS,
    { method: 'publish', channelArg: 0, payloadArg: 1, kind: 'message', receiverPackages: NATS_PACKAGES },
    { method: 'request', channelArg: 0, payloadArg: 1, kind: 'rpc', receiverPackages: NATS_PACKAGES },
  ],
  consumerDecorators: ['EventPattern', 'MessagePattern'],
  consumerPatterns: CLIENT_PROXY_CONSUMERS,
  // `nc.subscribe(subject, { queue, callback })`, or read in a loop over the
  // subscription it answers, where the method holding the loop handles it.
  subscriberPatterns: [
    {
      method: 'subscribe',
      channelArg: 0,
      options: { arg: 1, handler: 'callback', group: 'queue' },
      receiverPackages: NATS_PACKAGES,
      kind: 'message',
    },
  ],
  channelKind: 'topic',
  registeredTransport: { names: ['NATS'], otherwise: false, groupOption: 'queue' },
  subscriptionSpelling: {
    pattern: { kind: 'segments', delimiter: '.', one: '*', many: '>', manyAt: 'end', manyMayBeEmpty: false },
  },
};

const MQTT_PACKAGES = ['mqtt'];

/**
 * MQTT (P410): the framework's MQTT transport and the native client. A topic
 * is split on `/`; `+` is one level and `#` any number, none included, last
 * only; a topic whose first level starts with `$` is heard by no wildcard
 * there. `$share/<group>/<filter>` is the filter, its messages shared by the
 * group's members.
 */
const mqtt: BrokerSpec = {
  name: 'mqtt',
  detect: (pkg) => hasAnyDependency(pkg, MQTT_PACKAGES),
  producerPatterns: [
    ...CLIENT_PROXY_PRODUCERS,
    { method: 'publish', channelArg: 0, payloadArg: 1, kind: 'message', receiverPackages: MQTT_PACKAGES },
    { method: 'publishAsync', channelArg: 0, payloadArg: 1, kind: 'message', receiverPackages: MQTT_PACKAGES },
  ],
  consumerDecorators: ['EventPattern', 'MessagePattern'],
  consumerPatterns: CLIENT_PROXY_CONSUMERS,
  // `client.subscribe(topic | topics[] | { [topic]: options })`, the messages
  // arriving at the client's one `message` listener.
  subscriberPatterns: [
    {
      method: ['subscribe', 'subscribeAsync'],
      channelArg: -1,
      channel: [
        { kind: 'argument', index: 0 },
        { kind: 'argument-path', index: 0, path: ['[key]'] },
      ],
      listenerMethod: 'on',
      listenerEvent: 'message',
      receiverPackages: MQTT_PACKAGES,
      kind: 'message',
    },
  ],
  channelKind: 'topic',
  registeredTransport: { names: ['MQTT'], otherwise: false },
  subscriptionSpelling: {
    pattern: { kind: 'segments', delimiter: '/', one: '+', many: '#', manyAt: 'end', manyMayBeEmpty: true, hiddenFirst: '$' },
    sharedPrefix: '$share/',
  },
};

export const brokerAdapters: readonly BrokerSpec[] = [
  nestTcp,
  kafka,
  rabbitmq,
  bullmq,
  redisPubSub,
  socketio,
  nitroTasks,
  eventEmitter,
  ...awsBrokerAdapters,
  nats,
  mqtt,
];

/**
 * One described handler, from either spelling.
 *
 * A bare decorator name is the shorthand and reads exactly as it always did.
 * Written out, it can say where the decorator puts the channel — which is the
 * half of R86 the consumer side needed: a project whose handlers are marked
 * `@OnJob({ name: … })` could describe the publish and not the handler, so its
 * channels had one end and joined nothing.
 */
const consumerOf = (described: CustomBrokerConfig['consumers'][number]): ConsumerPattern =>
  typeof described === 'string'
    ? { decorator: described, channel: FIRST_ARGUMENT, kind: 'event' }
    : {
        decorator: described.decorator,
        ...(described.classDecorator === undefined
          ? {}
          : { classDecorator: described.classDecorator }),
        channel: described.channel,
        ...(described.payloadArg === undefined ? {} : { payloadArg: described.payloadArg }),
        ...(described.payloadPath === undefined ? {} : { payloadPath: described.payloadPath }),
        ...(described.where === undefined ? {} : { where: described.where }),
        ...(described.describedBy === undefined ? {} : { describedBy: described.describedBy }),
        kind: described.kind,
      };

/**
 * An adapter built from configuration, for a bus a project wrote itself.
 *
 * There is no package to detect, so the description is the detection: naming a
 * receiver type and a publishing method is enough to find every call site.
 */
export const createCustomBrokerAdapter = (config: CustomBrokerConfig): BrokerSpec => ({
  name: config.name,
  detect: () => true,
  producerPatterns: config.producers.map((producer) => ({
    // A function of the project's own is named by itself; a method by the
    // type it is called on. The schema has already refused anything else.
    ...(producer.function === undefined
      ? { method: producer.method ?? '', receiverType: producer.receiverType }
      : producer.module === undefined
        ? { method: producer.function, calledAs: 'function' as const }
        : { method: producer.function, calledAs: 'function' as const, module: producer.module }),
    channelArg: producer.channelArg,
    ...(producer.channel === undefined ? {} : { channel: producer.channel }),
    ...(producer.address === undefined ? {} : { address: producer.address }),
    ...(producer.payload === undefined ? {} : { payload: producer.payload }),
    ...(producer.payloadArg === undefined ? {} : { payloadArg: producer.payloadArg }),
    ...(producer.payloadPath === undefined ? {} : { payloadPath: producer.payloadPath }),
    ...(producer.batch === undefined ? {} : { batch: producer.batch }),
    ...(producer.perItem === undefined ? {} : { perItem: producer.perItem }),
    ...(producer.where === undefined ? {} : { where: producer.where }),
    ...(producer.describedBy === undefined ? {} : { describedBy: producer.describedBy }),
    kind: producer.kind,
  })),
  consumerDecorators: config.consumers.map(consumerOf).map((each) => each.decorator),
  consumerPatterns: config.consumers.map(consumerOf),
  // A bus of one's own usually has no decorator to mark a handler: it is a call
  // that names a channel and hands over what to run. Described the same way the
  // publishing call is, by the type it is made on.
  subscriberPatterns: config.subscribers.map((subscriber) => ({
    method: subscriber.method,
    channelArg: subscriber.channelArg,
    ...(subscriber.channel === undefined ? {} : { channel: subscriber.channel }),
    ...(subscriber.handlerArg === undefined ? {} : { handlerArg: subscriber.handlerArg }),
    receiverType: subscriber.receiverType,
    ...(subscriber.where === undefined ? {} : { where: subscriber.where }),
    ...(subscriber.describedBy === undefined ? {} : { describedBy: subscriber.describedBy }),
    kind: subscriber.kind,
  })),
  channelKind: config.channelKind,
  // Its subscriptions are patterns where the description says how one is
  // written (R193); else a whole `*` segment is taken as a one-segment
  // wildcard, saying so (R222), and any other name is a name, as R183 left it.
  ...(config.subscriptionSpelling === undefined ? { guessesPatterns: true as const } : { subscriptionSpelling: { pattern: spellingOf(config.subscriptionSpelling.pattern) } }),
});

/** A described pattern syntax as the reader takes it: a segment syntax's optional parts left out where unwritten. */
const spellingOf = (pattern: NonNullable<CustomBrokerConfig['subscriptionSpelling']>['pattern']): PatternSpelling =>
  pattern.kind !== 'segments'
    ? { kind: pattern.kind }
    : {
        kind: 'segments',
        delimiter: pattern.delimiter,
        one: pattern.one,
        ...(pattern.many === undefined ? {} : { many: pattern.many }),
        manyAt: pattern.manyAt,
        manyMayBeEmpty: pattern.manyMayBeEmpty,
        ...(pattern.hiddenFirst === undefined ? {} : { hiddenFirst: pattern.hiddenFirst }),
      };

export { bullmq, eventEmitter, kafka, mqtt, nats, nestTcp, rabbitmq, redisPubSub, socketio };
export { awsBrokerAdapters } from './aws.js';
export type { BrokerSpec, ChannelPrefix, ConsumerPattern, EndpointCarrier, InProcessBus, InProcessSettingsSite, RegisteredTransport, SubscriberPattern, SubscriptionSpelling } from './types.js';
