import { describe, expect, it } from 'vitest';
import { accessOf } from './access.js';
import { doubtsOf, guardDoubts, guardNamed, isProbableGuard, NO_REASON } from './guard-doubts.js';

describe('which checks are only probable (P437)', () => {
  it('takes a heuristic check, and not one another service runs in front, whose doubt is about the request', () => {
    expect(isProbableGuard({ type: 'guarded_by', confidence: 'heuristic' })).toBe(true);
    expect(isProbableGuard({ type: 'guarded_by', confidence: 'static' })).toBe(false);
    expect(isProbableGuard({ type: 'calls', confidence: 'heuristic' })).toBe(false);
    expect(isProbableGuard({ type: 'guarded_by', confidence: 'heuristic', meta: { through: 'gateway' } })).toBe(false);
  });

  it('gives each reason with its place, and says so where the reader wrote none', () => {
    expect(doubtsOf({})).toBeUndefined();
    expect(doubtsOf({ confidence: 'heuristic' })).toEqual([NO_REASON]);
    expect(doubtsOf({ confidence: 'heuristic', unsure: [{ why: 'a' }, { why: 'b', file: 'x' }, { why: 'c', file: 'x', line: 3 }] })).toEqual(['a', 'b (x)', 'c (x:3)']);
    expect([guardNamed('g', true), guardNamed('g', false)]).toEqual(['g (probable)', 'g']);
  });

  it('reads what was not read off an entry with no check at all, and drops what is not one', () => {
    const unread = [{ what: 'install(app)', why: 'not followed' }];
    expect(accessOf({ meta: { access: { guards: [], unread: [...unread, { what: 'no reason' }] } } })).toEqual({ guards: [], unread });
    expect(accessOf({ meta: { access: { guards: [], unread: [] } } })).toBeUndefined();
  });

  it('is empty for a graph whose checks are all certain', () => {
    const entries = [{ id: 'e', repo: 'shop', meta: { middlewareRead: false, access: { guards: [{ id: 'g', name: 'g', where: 'route' }] } } }];
    expect(guardDoubts({ entries, guardsOf: () => [{ from: 'e', to: 'g', type: 'guarded_by', confidence: 'static' }], labelOf: () => 'g' })).toEqual([]);
  });
});
