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
}
