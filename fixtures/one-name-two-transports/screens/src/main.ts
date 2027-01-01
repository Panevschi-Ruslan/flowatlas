import { Redis } from 'ioredis';

/** The Redis channel `orders`: nothing read here publishes to it. */
export class OrderScreens {
  private readonly redis: Redis = new Redis();

  async start(): Promise<void> {
    await this.redis.subscribe('orders');
    this.redis.on('message', (_channel, message) => this.showOrder(message));
  }

  showOrder(message: string): void {
    void message;
  }
}

/** The Redis channel `stock`: what `relay` carries over from the Kafka topic. */
export class StockScreens {
  private readonly redis: Redis = new Redis();

  async start(): Promise<void> {
    await this.redis.subscribe('stock');
    this.redis.on('message', (_channel, message) => this.showStock(message));
  }

  showStock(message: string): void {
    void message;
  }
}

void new OrderScreens().start();
void new StockScreens().start();
