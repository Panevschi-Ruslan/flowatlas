import express from 'express';
import { connect } from 'amqplib';
import { Kafka } from 'kafkajs';

const app = express();
const producer = new Kafka({ clientId: 'orders', brokers: ['localhost:9092'] }).producer();
const encode = (value: unknown): Uint8Array => Uint8Array.from(JSON.stringify(value), (char) => char.charCodeAt(0));

/** Onto the Kafka topic `orders`. `screens` listens to a Redis channel of the same name, which this never reaches. */
export const announce = async (id: string): Promise<void> => {
  await producer.send({ topic: 'orders', messages: [{ value: JSON.stringify({ id }) }] });
};

/** By the key `refunds` onto the exchange `sales`. The queue `refunds` is bound to that exchange by another key. */
export const refund = async (id: string): Promise<void> => {
  const connection = await connect('amqp://localhost:5672');
  const channel = await connection.createChannel();
  await channel.assertExchange('sales', 'direct');
  channel.publish('sales', 'refunds', encode({ id }));
};

app.post('/orders', async (req, res) => {
  await announce(req.body.id);
  res.status(201).end();
});

app.post('/orders/:id/refunds', async (req, res) => {
  await refund(req.params.id);
  res.status(202).end();
});

app.listen(3000);
