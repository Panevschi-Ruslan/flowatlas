import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

import type { OrderCreated, OrderShipped, PaymentRefunded } from './order.events';

@Injectable()
export class OrdersService {
  constructor(private readonly events: EventEmitter2) {}

  create(orderId: string, total: number): void {
    const event: OrderCreated = { orderId, total };
    this.events.emit('order.created', event);
  }

  ship(orderId: string, carrier: string): void {
    const event: OrderShipped = { orderId, carrier };
    this.events.emit('order.shipped', event);
  }

  async refund(orderId: string, amount: number): Promise<void> {
    const event: PaymentRefunded = { orderId, amount };
    await this.events.emitAsync('payment.refunded', event);
  }
}
