import { Kafka } from 'kafkajs';
import { connect, StringCodec } from 'nats';
import { announce } from './announce.js';
import { STOCK_LOW, SUBJECTS } from './topics.js';

// A worker written as a script: what it sends, it sends from the module's own
// statements, with no function around them (R198).
const kafka = new Kafka({ clientId: 'inventory', brokers: ['localhost:9092'] });
const producer = kafka.producer();
await producer.connect();

// The topic a const imported from another file.
await producer.send({ topic: STOCK_LOW, messages: [{ value: JSON.stringify({ sku: 'A-1' }) }] });

const nc = await connect({ servers: 'localhost:4222' });
const codec = StringCodec();

// A subject read through a member of an imported const object, and some written in place.
nc.publish(SUBJECTS.counted, codec.encode('A-1'));
nc.publish('stock.audited', codec.encode('A-1'));
nc.publish('stock.moved', codec.encode('A-1'));
nc.publish('stock.flagged', codec.encode('A-1'));

// A helper's topic decided here, at the top: the publish is drawn here.
await announce('stock.received', 'A-1');

// A topic parsed out of text at run time: not read, so a row says so.
const planned: string[] = JSON.parse('["stock.extra"]');
await producer.send({ topic: planned[0], messages: [{ value: null }] });

// What the alerts worker subscribes to through helpers of its own (R199).
nc.publish('stock.reserved', codec.encode('A-1'));
nc.publish('stock.shelved', codec.encode('A-1'));
nc.publish('stock.returned', codec.encode('A-1'));
await producer.send({ topic: 'stock.recounted', messages: [{ value: 'A-1' }] });

// What the alerts worker subscribes to in classes written as expressions, in a
// function and in static members, and by a pattern handed to a helper (R207).
nc.publish('stock.depleted', codec.encode('A-1'));
nc.publish('stock.stale', codec.encode('A-1'));
nc.publish('stock.tallied', codec.encode('A-1'));
nc.publish('stock.corrected', codec.encode('A-1'));
await producer.send({ topic: 'stock.expired.daily', messages: [{ value: 'A-1' }] });

// What it subscribes to in classes held by an argument, a property of an object
// and a default export (R211).
nc.publish('stock.handed', codec.encode('A-1'));
nc.publish('stock.picked', codec.encode('A-1'));
nc.publish('stock.recounted.shelf', codec.encode('A-1'));
nc.publish('stock.sorted', codec.encode('A-1'));

// And in classes a CommonJS module exports (R214).
nc.publish('stock.archived', codec.encode('A-1'));
nc.publish('stock.pruned', codec.encode('A-1'));
nc.publish('stock.relocated', codec.encode('A-1'));
nc.publish('stock.kept', codec.encode('A-1'));
nc.publish('stock.mended', codec.encode('A-1'));

// And in classes held in an array or returned from a function (R217).
nc.publish('stock.pooled', codec.encode('A-1'));
nc.publish('stock.loaded', codec.encode('A-1'));
nc.publish('stock.shifted', codec.encode('A-1'));
nc.publish('stock.stacked', codec.encode('A-1'));
