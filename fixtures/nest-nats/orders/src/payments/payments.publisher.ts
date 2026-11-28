import { Injectable, type OnModuleInit } from '@nestjs/common';
import { connect, JSONCodec, type NatsConnection } from 'nats';

import type { PaymentCaptured } from '../orders/order-events';

/** The native client, on the same subjects as the framework's NATS client. */
@Injectable()
export class PaymentsPublisher implements OnModuleInit {
  private nc!: NatsConnection;
  private readonly codec = JSONCodec<PaymentCaptured>();

  async onModuleInit(): Promise<void> {
    this.nc = await connect({ servers: 'nats://localhost:4222' });
  }

  captured(payment: PaymentCaptured): void {
    this.nc.publish('orders.paid', this.codec.encode(payment));
  }

  /** A subject with a part not read: `orders.${…}`, never the pattern `orders.*` a handler subscribes by (R183). */
  capturedFor(kind: string, payment: PaymentCaptured): void {
    this.nc.publish(`orders.${kind}`, this.codec.encode(payment));
  }

  /** Two subjects of which no part is read: no channel each, never one channel the two share (R183). */
  toStream(stream: string, payment: PaymentCaptured): void {
    this.nc.publish(`${stream}.${payment.constructor.name}`, this.codec.encode(payment));
  }

  toLedger(ledger: string, entry: { name: string }, payment: PaymentCaptured): void {
    this.nc.publish(`${ledger}.${entry.name}`, this.codec.encode(payment));
  }
}
