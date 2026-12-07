import { Inject, Injectable } from '@nestjs/common';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { ClientProxy } from '@nestjs/microservices';

import { NOTICES, type Notice, type OrderEvent } from './notices';

/**
 * Every publish of the fixture. Each one names its exchange, and the exchange
 * is what a binding's key is scoped to: `order.created` on `orders` is heard
 * by the topic bindings of `orders` and by nothing bound on `audit`.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly amqp: AmqpConnection,
    @Inject(NOTICES) private readonly notices: ClientProxy,
  ) {}

  // Topic exchange `orders`: heard by `order.*`, `order.#`, `#`, `*.created`
  // and the list holding `order.created`.
  created(event: OrderEvent): Promise<boolean> {
    return this.amqp.publish('orders', 'order.created', event);
  }

  // Three words: heard by `order.#`, `#` and `order.*.shipped`, not by `order.*`.
  shipped(event: OrderEvent): Promise<boolean> {
    return this.amqp.publish('orders', 'order.eu.shipped', event);
  }

  // A key built when the code runs, `order.<unread>`: `order.#` and `#` hear
  // every value of it; `order.*` and `*.created` only some, so a maybe.
  changed(kind: string, event: OrderEvent): Promise<boolean> {
    return this.amqp.publish('orders', `order.${kind}`, event);
  }

  // Fanout exchange `audit`: every binding of it hears both, whatever the key.
  login(event: OrderEvent): Promise<boolean> {
    return this.amqp.publish('audit', 'audit.login', event);
  }

  broadcast(event: OrderEvent): Promise<boolean> {
    return this.amqp.publish('audit', '', event);
  }

  // Direct exchange `payments`: heard only by a binding of this exact key.
  settle(event: OrderEvent): Promise<boolean> {
    return this.amqp.publish('payments', 'payment.settled', event);
  }

  // Headers exchange `legacy`: the headers decide, not the key.
  invoice(event: OrderEvent): Promise<boolean> {
    return this.amqp.publish('legacy', 'invoice.created', event, { headers: { region: 'eu' } });
  }

  // `stock` is declared nowhere this reads.
  lowStock(event: OrderEvent): Promise<boolean> {
    return this.amqp.publish('stock', 'stock.low', event);
  }

  // A key chosen from a table of names in a helper (P416): one of
  // `order.created`, `order.cancelled` or, for any other kind, `order.unknown`,
  // decided when the code runs - each joined `heuristic`, saying so.
  status(kind: string, event: OrderEvent): Promise<boolean> {
    const key = this.keyFor(kind);
    return this.amqp.publish('orders', key, event);
  }

  private keyFor(kind: string): string {
    const keys: Record<string, string> = { created: 'order.created', cancelled: 'order.cancelled' };
    return keys[kind] || 'order.unknown';
  }

  // The framework's RMQ transport, `wildcards` on.
  notice(notice: Notice): void {
    this.notices.emit('notice.created', notice);
    this.notices.emit('notice.eu.sent', notice);
  }
}
