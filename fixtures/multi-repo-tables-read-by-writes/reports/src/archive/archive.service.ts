import { Injectable } from '@nestjs/common';
import { Pool } from 'pg';

/** Every statement that writes here writes the archive, and reads `orders` at most. */
@Injectable()
export class ArchiveService {
  private readonly pool = new Pool();

  waiting(): Promise<unknown> {
    return this.pool.query('SELECT id FROM orders WHERE archived = false');
  }

  add(id: string): Promise<unknown> {
    return this.pool.query('INSERT INTO archive (order_id) VALUES ($1)', [id]);
  }

  fill(): Promise<unknown> {
    return this.pool.query('INSERT INTO archive (order_id) SELECT id FROM orders');
  }

  // One statement is sent for each turn, and one finding is told for the loop.
  async fillEach(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.pool.query('INSERT INTO archive (order_id) SELECT id FROM orders WHERE id = $1', [id]);
    }
  }

  refresh(): Promise<unknown> {
    return this.pool.query('UPDATE archive a SET total = o.total FROM orders o WHERE o.id = a.order_id');
  }

  refreshJoined(): Promise<unknown> {
    return this.pool.query('UPDATE archive a JOIN orders o ON o.id = a.order_id SET a.total = o.total');
  }

  clear(): Promise<unknown> {
    return this.pool.query('DELETE FROM archive USING orders WHERE orders.id = archive.order_id');
  }

  clearJoined(): Promise<unknown> {
    return this.pool.query('DELETE a FROM archive a JOIN orders o ON o.id = a.order_id');
  }

  clearListed(): Promise<unknown> {
    return this.pool.query('DELETE FROM archive WHERE order_id IN (SELECT id FROM orders)');
  }

  merge(): Promise<unknown> {
    return this.pool.query(
      'MERGE INTO archive a USING orders o ON o.id = a.order_id WHEN MATCHED THEN UPDATE SET total = o.total WHEN NOT MATCHED THEN INSERT (order_id) VALUES (o.id)',
    );
  }

  replace(): Promise<unknown> {
    return this.pool.query('REPLACE INTO archive (order_id) SELECT id FROM orders');
  }

  copy(): Promise<unknown> {
    return this.pool.query('CREATE TABLE archive_copy AS SELECT id FROM orders');
  }

  fillRecent(): Promise<unknown> {
    return this.pool.query(
      'WITH recent AS (SELECT id FROM orders WHERE created_at > now()) INSERT INTO archive (order_id) SELECT id FROM recent',
    );
  }

  move(): Promise<unknown> {
    return this.pool.query(
      'WITH moved AS (DELETE FROM archive RETURNING order_id) INSERT INTO archive_copy (order_id) SELECT order_id FROM moved',
    );
  }

  // The same table, written and read.
  again(): Promise<unknown> {
    return this.pool.query('INSERT INTO archive (order_id) SELECT order_id FROM archive WHERE total IS NULL');
  }

  both(): Promise<unknown> {
    return this.pool.query('DELETE FROM archive; INSERT INTO archive_copy (order_id) SELECT id FROM orders');
  }
}
