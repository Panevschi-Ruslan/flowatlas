import { Kafka } from 'kafkajs';
import { connect } from 'amqplib';

const kafka = new Kafka({ clientId: 'billing', brokers: ['localhost:9092'] });

/** A consumer of the billing group, made where it is needed. */
const createConsumer = (groupId: string) => kafka.consumer({ groupId });

export const charge = async (orderId: string, total: number): Promise<void> => {
  console.log('charge', orderId, total);
};

export const issueInvoice = async (orderId: string): Promise<void> => {
  console.log('invoice', orderId);
};

export const main = async (): Promise<void> => {
  const consumer = createConsumer('billing');
  await consumer.connect();
  await consumer.subscribe({ topic: 'orders.placed' });
  await consumer.run({
    eachMessage: async ({ message }) => {
      const { orderId, total } = JSON.parse(message.value.toString());
      await charge(orderId, total);
    },
  });

  const connection = await connect('amqp://localhost');
  const channel = await connection.createChannel();
  await channel.consume('invoices.issue', async (msg) => {
    const { orderId } = JSON.parse(msg.content.toString());
    await issueInvoice(orderId);
  });
};
