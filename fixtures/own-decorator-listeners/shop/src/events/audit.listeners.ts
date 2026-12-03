import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

@Injectable()
export class AuditListeners {
  // Every audit event of a deleted record, whatever its entity.
  @OnEvent('audit.*.deleted')
  deleted(batch: unknown[]): void {
    void batch;
  }

  // Every record event of one segment then `created`.
  @OnEvent('*.created')
  created(batch: unknown[]): void {
    void batch;
  }
}
