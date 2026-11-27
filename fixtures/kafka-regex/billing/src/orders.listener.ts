import { Injectable } from '@nestjs/common';
import type { Consumer } from 'kafkajs';

import { kafka } from './kafka';

/** What an order topic carries. */
interface OrderEvent {
  orderId: string;
}

/**
 * A consumer subscribed by a regular expression literal, its `eachMessage`
 * written in place and choosing on the topic: `start` stands for the
 * subscription, joined to every topic `/^orders\./` selects, and each branch
 * is drawn on the topic it chooses.
 */
@Injectable()
export class OrdersListener {
  private readonly consumer: Consumer = kafka.consumer({ groupId: 'billing-orders' });

  async start(): Promise<void> {
    await this.consumer.subscribe({ topic: /^orders\./ });
    await this.consumer.run({
      eachMessage: async ({ topic, message }) => {
        const event = JSON.parse(String(message.value)) as OrderEvent;
        switch (topic) {
          case 'orders.created':
            await this.onCreated(event);
            break;
          case 'orders.cancelled':
            await this.onCancelled(event);
            break;
          // Not a topic the subscription selects: a row, and nothing drawn.
          case 'invoices.sent':
            await this.onInvoice(event);
            break;
          default:
            break;
        }
      },
    });
  }

  async onCreated(event: OrderEvent): Promise<void> {
    void event.orderId;
  }

  async onCancelled(event: OrderEvent): Promise<void> {
    void event.orderId;
  }

  async onInvoice(event: OrderEvent): Promise<void> {
    void event.orderId;
  }
}
