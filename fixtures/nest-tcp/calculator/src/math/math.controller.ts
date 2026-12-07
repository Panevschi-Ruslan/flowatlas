import { Controller } from '@nestjs/common';
import { EventPattern, MessagePattern, Payload } from '@nestjs/microservices';

interface InvoiceCreated {
  invoiceId: string;
  total: number;
}

/** Handlers of the TCP microservice in `main.ts`: patterns compared whole, no wildcard. */
@Controller()
export class MathController {
  @MessagePattern({ cmd: 'sum' })
  sum(@Payload() lines: number[]): number {
    return (lines ?? []).reduce((a, b) => a + b, 0);
  }

  @EventPattern('invoice_created')
  onInvoice(@Payload() invoice: InvoiceCreated): void {
    void invoice.total;
  }
}
