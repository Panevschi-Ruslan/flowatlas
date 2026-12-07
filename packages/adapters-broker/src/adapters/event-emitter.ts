import { hasAnyDependency, type NameLocator } from '@flowatlas/core';
import type { BrokerSpec, SubscriberPattern } from './types.js';

/**
 * Events emitted inside one process (P408): `eventemitter2`, and the
 * framework module over it, `@nestjs/event-emitter`.
 *
 * `this.events.emit('order.created', order)` hands the event to every listener
 * of the same emitter, in the same process, and to none anywhere else. So the
 * channels are the service's own (`inProcess`): two services each emitting an
 * `order.created` of their own have two channels, never joined. With the
 * emitter's `wildcard` option on, `@OnEvent('order.*')` listens to every event
 * the pattern selects and `emit('order.*')` reaches every listener whose name
 * it selects; off - the library's default - `*` is a character like any
 * other. The option and the separator are read where the emitter is made.
 *
 * The rules below are checked against eventemitter2 6.4.9, by running it and
 * reading how it stores and finds listeners (P408 D1), not taken from its
 * README:
 * - the separator is any non-empty string, `.` unless set, and a name is
 *   split on the whole of it (`::` and `->` work as `.` does);
 * - `*` is one segment and `**` any number of them, none included, wherever
 *   they stand; a wildcard inside a segment (`order.cr*`) is a character;
 * - the emitter walks a name once and never goes back (core's `single-pass`
 *   walk, which says where that selects less or more than a plain reading):
 *   it never registers a listener holding `**` twice in a row, and delivers
 *   no name to one where `**` is followed by `*` before the last segment;
 * - a publish to a pattern (`emit('order.*')`) reaches every listener the
 *   walk says it does, a listener registered under a pattern included;
 * - with patterns on, a listener on a symbol is never registered, and a
 *   symbol published is one segment to `*` and `**`; with them off a symbol
 *   is a name like any other;
 * - a list handed as the name (`emit(['order', 'created'])`,
 *   `@OnEvent(['order', 'created'])`) is the segments of one name with
 *   patterns on, and the list's text (`order,created`) with them off. The
 *   framework module hands its decorator's argument to the emitter as it is;
 *   that side was not run.
 */
const PACKAGES = ['eventemitter2', '@nestjs/event-emitter'];

/** The class every call is made on, from either package; a class extending it is the same receiver. */
const EMITTER = 'EventEmitter2';

const FIRST_ARGUMENT: readonly NameLocator[] = [{ kind: 'argument', index: 0 }];

const listen = (method: string | readonly string[], handlerArg: number): SubscriberPattern => ({
  method,
  channelArg: 0,
  handlerArg,
  receiverType: EMITTER,
  receiverPackages: PACKAGES,
  kind: 'event',
});

export const eventEmitter: BrokerSpec = {
  name: 'event-emitter',
  detect: (pkg) => hasAnyDependency(pkg, PACKAGES),
  producerPatterns: [
    // `emit(name, ...values)`: every value is handed to the listener, one parameter each (R203).
    { method: 'emit', channelArg: 0, payloadArg: 1, payloadRest: true, kind: 'event', receiverType: EMITTER, receiverPackages: PACKAGES },
    { method: 'emitAsync', channelArg: 0, payloadArg: 1, payloadRest: true, kind: 'event', receiverType: EMITTER, receiverPackages: PACKAGES },
  ],
  consumerDecorators: ['OnEvent'],
  consumerPatterns: [
    // `@OnEvent(name)`, `@OnEvent([a, b])` - the segments of one name -, a
    // symbol through its `const`, and `@OnEvent(name, options)`.
    { decorator: 'OnEvent', channel: FIRST_ARGUMENT, kind: 'event' },
  ],
  subscriberPatterns: [
    listen(['on', 'once', 'addListener', 'prependListener', 'prependOnceListener'], 1),
    // `many(event, times, listener)`: the listener third.
    listen(['many', 'prependMany'], 2),
  ],
  // Every event of the emitter, the listener handed alone (P369).
  everyChannelMethods: ['onAny', 'prependAny'],
  inProcess: {
    packages: PACKAGES,
    settingsAt: [
      { kind: 'static-call', class: 'EventEmitterModule', method: 'forRoot' },
      { kind: 'construct', class: EMITTER },
    ],
    wildcardKey: 'wildcard',
    delimiterKey: 'delimiter',
    defaults: { wildcard: false, delimiter: '.' },
    pattern: { one: '*', many: '**', manyAt: 'anywhere', manyMayBeEmpty: true, walk: 'single-pass' },
    tokenListenersNeedPatternsOff: true,
    listName: { offJoiner: ',' },
  },
  reservedChannels: ['newListener', 'removeListener'],
  channelKind: 'channel',
};
