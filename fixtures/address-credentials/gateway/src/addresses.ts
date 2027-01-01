/** Addresses the services of this fixture write with a user name and a password in them. All invented. */
export const ORDERS = 'http://user-constant:secret-constant@orders.example.test';

export const PASSWORD = 'secret-hole';

export const ORDERS_BASE = process.env.ORDERS_URL ?? 'http://user-default:secret-default@orders.example.test';

/**
 * Where the orders are kept.
 *
 * @why the old one was at http://user-note:secret-note@orders-old.example.test/items
 */
export function orderAddress(path: string): string {
  return `http://user-helper:secret-helper@orders.example.test/${path}`;
}

/** A type whose only value is an address. */
export interface Target {
  base: 'http://user-type:secret-type@orders.example.test';
  name: string;
}

/** Settings whose name says they are a secret, so that what stands in for them is one, and one that is none. */
export function settings(config: { get(key: string, otherwise: string): string }): string[] {
  return [config.get('STORE_PASSWORD', 'standin-password'), config.get('STORE_PASS', 'standin-pass'), config.get('STORE_TOKEN', 'standin-token'), config.get('PASS_THROUGH', 'open')];
}

/**
 * A store and a broker by a host of one word, with a slash in the password.
 *
 * @why the cache was redis://user-cache:secret-ca/che@cache before
 */
export function servers(config: { get(key: string, otherwise: string): string }): string[] {
  return [config.get('BROKER_ADDRESS', 'amqp://user-broker:secret-bro/ker@broker'), config.get('STORE_ADDRESS', 'postgres://user-store:secret-sto/re@db')];
}
