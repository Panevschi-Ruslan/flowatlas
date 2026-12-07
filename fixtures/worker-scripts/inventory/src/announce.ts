import { Kafka } from 'kafkajs';

const producer = new Kafka({ clientId: 'announcer', brokers: ['localhost:9092'] }).producer();

/** A helper whose topic its caller decides (P267): read at the call, here at a module's top. */
export async function announce(topic: string, sku: string): Promise<void> {
  await producer.send({ topic, messages: [{ value: sku }] });
}
