import { describe, expect, it } from 'vitest';
import { Holds, type Asked, type Readings } from './holds.js';

/** Questions by what each asks: it holds where all of these do, one of them being `no`, which does not. */
const questionsOf = (needs: Readonly<Record<string, readonly string[]>>) => {
  const asked =
    (key: string): Asked =>
    (holds) =>
      key !== 'no' && (needs[key] ?? []).every((other) => holds(other, asked(other)));
  return asked;
};

describe('questions that lead to each other (R259)', () => {
  it('hold where nothing says they do not, however they lead back to themselves', () => {
    const asked = questionsOf({ a: ['b'], b: ['c', 'a'], c: ['b'] });
    const holds = new Holds(100, 100);
    expect(['a', 'b', 'c'].map((key) => holds.of(key, asked(key)))).toEqual([true, true, true]);
  });

  it('are answered the same whichever is asked first', () => {
    // `a` leads to `b` and back, and only `c`, which `b` asks last, says no.
    const asked = questionsOf({ a: ['b'], b: ['a', 'd', 'c'], c: ['no'], d: ['a'], e: ['d'], apart: ['apart'] });
    const all = ['a', 'b', 'c', 'd', 'e', 'apart'];
    for (const first of all) {
      const holds = new Holds(100, 100);
      holds.of(first, asked(first));
      expect(Object.fromEntries(all.map((key) => [key, holds.of(key, asked(key))])), first).toEqual({ a: false, b: false, c: false, d: false, e: false, apart: true });
    }
  });

  it('may lead to each other for as long as they like', () => {
    const COUNT = 50_000;
    const asked =
      (at: number, last: boolean): Asked =>
      (ask) =>
        at === COUNT ? last : ask(String(at + 1), asked(at + 1, last));
    expect([true, false].map((last) => new Holds(COUNT * 2, 100).of('0', asked(0, last)))).toEqual([true, false]);
  });

  it('ask nothing of what they lead to where they do not hold whatever that is', () => {
    const read: string[] = [];
    const below: Asked = () => {
      read.push('below');
      return true;
    };
    const never: Asked = (ask) => ask('below', below) && false;
    const holds = new Holds(1, 100);
    expect([holds.of('never', never), holds.isCut, read]).toEqual([false, false, []]);
  });

  it('are read once for all that ask them, and are answered and counted as if they were not', () => {
    const readings: Readings = new Map();
    let read = 0;
    const needs: Readonly<Record<string, readonly string[]>> = { a: ['b', 'c'], b: ['a'], c: ['d', 'no'], d: ['b'], e: ['b', 'd'] };
    const asked =
      (key: string): Asked =>
      (ask) => {
        read += 1;
        return key !== 'no' && (needs[key] ?? []).every((other) => ask(other, asked(other)));
      };
    const answersOf = (most: number, shared?: Readings) => {
      const holds = new Holds(most, 100, shared);
      return [...['e', 'a', 'd'].map((key) => holds.of(key, asked(key))), holds.isCut];
    };
    const first = answersOf(100, readings);
    const once = read;
    expect(answersOf(100, readings)).toEqual(first);
    expect(read).toBe(once);
    for (const most of [1, 2, 3, 4, 100]) expect(answersOf(most, readings), `most ${most}`).toEqual(answersOf(most));
  });

  it('are counted apart where they are another way to say one that is asked', () => {
    const asked = questionsOf({ a: ['b'], b: [], told: ['a'] });
    const holds = new Holds(2, 100);
    expect([holds.of('told', asked('told'), true), holds.isCut]).toEqual([true, false]);
    expect([holds.of('more', asked('more'), true), holds.of('other', asked('other'), true), holds.isCut]).toEqual([true, true, true]);
  });

  it('say that one that holds left something out, and nothing of one that does not', () => {
    const leaving =
      (isHeld: boolean): Asked =>
      (_ask, leave) => {
        leave();
        return isHeld;
      };
    const [held, not] = [new Holds(9, 100), new Holds(9, 100)];
    expect([held.of('a', leaving(true)), held.isLeft, not.of('a', leaving(false)), not.isLeft]).toEqual([true, true, false, false]);
  });

  it('say that there were more than are asked', () => {
    const asked = questionsOf({ a: ['b'], b: ['c'], c: ['no'] });
    const [few, enough, short] = [new Holds(2, 100), new Holds(100, 100), new Holds(100, 1)];
    expect([few.of('a', asked('a')), few.isCut]).toEqual([true, true]);
    expect([enough.of('a', asked('a')), enough.isCut]).toEqual([false, false]);
    expect([short.of('a', asked('a')), short.isCut]).toEqual([true, true]);
  });
});
