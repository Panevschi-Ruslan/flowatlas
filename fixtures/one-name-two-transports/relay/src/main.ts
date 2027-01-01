import { Redis } from 'ioredis';
import { Kafka, type Consumer } from 'kafkajs';

/** Takes the Kafka topic `stock` and publishes each message on the Redis channel of the same name. */
export class StockRelay {
  private readonly redis: Redis = new Redis();
  private readonly consumer: Consumer = new Kafka({ clientId: 'relay', brokers: ['localhost:9092'] }).consumer({ groupId: 'relay' });

  async start(): Promise<void> {
    await this.consumer.subscribe({ topic: 'stock' });
    await this.consumer.run({ eachMessage: async ({ message }) => this.carry(String(message.value)) });
  }

  async carry(message: string): Promise<void> {
    await this.redis.publish('stock', message);
  }
}

void new StockRelay().start();
