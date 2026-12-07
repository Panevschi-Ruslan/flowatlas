import { Injectable } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';

@Injectable()
export class InvoicesService {
  constructor(private readonly events: EventEmitter2) {}

  // An `order.created` of this service's own, in this process: never the shop's.
  open(orderId: string, total: number): void {
    this.events.emit('order.created', { orderId, total, currency: 'EUR' });
  }

  paid(invoiceId: string): void {
    this.events.emit('invoice.paid', { invoiceId });
  }

  @OnEvent('order.created')
  book(event: { orderId: string; total: number; currency: string }): void {
    void event.currency;
  }

  // Patterns are off here, so this listens to an event named `invoice.*` and to nothing else.
  @OnEvent('invoice.*')
  anyInvoice(event: { invoiceId: string }): void {
    void event.invoiceId;
  }
}
