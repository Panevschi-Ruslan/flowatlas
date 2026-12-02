import type { Msg, NatsConnection } from 'nats';

/** A CommonJS module's whole export, a class with no name of its own (R214): `default.onArchived`. */
module.exports = class {
  constructor(private readonly nc: NatsConnection) {}

  start(): void {
    this.nc.subscribe('stock.archived', { callback: (err, msg) => this.onArchived(msg) });
  }

  onArchived(msg: Msg): void {
    void msg.subject;
  }
};
