import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from 'eventemitter2';

/** Another class with an emitter of its own, made in its constructor: its price.changed is its own too. */
@Injectable()
export class StockFeed implements OnModuleInit {
  private readonly bus: EventEmitter2;

  constructor() {
    this.bus = new EventEmitter2();
  }

  onModuleInit(): void {
    this.bus.on('price.changed', (change: { sku: string }) => this.recount(change.sku));
  }

  restock(sku: string): void {
    this.bus.emit('price.changed', { sku });
  }

  recount(sku: string): void {
    void sku;
  }
}
