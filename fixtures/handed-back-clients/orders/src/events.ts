import { Kafka } from 'kafkajs';

/**
 * The order events, on a producer the client hands back when the service
 * starts and clears when it stops.
 */
export class OrderEvents {
  private readonly kafka = new Kafka({ clientId: 'orders', brokers: ['localhost:9092'] });
  private producer;

  async start(): Promise<void> {
    this.producer = this.kafka.producer({ allowAutoTopicCreation: false });
    await this.producer.connect();
  }

  async stop(): Promise<void> {
    await this.producer?.disconnect();
    this.producer = undefined;
  }

  async placed(orderId: string, total: number): Promise<void> {
    await this.producer.send({ topic: 'orders.placed', messages: [{ value: JSON.stringify({ orderId, total }) }] });
  }
}
