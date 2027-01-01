import { Body, Controller, Post } from '@nestjs/common';
import { CreateOrder, type Refund } from '@shop/contracts';
import type { Item } from '@shop/contracts/stock';

@Controller()
export class OrdersController {
  @Post('orders')
  add(@Body() order: CreateOrder): void {}

  @Post('refunds')
  refund(@Body() refund: Refund): void {}

  @Post('reservations')
  reserve(@Body() item: Item): void {}
}
