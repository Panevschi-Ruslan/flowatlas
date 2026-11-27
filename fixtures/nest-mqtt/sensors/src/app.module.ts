import { Module } from '@nestjs/common';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';

import { READINGS } from './readings/readings';
import { ReadingsController } from './readings/readings.controller';
import { ReadingsService } from './readings/readings.service';
import { TelemetryPublisher } from './readings/telemetry.publisher';

/** The framework's MQTT client, made by the factory a provider runs, under the token `READINGS`. */
@Module({
  controllers: [ReadingsController],
  providers: [
    {
      provide: READINGS,
      useFactory: () => ClientProxyFactory.create({ transport: Transport.MQTT, options: { url: 'mqtt://localhost:1883' } }),
    },
    ReadingsService,
    TelemetryPublisher,
  ],
})
export class AppModule {}
