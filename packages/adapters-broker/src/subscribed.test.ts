import { matchSubscription } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { mqtt, nats, redisPubSub } from './adapters/index.js';
import { readSubscribed } from './subscribed.js';

/** A subscription's name read by its transport's spelling (P410), and what the P407 matcher then makes of it. */
describe('a NATS subject', () => {
  const read = (name: string, whole = true) => readSubscribed(nats.subscriptionSpelling, name, whole, nats.name);

  it('is a pattern where a token is * or >, in the NATS scope', () => {
    expect(read('orders.*').pattern).toMatchObject({ kind: 'segments', text: 'orders.*', delimiter: '.', one: '*', many: '>', manyAt: 'end', manyMayBeEmpty: false, scope: { adapter: 'nats' } });
    expect(read('orders.>').pattern).toMatchObject({ text: 'orders.>' });
    expect(read('orders.created').pattern).toBeUndefined();
    // A wildcard is a whole token.
    expect(read('orders*').pattern).toBeUndefined();
  });

  it('selects by the NATS rules: * one token, > one or more and never none', () => {
    const one = read('orders.*').pattern!;
    const many = read('orders.>').pattern!;
    expect(matchSubscription('orders.created', one)).toMatchObject({ matches: true });
    expect(matchSubscription('orders.eu.created', one)).toEqual({ matches: false });
    expect(matchSubscription('orders.eu.created', many)).toMatchObject({ matches: true });
    expect(matchSubscription('orders', many)).toEqual({ matches: false });
  });

  it('is never a pattern where a part of it was not read: that * is a hole, not a wildcard', () => {
    expect(read('orders.*', false)).toEqual({ name: 'orders.*' });
  });
});

describe('an MQTT topic filter', () => {
  const read = (name: string, whole = true) => readSubscribed(mqtt.subscriptionSpelling, name, whole, mqtt.name);

  it('is a pattern where a level is + or #', () => {
    expect(read('orders/+/created').pattern).toMatchObject({ delimiter: '/', one: '+', many: '#', manyMayBeEmpty: true, hiddenFirst: '$', scope: { adapter: 'mqtt' } });
    expect(read('orders/#').pattern).toMatchObject({ text: 'orders/#' });
    expect(read('orders/eu/created').pattern).toBeUndefined();
  });

  it('selects by the MQTT rules: # any levels, none included, and no wildcard first hears a $ topic', () => {
    const all = read('#').pattern!;
    const under = read('orders/#').pattern!;
    expect(matchSubscription('orders/eu/created', all)).toMatchObject({ matches: true });
    expect(matchSubscription('$SYS/orders/load', all)).toEqual({ matches: false });
    expect(matchSubscription('orders', under)).toMatchObject({ matches: true });
    expect(matchSubscription('orders/eu/created', read('orders/+/created').pattern!)).toMatchObject({ matches: true });
  });

  it('reads a shared subscription as its filter, the group kept', () => {
    expect(read('$share/workers/orders/#')).toMatchObject({ name: 'orders/#', group: 'workers', pattern: { text: 'orders/#' } });
    expect(read('$share/workers/orders/eu/created')).toEqual({ name: 'orders/eu/created', group: 'workers' });
    // Less than a group and a filter is a name.
    expect(read('$share/workers')).toEqual({ name: '$share/workers' });
  });
});

describe('a Redis pattern (P409)', () => {
  const read = (name: string, whole = true, at = {}) => readSubscribed(redisPubSub.subscriptionSpelling, name, whole, redisPubSub.name, at);

  it('is a glob where the name holds * ? [ or \\, in the Redis scope', () => {
    expect(read('orders:*').pattern).toEqual({ kind: 'glob', text: 'orders:*', scope: { adapter: 'redis-pubsub' } });
    expect(read('orders:?:paid').pattern).toMatchObject({ kind: 'glob' });
    expect(read('parcel:[cs]hipped').pattern).toMatchObject({ kind: 'glob' });
    expect(read('alerts:\\*').pattern).toMatchObject({ kind: 'glob' });
    expect(read('orders:created')).toEqual({ name: 'orders:created' });
  });

  it('selects over characters: * crosses the separator, ? is one character, a class one of its own, an escape itself', () => {
    expect(matchSubscription('orders:eu:created', read('orders:*').pattern!)).toMatchObject({ matches: true });
    expect(matchSubscription('orders:a:paid', read('orders:?:paid').pattern!)).toMatchObject({ matches: true });
    expect(matchSubscription('orders:eu:paid', read('orders:?:paid').pattern!)).toEqual({ matches: false });
    expect(matchSubscription('parcel:chipped', read('parcel:[cs]hipped').pattern!)).toMatchObject({ matches: true });
    expect(matchSubscription('parcel:skipped', read('parcel:[cs]hipped').pattern!)).toEqual({ matches: false });
    expect(matchSubscription('alerts:urgent', read('alerts:\\*').pattern!)).toEqual({ matches: false });
  });

  it('is a name where patterns are off, carries what was assumed where they are only taken to be on', () => {
    expect(read('orders:*', true, { off: true })).toEqual({ name: 'orders:*' });
    expect(read('orders:*', true, { assumed: 'not read' }).pattern).toMatchObject({ assumed: 'not read' });
  });

  it('is a name said to be unread where a part of it was not read', () => {
    expect(read('stock:*:*', false)).toEqual({ name: 'stock:*:*', unread: true });
    expect(read('stock:created', false)).toEqual({ name: 'stock:created' });
  });
});

describe('a transport with no spelling', () => {
  it('keeps every name as written', () => {
    expect(readSubscribed(undefined, 'orders.*', true, 'nestjs-kafka')).toEqual({ name: 'orders.*' });
  });
});
