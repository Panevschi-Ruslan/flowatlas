import { RabbitMQModule } from '@golevelup/nestjs-rabbitmq';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { MongooseModule } from '@nestjs/mongoose';

import { KeysService } from './keys.service';
import { ProxyController } from './proxy.controller';
import { RequestsService } from './requests.service';
import { StoresService } from './stores.service';

@Module({
  imports: [
    HttpModule.register({ baseURL: 'http://user-module:secret-module@orders.example.test' }),
    RabbitMQModule.forRoot({
      uri: 'amqp://user-rabbit:secret-rabbit@broker.example.test:5672',
      exchanges: [{ name: 'orders-x', type: 'topic' }],
    }),
    ClientsModule.register([
      {
        name: 'RMQ_CLIENT',
        transport: Transport.RMQ,
        options: { urls: ['amqp://user-client-rmq:secret-client-rmq@broker.example.test:5672'], queue: 'orders-q' },
      },
    ]),
    MongooseModule.forRoot('mongodb://user-mongo:secret-mongo@db1.example.test:27017,db2.example.test:27017/shop?replicaSet=rs0'),
  ],
  controllers: [ProxyController],
  providers: [KeysService, RequestsService, StoresService],
})
export class AppModule {}
