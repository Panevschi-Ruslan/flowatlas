import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';

import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesService } from './invoices/invoices.service';

/**
 * Two clients of the calculator. `MATH` says `Transport.TCP`; `EVENTS` says
 * no transport, so it is on the framework's default, TCP too. What either
 * sends is drawn under the TCP description, never under a broker's.
 */
@Module({
  imports: [
    ClientsModule.register([
      { name: 'MATH', transport: Transport.TCP, options: { host: 'localhost', port: 4010 } },
      { name: 'EVENTS', options: { host: 'localhost', port: 4010 } },
    ]),
  ],
  controllers: [InvoicesController],
  providers: [InvoicesService],
})
export class AppModule {}
