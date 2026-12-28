import { Injectable } from '@nestjs/common';
import { createClient } from 'redis';
import type { RedisClientType } from 'redis';

/** Selected by the `notices:*` that `receipts` subscribes by. */
@Injectable()
export class NoticesService {
  private readonly client: RedisClientType = createClient();

  async tell(text: string): Promise<void> {
    await this.client.publish('notices:eu', text);
  }
}
