import { Kafka, type EachMessagePayload } from 'kafkajs';

/** What `events.raw` carries, as the ingest worker reads it. */
interface RawEvent {
  source: string;
  at: string;
}

const kafka = new Kafka({ clientId: 'ingest', brokers: ['localhost:9092'] });
const consumer = kafka.consumer({ groupId: 'ingest' });

/** Each event, written down. */
const store = async ({ message }: EachMessagePayload): Promise<void> => {
  const event = JSON.parse(String(message.value)) as RawEvent;
  void event.source;
};

/**
 * A worker bundled into one file, so its broker client is declared among its
 * development tools: the bundler inlines it.
 */
export const start = async (): Promise<void> => {
  await consumer.connect();
  await consumer.subscribe({ topic: 'events.raw' });
  await consumer.run({ eachMessage: store });
};

void start();
