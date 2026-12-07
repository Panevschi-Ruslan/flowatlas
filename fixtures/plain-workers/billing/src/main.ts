import { Kafka, type Consumer } from 'kafkajs';

import { charge, type OrderPlaced } from './charge';

const kafka = new Kafka({ clientId: 'billing', brokers: ['localhost:9092'] });

/** A consumer group on the native client, its `eachMessage` handing each order to `onPlaced`. */
export class BillingWorker {
  private readonly consumer: Consumer = kafka.consumer({ groupId: 'billing' });

  async start(): Promise<void> {
    await this.consumer.connect();
    await this.consumer.subscribe({ topic: 'order.placed' });
    await this.consumer.run({
      eachMessage: async ({ message }) => this.onPlaced(JSON.parse(String(message.value)) as OrderPlaced),
    });
  }

  async onPlaced(order: OrderPlaced): Promise<void> {
    await charge(order);
  }
}

void new BillingWorker().start();
