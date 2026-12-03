import { Queue } from 'bullmq';

// A CommonJS module written in TypeScript, imported as `./store.cjs`.
const placed = new Queue('order-placed', { connection: {} });

export async function listOrders(): Promise<unknown[]> {
  return [];
}

export async function placeOrder(order: unknown): Promise<unknown> {
  await placed.add('placed', order);
  return order;
}
