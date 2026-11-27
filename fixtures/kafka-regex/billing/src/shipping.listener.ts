import { Injectable } from '@nestjs/common';
import type { Batch, Consumer } from 'kafkajs';

import { kafka } from './kafka';

/**
 * A consumer subscribed by `new RegExp` with a source and flags the code
 * states, handed its messages a batch at a time through `eachBatch`.
 */
@Injectable()
export class ShippingListener {
  private readonly consumer: Consumer = kafka.consumer({ groupId: 'billing-shipping' });

  async start(): Promise<void> {
    await this.consumer.subscribe({ topics: [new RegExp('^SHIPPING\\.', 'i')] });
    await this.consumer.run({ eachBatch: async ({ batch }) => this.onBatch(batch) });
  }

  async onBatch(batch: Batch): Promise<void> {
    void batch.messages.length;
  }
}
