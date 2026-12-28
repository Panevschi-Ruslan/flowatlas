import { Injectable } from '@nestjs/common';
import { connect, type Channel, type ConsumeMessage } from 'amqplib';

export interface Parcel {
  orderId: number;
}

const encode = (value: unknown): Uint8Array => Uint8Array.from(JSON.stringify(value), (char) => char.charCodeAt(0));

/** Each way over a topic exchange: `parcels` is declared here, `shelves` by `stock`. */
@Injectable()
export class WarehouseService {
  private channel: Channel;

  async start(): Promise<void> {
    const connection = await connect('amqp://localhost:5672');
    this.channel = await connection.createChannel();
    await this.channel.assertExchange('parcels', 'topic');
    await this.channel.assertQueue('orders.shelves');
    await this.channel.bindQueue('orders.shelves', 'shelves', 'shelf.*');
    await this.channel.consume('orders.shelves', (message) => this.onShelf(message));
  }

  /** Taken by the queue `stock` binds by `parcel.*`. */
  async packed(parcel: Parcel): Promise<void> {
    this.channel.publish('parcels', 'parcel.packed', encode(parcel));
  }

  onShelf(message: ConsumeMessage | null): void {
    if (message === null) return;
    void message.fields.routingKey;
  }
}
