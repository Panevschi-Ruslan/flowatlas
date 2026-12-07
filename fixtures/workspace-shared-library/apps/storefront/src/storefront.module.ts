import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { CatalogHttpModule, CatalogModule } from '@store/catalog';

import { BASKET_EVENTS, BasketController } from './basket.controller';

@Module({
  imports: [
    CatalogModule.register({ role: 'storefront' }),
    CatalogHttpModule,
    ClientsModule.register([{ name: BASKET_EVENTS, transport: Transport.TCP, options: { host: 'localhost', port: 4001 } }]),
  ],
  controllers: [BasketController],
})
export class StorefrontModule {}
