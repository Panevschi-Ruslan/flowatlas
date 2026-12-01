import { connect, type Channel } from 'amqplib';

/** What an order event carries. */
export interface OrderEvent {
  orderId: string;
}

const encode = (value: unknown): Uint8Array => Uint8Array.from(JSON.stringify(value), (char) => char.charCodeAt(0));

/** Declares the exchanges it publishes on: `orders` a topic exchange, `broadcasts` a fanout one. */
export const openChannel = async (): Promise<Channel> => {
  const connection = await connect('amqp://localhost:5672');
  const channel = await connection.createChannel();
  await channel.assertExchange('orders', 'topic');
  await channel.assertExchange('broadcasts', 'fanout');
  return channel;
};

/** Heard by billing through setup's `order.*` binding of `billing.events`. */
export const orderCreated = (channel: Channel, event: OrderEvent): void => {
  channel.publish('orders', 'order.created', encode(event));
};

/** Heard by billing through its own `order.*.shipped` binding of `billing.notices`, read as a topic pattern since shop declares `orders`. */
export const orderShipped = (channel: Channel, event: OrderEvent): void => {
  channel.publish('orders', 'order.eu.shipped', encode(event));
};

/** Heard through setup's binding of this key on the direct exchange `payments`. */
export const paymentSettled = (channel: Channel, event: OrderEvent): void => {
  channel.publish('payments', 'payment.settled', encode(event));
};

/** Heard through setup's binding of `billing.audit` on the fanout exchange. */
export const auditLogin = (channel: Channel, event: OrderEvent): void => {
  channel.publish('broadcasts', 'audit.login', encode(event));
};

/** Sent to billing's feed queue by its name, through the default exchange. */
export const feedItem = (channel: Channel, event: OrderEvent): void => {
  channel.sendToQueue('billing.feed', encode(event));
};
