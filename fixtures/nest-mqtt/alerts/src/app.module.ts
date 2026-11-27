import { Module } from '@nestjs/common';

import { AlertsController } from './alerts/alerts.controller';
import { LoadWatcher } from './alerts/load.watcher';

@Module({
  controllers: [AlertsController],
  providers: [LoadWatcher],
})
export class AppModule {}
