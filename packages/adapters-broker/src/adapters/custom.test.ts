import { matchSubscription, parseConfig } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { readSubscribed } from '../subscribed.js';
import { createCustomBrokerAdapter } from './index.js';

/** The configuration as a person writes it, through the schema that validates it. */
const busFrom = (entry: Record<string, unknown>) =>
  createCustomBrokerAdapter(
    parseConfig({ adapters: { broker: { custom: [entry] } } }).adapters.broker.custom[0]!,
  );

describe('a bus described in configuration', () => {
  it('turns a subscriber into the call pattern the pass looks for', () => {
    const bus = busFrom({
      name: 'house-bus',
      subscribers: [
        { receiverType: ['Broadcaster'], method: 'pSubscribe', channelArg: 0, handlerArg: 1 },
      ],
    });
    expect(bus.subscriberPatterns).toEqual([
      {
        method: 'pSubscribe',
        channelArg: 0,
        handlerArg: 1,
        receiverType: ['Broadcaster'],
        kind: 'event',
      },
    ]);
  });

  it('leaves the handler out when the call does not take one', () => {
    const bus = busFrom({
      name: 'house-bus',
      subscribers: [{ receiverType: 'Broadcaster', method: 'listen' }],
    });
    expect(bus.subscriberPatterns?.[0]).not.toHaveProperty('handlerArg');
    expect(bus.subscriberPatterns?.[0]?.channelArg).toBe(0);
  });

  // A bus with no receiving side described is still a bus. Saying nothing here is
  // what leaves its channels reading as publishers with no handlers, which is a
  // fact about the configuration rather than about the project (R08).
  it('subscribes by names unless it says how a pattern is written, then by that syntax (R193)', () => {
    expect(busFrom({ name: 'house-bus' })).not.toHaveProperty('subscriptionSpelling');
    expect(busFrom({ name: 'house-bus', subscriptionSpelling: { pattern: { kind: 'segments', delimiter: ':', one: '*' } } }).subscriptionSpelling).toEqual({
      pattern: { kind: 'segments', delimiter: ':', one: '*', manyAt: 'end', manyMayBeEmpty: false },
    });
    expect(busFrom({ name: 'house-bus', subscriptionSpelling: { pattern: { kind: 'glob' } } }).subscriptionSpelling).toEqual({ pattern: { kind: 'glob' } });
  });

  it('reads a subscription by the syntax it declares, scoped to the bus (R193)', () => {
    const spelling = busFrom({ name: 'house-bus', subscriptionSpelling: { pattern: { kind: 'segments', delimiter: ':', one: '*' } } }).subscriptionSpelling;
    const pattern = readSubscribed(spelling, 'tenant:*:events', 'house-bus').pattern!;
    expect(pattern).toMatchObject({ kind: 'segments', text: 'tenant:*:events', delimiter: ':', one: '*', scope: { adapter: 'house-bus' } });
    expect(matchSubscription('tenant:a:events', pattern)).toMatchObject({ matches: true });
    expect(matchSubscription('tenant:${\u2026}:events', pattern)).toMatchObject({ maybe: true });
    expect(matchSubscription('tenant:a:b:events', pattern)).toEqual({ matches: false });
    // Undeclared, the same name is a name.
    expect(readSubscribed(busFrom({ name: 'house-bus' }).subscriptionSpelling, 'tenant:*:events', 'house-bus')).toEqual({ name: 'tenant:*:events' });
  });

  it('describes no subscriptions when the configuration names none', () => {
    expect(busFrom({ name: 'house-bus' }).subscriberPatterns).toEqual([]);
  });

  it('refuses a subscriber that names no receiving type', () => {
    expect(() =>
      busFrom({ name: 'house-bus', subscribers: [{ method: 'pSubscribe' }] }),
    ).toThrow(/receiverType/);
  });

  it('carries a producer’s locators through to the pattern', () => {
    const bus = busFrom({
      name: 'house-jobs',
      producers: [
        {
          receiverType: 'JobBus',
          method: 'queue',
          channel: [{ kind: 'argument-property', index: 0, key: 'name' }],
          payloadArg: 0,
          kind: 'job',
        },
      ],
    });
    expect(bus.producerPatterns[0]?.channel).toEqual([
      { kind: 'argument-property', index: 0, key: 'name' },
    ]);
  });

  // The shorthand and the list are one statement, so a description that gives
  // neither still reads as "argument 0" and a description that gives the index
  // reads as the locator it stands for.
  it('leaves the locators out when a producer names its channel by index', () => {
    const bus = busFrom({
      name: 'house-bus',
      producers: [{ receiverType: 'EventBus', method: 'publish', channelArg: 1 }],
    });
    expect(bus.producerPatterns[0]).not.toHaveProperty('channel');
    expect(bus.producerPatterns[0]?.channelArg).toBe(1);
  });

  it('reads a consumer named as a bare decorator as the shape it always meant', () => {
    const bus = busFrom({ name: 'house-bus', consumers: ['OnEvent'] });
    expect(bus.consumerDecorators).toEqual(['OnEvent']);
    expect(bus.consumerPatterns).toEqual([
      { decorator: 'OnEvent', channel: [{ kind: 'argument', index: 0 }], kind: 'event' },
    ]);
  });

  /**
   * The half of R86 the receiving side needed. Before this, a project whose
   * handlers are marked `@OnJob({ name: … })` could describe its publishers and
   * not its handlers, so every channel it had came out with one end.
   */
  it('reads a consumer written out, with the channel inside an options object', () => {
    const bus = busFrom({
      name: 'house-jobs',
      consumers: [
        {
          decorator: 'OnJob',
          channel: [{ kind: 'argument-property', index: 0, key: 'name' }],
          kind: 'job',
        },
      ],
    });
    expect(bus.consumerDecorators).toEqual(['OnJob']);
    expect(bus.consumerPatterns[0]?.channel).toEqual([
      { kind: 'argument-property', index: 0, key: 'name' },
    ]);
    expect(bus.consumerPatterns[0]?.kind).toBe('job');
  });

  // A bus of one's own is reached through more than one client often enough:
  // the description says which names mean the same call (R135).
  it('reads every spelling a subscribing call is written with', () => {
    const bus = busFrom({
      name: 'house-bus',
      subscribers: [{ receiverType: 'Broadcaster', method: ['psubscribe', 'pSubscribe'] }],
    });
    expect(bus.subscriberPatterns?.[0]?.method).toEqual(['psubscribe', 'pSubscribe']);
  });

  // Where the message sits, at each end, said by the description rather than
  // guessed by whichever reader gets there first (R133).
  it('carries the payload path through to both ends', () => {
    const bus = busFrom({
      name: 'house-jobs',
      producers: [
        {
          receiverType: 'JobBus',
          method: 'queue',
          channel: [{ kind: 'argument-property', index: 0, key: 'name' }],
          payloadArg: 0,
          payloadPath: ['data'],
        },
      ],
      consumers: [
        {
          decorator: 'OnJob',
          channel: [{ kind: 'argument-property', index: 0, key: 'name' }],
          payloadArg: 1,
          payloadPath: ['body'],
        },
      ],
    });
    expect(bus.producerPatterns[0]?.payloadPath).toEqual(['data']);
    expect(bus.consumerPatterns[0]?.payloadArg).toBe(1);
    expect(bus.consumerPatterns[0]?.payloadPath).toEqual(['body']);
  });

  // The default is the whole value, and it is an absence rather than an empty
  // list: a description that says nothing about where the message sits has not
  // said the message is nowhere.
  it('says nothing about a payload path where the description said nothing', () => {
    const bus = busFrom({
      name: 'house-bus',
      producers: [{ receiverType: 'EventBus', method: 'publish', payloadArg: 1 }],
      consumers: ['OnEvent'],
    });
    expect(bus.producerPatterns[0]).not.toHaveProperty('payloadPath');
    expect(bus.consumerPatterns[0]).not.toHaveProperty('payloadPath');
  });

  it('refuses a locator kind nobody implements', () => {
    expect(() =>
      busFrom({
        name: 'house-bus',
        producers: [
          { receiverType: 'EventBus', method: 'publish', channel: [{ kind: 'guesswork' }] },
        ],
      }),
    ).toThrow();
  });

  it('carries a send with no batch form, and one that is a batch, onto the pattern (P89)', () => {
    const bus = busFrom({
      name: 'mail',
      producers: [
        { receiverType: 'Transporter', method: 'sendMail', address: [{ literal: 'mail' }], perItem: true },
        { receiverType: 'Transporter', method: 'sendBulk', address: [{ literal: 'mail' }], batch: true },
        { receiverType: 'Transporter', method: 'queue', address: [{ literal: 'mail' }] },
      ],
    });
    expect(bus.producerPatterns.map((pattern) => [pattern.perItem, pattern.batch])).toEqual([
      [true, undefined],
      [undefined, true],
      [undefined, undefined],
    ]);
  });
});
