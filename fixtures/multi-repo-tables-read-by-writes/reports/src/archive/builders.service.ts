import { Injectable } from '@nestjs/common';
import { drizzle, pgTable, text, type PgTable } from 'drizzle-orm';
import { knex } from 'knex';
import { Kysely } from 'kysely';

const orders = pgTable('orders', { id: text('id') });
const archive = pgTable('archive', { orderId: text('order_id') });

interface Tables {
  orders: { id: string };
  archive: { order_id: string };
}

/** The same with the builders: the query inside is a call of its own. */
@Injectable()
export class BuildersService {
  private readonly knex = knex();
  private readonly drizzle = drizzle();

  constructor(private readonly kysely: Kysely<Tables>) {}

  fillWithKnex(): Promise<unknown> {
    return this.knex('archive').insert(this.knex('orders').select('id'));
  }

  fillWithKysely(): Promise<unknown> {
    return this.kysely
      .insertInto('archive')
      .columns(['order_id'])
      .expression((eb) => eb.selectFrom('orders').select('id'))
      .execute();
  }

  fillWithDrizzle(): Promise<unknown> {
    return this.drizzle.insert(archive).select(this.drizzle.select().from(orders));
  }

  refreshWithDrizzle(): Promise<unknown> {
    return this.drizzle.update(archive).set({ total: 1 }).from(orders);
  }

  // The table it writes is the caller's, and `orders` is not it.
  refreshAny(table: PgTable): Promise<unknown> {
    return this.drizzle.update(table).set({ total: 1 }).from(orders);
  }
}
