import { Module } from '@nestjs/common';

import { CachePublisherService } from './cache/cache-publisher.service';
import { CacheSubscriberService } from './cache/cache-subscriber.service';
import { CacheWarmerService } from './cache/cache-warmer.service';
import { CacheController } from './cache/cache.controller';

@Module({
  controllers: [CacheController],
  providers: [CachePublisherService, CacheSubscriberService, CacheWarmerService],
})
export class AppModule {}
