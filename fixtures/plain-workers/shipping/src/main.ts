import { connect, type Channel } from 'amqplib';
import { Kafka, type Consumer } from 'kafkajs';

/** What `order.placed` carries, as shipping reads it. */
interface OrderPlaced {
  orderId: string;
}

/** What shipping asks dispatch for, on a queue. */
export interface ShipmentRequested {
  orderId: string;
  carrier: string;
}

const encode = (value: unknown): Uint8Array => Uint8Array.from(JSON.stringify(value), (char) => char.charCodeAt(0));

const kafka = new Kafka({ clientId: 'shipping', brokers: ['localhost:9092'] });

/** The amqplib publisher: a shipment asked for on the queue dispatch consumes from. */
export const requestShipment = (channel: Channel, order: OrderPlaced): void => {
  const request: ShipmentRequested = { orderId: order.orderId, carrier: 'post' };
  channel.sendToQueue('shipment.requested', encode(request), { persistent: true });
};

/** Published on the topic exchange `shipments`: heard through dispatch's `shipment.*.delayed` binding. */
export const reportDelay = (channel: Channel, order: OrderPlaced): void => {
  channel.publish('shipments', 'shipment.eu.delayed', encode({ orderId: order.orderId }));
};

/** Published on the direct exchange `carriers`: heard through dispatch's binding of this exact key. */
export const assignCarrier = (channel: Channel, order: OrderPlaced): void => {
  channel.publish('carriers', 'carrier.assigned', encode({ orderId: order.orderId, carrier: 'post' }));
};

/** Published on the fanout exchange `broadcasts` with no key: every binding of it hears it. */
export const broadcastShipment = (channel: Channel, order: OrderPlaced): void => {
  channel.publish('broadcasts', '', encode({ orderId: order.orderId }));
};

/** A second consumer group on the same topic as billing, which turns an order into a shipment. */
export class ShippingWorker {
  private readonly consumer: Consumer = kafka.consumer({ groupId: 'shipping' });
  private channel!: Channel;

  async start(): Promise<void> {
    const connection = await connect('amqp://localhost:5672');
    this.channel = await connection.createChannel();
    await this.channel.assertQueue('shipment.requested');
    await this.consumer.subscribe({ topic: 'order.placed' });
    await this.consumer.run({
      eachMessage: async ({ message }) => this.onPlaced(JSON.parse(String(message.value)) as OrderPlaced),
    });
  }

  async onPlaced(order: OrderPlaced): Promise<void> {
    requestShipment(this.channel, order);
  }
}

void new ShippingWorker().start();
