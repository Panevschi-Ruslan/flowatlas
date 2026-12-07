import { DynamicModule, Module } from '@nestjs/common';

import { CatalogService } from './catalog.service';
import { RestockConsumer } from './restock.consumer';
import { StockController } from './stock.controller';

export type CatalogRole = 'storefront' | 'warehouse';

/** The catalog, configured for the application that imports it: only the warehouse consumes restock events. */
@Module({})
export class CatalogModule {
  static register(options: { role: CatalogRole }): DynamicModule {
    const consumes = options.role === 'warehouse';
    return {
      module: CatalogModule,
      controllers: consumes ? [RestockConsumer] : [],
      providers: [CatalogService],
      exports: [CatalogService],
    };
  }
}

/** The catalog's own route, for an application that serves it. */
@Module({
  imports: [CatalogModule.register({ role: 'storefront' })],
  controllers: [StockController],
})
export class CatalogHttpModule {}
