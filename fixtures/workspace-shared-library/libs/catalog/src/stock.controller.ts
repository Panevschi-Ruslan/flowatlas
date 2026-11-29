import { Controller, Get, Param } from '@nestjs/common';

import { CatalogService } from './catalog.service';

/** A route the library declares, served by whichever application imports `CatalogHttpModule`. */
@Controller('stock')
export class StockController {
  constructor(private readonly catalog: CatalogService) {}

  @Get(':sku')
  level(@Param('sku') sku: string): number {
    return this.catalog.find(sku);
  }
}
