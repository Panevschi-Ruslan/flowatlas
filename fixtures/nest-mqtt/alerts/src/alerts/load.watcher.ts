import { Injectable, type OnModuleInit } from '@nestjs/common';
import { connect, type MqttClient } from 'mqtt';

/**
 * The native client: one subscription to a record of topics, every message
 * arriving at the one `message` listener, which hands it to `onMessage`.
 */
@Injectable()
export class LoadWatcher implements OnModuleInit {
  private readonly client: MqttClient = connect('mqtt://localhost:1883');

  onModuleInit(): void {
    this.client.subscribe({ '$SYS/orders/load': { qos: 0 }, 'orders/+/shipped': { qos: 1 } });
    this.client.on('message', (topic, payload) => this.onMessage(topic, payload));
  }

  onMessage(topic: string, payload: Uint8Array): void {
    void topic;
    void payload;
  }
}
