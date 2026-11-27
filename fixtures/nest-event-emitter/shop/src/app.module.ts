import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';

import { AuditService } from './audit/audit.service';
import { OrderListeners } from './orders/order.listeners';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { StockService } from './stock/stock.service';

@Module({
  imports: [EventEmitterModule.forRoot({ wildcard: true })],
  controllers: [OrdersController],
  providers: [AuditService, OrderListeners, OrdersService, StockService],
})
export class AppModule {}
