import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';

import type { OrderCreated } from '../orders/order.events';

/** A symbol is compared by identity: every end naming this `const` names the one event. */
export const STOCK_LOW = Symbol('stock.low');

@Injectable()
export class StockService implements OnModuleInit {
  constructor(private readonly events: EventEmitter2) {}

  onModuleInit(): void {
    this.events.on('order.created', (event: OrderCreated) => this.hold(event));
  }

  reserve(sku: string, left: number): void {
    if (left < 5) this.events.emit(STOCK_LOW, { sku, left });
  }

  hold(event: OrderCreated): void {
    void event.orderId;
  }

  @OnEvent(STOCK_LOW)
  restock(event: { sku: string; left: number }): void {
    void event.sku;
  }
}
