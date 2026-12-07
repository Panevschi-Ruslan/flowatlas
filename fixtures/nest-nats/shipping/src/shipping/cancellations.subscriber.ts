import { Injectable, type OnModuleInit } from '@nestjs/common';
import { connect, type Msg, type NatsConnection } from 'nats';

/** The native client: a queue-group subscription with a callback, and one read in a loop. */
@Injectable()
export class CancellationsSubscriber implements OnModuleInit {
  private nc!: NatsConnection;

  async onModuleInit(): Promise<void> {
    this.nc = await connect({ servers: 'nats://localhost:4222' });
    this.nc.subscribe('orders.*.cancelled', {
      queue: 'cancellations',
      callback: (err, msg) => this.onCancelled(msg),
    });
  }

  onCancelled(msg: Msg): void {
    void msg.subject;
  }

  async drainEurope(): Promise<void> {
    for await (const msg of this.nc.subscribe('orders.eu.>')) {
      void msg.subject;
    }
  }
}
