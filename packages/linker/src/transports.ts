/** The transports two descriptions name apart and that are one: a table's changes, written with either client. */
const ONE_TRANSPORT: Readonly<Record<string, string>> = { 'aws-dynamodb-document': 'aws-dynamodb' };

/**
 * The descriptions whose name says what carries a message. The framework's
 * `nestjs-tcp` is not one: it is also what a client is read under whose
 * transport is not read. Nor is a project's own bus, whose name says nothing
 * of what is under it, or a document or an annotation.
 */
const TRANSPORTS: ReadonlySet<string> = new Set([
  'nestjs-kafka',
  'nestjs-rabbitmq',
  'redis-pubsub',
  'nats',
  'mqtt',
  'bullmq',
  'celery',
  'socketio',
  'event-emitter',
  'aws-sqs',
  'aws-sns',
  'aws-eventbridge',
  'aws-s3',
  'aws-kinesis',
  'aws-dynamodb',
  'aws-dynamodb-document',
]);

/** What carries the messages of an end, where its description says; undefined where that is not known. */
export const transportOf = (adapter: unknown): string | undefined =>
  typeof adapter === 'string' && TRANSPORTS.has(adapter) ? (ONE_TRANSPORT[adapter] ?? adapter) : undefined;
