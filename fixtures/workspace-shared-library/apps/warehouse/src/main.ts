import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';

import { WarehouseModule } from './warehouse.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createMicroservice(WarehouseModule, {
    transport: Transport.TCP,
    options: { host: 'localhost', port: 4001 },
  });
  await app.listen();
}

void bootstrap();
