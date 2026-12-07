import { Body, Controller, Post } from '@nestjs/common';

interface CreateItemDto {
  name: string;
  quantity: number;
}

interface CreateBinDto {
  label: string;
  zone: string;
}

interface CountDto {
  sku: string;
  counted: number;
}

/** The stock service's routes: each reads its body in the handler. */
@Controller()
export class StockController {
  @Post('items')
  createItem(@Body() body: CreateItemDto): { name: string; quantity: number } {
    return { name: body.name, quantity: body.quantity };
  }

  @Post('bins')
  createBin(@Body() body: CreateBinDto): { label: string; zone: string } {
    return { label: body.label, zone: body.zone };
  }

  @Post('counts')
  recordCount(@Body() body: CountDto): { sku: string; counted: number } {
    return { sku: body.sku, counted: body.counted };
  }
}
