import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';

import { OrdersService } from './orders/orders.service';
import { ORDERS_BUS, RefundsService } from './orders/refunds.service';
import { WatchService } from './orders/watch.service';

@Module({
  imports: [ClientsModule.register([{ name: ORDERS_BUS, transport: Transport.REDIS, options: { host: 'localhost', port: 6379 } }])],
  providers: [OrdersService, RefundsService, WatchService],
})
export class AppModule {}
