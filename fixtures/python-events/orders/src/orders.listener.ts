import { Injectable } from '@nestjs/common';
import type { Consumer, EachMessagePayload } from 'kafkajs';

import { kafka } from './kafka';

/** What this service hears from the Python ones on Kafka. */
@Injectable()
export class OrdersListener {
  private readonly receipts: Consumer = kafka.consumer({ groupId: 'orders-receipts' });
  private readonly refunds: Consumer = kafka.consumer({ groupId: 'orders-refunds' });
  private readonly returns: Consumer = kafka.consumer({ groupId: 'orders-returns' });

  async listen(): Promise<void> {
    await this.receipts.subscribe({ topic: 'receipts.issued' });
    await this.receipts.run({ eachMessage: (payload) => this.onReceipt(payload) });
    await this.refunds.subscribe({ topic: 'refunds.made' });
    await this.refunds.run({ eachMessage: (payload) => this.onRefund(payload) });
    await this.returns.subscribe({ topic: 'returns.taken' });
    await this.returns.run({ eachMessage: (payload) => this.onReturn(payload) });
  }

  async onReceipt(payload: EachMessagePayload): Promise<void> {
    void payload.topic;
  }

  async onRefund(payload: EachMessagePayload): Promise<void> {
    void payload.topic;
  }

  async onReturn(payload: EachMessagePayload): Promise<void> {
    void payload.topic;
  }
}
