import { Kafka, type EachMessagePayload } from 'kafkajs';
import { connect, type Msg } from 'nats';
import { Ledger } from './ledger.js';
import { ShelfFeed, share, StockWatcher } from './watchers.js';

/** A named handler for the topic the inventory script sends on. */
async function onLow({ message }: EachMessagePayload): Promise<void> {
  void message.value;
}

// A consumer group subscribed at the module's top (R191).
const consumer = new Kafka({ clientId: 'alerts', brokers: ['localhost:9092'] }).consumer({ groupId: 'alerts' });
await consumer.connect();
await consumer.subscribe({ topic: 'stock.low' });
await consumer.subscribe({ topic: 'stock.restocked' });
await consumer.subscribe({ topic: 'stock.received' });
await consumer.run({ eachMessage: onLow });

// The classes whose constructors, accessors and fields subscribe (R198).
const nc = await connect({ servers: 'localhost:4222' });
share(nc);
const watcher = new StockWatcher(nc);
void new ShelfFeed(nc).moves;
void watcher;

// What the ledger sends when it is made and when its total is read, heard here.
void new Ledger(nc).total;
nc.subscribe('ledger.opened', { callback: (err, msg) => onLedger(msg) });
nc.subscribe('ledger.totalled', { callback: (err, msg) => onLedger(msg) });

function onLedger(msg: Msg): void {
  void msg.subject;
}
