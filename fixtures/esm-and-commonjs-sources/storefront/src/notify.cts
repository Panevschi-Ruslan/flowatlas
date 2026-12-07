import { Worker } from 'bullmq';

// Each order placed, as the orders service publishes it.
export const notifier = new Worker(
  'order-placed',
  async (job) => {
    console.log('placed', job.data);
  },
  { connection: {} },
);
