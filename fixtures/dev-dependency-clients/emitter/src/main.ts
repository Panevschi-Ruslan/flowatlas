import { Kafka } from 'kafkajs';

const kafka = new Kafka({ clientId: 'emitter', brokers: ['localhost:9092'] });
const producer = kafka.producer();

/** The one publish: a raw event, consumed by the ingest worker. */
export const emit = async (source: string): Promise<void> => {
  await producer.send({ topic: 'events.raw', messages: [{ value: JSON.stringify({ source, at: new Date().toISOString() }) }] });
};
