import { NestFactory } from '@nestjs/core';
import { type MicroserviceOptions, Transport } from '@nestjs/microservices';

import { AppModule } from './app.module';

/** An HTTP application with an MQTT microservice connected to it. */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.MQTT,
    options: { url: 'mqtt://localhost:1883' },
  });
  await app.startAllMicroservices();
  await app.listen(3001);
}

void bootstrap();
