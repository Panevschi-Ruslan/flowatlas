import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

import type { OrderCreated } from './order.events';

@Injectable()
export class OrderListeners {
  @OnEvent('order.created')
  created(event: OrderCreated): void {
    void event.total;
  }

  // Every event of one segment after `order`: order.created and order.shipped.
  @OnEvent('order.*')
  anyOrder(event: { orderId: string }): void {
    void event.orderId;
  }

  // Every event of the emitter, whatever its segments.
  @OnEvent('**')
  everything(event: unknown): void {
    void event;
  }

  // One handler, two events.
  @OnEvent(['order.shipped', 'payment.refunded'], { async: true })
  notify(event: { orderId: string }): void {
    void event.orderId;
  }
}
