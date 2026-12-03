import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { auditEventName, recordEventName, RecordAction, stockEventName } from './names';

export type RecordBatch = { entity: string; action: RecordAction; rows: unknown[] };

// The service's one emitter: every name is computed from what its callers hand it.
@Injectable()
export class RecordEvents {
  constructor(private readonly events: EventEmitter2) {}

  emitRecordBatch(batch: RecordBatch): void {
    const { entity, action, rows } = batch;
    const name = recordEventName(entity, action);
    this.events.emit(name, rows);
  }

  emitAudit(entity: string, action: RecordAction, rows: unknown[]): void {
    this.events.emit(auditEventName({ entity, action }), rows);
  }

  emitAccountEvent(event: string, rows: unknown[]): void {
    this.events.emit(`account.${event}`, rows);
  }

  emitCounted(rows: unknown[]): void {
    this.events.emit(stockEventName('north'), rows);
  }

  // A subscription names its event through the same helper.
  watchCounted(): void {
    this.events.on(stockEventName('north'), (rows: unknown[]) => {
      void rows;
    });
  }
}
