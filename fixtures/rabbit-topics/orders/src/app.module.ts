import { Module } from '@nestjs/common';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { ClientsModule, Transport } from '@nestjs/microservices';

import { NOTICES } from './orders/notices';
import { OrdersService } from './orders/orders.service';

/**
 * The publishing side. `orders` is declared here as a topic exchange; the
 * other exchanges it publishes to are declared by the service that binds to
 * them. `NOTICES` is a client of the framework's RMQ transport with
 * `wildcards` on, so what it emits goes to the `notices` exchange by its
 * pattern as the routing key.
 */
@Module({
  imports: [
    RabbitMQModule.forRoot({
      uri: 'amqp://localhost:5672',
      exchanges: [{ name: 'orders', type: 'topic' }],
    }),
    ClientsModule.register([
      {
        name: NOTICES,
        transport: Transport.RMQ,
        options: { urls: ['amqp://localhost:5672'], queue: 'notices', wildcards: true },
      },
    ]),
  ],
  providers: [OrdersService],
})
export class AppModule {}
