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

  // A list is the segments of one name with wildcards on: order.shipped.
  @OnEvent(['order', 'shipped'], { async: true })
  notify(event: { orderId: string }): void {
    void event.orderId;
  }

  // Walked once, `**` takes every segment left and `*` is never reached: the emitter delivers no name to it.
  @OnEvent('**.*.shipped')
  neverHeard(event: unknown): void {
    void event;
  }
}
