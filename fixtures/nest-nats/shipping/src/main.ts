import { NestFactory } from '@nestjs/core';
import { type MicroserviceOptions, Transport } from '@nestjs/microservices';

import { AppModule } from './app.module';

/**
 * A NATS microservice, every subscription of it in the queue group
 * `shipping-workers`: the instances of this service share the messages.
 */
const natsOptions: MicroserviceOptions = {
  transport: Transport.NATS,
  options: { servers: ['nats://localhost:4222'], queue: 'shipping-workers' },
};

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(AppModule, natsOptions);
  await app.listen();
}

void bootstrap();
