import { Injectable } from '@nestjs/common';
import { createClient } from 'redis';
import type { RedisClientType } from 'redis';

/**
 * Subscriptions by pattern on the same client, in both spellings it declares
 * the verb under: `pSubscribe` and the wire's own `PSUBSCRIBE`. Each argument
 * is a glob over characters, so each is joined to every channel it selects.
 */
@Injectable()
export class WatchService {
  private readonly client: RedisClientType = createClient();

  async listen(): Promise<void> {
    // Any run of characters, the `:` included.
    await this.client.pSubscribe('orders:*', (message) => this.onOrder(message));
    // One character.
    await this.client.pSubscribe('orders:?:paid', (message) => this.onPaid(message));
    // One of a class.
    await this.client.PSUBSCRIBE('parcel:[cs]hipped', (message) => this.onParcel(message));
    // An escaped star is a star and nothing else: no channel is called that.
    await this.client.pSubscribe('alerts:\\*', (message) => this.onAlert(message));
    // The plain verb takes a name.
    await this.client.subscribe('parcel:skipped', (message) => this.onSkipped(message));
  }

  /** A pattern with a part worked out when the code runs: kept as a name, said in a row. */
  async listenTo(warehouse: string): Promise<void> {
    await this.client.pSubscribe(`stock:${warehouse}:*`, (message) => this.onStock(message));
  }

  onStock(message: string): void {
    void message.length;
  }

  onOrder(message: string): void {
    void message.length;
  }

  onPaid(message: string): void {
    void message.length;
  }

  onParcel(message: string): void {
    void message.length;
  }

  onAlert(message: string): void {
    void message.length;
  }

  onSkipped(message: string): void {
    void message.length;
  }
}
