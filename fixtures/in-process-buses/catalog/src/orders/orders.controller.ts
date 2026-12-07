import { Body, Controller, Post } from '@nestjs/common';

import { OrdersService, type PlacedOrder } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  place(@Body() order: PlacedOrder): void {
    this.orders.place(order, 'web');
  }

  @Post('prices')
  reprice(@Body() change: { sku: string; amount: number }): void {
    this.orders.reprice(change.sku, change.amount);
  }
}
