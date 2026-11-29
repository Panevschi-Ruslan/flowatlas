import { connect, type ConsumeMessage } from 'amqplib';

/** Settings read when the worker starts. */
declare const settings: { lostExchange: string };

/**
 * The worker: it consumes queues setup binds, binds one queue of its own on
 * an exchange it does not declare, and one on an exchange it does not read.
 */
export class BillingWorker {
  async start(): Promise<void> {
    const connection = await connect('amqp://localhost:5672');
    const channel = await connection.createChannel();

    // Bound in setup alone: joined to what setup's bindings route.
    await channel.consume('billing.events', (message) => this.onEvent(message));
    await channel.consume('billing.audit', (message) => this.onAudit(message));

    // Bound here, on `orders`, which only shop declares: read as a topic pattern once the services are joined.
    await channel.assertQueue('billing.notices');
    await channel.bindQueue('billing.notices', 'orders', 'order.*.shipped');
    await channel.consume('billing.notices', (message) => this.onNotice(message));

    // Bound on an exchange chosen when the worker starts: the consumer's exchange is null.
    await channel.assertQueue('billing.lost');
    await channel.bindQueue('billing.lost', settings.lostExchange, 'order.lost');
    await channel.consume('billing.lost', (message) => this.onLost(message));
  }

  /** An order created, a payment settled or a refund issued: each binding of `billing.events`. */
  onEvent(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.routingKey;
  }

  /** Whatever is broadcast. */
  onAudit(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.exchange;
  }

  /** An order shipped, in any region. */
  onNotice(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.routingKey;
  }

  /** An order lost. */
  onLost(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.routingKey;
  }
}

void new BillingWorker().start();
