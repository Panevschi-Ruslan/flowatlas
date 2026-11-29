import type { Msg, NatsConnection, Subscription } from 'nats';

/** The connection the workers share, set once the module's top has connected. */
let shared: NatsConnection;
export const share = (nc: NatsConnection): void => {
  shared = nc;
};

/**
 * Subscriptions made when the class is made (R198): in its constructor, the
 * consumer is the method the callback only hands the message on to, or the
 * constructor itself where the callback does more; in a field's value, read as
 * the constructor's, since the field is set when the class is made.
 */
export class StockWatcher {
  readonly flagged: Subscription = shared.subscribe('stock.flagged', { callback: (err, msg) => this.onFlagged(msg) });

  constructor(nc: NatsConnection) {
    nc.subscribe('stock.counted', { callback: (err, msg) => this.onCounted(msg) });
    nc.subscribe('stock.audited', {
      callback: (err, msg) => {
        if (err !== null) return;
        void msg.subject;
      },
    });
  }

  onCounted(msg: Msg): void {
    void msg.data;
  }

  onFlagged(msg: Msg): void {
    void msg.subject;
  }
}

/** A subscription made where a getter is read: the consumer is what it hands over. */
export class ShelfFeed {
  constructor(private readonly nc: NatsConnection) {}

  get moves(): Subscription {
    return this.nc.subscribe('stock.moved', { callback: (err, msg) => this.onMoved(msg) });
  }

  private onMoved(msg: Msg): void {
    void msg.data;
  }
}
