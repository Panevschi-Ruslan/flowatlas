import { Worker, type Job } from 'bullmq';

/** What a `receipts` job carries. */
interface ReceiptJob {
  orderId: string;
  email: string;
}

/** The processor, a function of the module's own. */
export async function sendReceipt(job: Job<ReceiptJob>): Promise<void> {
  void job.data.email;
}

// A worker made at the module's top, handed the processor by name.
export const receipts = new Worker('receipts', sendReceipt, { connection: { host: 'localhost', port: 6379 } });
