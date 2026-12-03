import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';

import { AccountsService } from './events/accounts.service';
import { AuditListeners } from './events/audit.listeners';
import { BatchListeners } from './events/batch.listeners';
import { RecordEvents } from './events/record-events';

@Module({
  imports: [EventEmitterModule.forRoot({ wildcard: true })],
  providers: [AccountsService, AuditListeners, BatchListeners, RecordEvents],
})
export class AppModule {}
