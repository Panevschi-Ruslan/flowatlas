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

async function onPayoutHeld({ message }: EachMessagePayload): Promise<void> {
  void message.key;
}

async function onPayoutReversed({ message }: EachMessagePayload): Promise<void> {
  void message.headers;
}

/** Runs the consumer two functions on from where it subscribes (R211). */
async function runHolds(consumer: Consumer): Promise<void> {
  await consumer.run({ eachMessage: onPayoutHeld });
}

/** Hands the consumer on again: followed through, as far as it goes. */
async function startHolds(consumer: Consumer): Promise<void> {
  await consumer.connect();
  await runHolds(consumer);
}

export async function watchHolds(): Promise<void> {
  const consumer = kafka.consumer({ groupId: 'payout-holds' });
  await consumer.subscribe({ topic: 'payout.held' });
  await startHolds(consumer);
}

/** Subscribes the consumer two callers in; the outer caller hands it to a runner of its own (R211). */
async function subscribeReversals(consumer: Consumer): Promise<void> {
  await consumer.subscribe({ topic: 'payout.reversed' });
}

async function wireReversals(consumer: Consumer): Promise<void> {
  await subscribeReversals(consumer);
}

async function runReversals(consumer: Consumer): Promise<void> {
  await consumer.run({ eachMessage: onPayoutReversed });
}

export async function watchReversals(): Promise<void> {
  const consumer = kafka.consumer({ groupId: 'payout-reversals' });
  await wireReversals(consumer);
  await runReversals(consumer);
}
