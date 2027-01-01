import { connect } from 'amqplib';

/** The queue `refunds`, bound to `sales` by the key `refund.asked` alone. */
export class RefundsWorker {
  async start(): Promise<void> {
    const connection = await connect('amqp://localhost:5672');
    const channel = await connection.createChannel();
    await channel.assertExchange('sales', 'direct');
    await channel.assertQueue('refunds');
    await channel.bindQueue('refunds', 'sales', 'refund.asked');
    await channel.consume('refunds', (message) => this.onRefund(message?.content));
  }

  onRefund(content: Uint8Array | undefined): void {
    void content;
  }
}

void new RefundsWorker().start();
