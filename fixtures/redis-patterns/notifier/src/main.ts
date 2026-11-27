import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';

import { AppModule } from './app.module';

/**
 * The service's one microservice, on the Redis transport with `wildcards` on:
 * the framework then subscribes every handler's name with the pattern verb.
 * Written as a `const` a step away from the call that uses it.
 */
const REDIS_SERVER: MicroserviceOptions = {
  transport: Transport.REDIS,
  options: { host: 'localhost', port: 6379, wildcards: true },
};

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(AppModule, REDIS_SERVER);
  await app.listen();
}

void bootstrap();
