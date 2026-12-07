import { Injectable } from '@nestjs/common';
import type { Channel } from 'amqplib';

/** `payments` declared on the channel itself, as a direct exchange. */
@Injectable()
export class ExchangeSetup {
  async declare(channel: Channel): Promise<void> {
    await channel.assertExchange('payments', 'direct', { durable: true });
  }
}
