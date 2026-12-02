import { connect, type Msg } from 'nats';

const nc = await connect({ servers: 'localhost:4222' });

/** A class declared as the default export of its file, with no name: the index holds it, as `default` (R214). */
export default class {
  start(): void {
    nc.subscribe('stock.recounted.shelf', { callback: (err, msg) => this.onCounted(msg) });
  }

  onCounted(msg: Msg): void {
    void msg.subject;
  }
}
