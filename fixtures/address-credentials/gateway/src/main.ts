import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';

import { AppModule } from './app.module';

const start = async (): Promise<void> => {
  const app = await NestFactory.create(AppModule);
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: { urls: ['amqp://user-rmq:secret-rmq@broker.example.test:5672'], queue: 'orders-q' },
  });
  await app.startAllMicroservices();
  await app.listen(3001);
};

void start();
