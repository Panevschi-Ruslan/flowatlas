import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';

import { OrderListeners } from './orders/order.listeners';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { PriceFeed } from './prices/price.feed';
import { Shelves } from './shelves/shelves';
import { StockFeed } from './stock/stock.feed';
import { Ticker } from './tickers/ticker';

// The service's bus, wildcards left off: `*` is a character like any other on it.
@Module({
  imports: [EventEmitterModule.forRoot()],
  controllers: [OrdersController],
  providers: [OrderListeners, OrdersService, PriceFeed, Shelves, StockFeed, Ticker],
})
export class AppModule {}
