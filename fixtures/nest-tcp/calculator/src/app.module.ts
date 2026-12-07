import { Module } from '@nestjs/common';

import { MathController } from './math/math.controller';

@Module({
  controllers: [MathController],
})
export class AppModule {}
