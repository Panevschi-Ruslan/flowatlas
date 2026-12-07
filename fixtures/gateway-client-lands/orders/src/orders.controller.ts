import { Body, Controller, Get, Param, Post } from '@nestjs/common';

/** The orders the gateway's `FulfilmentClient` places and reads. */
@Controller('orders')
export class OrdersController {
  @Post()
  place(@Body() body: { item: string }): string {
    return body.item;
  }

  @Get(':id')
  findOne(@Param('id') id: string): string {
    return id;
  }
}
