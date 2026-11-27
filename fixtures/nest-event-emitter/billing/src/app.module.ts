import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';

import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';

// No `wildcard`: the emitter's default, under which `*` is a character like any other.
@Module({
  imports: [EventEmitterModule.forRoot()],
  controllers: [InvoicesController],
  providers: [InvoicesService],
})
export class AppModule {}
