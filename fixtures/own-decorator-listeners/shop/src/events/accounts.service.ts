import { Injectable } from '@nestjs/common';

import { RecordAction } from './names';
import { RecordEvents } from './record-events';

@Injectable()
export class AccountsService {
  constructor(private readonly recordEvents: RecordEvents) {}

  bill(rows: unknown[]): void {
    this.recordEvents.emitAccountEvent('billed', rows);
  }

  close(rows: unknown[]): void {
    this.recordEvents.emitAccountEvent('closed', rows);
  }

  createInvoices(rows: unknown[]): void {
    this.recordEvents.emitRecordBatch({ entity: 'invoice', action: RecordAction.Created, rows });
  }

  deleteInvoices(rows: unknown[]): void {
    this.recordEvents.emitAudit('invoice', RecordAction.Deleted, rows);
  }

  // The entity is worked out when the code runs: drawn here, on the part that is read.
  updateAny(entity: string, rows: unknown[]): void {
    this.recordEvents.emitRecordBatch({ entity: entity.toLowerCase(), action: RecordAction.Updated, rows });
  }
}
