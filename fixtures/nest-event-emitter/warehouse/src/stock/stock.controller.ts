import { Body, Controller, Post } from '@nestjs/common';

import { StockService } from './stock.service';

@Controller('stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Post('received')
  received(@Body() body: { sku: string; count: number }): void {
    this.stock.received(body.sku, body.count);
  }

  @Post('counted')
  counted(@Body() body: { sku: string; count: number }): void {
    this.stock.counted(body.sku, body.count);
  }

  @Post('restock')
  restock(@Body() body: { sku: string }): void {
    this.stock.restockEverywhere(body.sku);
  }
}
