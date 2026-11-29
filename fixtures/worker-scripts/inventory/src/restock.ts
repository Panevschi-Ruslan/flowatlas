import { Kafka } from 'kafkajs';

// A script that sends from a function it runs at once, at its top.
const producer = new Kafka({ clientId: 'restock', brokers: ['localhost:9092'] }).producer();

void (async () => {
  await producer.connect();
  await producer.send({ topic: 'stock.restocked', messages: [{ value: 'A-1' }] });
})();
