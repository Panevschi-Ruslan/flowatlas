import { Injectable } from '@nestjs/common';
import { createClient } from 'redis';
import type { RedisClientType } from 'redis';

/** What every order channel carries. */
export interface OrderEvent {
  orderId: string;
}

/**
 * Every publish of the fixture, on a plain client of the transport.
 *
 * The names are chosen against the patterns the other files subscribe by:
 * `orders:*` selects the first four (a `:` is no boundary), `orders:?:paid`
 * only the one with a single character in the middle, `parcel:[cs]hipped`
 * the first two parcels and not the third, and the escaped `alerts:\*` none.
 */
@Injectable()
export class OrdersService {
  private readonly client: RedisClientType = createClient();

  async created(event: OrderEvent): Promise<void> {
    await this.client.publish('orders:created', JSON.stringify(event));
  }

  async createdInRegion(event: OrderEvent): Promise<void> {
    await this.client.publish('orders:eu:created', JSON.stringify(event));
  }

  async paidOnline(event: OrderEvent): Promise<void> {
    await this.client.publish('orders:a:paid', JSON.stringify(event));
  }

  async paidInRegion(event: OrderEvent): Promise<void> {
    await this.client.publish('orders:eu:paid', JSON.stringify(event));
  }

  async shipped(event: OrderEvent): Promise<void> {
    await this.client.publish('parcel:shipped', JSON.stringify(event));
  }

  async chipped(event: OrderEvent): Promise<void> {
    await this.client.publish('parcel:chipped', JSON.stringify(event));
  }

  async skipped(event: OrderEvent): Promise<void> {
    await this.client.publish('parcel:skipped', JSON.stringify(event));
  }

  async alert(event: OrderEvent): Promise<void> {
    await this.client.publish('alerts:urgent', JSON.stringify(event));
  }

  async invoiced(event: OrderEvent): Promise<void> {
    await this.client.publish('invoice.created', JSON.stringify(event));
  }
}
