import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

@Injectable()
export class StockListeners {
  // Split on `:`, so `*` is one segment: stock:received and stock:counted.
  @OnEvent('stock:*')
  anyStock(event: { sku: string; count: number }): void {
    void event.count;
  }

  // Split on `:`, `stock.*` is one segment holding a `.` and a `*`: a plain name nothing sends.
  @OnEvent('stock.*')
  dotted(event: { sku: string }): void {
    void event.sku;
  }

  // Registered under a pattern: emit('restock:*') reaches it too, its `*` taking `**` as one segment.
  @OnEvent('restock:**')
  anyRestock(event: { sku: string }): void {
    void event.sku;
  }

  @OnEvent('restock:north')
  north(event: { sku: string }): void {
    void event.sku;
  }

  @OnEvent('restock:south')
  south(event: { sku: string }): void {
    void event.sku;
  }
}
