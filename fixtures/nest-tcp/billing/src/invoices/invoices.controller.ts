import { Body, Controller, Post } from '@nestjs/common';

import { InvoicesService } from './invoices.service';

@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Post()
  async create(@Body() body: { invoiceId: string; lines: number[] }): Promise<{ total: number }> {
    const total = await this.invoices.total(body.lines);
    this.invoices.created({ invoiceId: body.invoiceId, total });
    return { total };
  }
}
