import { Kafka } from 'kafkajs';
import { settings } from './settings.js';

const kafka = new Kafka({ clientId: 'orders', brokers: ['kafka:9092'] });

export async function publishPlaced(order: { id: string }) {
  const producer = kafka.producer();
  await producer.connect();
  // Written in place and read through the parsed settings: the same variable.
  await producer.send({ topic: process.env.ORDERS_TOPIC, messages: [{ value: JSON.stringify(order) }] });
  await producer.send({ topic: settings.kafka.topic, messages: [{ value: JSON.stringify(order) }] });
  // The schema's default is the fallback.
  await producer.send({ topic: settings.kafka.audit, messages: [{ value: order.id }] });
  // Not a variable: the row names the settings object and the key.
  await producer.send({ topic: settings.kafka.regional, messages: [{ value: order.id }] });
}
