import { Queue } from 'bullmq';
import { Kafka } from 'kafkajs';

/** What `order.placed` carries. */
export interface OrderPlaced {
  orderId: string;
  total: number;
}

/** What `order.refunded` carries. */
export interface OrderRefunded {
  orderId: string;
  amount: number;
}

const kafka = new Kafka({ clientId: 'orders', brokers: ['localhost:9092'] });
const producer = kafka.producer();
const receipts = new Queue('receipts', { connection: { host: 'localhost', port: 6379 } });

/** The one publish of the producer service: no web framework, a plain process. */
export const placeOrder = async (order: OrderPlaced): Promise<void> => {
  await producer.send({ topic: 'order.placed', messages: [{ value: JSON.stringify(order) }] });
  await receipts.add('send', { orderId: order.orderId, email: 'buyer@example.com' });
};

/** A refund, consumed by billing's function-style consumer. */
export const refundOrder = async (refund: OrderRefunded): Promise<void> => {
  await producer.send({ topic: 'order.refunded', messages: [{ value: JSON.stringify(refund) }] });
};

/** A dispute, consumed by billing through a method of its runner's options. */
export const disputeOrder = async (orderId: string, reason: string): Promise<void> => {
  await producer.send({ topic: 'order.disputed', messages: [{ value: JSON.stringify({ orderId, reason }) }] });
};

/** A chargeback opened, then closed: billing's runner is written apart from its subscription. */
export const openChargeback = async (order: OrderPlaced): Promise<void> => {
  await producer.send({ topic: 'chargeback.opened', messages: [{ value: JSON.stringify(order) }] });
};

export const closeChargeback = async (order: OrderPlaced): Promise<void> => {
  await producer.send({ topic: 'chargeback.closed', messages: [{ value: JSON.stringify(order) }] });
};

/** A payout sent, and one that failed: billing's consumers are run through a function's parameter. */
export const payOut = async (order: OrderPlaced): Promise<void> => {
  await producer.send({ topic: 'payout.sent', messages: [{ value: JSON.stringify(order) }] });
};

export const failPayout = async (order: OrderPlaced): Promise<void> => {
  await producer.send({ topic: 'payout.failed', messages: [{ value: JSON.stringify(order) }] });
};

/** A payout held, and one reversed: billing's consumers are run two functions away from where they subscribe (R211). */
export const holdPayout = async (order: OrderPlaced): Promise<void> => {
  await producer.send({ topic: 'payout.held', messages: [{ value: JSON.stringify(order) }] });
};

export const reversePayout = async (order: OrderPlaced): Promise<void> => {
  await producer.send({ topic: 'payout.reversed', messages: [{ value: JSON.stringify(order) }] });
};

const main = async (): Promise<void> => {
  await producer.connect();
  await placeOrder({ orderId: 'o-1', total: 1200 });
  await refundOrder({ orderId: 'o-1', amount: 1200 });
};

void main();
