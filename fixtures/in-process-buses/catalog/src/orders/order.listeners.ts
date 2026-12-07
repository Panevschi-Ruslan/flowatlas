import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

import type { PlacedOrder } from './orders.service';

@Injectable()
export class OrderListeners {
  // Takes both values the publish hands it, in their places.
  @OnEvent('order.placed')
  placed(order: PlacedOrder, source: string): void {
    void order.orderId;
    void source;
  }

  // Takes the second value as a number: the publish hands it text.
  @OnEvent('order.placed')
  counted(order: PlacedOrder, attempt: number): void {
    void order.total;
    void attempt;
  }

  // The service's own price.changed: never a class's own emitter's.
  @OnEvent('price.changed')
  repriced(change: { sku: string; amount: number }): void {
    void change.sku;
  }
}
