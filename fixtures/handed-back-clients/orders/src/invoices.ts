import amqp from 'amqplib';

/** Asks billing for an invoice, on a channel the connection hands back. */
export const requestInvoice = async (orderId: string): Promise<void> => {
  const connection = await amqp.connect('amqp://localhost');
  const channel = await connection.createChannel();
  channel.sendToQueue('invoices.issue', Buffer.from(JSON.stringify({ orderId })));
};
