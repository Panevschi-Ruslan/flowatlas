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
 * The pattern row is the library's README (`*` one segment, `**` any number
 * of them, the separator `.` unless set): checked against its source when
 * that may be read (see the ticket's D1).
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
    { method: 'emit', channelArg: 0, payloadArg: 1, kind: 'event', receiverType: EMITTER, receiverPackages: PACKAGES },
    { method: 'emitAsync', channelArg: 0, payloadArg: 1, kind: 'event', receiverType: EMITTER, receiverPackages: PACKAGES },
  ],
  consumerDecorators: ['OnEvent'],
  consumerPatterns: [
    // `@OnEvent(name)`, `@OnEvent([a, b])` - one handler, several events -,
    // a symbol through its `const`, and `@OnEvent(name, options)`.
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
    pattern: { one: '*', many: '**', manyAt: 'anywhere', manyMayBeEmpty: true },
  },
  reservedChannels: ['newListener', 'removeListener'],
  channelKind: 'channel',
};
