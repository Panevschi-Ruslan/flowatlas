import { Controller, Delete, Get, Param } from '@nestjs/common';

/** The delivery slots shipping serves: what the gateway's `ShippingClient` asks for. */
@Controller('slots')
export class SlotsController {
  @Get()
  list(): string[] {
    return [];
  }

  @Get(':id')
  findOne(@Param('id') id: string): string {
    return id;
  }

  @Delete(':id')
  remove(@Param('id') id: string): string {
    return id;
  }
}
