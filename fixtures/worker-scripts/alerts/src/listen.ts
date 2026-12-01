import type { Consumer, EachMessagePayload } from 'kafkajs';
import { connect, type Msg, type NatsConnection, type Subscription } from 'nats';

const nc = await connect({ servers: 'localhost:4222' });

/**
 * Helpers that subscribe to whatever their callers hand in (R199): read at
 * each call, the subject and the handler that call hands over.
 */
export function listen(subject: string, handler: (msg: Msg) => void): Subscription {
  return nc.subscribe(subject, { callback: (err, msg) => handler(msg) });
}

/** A consumer group's helper: the topic is subscribed to, the handler handed to the runner. */
export async function consume(consumer: Consumer, topic: string | RegExp, eachMessage: (payload: EachMessagePayload) => Promise<void>): Promise<void> {
  await consumer.subscribe({ topic });
  await consumer.run({ eachMessage });
}

/** A class's method that subscribes to the subject it is handed, with the handler it is handed. */
export class Bus {
  constructor(private readonly connection: NatsConnection) {}

  on(subject: string, handler: (err: unknown, msg: Msg) => void): void {
    this.connection.subscribe(subject, { callback: handler });
  }
}
