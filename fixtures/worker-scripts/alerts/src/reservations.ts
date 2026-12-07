import { Kafka, type EachMessagePayload } from 'kafkajs';
import type { Msg } from 'nats';
import { Bus, consume, listen } from './listen.js';

/** The handler this caller hands the helper. */
function onReserved(msg: Msg): void {
  void msg.data;
}

async function onRecounted({ message }: EachMessagePayload): Promise<void> {
  void message.offset;
}

/** Each call hands the helper a subject of its own and a handler of its own (R199). */
export async function startReservations(bus: Bus): Promise<void> {
  listen('stock.reserved', onReserved);

  const consumer = new Kafka({ clientId: 'counts', brokers: ['localhost:9092'] }).consumer({ groupId: 'counts' });
  await consumer.connect();
  await consume(consumer, 'stock.recounted', onRecounted);

  // A callback that does more, written at the call: a function of its own.
  bus.on('stock.shelved', (err, msg) => {
    if (err !== null) return;
    void msg.subject;
  });
}
