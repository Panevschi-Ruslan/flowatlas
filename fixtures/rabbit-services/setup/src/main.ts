import { connect } from 'amqplib';

/** Settings read when the job runs. */
declare const settings: { refundsExchange: string };

/**
 * The broker's topology, set up once by a job of its own: it declares the
 * direct exchange `payments` and binds the queues billing consumes. It
 * consumes nothing, and declares no other exchange: `orders` and
 * `broadcasts` are declared by shop, which publishes on them.
 */
export const setUpTopology = async (): Promise<void> => {
  const connection = await connect('amqp://localhost:5672');
  const channel = await connection.createChannel();
  await channel.assertExchange('payments', 'direct');

  await channel.assertQueue('billing.events');
  // On the topic exchange shop declares: a pattern.
  await channel.bindQueue('billing.events', 'orders', 'order.*');
  // On the direct exchange declared here: a key.
  await channel.bindQueue('billing.events', 'payments', 'payment.settled');
  // On an exchange chosen when the job runs: the key is joined as a name, and said in a row.
  await channel.bindQueue('billing.events', settings.refundsExchange, 'refund.issued');

  // On the fanout exchange shop declares: every publish to it, whatever its key.
  await channel.assertQueue('billing.audit');
  await channel.bindQueue('billing.audit', 'broadcasts', '');
};

void setUpTopology();
