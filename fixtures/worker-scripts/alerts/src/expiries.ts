import { Kafka, type EachMessagePayload } from 'kafkajs';
import { consume } from './listen.js';

async function onExpired({ topic, message }: EachMessagePayload): Promise<void> {
  void topic;
  void message.value;
}

/**
 * A regular expression handed to the helper (R207): a pattern, read at this
 * call as one written in place is (P412), joined to every topic it selects.
 */
export async function watchExpiries(): Promise<void> {
  const consumer = new Kafka({ clientId: 'expiries', brokers: ['localhost:9092'] }).consumer({ groupId: 'expiries' });
  await consumer.connect();
  await consume(consumer, /^stock\.expired\./, onExpired);
}
