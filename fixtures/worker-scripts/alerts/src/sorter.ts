import { connect, type Msg } from 'nats';

const nc = await connect({ servers: 'localhost:4222' });

/** A class written as an expression and exported as the file's default: named `default` (R211), `default.onSorted`. */
export default (class {
  start(): void {
    nc.subscribe('stock.sorted', { callback: (err, msg) => this.onSorted(msg) });
  }

  onSorted(msg: Msg): void {
    void msg.subject;
  }
});
