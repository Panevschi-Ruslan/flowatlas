import { Kafka, type EachMessagePayload } from 'kafkajs';

import { charge, type OrderPlaced } from './charge';

const kafka = new Kafka({ clientId: 'billing-chargebacks', brokers: ['localhost:9092'] });
const consumer = kafka.consumer({ groupId: 'chargebacks' });

/** A chargeback opened: a function declaration a branch runs. */
async function onOpened(order: OrderPlaced): Promise<void> {
  void order.orderId;
}

/**
 * The handler, a `const` arrow choosing on the topic with no class around
 * it (R200): one branch runs a function of the module, the other one it
 * imports.
 */
const route = async ({ topic, message }: EachMessagePayload): Promise<void> => {
  const order = JSON.parse(String(message.value)) as OrderPlaced;
  if (topic === 'chargeback.opened') await onOpened(order);
  else if (topic === 'chargeback.closed') await charge(order);
};

/** Subscribes, and nothing else: the runner is another function, on the same consumer (R200). */
export async function subscribeChargebacks(): Promise<void> {
  await consumer.connect();
  await consumer.subscribe({ topics: ['chargeback.opened', 'chargeback.closed'] });
}

/** Hands the same consumer its handler. */
export async function runChargebacks(): Promise<void> {
  await consumer.run({ eachMessage: route });
}
