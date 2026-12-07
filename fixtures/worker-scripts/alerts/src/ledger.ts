import { StringCodec, type NatsConnection } from 'nats';

const codec = StringCodec();

/**
 * What a class sends when it is made, and where a property of it is read
 * (R198): producers of the constructor, `Ledger.constructor`, and of the
 * getter, `Ledger.total`.
 */
export class Ledger {
  constructor(private readonly nc: NatsConnection) {
    nc.publish('ledger.opened', codec.encode('alerts'));
  }

  get total(): number {
    this.nc.publish('ledger.totalled', codec.encode('alerts'));
    return 0;
  }
}
