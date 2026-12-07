import type { Channel } from 'amqplib';

/** What a return asked for or called off carries. */
export interface ReturnRequest {
  orderId: string;
}

const encode = (value: unknown): Uint8Array => Uint8Array.from(JSON.stringify(value), (char) => char.charCodeAt(0));

/** A return asked for, on the queue dispatch's function-style consumer reads. */
export const requestReturn = (channel: Channel, request: ReturnRequest): void => {
  channel.sendToQueue('return.requested', encode(request), { persistent: true });
};

/** A return called off. */
export const cancelReturn = (channel: Channel, request: ReturnRequest): void => {
  channel.sendToQueue('return.cancelled', encode(request), { persistent: true });
};

/** A return audited, on a queue whose name holds a `*`: a character of the name, never a pattern (R200). */
export const auditReturn = (channel: Channel, request: ReturnRequest): void => {
  channel.sendToQueue('return.*.audit', encode(request), { persistent: true });
};
