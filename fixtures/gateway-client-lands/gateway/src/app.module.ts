import { Module } from '@nestjs/common';

import { DeliveryController } from './delivery.controller';
import { FulfilmentClient } from './clients/fulfilment.client';
import { ShippingClient } from './clients/shipping.client';

@Module({
  controllers: [DeliveryController],
  providers: [ShippingClient, FulfilmentClient],
})
export class AppModule {}
