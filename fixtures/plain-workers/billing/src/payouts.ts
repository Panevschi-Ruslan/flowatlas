import { Kafka, type Consumer, type EachMessagePayload } from 'kafkajs';

const kafka = new Kafka({ clientId: 'billing-payouts', brokers: ['localhost:9092'] });

async function onPayoutSent({ message }: EachMessagePayload): Promise<void> {
  void message.value;
}

async function onPayoutFailed({ message }: EachMessagePayload): Promise<void> {
  void message.offset;
}

/** Runs whatever consumer it is handed: the runner is reached through its parameter (R207). */
async function startRun(consumer: Consumer): Promise<void> {
  await consumer.run({ eachMessage: onPayoutSent });
}

/** Subscribes, then hands the consumer to a function of the module that runs it. */
export async function watchPayouts(): Promise<void> {
  const consumer = kafka.consumer({ groupId: 'payouts' });
  await consumer.connect();
  await consumer.subscribe({ topic: 'payout.sent' });
  await startRun(consumer);
}

/** Subscribes the consumer it is handed; its caller runs it (R207). */
async function subscribeFailures(consumer: Consumer): Promise<void> {
  await consumer.subscribe({ topic: 'payout.failed' });
}

export async function watchFailures(): Promise<void> {
  const consumer = kafka.consumer({ groupId: 'payout-failures' });
  await consumer.connect();
  await subscribeFailures(consumer);
  await consumer.run({ eachMessage: onPayoutFailed });
}
