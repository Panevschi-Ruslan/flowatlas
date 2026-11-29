import { connect, type ConsumeMessage } from 'amqplib';

/** What a return carries, as dispatch reads it. */
interface ReturnRequest {
  orderId: string;
}

const decode = (message: ConsumeMessage): ReturnRequest => JSON.parse(String.fromCharCode(...message.content)) as ReturnRequest;

/** The handler, a function declaration the consumer is handed by name. */
function onReturn(message: ConsumeMessage | null): void {
  if (message === null) return;
  void decode(message).orderId;
}

/** An exported function that consumes two queues: one by a named handler, one by a callback written in place. */
export async function startReturns(): Promise<void> {
  const connection = await connect('amqp://localhost:5672');
  const channel = await connection.createChannel();
  await channel.assertQueue('return.requested');
  await channel.consume('return.requested', onReturn);
  await channel.consume('return.cancelled', (message) => {
    if (message === null) return;
    const request = decode(message);
    channel.ack(message);
    void request.orderId;
  });
  // A queue's name is a name, whatever it holds (R200).
  await channel.consume('return.*.audit', onAudit);
}

/** Every audited return. */
function onAudit(message: ConsumeMessage | null): void {
  if (message === null) return;
  void decode(message).orderId;
}

void startReturns();
