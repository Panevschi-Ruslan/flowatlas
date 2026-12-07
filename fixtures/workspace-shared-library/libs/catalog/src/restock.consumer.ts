import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';

import { CatalogService } from './catalog.service';

export interface StockLow {
  sku: string;
  left: number;
}

/** A handler the library declares, registered only when `CatalogModule` is configured for the warehouse. */
@Controller()
export class RestockConsumer {
  constructor(private readonly catalog: CatalogService) {}

  @EventPattern('stock.low')
  onLow(@Payload() event: StockLow): void {
    this.catalog.restock(event.sku, 10);
  }
}
