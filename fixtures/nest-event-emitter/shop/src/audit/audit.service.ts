import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

import type { OrderShipped } from '../orders/order.events';

@Injectable()
export class AuditService implements OnModuleInit {
  constructor(private readonly events: EventEmitter2) {}

  onModuleInit(): void {
    // Every event of the emitter, the listener handed alone.
    this.events.onAny((name, value) => this.record(String(name), value));
    // The first three shipments only: the listener is the third argument.
    this.events.many('order.shipped', 3, (event: OrderShipped) => this.firstShipments(event));
  }

  record(name: string, value: unknown): void {
    void name;
    void value;
  }

  firstShipments(event: OrderShipped): void {
    void event.carrier;
  }
}
