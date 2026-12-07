import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

export interface PlacedOrder {
  orderId: string;
  total: number;
}

@Injectable()
export class OrdersService {
  // The framework's emitter, injected: the service's one bus.
  constructor(private readonly events: EventEmitter2) {}

  // Two values, each handed to the listener as a parameter of its own.
  place(order: PlacedOrder, source: string): void {
    this.events.emit('order.placed', order, source);
  }

  // The same name a class's own emitter publishes, here on the service's bus.
  reprice(sku: string, amount: number): void {
    this.events.emit('price.changed', { sku, amount });
  }
}
