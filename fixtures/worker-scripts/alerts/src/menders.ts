import type { Msg, NatsConnection } from 'nats';

/** An ES module's default export written as an object (R214): the class named by its path, `default.Mender.onMended`. */
export default {
  Mender: class {
    constructor(private readonly nc: NatsConnection) {}

    start(): void {
      this.nc.subscribe('stock.mended', { callback: (err, msg) => this.onMended(msg) });
    }

    onMended(msg: Msg): void {
      void msg.subject;
    }
  },
};
