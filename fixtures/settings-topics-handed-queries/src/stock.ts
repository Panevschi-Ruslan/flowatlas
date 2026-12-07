import { Kafka } from 'kafkajs';
import { env, notices } from './env.js';
import { stockEnv } from './validators.js';

const kafka = new Kafka({ clientId: 'stock', brokers: ['kafka:9092'] });

export async function publishStock(sku: string) {
  const producer = kafka.producer();
  await producer.connect();
  // createEnv: the variable runtimeEnv gives each key, the schema's default the fallback.
  await producer.send({ topic: env.PAYMENTS_TOPIC, messages: [{ value: sku }] });
  await producer.send({ topic: env.REFUNDS_TOPIC, messages: [{ value: sku }] });
  await producer.send({ topic: notices.NOTICES_TOPIC, messages: [{ value: sku }] });
  // envalid: a default one call deep is the fallback.
  await producer.send({ topic: stockEnv.RESTOCK_TOPIC, messages: [{ value: sku }] });
  await producer.send({ topic: stockEnv.CHANGES_TOPIC, messages: [{ value: sku }] });
}

export async function watchArchive() {
  const consumer = kafka.consumer({ groupId: 'stock' });
  await consumer.connect();
  await consumer.subscribe({ topic: stockEnv.ARCHIVE_TOPIC });
  await consumer.run({
    eachMessage: async ({ message }) => {
      console.log(message.value);
    },
  });
}

// A producer whose default is two calls deep: no otherwise, and the awaiting part says why (R218).
export async function publishArchive(sku: string) {
  const producer = kafka.producer();
  await producer.connect();
  await producer.send({ topic: stockEnv.ARCHIVE_TOPIC, messages: [{ value: sku }] });
}
