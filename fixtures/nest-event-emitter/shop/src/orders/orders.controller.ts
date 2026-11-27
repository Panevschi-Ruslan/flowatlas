import { Body, Controller, Param, Post } from '@nestjs/common';

import { OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  create(@Body() body: { orderId: string; total: number }): void {
    this.orders.create(body.orderId, body.total);
  }

  @Post(':id/ship')
  ship(@Param('id') id: string, @Body() body: { carrier: string }): void {
    this.orders.ship(id, body.carrier);
  }

  @Post(':id/refund')
  async refund(@Param('id') id: string, @Body() body: { amount: number }): Promise<void> {
    await this.orders.refund(id, body.amount);
  }
}
