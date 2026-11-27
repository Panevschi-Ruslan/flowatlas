import { Injectable } from '@nestjs/common';
import type { Consumer, EachMessagePayload } from 'kafkajs';

import { kafka } from './kafka';

/**
 * A regular expression built from a parameter: which topics it selects is
 * not known, so nothing is drawn for it and one `pattern-unreadable` row says
 * so.
 */
@Injectable()
export class TenantListener {
  private readonly consumer: Consumer = kafka.consumer({ groupId: 'billing-tenants' });

  async listen(tenant: string): Promise<void> {
    await this.consumer.subscribe({ topic: new RegExp(`^${tenant}\\.`) });
    await this.consumer.run({ eachMessage: (payload) => this.onTenant(payload) });
  }

  async onTenant(payload: EachMessagePayload): Promise<void> {
    void payload.topic;
  }
}
