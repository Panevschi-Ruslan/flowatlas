import { Body, Controller, Get, Param, Post } from '@nestjs/common';

/** Spelled exactly as `shop-api`'s: a prompt naming `stock-api` picks this one. */
@Controller('orders')
export class OrdersController {
  @Get(':orderId/reserved')
  findOne(@Param('orderId') orderId: string): number {
    return orderId.length;
  }

  /** Reads the count as `quantity`; `shop-web`'s `StockApiService.holdStock` sends it as `qty`. */
  @Post(':orderId/hold')
  hold(@Param('orderId') orderId: string, @Body() body: { quantity: number }): number {
    return orderId.length + body.quantity;
  }
}
