import { connect, JSONCodec, type Msg } from 'nats';

/** What `shipment.dispatched` carries, as the notifier reads it. */
interface ShipmentDispatched {
  orderId: string;
}

const codec = JSONCodec<ShipmentDispatched>();

/** The NATS subscriber: a queue group with a callback, and nothing else in the process. */
export class NotifierWorker {
  async start(): Promise<void> {
    const nc = await connect({ servers: 'nats://localhost:4222' });
    nc.subscribe('shipment.dispatched', {
      queue: 'notifiers',
      callback: (err, msg) => this.onDispatched(msg),
    });
  }

  onDispatched(msg: Msg): void {
    void codec.decode(msg.data).orderId;
  }
}

void new NotifierWorker().start();
