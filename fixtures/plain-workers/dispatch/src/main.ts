import { connect as connectQueue, type Channel, type ConsumeMessage } from 'amqplib';
import { connect as connectNats, JSONCodec, type NatsConnection } from 'nats';

/** What `shipment.requested` carries, as dispatch reads it. */
interface ShipmentRequested {
  orderId: string;
  carrier: string;
}

/** What dispatch announces once a shipment has left. */
export interface ShipmentDispatched {
  orderId: string;
  carrier: string;
}

const codec = JSONCodec<ShipmentDispatched>();

/** The key the carriers exchange routes an assignment by, in a constant. */
const CARRIER_KEY = 'carrier.assigned';

/** Settings read when the worker starts. */
declare const settings: { lostExchange: string };

/** The amqplib consumer: no web framework, a queue read by its name. */
export class DispatchWorker {
  private nc!: NatsConnection;

  async start(): Promise<void> {
    this.nc = await connectNats({ servers: 'nats://localhost:4222' });
    const connection = await connectQueue('amqp://localhost:5672');
    const channel = await connection.createChannel();
    await channel.assertQueue('shipment.requested');
    await channel.consume('shipment.requested', (message) => this.onRequested(message));

    // One queue bound twice: on a topic exchange by a pattern, and on a
    // direct one by a key held in a constant.
    await channel.assertExchange('shipments', 'topic');
    await channel.assertExchange('carriers', 'direct');
    await channel.assertQueue('dispatch.updates');
    await channel.bindQueue('dispatch.updates', 'shipments', 'shipment.*.delayed');
    await channel.bindQueue('dispatch.updates', 'carriers', CARRIER_KEY);
    // An exchange chosen when the code runs: the key is joined as a name, and the binding said in a row.
    await channel.bindQueue('dispatch.updates', settings.lostExchange, 'shipment.lost');
    await channel.consume('dispatch.updates', (message) => this.onUpdate(message));

    // A queue the broker names, bound on a fanout exchange: every publish to
    // the exchange reaches it, whatever its key.
    await channel.assertExchange('broadcasts', 'fanout');
    const { queue } = await channel.assertQueue('', { exclusive: true });
    await channel.bindQueue(queue, 'broadcasts', '');
    await channel.consume(queue, (message) => this.onBroadcast(message));
  }

  /** A shipment asked for, announced as dispatched on NATS. */
  onRequested(message: ConsumeMessage | null): void {
    if (message === null) return;
    const request = JSON.parse(String.fromCharCode(...message.content)) as ShipmentRequested;
    this.nc.publish('shipment.dispatched', codec.encode({ orderId: request.orderId, carrier: request.carrier }));
  }

  /** A delay, or a carrier assigned: either binding of `dispatch.updates`. */
  onUpdate(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.routingKey;
  }

  /** Whatever is broadcast. */
  onBroadcast(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.exchange;
  }
}

/**
 * A tap whose queue is handed in: the queue's name is not read, and no
 * consumer here reads the same value, so its binding is joined to no consumer
 * and said in a row.
 */
export class AuditTap {
  constructor(
    private readonly channel: Channel,
    private readonly queue: string,
  ) {}

  async bind(): Promise<void> {
    await this.channel.bindQueue(this.queue, 'shipments', '#');
  }
}

void new DispatchWorker().start();
