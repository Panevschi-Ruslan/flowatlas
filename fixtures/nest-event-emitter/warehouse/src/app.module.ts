import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';

import { StockController } from './stock/stock.controller';
import { StockListeners } from './stock/stock.listeners';
import { StockService } from './stock/stock.service';

// The settings through a `const`: patterns on, names split on `:`.
const EVENTS = { wildcard: true, delimiter: ':' };

@Module({
  imports: [EventEmitterModule.forRoot(EVENTS)],
  controllers: [StockController],
  providers: [StockListeners, StockService],
})
export class AppModule {}
