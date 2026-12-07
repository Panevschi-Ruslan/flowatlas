import { Body, Controller, Param, Post } from '@nestjs/common';

import type { OrderCancelled, OrderCreated, OrderShipped } from './order-events';
import { OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  create(@Body() order: OrderCreated): void {
    this.orders.create(order);
  }

  @Post(':id/ship')
  ship(@Body() event: OrderShipped): void {
    this.orders.ship(event);
  }

  @Post(':id/cancel/:reason')
  cancel(@Param('reason') reason: string, @Body() event: OrderCancelled): void {
    this.orders.cancel(reason, event);
  }

  @Post(':id/quote')
  quote(@Param('id') orderId: string) {
    return this.orders.quote({ orderId });
  }
}
