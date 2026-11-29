import { Body, Controller, Inject, Post } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { CatalogService, type StockLow } from '@store/catalog';

export const BASKET_EVENTS = 'BASKET_EVENTS';

@Controller('basket')
export class BasketController {
  constructor(
    private readonly catalog: CatalogService,
    @Inject(BASKET_EVENTS) private readonly events: ClientProxy,
  ) {}

  @Post()
  add(@Body() body: { sku: string }): number {
    const left = this.catalog.find(body.sku);
    if (left < 3) {
      const event: StockLow = { sku: body.sku, left };
      this.events.emit('stock.low', event);
    }
    return left;
  }
}
