import { Kafka } from 'kafkajs';

/** What `order.placed` carries. */
export interface OrderPlaced {
  orderId: string;
  total: number;
}

const kafka = new Kafka({ clientId: 'orders', brokers: ['localhost:9092'] });
const producer = kafka.producer();

/** The one publish of the producer service: no web framework, a plain process. */
export const placeOrder = async (order: OrderPlaced): Promise<void> => {
  await producer.send({ topic: 'order.placed', messages: [{ value: JSON.stringify(order) }] });
};

const main = async (): Promise<void> => {
  await producer.connect();
  await placeOrder({ orderId: 'o-1', total: 1200 });
};

void main();
