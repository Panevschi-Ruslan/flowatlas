import { Injectable } from '@nestjs/common';
import { RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';

import { ORDERS_EXCHANGE } from '../messaging/exchanges';

interface OrderEvent {
  orderId: string;
}

/**
 * One binding of each kind. The exchange's type decides how the key is read:
 * a pattern on the topic exchange `orders`, ignored on the fanout `audit`,
 * exact on the direct `payments`, beside the point on the headers `legacy`,
 * and a pattern only as a guess on `stock`, whose type is declared nowhere.
 */
@Injectable()
export class OrdersConsumer {
  @RabbitSubscribe({ exchange: ORDERS_EXCHANGE, routingKey: 'order.*', queue: 'shipping-order-word' })
  onOrderWord(event: OrderEvent): void {
    void event.orderId;
  }

  @RabbitSubscribe({ exchange: ORDERS_EXCHANGE, routingKey: 'order.#', queue: 'shipping-order-all' })
  onEveryOrder(event: OrderEvent): void {
    void event.orderId;
  }

  @RabbitSubscribe({ exchange: ORDERS_EXCHANGE, routingKey: '#', queue: 'shipping-everything' })
  onEverything(event: OrderEvent): void {
    void event.orderId;
  }

  @RabbitSubscribe({ exchange: ORDERS_EXCHANGE, routingKey: '*.created', queue: 'shipping-created' })
  onCreated(event: OrderEvent): void {
    void event.orderId;
  }

  // One consumer, two keys: one a name, one a pattern.
  @RabbitSubscribe({ exchange: ORDERS_EXCHANGE, routingKey: ['order.created', 'order.*.shipped'], queue: 'shipping-two-keys' })
  onTwoKeys(event: OrderEvent): void {
    void event.orderId;
  }

  // Fanout: the key is ignored, every publish to `audit` arrives.
  @RabbitSubscribe({ exchange: 'audit', routingKey: 'ignored', queue: 'shipping-audit' })
  onAudit(event: OrderEvent): void {
    void event.orderId;
  }

  // Direct: `payment.*` is a key like any other, so `payment.settled` does not arrive.
  @RabbitSubscribe({ exchange: 'payments', routingKey: 'payment.*', queue: 'shipping-payment-word' })
  onPaymentWord(event: OrderEvent): void {
    void event.orderId;
  }

  @RabbitSubscribe({ exchange: 'payments', routingKey: 'payment.settled', queue: 'shipping-settled' })
  onSettled(event: OrderEvent): void {
    void event.orderId;
  }

  // Headers: joined by the key as written, with a row saying the headers decide.
  @RabbitSubscribe({ exchange: 'legacy', routingKey: 'invoice.created', queue: 'shipping-invoices' })
  onInvoice(event: OrderEvent): void {
    void event.orderId;
  }

  // Type not read: a pattern only as a guess, said on the join.
  @RabbitSubscribe({ exchange: 'stock', routingKey: 'stock.*', queue: 'shipping-stock' })
  onStock(event: OrderEvent): void {
    void event.orderId;
  }
}
