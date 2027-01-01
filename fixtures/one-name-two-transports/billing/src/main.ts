import { Kafka, type Consumer } from 'kafkajs';

/** The Kafka topic `orders`: what `orders` publishes. */
export class BillingWorker {
  private readonly consumer: Consumer = new Kafka({ clientId: 'billing', brokers: ['localhost:9092'] }).consumer({ groupId: 'billing' });

  async start(): Promise<void> {
    await this.consumer.subscribe({ topic: 'orders' });
    await this.consumer.run({ eachMessage: async ({ message }) => this.onOrder(String(message.value)) });
  }

  async onOrder(order: string): Promise<void> {
    void order;
  }
}

void new BillingWorker().start();
