import { NestFactory } from '@nestjs/core';
import { type MicroserviceOptions, Transport } from '@nestjs/microservices';

import { AppModule } from './app.module';

/**
 * An RMQ microservice beside the HTTP app, `wildcards` on: its handlers'
 * patterns are bound as routing keys of a topic exchange, `*` one word and
 * `#` the rest of the key.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.RMQ,
    options: { urls: ['amqp://localhost:5672'], queue: 'notices', wildcards: true },
  });
  await app.startAllMicroservices();
  await app.listen(3001);
}

void bootstrap();
