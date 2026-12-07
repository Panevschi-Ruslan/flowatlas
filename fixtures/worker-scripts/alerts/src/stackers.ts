import type { Msg, NatsConnection } from 'nats';

/** A CommonJS module exporting an array (R217): the class named by its index in the whole export, `default[0].onStacked`. */
module.exports = [
  class {
    constructor(private readonly nc: NatsConnection) {}

    start(): void {
      this.nc.subscribe('stock.stacked', { callback: (err, msg) => this.onStacked(msg) });
    }

    onStacked(msg: Msg): void {
      void msg.subject;
    }
  },
];
