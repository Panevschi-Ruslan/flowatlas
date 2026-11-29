import { Injectable } from '@nestjs/common';
import type { Consumer, KafkaMessage } from 'kafkajs';

import { kafka } from './kafka';
import { recordRefund, type ReturnEvent } from './returns.ledger';

const decode = (message: KafkaMessage): ReturnEvent => JSON.parse(String(message.value)) as ReturnEvent;

/** A received return put back on the shelf: a function of the module a branch runs. */
async function restock(event: ReturnEvent): Promise<void> {
  void event.orderId;
}

/**
 * A consumer subscribed in `start` and run in `listen`, on the same field
 * (R200). The `eachBatch` handed over there chooses on `batch.topic`: one
 * branch runs a method of the class, one a function of this module, one a
 * function it imports, each with every message of the batch. `listen`, which
 * holds the handler, stands for the subscription.
 */
@Injectable()
export class ReturnsListener {
  private readonly consumer: Consumer = kafka.consumer({ groupId: 'billing-returns' });

  async start(): Promise<void> {
    await this.consumer.subscribe({ topic: /^returns\./ });
    await this.listen();
  }

  private async listen(): Promise<void> {
    await this.consumer.run({
      eachBatch: async ({ batch }) => {
        switch (batch.topic) {
          case 'returns.requested':
            for (const message of batch.messages) this.onRequested(decode(message));
            break;
          case 'returns.received':
            for (const message of batch.messages) await restock(decode(message));
            break;
          case 'returns.refunded':
            for (const message of batch.messages) await recordRefund(decode(message));
            break;
          default:
            break;
        }
      },
    });
  }

  onRequested(event: ReturnEvent): void {
    void event.orderId;
  }
}
