import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';

interface InvoiceEvent {
  orderId: string;
}

/**
 * Handlers of a service whose transport subscribes by name. `invoice.*` is a
 * channel called exactly that, which nothing publishes; it selects nothing.
 */
@Controller()
export class AuditController {
  @EventPattern('invoice.created')
  onInvoice(@Payload() event: InvoiceEvent): void {
    void event.orderId;
  }

  @EventPattern('invoice.*')
  onAnyInvoice(@Payload() event: InvoiceEvent): void {
    void event.orderId;
  }
}
