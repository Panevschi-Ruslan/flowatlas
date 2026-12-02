import type { Msg, NatsConnection } from 'nats';

/** A CommonJS export written as an object (R214): the class named by its key, `Keeper.onKept`. */
module.exports = {
  Keeper: class {
    constructor(private readonly nc: NatsConnection) {}

    start(): void {
      this.nc.subscribe('stock.kept', { callback: (err, msg) => this.onKept(msg) });
    }

    onKept(msg: Msg): void {
      void msg.subject;
    }
  },
};
