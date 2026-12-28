import { Module } from '@nestjs/common';

import { NoticesService } from './notices.service';
import { OrdersController } from './orders.controller';
import { OrdersEvents } from './orders.events';
import { OrdersListener } from './orders.listener';
import { WarehouseService } from './warehouse.service';

@Module({
  controllers: [OrdersController],
  providers: [OrdersEvents, OrdersListener, NoticesService, WarehouseService],
})
export class AppModule {}
