import { parseTypeRef, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffRefs, type CompareResult } from './compare.js';
import { field, object } from './test-graph.js';

/**
 * A comparison that goes on below its depth (R259): three steps down it said
 * no more than whether the two were the same, and named no field.
 */
const COUNT = 30;

/** A line of types in one repository, the last of which has `last`. */
const line = (repo: string, last: string, count = COUNT): TypeRegistry =>
  Object.fromEntries(
    Array.from({ length: count }, (_, at) => [
      `type:${repo}#Step${at}`,
      { ...object(`Step${at}`, [at === count - 1 ? field('last', last) : field('next', `type:${repo}#Step${at + 1}`)]), declaredIn: `${repo}#src/steps.ts` },
    ]),
  );

const said = (types: TypeRegistry, isWhole: boolean, [sent, wanted] = ['type:web#Step0', 'type:desk#Step0']): string[] =>
  diffRefs(parseTypeRef(sent!), parseTypeRef(wanted!), (id) => types[id], { isWhole }).diffs.map(({ kind, path }) => `${kind} ${path}`);

describe('two types compared to their end (R259)', () => {
  it('names the field at the end of a line, and nothing where the two are the same', () => {
    const apart = { ...line('web', 'string'), ...line('desk', 'number') };
    expect(said(apart, true)).toEqual([`type_mismatch ${'next.'.repeat(COUNT - 1)}last`]);
    expect(said({ ...line('web', 'string'), ...line('desk', 'string') }, true)).toEqual([]);
  });

  it('says what is wrong once, at the nearest place, and how many others lead there', () => {
    const WIDE = 15;
    const wide = (repo: string, last: string): TypeRegistry =>
      Object.fromEntries(
        Array.from({ length: WIDE }, (_, at) => [
          `type:${repo}#Step${at}`,
          { ...object(`Step${at}`, at === WIDE - 1 ? [field('last', last)] : ['left', 'right'].map((side) => field(side, `type:${repo}#Step${at + 1}`))), declaredIn: `${repo}#src/steps.ts` },
        ]),
      );
    // Two to the fourteenth ways lead to the last.
    const [found, ...more] = compared({ ...wide('web', 'string'), ...wide('desk', 'number') }).diffs;
    expect(more).toEqual([]);
    expect(found).toMatchObject({ kind: 'type_mismatch', path: `${'left.'.repeat(WIDE - 1)}last`, elsewhere: 64, places: { isMore: true } });
    expect(found?.message).toContain('the same type is at 64 or more other places');
  });

  /** Types that all refer to each other, or each to the three after it. */
  const web = (repo: string, count: number, refers: (at: number) => readonly number[], last = 'string'): TypeRegistry =>
    Object.fromEntries(
      Array.from({ length: count }, (_, at) => [
        `type:${repo}#Step${at}`,
        { ...object(`Step${at}`, [...refers(at).map((to) => field(`to${to}`, `type:${repo}#Step${to}`)), ...(at === count - 1 ? [field('last', last)] : [])]), declaredIn: `${repo}#src/steps.ts` },
      ]),
    );
  const compared = (types: TypeRegistry, options: { mostPairs?: number } = {}): CompareResult =>
    diffRefs(parseTypeRef('type:web#Step0'), parseTypeRef('type:desk#Step0'), (id) => types[id], { isWhole: true, ...options });
  const three = (count: number) => (at: number): number[] => [1, 2, 3].map((step) => at + step).filter((to) => to < count);

  it.each([50, 300])('one field of %i types with three references each is one finding', (count) => {
    const { diffs } = compared({ ...web('web', count, three(count)), ...web('desk', count, three(count), 'number') });
    expect(diffs.map(({ kind, elsewhere }) => [kind, elsewhere])).toEqual([['type_mismatch', 64]]);
  });

  it('counts the places, and none by which a type is in itself', () => {
    const refers = (at: number): number[] => [[1, 2], [3], [3], [0]][at] ?? [];
    const { diffs } = compared({ ...web('web', 4, refers), ...web('desk', 4, refers, 'number') });
    expect(diffs.map(({ path, elsewhere }) => [path, elsewhere])).toEqual([['to1.to3.last', 1]]);
    expect(diffs[0]?.message).toContain('the same type is at 1 other place');
    expect(diffs[0]?.places?.all.slice(0, 2)).toEqual(['to1.to3.last', 'to2.to3.last']);
  });

  it('ends in types that all refer to each other', () => {
    const COUNT_OF_ALL = 50;
    const all = (at: number): number[] => Array.from({ length: COUNT_OF_ALL }, (_, to) => to).filter((to) => to !== at);
    expect(compared({ ...web('web', COUNT_OF_ALL, all), ...web('desk', COUNT_OF_ALL, all) })).toEqual({ diffs: [], rulesApplied: [] });
    const { diffs } = compared({ ...web('web', COUNT_OF_ALL, all), ...web('desk', COUNT_OF_ALL, all, 'number') });
    expect(diffs.map(({ path }) => path)).toEqual(['to49.last']);
  });

  it('says where there were more types than it compares, and still what it found', () => {
    const types = { ...web('web', 50, three(50)), ...web('desk', 50, three(50)) };
    expect(compared(types, { mostPairs: 20 })).toEqual({ diffs: [], rulesApplied: ['too-many-types:.'] });
    expect(compared(types, { mostPairs: 51 }).rulesApplied).toEqual([]);
  });

  it('tells which of a choice fits however long the line of choices is', () => {
    const LONG = 400;
    const choices = (repo: string, last: string): TypeRegistry =>
      Object.fromEntries(
        Array.from({ length: LONG }, (_, at) => [
          `type:${repo}#Step${at}`,
          { ...object(`Step${at}`, [at === LONG - 1 ? field('last', last) : field('next', `type:${repo}#Step${at + 1}|{other:string}`)]), declaredIn: `${repo}#src/steps.ts` },
        ]),
      );
    expect(compared({ ...choices('web', 'string'), ...choices('desk', 'string') })).toEqual({ diffs: [], rulesApplied: [] });
    expect(compared({ ...choices('web', 'string'), ...choices('desk', 'number') }).diffs.length).toBeGreaterThan(0);
  });

  it('ends where a type contains itself', () => {
    const node = (repo: string, value: string): TypeRegistry => ({ [`type:${repo}#Step0`]: { ...object('Step0', [field('value', value), field('child', `type:${repo}#Step0`)]), declaredIn: `${repo}#src/steps.ts` } });
    expect(said({ ...node('web', 'string'), ...node('desk', 'number') }, true)).toContain('type_mismatch value');
    expect(said({ ...node('web', 'string'), ...node('desk', 'string') }, true)).toEqual([]);
  });

  it('ends in a line of thousands, which it says to be another where it is', { timeout: 60_000 }, () => {
    const LONG = 5000;
    const apart = { ...line('web', 'string', LONG), ...line('desk', 'number', LONG) };
    expect(said(apart, true).map((each) => each.slice(0, 30))).toEqual(['type_mismatch next.next.next.n']);
  });
});
