import { Module } from '@nestjs/common';
import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';

import { ExchangeSetup } from './messaging/exchange-setup';
import { rabbitConfig } from './messaging/exchanges';
import { NoticesController } from './shipping/notices.controller';
import { OrdersConsumer } from './shipping/orders.consumer';

@Module({
  imports: [RabbitMQModule.forRoot(rabbitConfig)],
  controllers: [NoticesController],
  providers: [ExchangeSetup, OrdersConsumer],
})
export class AppModule {}
