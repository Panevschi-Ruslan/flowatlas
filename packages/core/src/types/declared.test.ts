import { describe, expect, it } from 'vitest';
import type { TypeEntry, TypeRegistry } from '../model/types.js';
import { isSameDeclaration, shapesOf } from './declared.js';

const read = (declared?: object, structuralHash = 'h'): TypeEntry => ({ name: 'Item', kind: 'object', declaredIn: 'x', structuralHash, fields: [], ...(declared === undefined ? {} : { meta: { declared } }) });

describe('two readings of one declaration (R235)', () => {
  it.each([
    ['of the same text and shape', { shape: 'a', text: 't' }, { shape: 'a', text: 't' }, true],
    ['of the same text that leads to another shape', { shape: 'a', text: 't' }, { shape: 'b', text: 't' }, false],
    ['of the same shape and another text', { shape: 'a', text: 't' }, { shape: 'a', text: 'u' }, false],
    ['of a source and a declaration file of its shape', { shape: 'a', text: 't' }, { shape: 'a' }, true],
    ['of a source and a declaration file of another', { shape: 'a', text: 't' }, { shape: 'b' }, false],
    ['of a shape not read to its end', { shape: 'a', text: 't' }, { shape: 'a', text: 't', open: true }, false],
    ['of two files that hold the same', { shape: 'a', text: 't', at: 'a.ts' }, { shape: 'a', text: 't', at: 'b.ts' }, false],
    ['of one file in one state, whatever each made of it', { shape: 'a', text: 't', reading: 'r' }, { shape: 'b', text: 'u', open: true, reading: 'r' }, true],
    ['of one file in two states', { shape: 'a', text: 't', reading: 'r' }, { shape: 'b', text: 't', reading: 's' }, false],
    ['of two states that say the same of it', { shape: 'a', text: 't', reading: 'r' }, { shape: 'a', text: 't', reading: 's' }, true],
    ['of two types of one name in one file (R262)', { shape: 'a', text: 't', reading: 'r', called: 'Create.Item' }, { shape: 'b', text: 'u', reading: 'r', called: 'Find.Item' }, false],
    ['of two such types that are written the same', { shape: 'a', text: 't', reading: 'r', called: 'Create.Item' }, { shape: 'a', text: 't', reading: 'r', called: 'Find.Item' }, false],
    ['of two such types, one of them out of a build', { shape: 'a', text: 't', called: 'Create.Item' }, { shape: 'a', called: 'Find.Item' }, false],
    ['of one such type in one file', { shape: 'a', text: 't', reading: 'r', called: 'Create.Item' }, { shape: 'b', text: 'u', reading: 'r', called: 'Create.Item' }, true],
    ['where one says nothing',{ shape: 'a', text: 't' }, undefined, false],
  ])('are told %s', (_name, one, other, expected) => {
    expect(isSameDeclaration(read(one), read(other))).toBe(expected);
    expect(isSameDeclaration(read(other), read(one))).toBe(expected);
  });

  it('are two where both read the annotations and found something else', () => {
    const [annotated, plain] = [{ shape: 'a', text: 't', annotated: true }, { shape: 'a', text: 't' }];
    expect(isSameDeclaration(read(annotated, 'one'), read(annotated, 'other'))).toBe(false);
    expect(isSameDeclaration(read(annotated, 'one'), read(plain, 'other'))).toBe(true);
  });
});

describe('the shape of a declaration (R235)', () => {
  const type = (fields: Record<string, string>, rest: Partial<TypeEntry> = {}): TypeEntry => ({
    name: 'T', kind: 'object', declaredIn: 'x', structuralHash: '', fields: Object.entries(fields).map(([name, each]) => ({ name, type: each, optional: false })), ...rest,
  });
  const chain = (last: TypeEntry): TypeRegistry => ({
    'type:p#A': type({ b: 'type:p#B' }), 'type:p#B': type({ c: 'type:p#C[]' }), 'type:p#C': type({ d: '{in:type:p#D}' }), 'type:p#D': type({ e: 'type:p#E|null' }), 'type:p#E': last,
  });
  const shapeOf = (registry: TypeRegistry, isCut: (id: string) => boolean = () => false, repo = 'orders', id = 'type:p#A') => shapesOf([repo], registry, isCut)(id);

  it('takes in everything it leads to, however far, and through a circle', () => {
    const one = shapeOf(chain(type({ amount: 'string', back: 'type:p#A' })));
    expect(one).toEqual({ shape: expect.any(String) });
    expect(shapeOf(chain(type({ amount: 'string', back: 'type:p#A' })))).toEqual(one);
    expect(shapeOf(chain(type({ amount: 'number', back: 'type:p#A' }))).shape).not.toBe(one.shape);
  });

  it('is open where something it leads to was not read', () => {
    const whole = type({ amount: 'string' });
    expect(shapeOf(chain(type({}, { kind: 'unknown' }))).open).toBe(true);
    expect(shapeOf(chain(type({ away: 'type:p#Gone' }))).open).toBe(true);
    expect(shapeOf(chain(whole), (id) => id === 'type:p#E').open).toBe(true);
    // What it extends is among its fields already.
    expect(shapeOf(chain(type({ amount: 'string' }, { meta: { extends: ['type:p#Gone'] } }))).open).toBeUndefined();
  });

  it('has a type of a package that is not listed by the package and the name', () => {
    const away = (name: string, declaredIn: string) => shapeOf(chain(type({}, { kind: 'external', name, declaredIn })));
    expect(away('ObjectId', 'mongodb')).toEqual({ shape: expect.any(String) });
    expect(away('ObjectId', 'mongodb')).toEqual(away('ObjectId', 'mongodb'));
    expect(away('ObjectId', 'bson').shape).not.toBe(away('ObjectId', 'mongodb').shape);
    expect(away('Long', 'mongodb').shape).not.toBe(away('ObjectId', 'mongodb').shape);
  });

  it('is the same under the name of either service', () => {
    const of = (repo: string) => shapeOf({ [`type:${repo}#A`]: type({ b: `type:${repo}#B` }), [`type:${repo}#B`]: type({ c: 'string' }) }, undefined, repo, `type:${repo}#A`);
    expect(of('orders')).toEqual(of('shop'));
  });
});
