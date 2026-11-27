import { describe, expect, it } from 'vitest';
import {
  isSubscriptionPattern,
  matchSubscription,
  patternProblem,
  patternText,
  scopeSaid,
  type PatternScope,
  type SegmentsPattern,
  type SubscriptionMatch,
  type SubscriptionPattern,
} from './subscription-pattern.js';

const scope: PatternScope = { adapter: 'shop-bus' };

/** Segments `.`, `*` one, `>` several at the end, never empty. */
const lastOnly = (text: string): SubscriptionPattern => ({ kind: 'segments', text, delimiter: '.', one: '*', many: '>', manyAt: 'end', manyMayBeEmpty: false, scope });
/** Segments `/`, `+` one, `#` several at the end, may be empty, `$` first hidden. */
const levels = (text: string): SubscriptionPattern => ({
  kind: 'segments',
  text,
  delimiter: '/',
  one: '+',
  many: '#',
  manyAt: 'end',
  manyMayBeEmpty: true,
  hiddenFirst: '$',
  scope,
});
/** Segments `.`, `*` one, `#` several anywhere, may be empty. */
const words = (text: string): SubscriptionPattern => ({ kind: 'segments', text, delimiter: '.', one: '*', many: '#', manyAt: 'anywhere', manyMayBeEmpty: true, scope });
const glob = (text: string): SubscriptionPattern => ({ kind: 'glob', text, scope });
const regex = (source: string, flags = ''): SubscriptionPattern => ({ kind: 'regex', source, flags, scope });

const said = (match: SubscriptionMatch): 'yes' | 'no' | 'maybe' => ('maybe' in match ? 'maybe' : match.matches ? 'yes' : 'no');
const table = (pattern: SubscriptionPattern, rows: Record<string, 'yes' | 'no' | 'maybe'>): void => {
  for (const [name, expected] of Object.entries(rows)) expect([name, said(matchSubscription(name, pattern))]).toEqual([name, expected]);
};

describe('matchSubscription: segments (P407)', () => {
  it('one segment', () => {
    table(lastOnly('order.*'), { 'order.created': 'yes', 'order.shipped': 'yes', 'order.created.late': 'no', order: 'no', 'payment.refunded': 'no' });
    table(lastOnly('*.created'), { 'order.created': 'yes', 'order.shipped': 'no' });
  });

  it('several at the end, not empty', () => {
    table(lastOnly('order.>'), { 'order.created': 'yes', 'order.created.late': 'yes', order: 'no' });
  });

  it('several at the end, may be empty, the parent too', () => {
    table(levels('order/#'), { order: 'yes', 'order/created': 'yes', 'order/a/b': 'yes', orders: 'no' });
    table(levels('#'), { order: 'yes', 'order/created': 'yes' });
  });

  it('several in the middle, matching none or several', () => {
    table(words('order.#.done'), { 'order.done': 'yes', 'order.x.done': 'yes', 'order.x.y.done': 'yes', 'order.done.x': 'no', 'orderdone': 'no' });
    table(words('#.done'), { done: 'yes', 'a.b.done': 'yes', 'a.undone': 'no' });
  });

  it('a wildcard written inside a segment is the character itself', () => {
    table(lastOnly('order*'), { 'order*x': 'no', orders: 'no', 'order*': 'maybe' });
  });

  it('never matches a hidden first segment by a wildcard', () => {
    table(levels('+/status'), { 'device/status': 'yes', '$sys/status': 'no' });
    table(levels('#'), { '$sys/uptime': 'no' });
    table(levels('$sys/#'), { '$sys/uptime': 'yes' });
  });

  it('a part not read that could fall either side gives a maybe, one that cannot match gives no', () => {
    // `order.${x}` against `order.*`: x may hold a separator.
    table(lastOnly('order.*'), { 'order.*': 'maybe', 'payment.*': 'no', '*.created': 'maybe' });
    // On each side of a separator.
    table(lastOnly('order.created.*'), { 'order.*': 'maybe', 'order.created.*': 'maybe' });
    // Every value fits: a several-segment wildcard covers it - one that may not be empty does not cover an empty part.
    table(lastOnly('order.>'), { 'order.x*': 'yes', 'order.*': 'maybe', 'payment.*': 'no' });
    table(levels('#'), { 'order/*': 'yes', '*/created': 'maybe' });
  });
});

describe('matchSubscription: glob (P407)', () => {
  it('classes, negations and escapes', () => {
    table(glob('order:*'), { 'order:created': 'yes', 'order:a:b': 'yes', orders: 'no' });
    table(glob('order:?'), { 'order:1': 'yes', 'order:12': 'no' });
    table(glob('order:[ab]x'), { 'order:ax': 'yes', 'order:bx': 'yes', 'order:cx': 'no' });
    table(glob('order:[^ab]x'), { 'order:cx': 'yes', 'order:ax': 'no' });
    table(glob('order:[a-c]'), { 'order:b': 'yes', 'order:d': 'no' });
    table(glob('order:\\*'), { 'order:x': 'no' });
    table(glob('order:[ab'), { 'order:[ab': 'yes', 'order:a': 'no' });
  });

  it('a part not read', () => {
    table(glob('order:*'), { 'order:*': 'yes', 'pay:*': 'no' });
    table(glob('order:?'), { 'order:*': 'maybe' });
    table(glob('order:[ab]'), { 'order:*': 'maybe' });
  });
});

describe('matchSubscription: regex (P407)', () => {
  it('runs the expression with its flags', () => {
    table(regex('^order\\..*'), { 'order.created': 'yes', 'Order.created': 'no', 'payment.refunded': 'no' });
    table(regex('^order\\..*', 'i'), { 'Order.created': 'yes' });
    // A `g` flag would make each test start where the last stopped.
    const sticky = regex('order', 'g');
    expect([said(matchSubscription('order', sticky)), said(matchSubscription('order', sticky))]).toEqual(['yes', 'yes']);
  });

  it('a part not read is tried, never matched surely', () => {
    table(regex('^order\\.[a-z]+$'), { 'order.*': 'maybe', 'pay.*': 'no' });
  });

  it('one that does not compile is a problem and selects nothing', () => {
    const broken = regex('order.(');
    expect(patternProblem(broken)).toContain('does not compile');
    expect(said(matchSubscription('order.(', broken))).toBe('no');
  });
});

describe('the shape (P407)', () => {
  it('says the problems a reader could write', () => {
    expect(patternProblem(lastOnly('order.>.x'))).toContain('may only stand last');
    expect(patternProblem(words('order.#.x'))).toBeUndefined();
    expect(patternProblem({ ...(words('a') as SegmentsPattern), delimiter: '::' })).toContain('not one character');
  });

  it('says the pattern and its scope', () => {
    expect(patternText(regex('^order', 'i'))).toBe('/^order/i');
    expect(scopeSaid({ adapter: 'topic-bus', exchange: 'orders', service: 'shop' })).toBe('of topic-bus on exchange orders in service shop');
    expect(isSubscriptionPattern(levels('#'))).toBe(true);
    expect(isSubscriptionPattern({ kind: 'segments', text: 'x' })).toBe(false);
  });

  it('says why it matched', () => {
    expect(matchSubscription('order.created', lastOnly('order.*'))).toEqual({ matches: true, because: '"order.created" fits order.*' });
    expect(matchSubscription('order.*', lastOnly('order.created.*'))).toMatchObject({ maybe: true });
  });
});
