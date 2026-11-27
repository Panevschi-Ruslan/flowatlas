import { Body, Controller, Post } from '@nestjs/common';

import { InvoicesService } from './invoices.service';

@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Post()
  open(@Body() body: { orderId: string; total: number }): void {
    this.invoices.open(body.orderId, body.total);
  }

  @Post('paid')
  paid(@Body() body: { invoiceId: string }): void {
    this.invoices.paid(body.invoiceId);
  }
}
