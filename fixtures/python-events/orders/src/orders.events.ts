import { Injectable } from '@nestjs/common';
import type { Producer } from 'kafkajs';

import { kafka } from './kafka';

/** What `receipts` reads as its `OrderPlaced`: the same fields of the same types. */
export interface OrderPlaced {
  orderId: number;
  total: number;
}

/** What `receipts` reads as its `OrderCancelled`, where `orderId` is a number. */
export interface OrderCancelled {
  orderId: string;
  reason: string;
}

export interface OrderReturned {
  orderId: number;
}

/** What this service publishes on Kafka, each heard by a function of a Python service. */
@Injectable()
export class OrdersEvents {
  private readonly producer: Producer = kafka.producer();

  async placed(event: OrderPlaced): Promise<void> {
    await this.producer.send({ topic: 'orders.placed', messages: [{ value: JSON.stringify(event) }] });
  }

  async cancelled(event: OrderCancelled): Promise<void> {
    await this.producer.send({ topic: 'orders.cancelled', messages: [{ value: JSON.stringify(event) }] });
  }

  /** Heard by a FastStream subscriber of `stock`. */
  async returned(event: OrderReturned): Promise<void> {
    await this.producer.send({ topic: 'returns.asked', messages: [{ value: JSON.stringify(event) }] });
  }
}
