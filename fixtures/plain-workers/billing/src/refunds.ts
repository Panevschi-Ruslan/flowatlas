import { Kafka, type EachMessagePayload } from 'kafkajs';

/** What `order.refunded` carries, as billing reads it. */
interface OrderRefunded {
  orderId: string;
  amount: number;
}

const kafka = new Kafka({ clientId: 'billing-refunds', brokers: ['localhost:9092'] });
const consumer = kafka.consumer({ groupId: 'refunds' });

/** The handler, a `const` arrow the runner is handed by name. */
const handleRefund = async ({ message }: EachMessagePayload): Promise<void> => {
  const refund = JSON.parse(String(message.value)) as OrderRefunded;
  void refund.amount;
};

/** A consumer group written as module-level functions, no class anywhere. */
const run = async (): Promise<void> => {
  await consumer.connect();
  await consumer.subscribe({ topic: 'order.refunded' });
  await consumer.run({ eachMessage: handleRefund });
};

void run();
