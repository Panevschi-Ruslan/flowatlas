import { Injectable } from '@nestjs/common';
import { Kafka } from 'kafkajs';
import type { Producer } from 'kafkajs';

/** What every order topic carries. */
export interface OrderEvent {
  orderId: string;
}

const kafka = new Kafka({ clientId: 'orders', brokers: ['localhost:9092'] });

/**
 * Every publish of the fixture, on the native client's producer.
 *
 * The topics are chosen against what billing subscribes by: `/^orders\./`
 * selects both order topics; `/^payments\.(paid|refunded)$/` the two payments
 * of the batch and not `payments.failed`; `new RegExp('^SHIPPING\\.', 'i')`
 * `shipping.dispatched`, its flag making the case not matter; `audit` is a
 * name.
 */
@Injectable()
export class OrdersEvents {
  private readonly producer: Producer = kafka.producer();

  async created(event: OrderEvent): Promise<void> {
    await this.producer.send({ topic: 'orders.created', messages: [{ value: JSON.stringify(event) }] });
  }

  async cancelled(event: OrderEvent): Promise<void> {
    await this.producer.send({ topic: 'orders.cancelled', messages: [{ value: JSON.stringify(event) }] });
  }

  /** One publish per entry of the batch. */
  async settled(paid: OrderEvent, refunded: OrderEvent): Promise<void> {
    await this.producer.sendBatch({
      topicMessages: [
        { topic: 'payments.paid', messages: [{ value: JSON.stringify(paid) }] },
        { topic: 'payments.refunded', messages: [{ value: JSON.stringify(refunded) }] },
      ],
    });
  }

  async failed(event: OrderEvent): Promise<void> {
    await this.producer.send({ topic: 'payments.failed', messages: [{ value: JSON.stringify(event) }] });
  }

  async audited(event: OrderEvent): Promise<void> {
    await this.producer.send({ topic: 'audit', messages: [{ value: JSON.stringify(event) }] });
  }

  async dispatched(event: OrderEvent): Promise<void> {
    await this.producer.send({ topic: 'shipping.dispatched', messages: [{ value: JSON.stringify(event) }] });
  }

  /** Three return topics, each chosen by a branch of billing's batch handler (R200). */
  async returned(event: OrderEvent): Promise<void> {
    await this.producer.send({ topic: 'returns.requested', messages: [{ value: JSON.stringify(event) }] });
    await this.producer.send({ topic: 'returns.received', messages: [{ value: JSON.stringify(event) }] });
    await this.producer.send({ topic: 'returns.refunded', messages: [{ value: JSON.stringify(event) }] });
  }
}
