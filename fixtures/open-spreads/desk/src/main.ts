import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { DeskController } from './desk.controller';

@Module({ controllers: [DeskController] })
export class AppModule {}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
}

void bootstrap();
