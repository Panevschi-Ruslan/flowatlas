import { Injectable } from '@nestjs/common';
import { connect, type MqttClient } from 'mqtt';

import type { OrderReading } from './readings';

/** The native client, on the same broker as the framework's MQTT client. */
@Injectable()
export class TelemetryPublisher {
  private readonly client: MqttClient = connect('mqtt://localhost:1883');

  shipped(reading: OrderReading): void {
    this.client.publish('orders/eu/shipped', JSON.stringify(reading), { qos: 1 });
  }

  // A topic whose first level starts with `$`: no wildcard at the first
  // level hears it, `#` included; only a subscription naming it does.
  load(value: number): void {
    this.client.publish('$SYS/orders/load', String(value));
  }
}
