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

/** Settings the feeds worker reads when it starts. */
declare const feedSettings: { wireKey: string; refundKey: string };

/**
 * A second worker: it binds queues of its own by keys it does not read, on
 * exchanges only shop declares, and one queue by the queue's own name.
 */
export class FeedsWorker {
  async start(): Promise<void> {
    const connection = await connect('amqp://localhost:5672');
    const channel = await connection.createChannel();

    // On `broadcasts`, by a key chosen at start: shop declares it fanout,
    // so the key does not matter and every publish to it reaches the queue.
    await channel.assertQueue('billing.wire');
    await channel.bindQueue('billing.wire', 'broadcasts', feedSettings.wireKey);
    await channel.consume('billing.wire', (message) => this.onWire(message));

    // The same on `orders`, a topic exchange: the key decides, and it is not read.
    await channel.assertQueue('billing.refunds');
    await channel.bindQueue('billing.refunds', 'orders', feedSettings.refundKey);
    await channel.consume('billing.refunds', (message) => this.onRefund(message));

    // On `broadcasts` by the queue's own name, which shop also sends to directly:
    // the queue's own name stays a channel once the guess on `broadcasts` is taken back.
    await channel.assertQueue('billing.feed');
    await channel.bindQueue('billing.feed', 'broadcasts', 'billing.feed');
    await channel.consume('billing.feed', (message) => this.onFeed(message));
  }

  /** Whatever is broadcast, whatever the key. */
  onWire(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.exchange;
  }

  /** A refund, by a key chosen at start. */
  onRefund(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.routingKey;
  }

  /** A feed item sent to the queue, or anything broadcast. */
  onFeed(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.routingKey;
  }
}

void new FeedsWorker().start();
