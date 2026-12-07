import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';

import { FulfilmentClient } from './clients/fulfilment.client';
import { ShippingClient } from './clients/shipping.client';

/** The gateway's ways in: each hands on to a client, which sends the request; this class sends none itself. */
@Controller('api/delivery')
export class DeliveryController {
  constructor(
    private readonly shipping: ShippingClient,
    private readonly fulfilment: FulfilmentClient,
  ) {}

  @Get('slots')
  slots(): Promise<string[]> {
    return this.shipping.list();
  }

  @Get('slots/:id')
  slot(@Param('id') id: string): Promise<string> {
    return this.shipping.findOne(id);
  }

  @Delete('slots/:id')
  release(@Param('id') id: string): Promise<string> {
    return this.shipping.remove(id);
  }

  @Post('orders')
  place(@Body() body: { item: string }): Promise<string> {
    return this.fulfilment.place(body.item);
  }

  @Get('orders/:id')
  order(@Param('id') id: string): Promise<string> {
    return this.fulfilment.order(id);
  }

  @Get('windows')
  windows(): Promise<string[]> {
    return this.fulfilment.slots();
  }

  @Post('orders/:id/courier')
  courier(@Param('id') id: string): Promise<void> {
    return this.fulfilment.notifyCourier(id);
  }
}
