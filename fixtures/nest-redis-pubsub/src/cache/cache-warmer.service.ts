import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';

/**
 * Subscriptions naming several channels, one argument each (R200): every
 * name and every pattern is read, each its own edge from the one consumer,
 * and the second argument is a name, not the handler - the handler is the
 * listener registered on the same connection.
 */
@Injectable()
export class CacheWarmerService implements OnModuleInit {
  private readonly names = new Redis({ host: 'localhost', port: 6379 });
  private readonly families = new Redis({ host: 'localhost', port: 6379 });
  private readonly purges = new Redis({ host: 'localhost', port: 6379 });

  async onModuleInit(): Promise<void> {
    // Expected: `CacheWarmerService.handlePurge` on `cache.purge` (R207). The
    // function this client's `subscribe` is handed is told how the subscription
    // went, `(err, count)`, not each message: the messages arrive at the listener.
    void this.purges.subscribe('cache.purge', (err, count) => {
      if (err !== null) console.error(err.message);
      void count;
    });
    this.purges.on('message', (channel, message) => this.handlePurge(message));

    // Expected: `CacheWarmerService.handleWarm` on `cache.warm` and `cache.invalidate`.
    await this.names.subscribe('cache.warm', 'cache.invalidate');
    this.names.on('message', (channel, message) => this.handleWarm(message));

    // Expected: `CacheWarmerService.handleFamily` on the patterns `cache.*` and `stats.*`.
    await this.families.psubscribe('cache.*', 'stats.*');
    this.families.on('pmessage', (pattern, channel, message) => this.handleFamily(message));
  }

  handleWarm(message: string): void {
    void message.length;
  }

  handleFamily(message: string): void {
    void message.length;
  }

  handlePurge(message: string): void {
    void message.length;
  }
}
