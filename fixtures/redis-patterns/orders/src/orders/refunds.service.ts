import { Inject, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';

import type { OrderEvent } from './orders.service';

/** The framework's client, registered with the Redis transport under `ORDERS_BUS` (`app.module.ts`). */
export const ORDERS_BUS = 'ORDERS_BUS';

/**
 * A publish through a Nest client on Redis: on the same transport as the plain
 * client, so the patterns `orders:*` select it too.
 */
@Injectable()
export class RefundsService {
  constructor(@Inject(ORDERS_BUS) private readonly bus: ClientProxy) {}

  refunded(event: OrderEvent): void {
    this.bus.emit('orders:refunded', event);
  }
}
