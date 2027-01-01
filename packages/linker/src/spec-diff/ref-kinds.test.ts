import { KNOWN_META, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { typeToJsonSchema } from '../document/write-shapes.js';
import { compareSchemas, fieldIn, schemaSaid, type FoundChange, type SchemaSide, type UnreadShape } from './compare.js';

/**
 * Every form a reference to a type can have, in the documents of two revisions
 * (R259): a change in the type is said at the place it stands, and none is said
 * where nothing changed.
 */
const entry = (name: string, fields: Record<string, string>, meta: Record<string, unknown> = {}): TypeEntry => ({
  name,
  kind: 'object',
  declaredIn: `shop#src/${name}.ts`,
  structuralHash: JSON.stringify(fields),
  fields: Object.entries(fields).map(([field, type]) => ({ name: field.replace('?', ''), type, optional: field.endsWith('?') })),
  meta,
});

const LEAF = 'type:shop#Leaf';
const TOP = 'type:shop#Top';

const sideOf = (ref: string, types: TypeRegistry, isCompared = true): SchemaSide => {
  const { schema, components } = typeToJsonSchema(ref, { type: (id) => types[id] }, isCompared ? { comparedOf: 'shop' } : {});
  return { document: { components: { schemas: components } }, schema };
};

const compared = (ref: string, before: TypeRegistry, now: TypeRegistry, mostPairs?: number, isEarlier = false): { changes: FoundChange[]; unread: UnreadShape[] } => {
  const unread: UnreadShape[] = [];
  return { changes: compareSchemas({ ...sideOf(ref, before), isEarlier }, sideOf(ref, now), 'response', undefined, (at) => unread.push(at), true, mostPairs), unread };
};
const said = (ref: string, before: TypeRegistry, now: TypeRegistry): string[] => {
  const { changes, unread } = compared(ref, before, now);
  return [...changes.map(({ change, field }) => `${change} ${field}`), ...unread.map(({ field, behind, side }) => `${behind ?? side} ${field}`)];
};

const topOf = (by: string, leaf: Record<string, string>): TypeRegistry => ({ [LEAF]: entry('Leaf', leaf), [TOP]: entry('Top', { by }) });

describe('a type in each form it is referred to in (R259)', () => {
  it.each([
    ['id', LEAF, 'by'],
    ['array', `${LEAF}[]`, 'by[]'],
    ['array or nothing', `${LEAF}[]|null`, 'by[]'],
    ['nothing or it', `${LEAF}|null`, 'by'],
    ['choice with a value', `${LEAF}|string`, 'by'],
    ['choice with another shape', `${LEAF}|{other:string}`, 'by'],
    ['intersection', `${LEAF}&{other:string}`, 'by'],
    ['object', `{in:${LEAF}}`, 'by.in'],
    ['tuple', `[string,${LEAF}]`, 'by[1]'],
    ['tuple in an array', `[string,${LEAF}][]`, 'by[][1]'],
    ['tuple with a rest', `[string,...${LEAF}[]]`, 'by[]'],
    ['tuple with a rest in front', `[...string[],${LEAF}]`, 'by[-1]'],
    ['tuple with an optional place', `[string,${LEAF}|undefined]`, 'by[1]'],
    ['promise', `Promise<${LEAF}>`, 'by'],
    ['iterable', `Iterable<${LEAF}>`, 'by[]'],
    ['map', `ReadonlyMap<string,${LEAF}>`, 'by.*'],
    ['record', `Record<string,${LEAF}>`, 'by.*'],
    ['record of arrays', `Record<string,${LEAF}[]>`, 'by.*[]'],
    ['record in a record', `Record<string,Record<string,${LEAF}>>`, 'by.*.*'],
    ['record or nothing', `Record<string,${LEAF}>|null`, 'by.*'],
    ['record and a shape', `Record<string,${LEAF}>&{id:string}`, 'by.*'],
  ])('%s', (_name, by, at) => {
    const before = topOf(by, { deep: 'string' });
    expect(said(TOP, before, topOf(by, { deep: 'string' }))).toEqual([]);
    expect(said(TOP, before, topOf(by, { deep: 'number' }))).toEqual([`type response.${at}.deep`]);
    expect(said(TOP, before, topOf(by, {}))).toEqual([`removed response.${at}.deep`]);
  });

  it('is compared where only what is known beside the text has it', () => {
    const known = (leaf: Record<string, string>): TypeRegistry => ({
      [LEAF]: entry('Leaf', leaf),
      [TOP]: entry('Top', { by: 'object', pair: `[string,${LEAF}]` }, { [KNOWN_META]: { fields: { by: `Record<string,${LEAF}>`, pair: `[string,...${LEAF}[]]` }, index: LEAF } }),
    });
    expect(said(TOP, known({ deep: 'string' }), known({ deep: 'string' }))).toEqual([]);
    const [{ field, elsewhere } = { field: '' }] = compared(TOP, known({ deep: 'string' }), known({ deep: 'number' })).changes;
    expect([field, elsewhere]).toEqual(['response.*.deep', 2]);
  });
});

describe('a base side that says less than the head side (R259)', () => {
  const types = (by: string, known?: Record<string, unknown>): TypeRegistry => ({ [LEAF]: entry('Leaf', { deep: 'string' }), [TOP]: entry('Top', { by }, known === undefined ? {} : { [KNOWN_META]: known }) });

  it.each([
    ['a record', 'object', { fields: { by: `Record<string,${LEAF}>` } }],
    ['fixed keys', 'object', { fields: { by: `{x:${LEAF};y:${LEAF}}` } }],
    ['a list of records', 'object[]', { fields: { by: `Record<string,${LEAF}>[]` } }],
    ['a record and a shape', 'object&{id:string}', { fields: { by: `Record<string,${LEAF}>&{id:string}` } }],
  ])('is not known to be the same: %s', (_name, by, known) => {
    const { changes, unread } = compared(TOP, types(by), types(by, known));
    expect(changes).toEqual([]);
    expect(unread).toMatchObject([{ behind: 'unknown', side: 'both' }]);
  });

  it.each([
    ['three dots', `[string,${LEAF}]`, { fields: { by: `[string,...${LEAF}[]]` } }, ['optionality response.by[1]']],
    ['three dots in front', `[string,${LEAF}]`, { fields: { by: `[...string[],${LEAF}]` } }, ['type response.by']],
    ['a place that may be left out', `[string,${LEAF}]`, { fields: { by: `[string,${LEAF}|undefined]` } }, ['optionality response.by[1]']],
    ['any key', LEAF, { index: LEAF }, ['added response.*']],
  ])('is not known to be the same where an earlier flowatlas kept none of it, and a change where this one read both: %s', (_name, by, known, changed) => {
    const [before, now] = [types(by), types(by, known)];
    const { changes, unread } = compared(TOP, before, now, undefined, true);
    expect(changes).toEqual([]);
    expect(unread).toMatchObject([{ behind: 'unknown', side: 'both' }]);
    expect(said(TOP, before, now)).toEqual(expect.arrayContaining(changed));
  });

  it('is said to be read no more where it is the head side', () => {
    expect(said(TOP, types('object', { fields: { by: `Record<string,${LEAF}>` } }), types('object'))).toEqual(['new response.by']);
  });
});

describe('a tuple in two documents (R259)', () => {
  const tuple = (before: string, now: string): string[] => said(TOP, topOf(before, {}), topOf(now, {}));
  it.each([
    ['[string]', '[string,number]', ['added response.by[1]']],
    ['[string,number]', '[string]', ['removed response.by[1]']],
    ['[string,number]', '[string,number|undefined]', ['optionality response.by[1]']],
    ['[string,number]', '[string,string]', ['type response.by[1]']],
    ['[string,...number[]]', '[string]', ['removed response.by[]']],
    ['[string,...number[]]', '[string,...string[]]', ['type response.by[]']],
    ['[...string[],number]', '[...string[],number,number]', ['type response.by']],
    ['string[]', '[string]', ['type response.by']],
  ])('%s becomes %s', (before, now, expected) => {
    expect(tuple(before, now)).toEqual(expected);
  });

  it('is said with its places, and read by their numbers or without', () => {
    const side = sideOf(TOP, topOf(`[string,${LEAF}|undefined,...number[]]`, { deep: 'string' }));
    expect(schemaSaid(side.document, side.schema)).toBe('object');
    expect(schemaSaid(side.document, (Object.values(side.document['components'] as object)[0] as Record<string, { properties: Record<string, object> }>)['Top']!.properties['by'] as Record<string, unknown>)).toBe('[string, object?, ...number[]]');
    expect(['by.1.deep', 'by.deep', 'by.1', 'by.length', 'by.1.other'].map((path) => fieldIn(side, path))).toEqual(['yes', 'yes', 'yes', 'yes', 'yes']);
    const shapes = sideOf(TOP, topOf(`[${LEAF}]`, { deep: 'string' }));
    expect(['by.0.deep', 'by.0.other'].map((path) => fieldIn(shapes, path))).toEqual(['yes', 'no']);
  });
});

describe('a type that many places lead to (R259)', () => {
  const COUNT = 50;
  const web = (refers: (at: number) => readonly number[], last: string, count = COUNT): TypeRegistry =>
    Object.fromEntries(
      Array.from({ length: count }, (_, at) => [
        `type:shop#Step${at}`,
        entry(`Step${at}`, { ...Object.fromEntries(refers(at).map((to) => [`to${to}`, `type:shop#Step${to}`])), ...(at === count - 1 ? { last } : {}) }),
      ]),
    );
  const START = 'type:shop#Step0';
  const three = (at: number): number[] => [1, 2, 3].map((step) => at + step).filter((to) => to < COUNT);
  const all = (at: number): number[] => Array.from({ length: COUNT }, (_, to) => to).filter((to) => to !== at);

  it('has its change said once, with how many places there are', () => {
    const { changes } = compared(START, web(three, 'string'), web(three, 'number'));
    expect(changes.map(({ change, elsewhere }) => [change, elsewhere])).toEqual([['type', 64]]);
    expect(changes[0]?.message).toContain('the same type is at 64 or more other places');
  });

  it.each([true, false])('is compared to an end where they all refer to each other', (isWhole) => {
    const [before, now] = [web(all, 'string'), web(all, 'number')].map((types) => sideOf(START, types, isWhole)) as [SchemaSide, SchemaSide];
    expect(compareSchemas(before, before, 'response', undefined, undefined, isWhole)).toEqual([]);
    expect(compareSchemas(before, now, 'response', undefined, undefined, isWhole).map(({ field }) => field)).toEqual(['response.to49.last']);
  });

  it('is said not to be known where there are more than are compared', () => {
    const { changes, unread } = compared(START, web(three, 'string'), web(three, 'string'), 20);
    expect(changes).toEqual([]);
    expect(unread).toEqual([{ field: 'response', side: 'both', behind: 'large' }]);
  });

  it('is compared as deep as asked, by the nearest way', () => {
    const at = (depth: number): string[] => compareSchemas(sideOf(START, web(three, 'string', 8)), sideOf(START, web(three, 'number', 8)), 'response', depth).map(({ field }) => field);
    expect(at(2)).toEqual([]);
    expect(at(4)).toEqual(['response.to1.to4.to7.last']);
  });
});
