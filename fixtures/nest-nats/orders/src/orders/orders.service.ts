import { Inject, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';

import { ORDER_EVENTS, type OrderCancelled, type OrderCreated, type OrderShipped, type QuoteRequest } from './order-events';

@Injectable()
export class OrdersService {
  constructor(
    @Inject(ORDER_EVENTS) private readonly events: ClientProxy,
    @Inject('AUDIT') private readonly audit: ClientProxy,
  ) {}

  // NATS, by the token's registration. `orders.*` and `orders.>` both hear it.
  create(order: OrderCreated): void {
    this.events.emit('orders.created', order);
    // TCP: the framework's own transport, drawn under nestjs-tcp.
    this.audit.emit('audit.recorded', { orderId: order.orderId });
  }

  // Three tokens: `orders.>` hears it, `orders.*` does not.
  ship(event: OrderShipped): void {
    this.events.emit('orders.eu.shipped', event);
  }

  // A part not read: `orders.*.cancelled` may hear it, as may `orders.eu.>`.
  cancel(reason: string, event: OrderCancelled): void {
    this.events.emit(`orders.eu.${reason}`, event);
  }

  quote(request: QuoteRequest) {
    return this.events.send('orders.quote', request);
  }
}
