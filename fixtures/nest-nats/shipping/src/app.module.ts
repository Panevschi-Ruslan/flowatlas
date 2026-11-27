import { Module } from '@nestjs/common';

import { CancellationsSubscriber } from './shipping/cancellations.subscriber';
import { ShippingController } from './shipping/shipping.controller';

@Module({
  controllers: [ShippingController],
  providers: [CancellationsSubscriber],
})
export class AppModule {}
