import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';

import { ORDER_EVENTS } from './orders/order-events';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { PaymentsPublisher } from './payments/payments.publisher';

/**
 * Two clients, two transports. `ORDER_EVENTS` is a NATS client, so what it
 * emits is drawn under the NATS description; `AUDIT` is a TCP client, which no
 * description claims, so it is read as every client was before transports
 * were told apart.
 */
@Module({
  imports: [
    ClientsModule.register([
      { name: ORDER_EVENTS, transport: Transport.NATS, options: { servers: ['nats://localhost:4222'] } },
      { name: 'AUDIT', transport: Transport.TCP, options: { host: 'localhost', port: 4010 } },
    ]),
  ],
  controllers: [OrdersController],
  providers: [OrdersService, PaymentsPublisher],
})
export class AppModule {}
