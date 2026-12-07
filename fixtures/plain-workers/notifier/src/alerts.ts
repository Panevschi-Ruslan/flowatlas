import { connect, JSONCodec, type Msg, type NatsConnection, type NatsError } from 'nats';

/** What a shipment notice carries, as the notifier reads it. */
interface ShipmentNotice {
  orderId: string;
}

type Callback = (err: NatsError | null, msg: Msg) => void;

const codec = JSONCodec<ShipmentNotice>();

/** A named handler, a function declaration. */
function onDelayed(msg: Msg): void {
  void codec.decode(msg.data).orderId;
}

const handlers: Record<string, Callback> = {
  returned: (err, msg) => void msg.subject,
};

/** A handler looked up by a key at run time. */
const handlerFor = (kind: string): Callback => handlers[kind];

// Subscriptions at the module's top, held by no function.
const nc = await connect({ servers: 'nats://localhost:4222' });

// The callback only hands the message on: the consumer is the function it names.
nc.subscribe('shipment.delayed', { callback: (err, msg) => onDelayed(msg) });

// A callback written in place that does more, with no function around it: the
// consumer is the callback itself.
nc.subscribe('shipment.stranded', {
  queue: 'notifiers',
  callback: (err, msg) => {
    if (err !== null) return;
    void codec.decode(msg.data).orderId;
  },
});

// A handler chosen at run time: nothing to name, so the module's top stands for it.
nc.subscribe('shipment.returned', { callback: handlerFor('returned') });

/** A subscription in a constructor, read as one in a method (R198): the consumer is the function the callback hands the message on to. */
export class Pager {
  constructor(connection: NatsConnection) {
    connection.subscribe('shipment.paged', { callback: (err, msg) => onDelayed(msg) });
  }
}
