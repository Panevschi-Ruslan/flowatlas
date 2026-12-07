import { NestFactory } from '@nestjs/core';

import { ReportsModule } from './reports.module';

/** Which root module runs is decided when the process starts, so no reading can name it. */
const roots: Record<string, typeof ReportsModule> = { full: ReportsModule };

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(roots[process.env.REPORTS_MODE ?? 'full']);
  await app.listen(3002);
}

void bootstrap();
