import { Injectable } from '@nestjs/common';

import { OnAccountEvent, OnBatchEvent, OnEventWith, OnQuietEvent, OnRecordEvent, OnStockCounted, Traced } from './decorators';
import { ACCOUNT_BILLED, ACCOUNT_CLOSED, RecordAction } from './names';

declare const settings: { closedEvent: string };

@Injectable()
export class BatchListeners {
  @OnBatchEvent(ACCOUNT_BILLED)
  billed(batch: { accountId: string; total: number }[]): void {
    void batch;
  }

  @OnBatchEvent(ACCOUNT_CLOSED)
  @Traced('closed')
  closed(batch: { accountId: string }[]): void {
    void batch;
  }

  @OnRecordEvent('invoice', RecordAction.Created)
  invoiceCreated(batch: unknown[]): void {
    void batch;
  }

  // Two of them: both events.
  @OnRecordEvent('invoice', RecordAction.Updated)
  @OnRecordEvent('invoice', RecordAction.Deleted)
  invoiceChanged(batch: unknown[]): void {
    void batch;
  }

  @OnQuietEvent('account.opened')
  opened(batch: unknown[]): void {
    void batch;
  }

  @OnEventWith({ async: true }, 'account.paused')
  paused(batch: unknown[]): void {
    void batch;
  }

  @OnAccountEvent('reopened')
  reopened(batch: unknown[]): void {
    void batch;
  }

  @OnStockCounted
  counted(batch: unknown[]): void {
    void batch;
  }

  // What the decorator is handed is worked out when the code runs: a row, no channel.
  @OnQuietEvent(settings.closedEvent)
  fromSettings(batch: unknown[]): void {
    void batch;
  }

  // Marked with nothing that listens.
  @Traced('idle')
  idle(): void {}
}
