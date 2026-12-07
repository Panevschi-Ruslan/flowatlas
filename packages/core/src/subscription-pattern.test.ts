import { describe, expect, it } from 'vitest';
import {
  isSubscriptionPattern,
  matchSubscription,
  nameReadNowhere,
  patternLimit,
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
    // A `*` in a name is a character too (R183): only `${…}` is a part not read.
    table(lastOnly('order*'), { 'order*x': 'no', orders: 'no', 'order*': 'yes', 'order${…}': 'maybe' });
  });

  it('never matches a hidden first segment by a wildcard', () => {
    table(levels('+/status'), { 'device/status': 'yes', '$sys/status': 'no' });
    table(levels('#'), { '$sys/uptime': 'no' });
    table(levels('$sys/#'), { '$sys/uptime': 'yes' });
  });

  it('a part not read that could fall either side gives a maybe, one that cannot match gives no', () => {
    // `order.${x}` against `order.*`: x may hold a separator.
    table(lastOnly('order.*'), { 'order.${…}': 'maybe', 'payment.${…}': 'no', '${…}.created': 'maybe' });
    // On each side of a separator.
    table(lastOnly('order.created.*'), { 'order.${…}': 'maybe', 'order.created.${…}': 'maybe' });
    // Every value fits: a several-segment wildcard covers it - one that may not be empty does not cover an empty part.
    table(lastOnly('order.>'), { 'order.x${…}': 'yes', 'order.${…}': 'maybe', 'payment.${…}': 'no' });
    table(levels('#'), { 'order/${…}': 'yes', '${…}/created': 'maybe' });
    // A name read as `order.*` - a pattern's text, or a `*` the code wrote - is no part not read: the real pattern and the hole are two names.
    table(lastOnly('order.created.*'), { 'order.*': 'no' });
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
    table(glob('order:*'), { 'order:${…}': 'yes', 'pay:${…}': 'no' });
    table(glob('order:?'), { 'order:${…}': 'maybe', 'order:*': 'yes', 'order:**': 'no' });
    table(glob('order:[ab]'), { 'order:${…}': 'maybe' });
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
    table(regex('^order\\.[a-z]+$'), { 'order.${…}': 'maybe', 'pay.${…}': 'no', 'order.*': 'no' });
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
    // A separator of several characters is read (P408 D1); none at all is not.
    expect(patternProblem({ ...(words('a') as SegmentsPattern), delimiter: '::' })).toBeUndefined();
    expect(patternProblem({ ...(words('a') as SegmentsPattern), delimiter: '' })).toContain('separator is empty');
  });

  it('says the pattern and its scope', () => {
    expect(patternText(regex('^order', 'i'))).toBe('/^order/i');
    expect(scopeSaid({ adapter: 'topic-bus', exchange: 'orders', service: 'shop' })).toBe('of topic-bus on exchange orders in service shop');
    expect(isSubscriptionPattern(levels('#'))).toBe(true);
    expect(isSubscriptionPattern({ kind: 'segments', text: 'x' })).toBe(false);
  });

  it('says why it matched', () => {
    expect(matchSubscription('order.created', lastOnly('order.*'))).toEqual({ matches: true, because: '"order.created" fits order.*' });
    expect(matchSubscription('order.${…}', lastOnly('order.created.*'))).toEqual({
      maybe: true,
      because: 'a part of "order.${…}" is not read (${…}); some values of it fit order.created.* and some do not',
    });
  });

  it('says a name with no part read, nothing but unread parts and separators (R183)', () => {
    expect(nameReadNowhere('${…}.${…}')).toBe(true);
    expect(nameReadNowhere('${…}')).toBe(true);
    expect(nameReadNowhere('${…}:${…}/${…}')).toBe(true);
    expect(nameReadNowhere('${…}.created')).toBe(false);
    expect(nameReadNowhere('*.*')).toBe(true);
    expect(nameReadNowhere('orders')).toBe(false);
  });
});

/**
 * A transport that walks a name once and never goes back (P408 D1). The
 * expected answers are what the transport these rows describe answered when
 * it was run on the same listeners and names; where it differs from the
 * plain reading the row says so.
 */
describe('matchSubscription: a single-pass walk (P408)', () => {
  /** Segments `.` (or another separator), `*` one, `**` several anywhere, walked once. */
  const once = (text: string, delimiter = '.'): SegmentsPattern => ({
    kind: 'segments',
    text,
    delimiter,
    one: '*',
    many: '**',
    manyAt: 'anywhere',
    manyMayBeEmpty: true,
    walk: 'single-pass',
    scope,
  });
  const sent = (pattern: SubscriptionPattern, rows: Record<string, 'yes' | 'no' | 'maybe'>): void => {
    for (const [listener, expected] of Object.entries(rows)) {
      expect([listener, said(matchSubscription(listener, pattern, { published: true }))]).toEqual([listener, expected]);
    }
  };

  it('reads what the plain reading reads where the two agree', () => {
    table(once('order.*'), { 'order.created': 'yes', 'order.': 'yes', order: 'no', 'order.a.b': 'no' });
    table(once('order.**'), { order: 'yes', 'order.a.b': 'yes', orders: 'no' });
    table(once('**.created'), { created: 'yes', 'order.created': 'yes', 'order.a.created': 'yes', 'order.updated': 'no' });
    table(once('order.**.done'), { 'order.done': 'yes', 'order.x.done': 'yes', 'order.x.y.done': 'yes' });
    table(once('**'), { a: 'yes', 'a.b.c': 'yes', '': 'yes' });
    table(once('order.cr*'), { 'order.created': 'no' });
  });

  it('holds `**` to the first place the segment after it fits, looking one segment ahead first', () => {
    // The plain reading would say yes to each: a later place fits.
    table(once('**.a'), { 'a.a': 'yes', 'a.a.a': 'no', 'x.a.a': 'no' });
    table(once('order.**.done'), { 'order.done.x.done': 'no' });
    table(once('**.a.a'), { 'a.a': 'no', 'x.a.a': 'yes' });
  });

  it('lets a last `**.*`, or `*` before a last `**`, take no segment at all', () => {
    // The plain reading says no to each: `*` is one segment.
    table(once('a.**.*'), { a: 'yes', 'a.b': 'yes', 'a.b.c': 'yes', b: 'no' });
    table(once('a.*.**'), { a: 'yes', 'a.b': 'yes' });
    table(once('*.*.**'), { a: 'yes' });
  });

  it('never registers `**` twice in a row, and delivers no name past `**.*` before the last segment', () => {
    expect(patternProblem(once('a.**.**.b'))).toContain('never registers');
    expect(patternProblem(once('**.**'))).toContain('never registers');
    table(once('a.**.**.b'), { 'a.b': 'no', 'a.x.b': 'no' });
    // Read, and limited: no name reaches it, only a publish to a pattern may.
    expect(patternProblem(once('**.*.b'))).toBeUndefined();
    expect(patternLimit(once('**.*.b'))).toContain('never reached');
    expect(patternLimit(once('a.**.*'))).toBeUndefined();
    table(once('**.*.b'), { 'x.b': 'no', 'x.y.b': 'no', b: 'no' });
    table(once('a.**.*.b'), { 'a.x.b': 'no' });
  });

  it('splits on a separator of several characters', () => {
    table(once('order::*', '::'), { 'order::created': 'yes', 'order::created::late': 'no', 'order:created': 'no' });
    table(once('order::**', '::'), { order: 'yes', 'order::a::b': 'yes' });
    table(once('order->*', '->'), { 'order->created': 'yes' });
    // The backtracking reading splits on it too.
    table({ ...(words('order::*') as SegmentsPattern), delimiter: '::' }, { 'order::created': 'yes', 'order::a::b': 'no', 'order:x': 'no' });
  });

  it('walks a published pattern through each listener: names, and patterns of its own', () => {
    sent(once('order.*'), { 'order.created': 'yes', 'order.paid': 'yes', 'order.a.b': 'no', order: 'no' });
    sent(once('order.**'), { order: 'yes', 'order.created': 'yes', 'order.a.b': 'yes' });
    sent(once('**'), { a: 'yes', 'a.b': 'yes' });
    // `**` first and stepping over a listener's segment: the transport loses its place.
    sent(once('**.a'), { a: 'yes', 'x.a': 'no' });
    const reaches = (published: string, listener: string): boolean =>
      said(matchSubscription(listener, once(published), { published: true, name: 'pattern' })) === 'yes';
    expect(reaches('order.*', 'order.**')).toBe(true);
    expect(reaches('order.*', 'order.*')).toBe(true);
    expect(reaches('**', 'order.*')).toBe(true);
    expect(reaches('**', '**.*.b')).toBe(true);
    expect(reaches('order.*', 'payment.*')).toBe(false);
    // A listener the transport refuses is the caller's to leave out; a backtracking pattern never reads another.
    expect(said(matchSubscription('order.*', words('order.#'), { published: true, name: 'pattern' }))).toBe('no');
    // What a listener may not write, a publish may.
    expect(patternProblem(once('**.**'), { published: true })).toBeUndefined();
  });

  it('reads a token as one segment no literal equals', () => {
    const token = (pattern: SubscriptionPattern): string => said(matchSubscription('Symbol(stock.low)', pattern, { name: 'token' }));
    expect([token(once('*')), token(once('**')), token(once('*.**')), token(once('**.*'))]).toEqual(['yes', 'yes', 'yes', 'yes']);
    expect([token(once('stock.*')), token(once('*.*')), token(once('**.low'))]).toEqual(['no', 'no', 'no']);
    expect(matchSubscription('Symbol(stock.low)', once('**'), { name: 'token' })).toMatchObject({ because: expect.stringContaining('compares by identity') });
  });

  it('reads a `*` in a name as a character, and a part not read (`${…}`) as anything', () => {
    expect(matchSubscription('order.cr*', once('order.*'))).toEqual({ matches: true, because: '"order.cr*" fits order.*' });
    expect(matchSubscription('order.cr*', once('order.*'), { name: 'whole' })).toEqual({ matches: true, because: '"order.cr*" fits order.*' });
    expect(said(matchSubscription('order.cr*', once('order.created')))).toBe('no');
    // Not read: a maybe where the walk may hold back, a sure answer where it cannot.
    expect(said(matchSubscription('order.${…}', once('order.*')))).toBe('maybe');
    expect(said(matchSubscription('order.${…}', once('order.**')))).toBe('yes');
    expect(said(matchSubscription('x.${…}', once('**.a')))).toBe('maybe');
    expect(said(matchSubscription('x.${…}', once('**.b.c.d')))).toBe('maybe');
    expect(said(matchSubscription('pay.${…}', once('order.**')))).toBe('no');
    expect(matchSubscription('${…}.a', once('**.a'))).toMatchObject({ because: expect.stringContaining('walks a name once') });
  });

  it('keeps the walk on the shape', () => {
    expect(isSubscriptionPattern(once('a.*'))).toBe(true);
    expect(isSubscriptionPattern({ ...once('a.*'), walk: 'twice' })).toBe(false);
  });
});
