import { connect, type ConsumeMessage } from 'amqplib';

/**
 * A queue bound by its own name on two exchanges this repository declares
 * nowhere: each binding is a guess, and both draw the one edge onto the
 * queue's name, each keeping its own mark.
 */
export class FeedsWorker {
  async start(): Promise<void> {
    const connection = await connect('amqp://localhost:5672');
    const channel = await connection.createChannel();
    await channel.assertQueue('orders.feed');
    await channel.bindQueue('orders.feed', 'alerts', 'orders.feed');
    await channel.bindQueue('orders.feed', 'broadcasts', 'orders.feed');
    await channel.consume('orders.feed', (message) => this.onFeed(message));
  }

  /** A feed item, from either exchange. */
  onFeed(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.routingKey;
  }
}

void new FeedsWorker().start();
