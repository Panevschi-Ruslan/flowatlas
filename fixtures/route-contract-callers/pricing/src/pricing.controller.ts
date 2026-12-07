import { Body, Controller, Post } from '@nestjs/common';

interface CreatePriceItemDto {
  name: string;
  quantity: number;
}

/** The pricing service serves `POST /items` too, under the same path as stock. */
@Controller()
export class PricingController {
  @Post('items')
  createItem(@Body() body: CreatePriceItemDto): { name: string; quantity: number } {
    return { name: body.name, quantity: body.quantity };
  }
}
