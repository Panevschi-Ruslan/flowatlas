import { connect, JSONCodec, type Msg, type NatsConnection, type NatsError } from 'nats';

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
    this.listenForDeliveries(nc);
  }

  onDispatched(msg: Msg): void {
    void codec.decode(msg.data).orderId;
  }

  /** A field holding a function subscribes as a method does, and hands over another field by reference. */
  listenForDeliveries = (nc: NatsConnection): void => {
    nc.subscribe('shipment.delivered', { callback: this.onDelivered });
  };

  onDelivered = (err: NatsError | null, msg: Msg): void => {
    void msg.subject;
  };
}

void new NotifierWorker().start();
