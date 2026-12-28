/**
 * The libraries that send messages through Kafka, RabbitMQ and Redis (P440):
 * which thing of theirs a value is, by the path of what made it or of what it
 * is annotated with.
 *
 * What each transport is called in the graph is what the TypeScript reader
 * calls it, so that a channel has the same two ends whoever wrote them; the
 * linker joins by those names. An extractor imports no other, so they are
 * written here again.
 */
import type { Modules } from './modules.js';
import type { Thing } from './settings.js';

export type Transport = 'kafka' | 'rabbit' | 'redis';

export interface TransportNames {
  readonly adapter: string;
  readonly channelKind: string;
}

export const TRANSPORTS: Readonly<Record<Transport, TransportNames>> = {
  kafka: { adapter: 'nestjs-kafka', channelKind: 'topic' },
  rabbit: { adapter: 'nestjs-rabbitmq', channelKind: 'exchange' },
  redis: { adapter: 'redis-pubsub', channelKind: 'channel' },
};

/** What a publish and a consumer of a client are called, on every transport, as those of `kafkajs` and `amqplib` are. */
export const MESSAGE = 'message';

/**
 * What a thing is for: `rabbit` is a channel of RabbitMQ, `redis` a client,
 * `broker` and `publisher` are FastStream's, and `router` one whose names may
 * be given something in front where it is included.
 */
export type Role = 'producer' | 'consumer' | 'rabbit' | 'exchange' | 'queue' | 'redis' | 'pubsub' | 'broker' | 'publisher' | 'router';

export interface Known {
  readonly client: string;
  readonly transport: Transport;
  readonly role: Role;
}

const AIO_PIKA = String.raw`aio_pika(?:\.\w+)*`;
const REDIS = String.raw`redis(?:\.asyncio)?(?:\.client|\.cluster)?\.(?:Redis|StrictRedis|RedisCluster|from_url)(?:\.from_url|\.from_pool)?(?:\.client|\.pipeline)?|redis(?:\.asyncio)?\.client\.Pipeline`;
const PIKA_CHANNEL = String.raw`pika(?:\.\w+)*\.(?:Channel|BlockingChannel)|pika(?:\.\w+)*\.\w*Connection\.channel`;
const AIO_PIKA_CHANNEL = `${AIO_PIKA}\\.(?:Abstract)?(?:Robust)?Channel|${AIO_PIKA}\\.(?:connect|connect_robust|(?:Abstract)?(?:Robust)?Connection(?:\\.connect)?)\\.channel`;

const FAST = [
  ['kafka|confluent', 'kafka', 'Kafka'],
  ['rabbit', 'rabbit', 'Rabbit'],
  ['redis', 'redis', 'Redis'],
] as const;

const THINGS: readonly (readonly [client: string, transport: Transport, role: Role, path: RegExp])[] = (
  [
    ['aiokafka', 'kafka', 'producer', String.raw`aiokafka(?:\.producer)*\.AIOKafkaProducer`],
    ['aiokafka', 'kafka', 'consumer', String.raw`aiokafka(?:\.consumer)*\.AIOKafkaConsumer`],
    ['kafka-python', 'kafka', 'producer', String.raw`kafka(?:\.producer)?(?:\.kafka)?\.KafkaProducer`],
    ['kafka-python', 'kafka', 'consumer', String.raw`kafka(?:\.consumer)?(?:\.group)?\.KafkaConsumer`],
    ['confluent-kafka', 'kafka', 'producer', String.raw`confluent_kafka(?:\.\w+)*\.(?:Producer|SerializingProducer|AIOProducer)`],
    ['confluent-kafka', 'kafka', 'consumer', String.raw`confluent_kafka(?:\.\w+)*\.(?:Consumer|DeserializingConsumer|AIOConsumer)`],
    ['aio-pika', 'rabbit', 'rabbit', AIO_PIKA_CHANNEL],
    ['aio-pika', 'rabbit', 'exchange', `(?:${AIO_PIKA_CHANNEL})\\.(?:declare_exchange|get_exchange|default_exchange)|${AIO_PIKA}\\.(?:Abstract)?(?:Robust)?Exchange`],
    ['aio-pika', 'rabbit', 'queue', `(?:${AIO_PIKA_CHANNEL})\\.(?:declare_queue|get_queue)|${AIO_PIKA}\\.(?:Abstract)?(?:Robust)?Queue`],
    ['pika', 'rabbit', 'rabbit', PIKA_CHANNEL],
    ['redis', 'redis', 'redis', REDIS],
    ['redis', 'redis', 'pubsub', String.raw`(?:${REDIS})\.pubsub|redis(?:\.asyncio)?(?:\.client)?\.PubSub`],
    ...FAST.flatMap(([from, transport, name]) => {
      // A router for FastAPI is a broker with routes beside it, and puts its prefix in front of those alone.
      const broker = `faststream\\.(?:${from})(?:\\.\\w+)*\\.${name}Broker|faststream\\.(?:${from})\\.fastapi(?:\\.\\w+)*\\.${name}Router(?:\\.broker)?`;
      return [
        ['faststream', transport, 'broker', broker],
        ['faststream', transport, 'publisher', `(?:${broker})\\.publisher`],
        ['faststream', transport, 'router', `faststream\\.(?:${from})(?:\\.\\w+)*\\.${name}Router`],
      ] as const;
    }),
  ] as const
).map(([client, transport, role, path]) => [client, transport, role, new RegExp(`^(?:${path})$`)] as const);

const TOPS: ReadonlySet<string> = new Set(['aiokafka', 'kafka', 'confluent_kafka', 'aio_pika', 'pika', 'redis', 'faststream']);

/** Whether a path is of one of these libraries. */
export const isOfBroker = (path: string): boolean => TOPS.has(path.split('.')[0] ?? '');

/** The thing of one of the libraries a path is of; the `()` of the calls on the way say nothing. */
export const knownAs = (path: string): Known | undefined => {
  if (!isOfBroker(path)) return undefined;
  const bare = path.replaceAll('()', '');
  const found = THINGS.find(([, , , test]) => test.test(bare));
  return found === undefined ? undefined : { client: found[0], transport: found[1], role: found[2] };
};

/** The path of a thing of another package; none where it is something of the service. */
export const pathOfThing = (thing: Thing): string | undefined => (thing.is === 'made' ? thing.path : thing.is === 'unread' ? thing.type : undefined);

/** What a value is among the things of the libraries: itself, or by the class a class of the service is built on. */
export const knownOf = (thing: Thing, modules: Modules): Known | undefined => {
  if (thing.is !== 'object') {
    const path = pathOfThing(thing);
    return path === undefined ? undefined : knownAs(path);
  }
  let found: Known | undefined;
  modules.isBuiltOn(thing.info, (path) => {
    found ??= knownAs(path);
    return found !== undefined;
  });
  return found;
};
