import { Body, Controller, Post } from '@nestjs/common';

import type { OrderReading } from './readings';
import { ReadingsService } from './readings.service';
import { TelemetryPublisher } from './telemetry.publisher';

@Controller('readings')
export class ReadingsController {
  constructor(
    private readonly readings: ReadingsService,
    private readonly telemetry: TelemetryPublisher,
  ) {}

  @Post('eu')
  europe(@Body() reading: OrderReading): void {
    this.readings.createdInEurope(reading);
    this.telemetry.shipped(reading);
  }

  @Post('us')
  america(@Body() reading: OrderReading): void {
    this.readings.createdInAmerica(reading);
    this.telemetry.load(1);
  }
}
