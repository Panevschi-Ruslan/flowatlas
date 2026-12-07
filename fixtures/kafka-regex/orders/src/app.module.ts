import { Module } from '@nestjs/common';

import { OrdersEvents } from './orders.events';

@Module({
  providers: [OrdersEvents],
})
export class AppModule {}
