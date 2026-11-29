import { Kafka } from 'kafkajs';

/** What `order.disputed` carries, as billing reads it. */
interface OrderDisputed {
  orderId: string;
  reason: string;
}

const kafka = new Kafka({ clientId: 'billing-disputes', brokers: ['localhost:9092'] });

/**
 * An exported function whose runner is handed a method of the options object
 * that does more than hand the message on: drawn as a function of its own,
 * named for the function it is written in and the method.
 */
export async function listenForDisputes(): Promise<void> {
  const consumer = kafka.consumer({ groupId: 'disputes' });
  await consumer.connect();
  await consumer.subscribe({ topic: 'order.disputed' });
  await consumer.run({
    eachMessage({ message }) {
      const dispute = JSON.parse(String(message.value)) as OrderDisputed;
      void dispute.reason;
      return Promise.resolve();
    },
  });
}
