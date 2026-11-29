import { NestFactory } from '@nestjs/core';

import { StorefrontModule } from './storefront.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(StorefrontModule);
  await app.listen(3000);
}

void bootstrap();
