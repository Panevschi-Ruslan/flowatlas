import type { Msg, NatsConnection } from 'nats';

/** CommonJS exports one by one (R214): each class named by its export, `Pruner.onPruned`, `Mover.onMoved`. */
exports.Pruner = class {
  constructor(private readonly nc: NatsConnection) {}

  start(): void {
    this.nc.subscribe('stock.pruned', { callback: (err, msg) => this.onPruned(msg) });
  }

  onPruned(msg: Msg): void {
    void msg.subject;
  }
};

module.exports.Mover = class {
  constructor(private readonly nc: NatsConnection) {}

  start(): void {
    this.nc.subscribe('stock.relocated', { callback: (err, msg) => this.onMoved(msg) });
  }

  onMoved(msg: Msg): void {
    void msg.data;
  }
};
