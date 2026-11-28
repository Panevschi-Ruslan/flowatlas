import { connect as connectQueue, type ConsumeMessage } from 'amqplib';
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

/** The amqplib consumer: no web framework, a queue read by its name. */
export class DispatchWorker {
  private nc!: NatsConnection;

  async start(): Promise<void> {
    this.nc = await connectNats({ servers: 'nats://localhost:4222' });
    const connection = await connectQueue('amqp://localhost:5672');
    const channel = await connection.createChannel();
    await channel.assertQueue('shipment.requested');
    await channel.consume('shipment.requested', (message) => this.onRequested(message));
  }

  /** A shipment asked for, announced as dispatched on NATS. */
  onRequested(message: ConsumeMessage | null): void {
    if (message === null) return;
    const request = JSON.parse(String.fromCharCode(...message.content)) as ShipmentRequested;
    this.nc.publish('shipment.dispatched', codec.encode({ orderId: request.orderId, carrier: request.carrier }));
  }
}

void new DispatchWorker().start();
