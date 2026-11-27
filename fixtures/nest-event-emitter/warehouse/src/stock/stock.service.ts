import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

@Injectable()
export class StockService {
  constructor(private readonly events: EventEmitter2) {}

  received(sku: string, count: number): void {
    this.events.emit('stock:received', { sku, count });
  }

  counted(sku: string, count: number): void {
    this.events.emit('stock:counted', { sku, count });
  }

  // A publish sent to a pattern: every listener whose name it selects hears it.
  restockEverywhere(sku: string): void {
    this.events.emit('restock:*', { sku });
  }
}
