import { Injectable } from '@nestjs/common';
import type { Consumer, EachMessagePayload } from 'kafkajs';

import { PAYMENTS, kafka } from './kafka';

/**
 * A consumer subscribed by a regular expression held in an imported `const`
 * and by a name, its `eachMessage` delegating to `dispatch`, which chooses on
 * `payload.topic` with an `if` and its `else if`.
 */
@Injectable()
export class PaymentsListener {
  private readonly consumer: Consumer = kafka.consumer({ groupId: 'billing-payments' });

  async start(): Promise<void> {
    await this.consumer.subscribe({ topics: [PAYMENTS, 'audit'] });
    await this.consumer.run({ eachMessage: (payload) => this.dispatch(payload) });
  }

  async dispatch(payload: EachMessagePayload): Promise<void> {
    if (payload.topic === 'audit') {
      this.onAudit(String(payload.message.value));
    } else if (payload.topic === 'payments.paid' || payload.topic === 'payments.refunded') {
      this.onPayment(String(payload.message.value));
    }
  }

  onAudit(line: string): void {
    void line.length;
  }

  onPayment(body: string): void {
    void body.length;
  }
}
