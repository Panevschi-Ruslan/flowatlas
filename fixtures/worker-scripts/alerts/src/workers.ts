import { connect, StringCodec, type Msg, type NatsConnection } from 'nats';

const nc: NatsConnection = await connect({ servers: 'localhost:4222' });
const codec = StringCodec();

/**
 * A class written as an expression (R207): read as a declaration is, named
 * by the `const` it is bound to - `Restocker.start`, `Restocker.onDepleted`.
 */
export const Restocker = class {
  constructor(private readonly connection: NatsConnection) {}

  start(): void {
    this.connection.subscribe('stock.depleted', { callback: (err, msg) => this.onDepleted(msg) });
    this.connection.publish('stock.reordered', codec.encode('alerts'));
  }

  onDepleted(msg: Msg): void {
    void msg.data;
  }
};

/** A class declared inside a function, named by its own name: `Sweeper.run`, `Sweeper.onStale`. */
export function startSweeper(): void {
  class Sweeper {
    run(): void {
      nc.subscribe('stock.stale', { callback: (err, msg) => this.onStale(msg) });
    }

    onStale(msg: Msg): void {
      void msg.subject;
    }
  }
  new Sweeper().run();
}

/**
 * Static members, run when the class is declared (R207): a static field's
 * value is the field, `Tally.subscription`; a static block is `Tally.static`.
 */
export class Tally {
  static readonly subscription = nc.subscribe('stock.tallied', { callback: (err, msg) => Tally.onTallied(msg) });

  static {
    nc.subscribe('stock.corrected', { callback: (err, msg) => this.onCorrected(msg) });
    nc.publish('stock.tally.opened', codec.encode('alerts'));
  }

  static onTallied(msg: Msg): void {
    void msg.data;
  }

  static onCorrected(msg: Msg): void {
    void msg.subject;
  }
}

/** A class handed straight to a call, named by the call and its place (R211): `register(arg 0)@62.onHanded`. */
export const register = (make: new () => { start(): void }): void => {
  new make().start();
};
register(
  class {
    start(): void {
      nc.subscribe('stock.handed', { callback: (err, msg) => this.onHanded(msg) });
    }

    onHanded(msg: Msg): void {
      void msg.data;
    }
  },
);

/** A class held by a property of a const object, named by its path (R211): `crew.Picker.onPicked`. */
export const crew = {
  Picker: class {
    start(): void {
      nc.subscribe('stock.picked', { callback: (err, msg) => this.onPicked(msg) });
    }

    onPicked(msg: Msg): void {
      void msg.subject;
    }
  },
};

/** A class in an exported const array, named by its index (R217): `pool[0].onPooled`. */
export const pool = [
  class {
    start(): void {
      nc.subscribe('stock.pooled', { callback: (err, msg) => this.onPooled(msg) });
    }

    onPooled(msg: Msg): void {
      void msg.data;
    }
  },
];
