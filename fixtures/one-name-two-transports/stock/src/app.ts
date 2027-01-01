import express from 'express';
import { Kafka } from 'kafkajs';

const app = express();
const producer = new Kafka({ clientId: 'stock', brokers: ['localhost:9092'] }).producer();

/** Onto the Kafka topic `stock`, which `relay` carries over to the Redis channel `stock`. */
export const changed = async (sku: string): Promise<void> => {
  await producer.send({ topic: 'stock', messages: [{ value: JSON.stringify({ sku }) }] });
};

app.put('/stock/:sku', async (req, res) => {
  await changed(req.params.sku);
  res.status(204).end();
});

app.listen(3001);
