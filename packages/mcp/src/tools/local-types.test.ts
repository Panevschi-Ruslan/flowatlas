import type { TypeEntry, TypeRegistry } from '@flowatlas/core';
import type { GraphDb } from '@flowatlas/linker';
import { describe, expect, it } from 'vitest';
import { shapeFields } from '../query/fields.js';
import { classify } from './contract.js';
import { unreadFieldsNote } from './types.js';

/** What the tools say of a type of a package of the repository that is not all there, or is two (R256). */
const entry = (name: string, over: Partial<TypeEntry> = {}): TypeEntry => ({ name, kind: 'object', declaredIn: '@shop/ui', structuralHash: name, fields: [{ name: 'tone', type: 'string', optional: false }], ...over });
const PROPS = 'type:@shop/ui#Props';
const ITEM = 'type:@shop/ui#Item';
const PLAIN = 'type:@shop/ui#Plain';
const PARTED = 'type:web#Parted';
const types: TypeRegistry = {
  [PROPS]: entry('Props', { meta: { open: true, unreadParts: ['type:kit#fields_0123456789ab'], sharedPackage: '@shop/ui' } }),
  [ITEM]: entry('Item', { meta: { sharedPackage: '@shop/ui', readings: [{ in: ['api'], type: entry('Item', { structuralHash: 'other', fields: [{ name: 'size', type: 'number', optional: false }] }) }] } }),
  [PLAIN]: entry('Plain', { meta: { sharedPackage: '@shop/ui' } }),
  [PARTED]: entry('Parted', { declaredIn: 'web#src/a.ts', meta: { open: true, unreadParts: ['type:kit#Base<string>'] } }),
};
const db = { type: (id: string) => types[id] } as unknown as GraphDb;
const NOTE = 'Props has fields of kit too, which were not read; list @shop/ui in sharedPackages to have them read';

describe('a type with fields of an installed package that were not read', () => {
  it('is said to have them, with the package to list', () => {
    expect(unreadFieldsNote(types[PROPS])).toBe(NOTE);
    expect(unreadFieldsNote(types[PARTED])).toContain('list kit in sharedPackages');
    expect(unreadFieldsNote(types[PLAIN])).toBeUndefined();
    expect(unreadFieldsNote(undefined)).toBeUndefined();
  });

  it('is said so beside the verdict on a crossing, on either end', () => {
    expect(classify(db, PROPS, PROPS)).toMatchObject({ status: 'shared', note: `both sides import it from @shop/ui; ${NOTE}` });
    expect(classify(db, PLAIN, PROPS)).toMatchObject({ status: 'hash_differs', note: NOTE });
    expect(classify(db, PLAIN, PLAIN).note).toBe('both sides import it from @shop/ui');
  });

  it('is not said to have its own fields and no others', () => {
    expect(shapeFields(db, PROPS)).toBeUndefined();
    expect(shapeFields(db, PLAIN)).toEqual(['tone']);
  });
});

describe('an id that is two types', () => {
  it('is no agreement between two ends that name it', () => {
    expect(classify(db, ITEM, ITEM)).toMatchObject({ status: 'unchecked', note: 'api has another type of that name from the package' });
    expect(shapeFields(db, ITEM)).toBeUndefined();
  });

  it('is none either where it is one file that services read in two states (R262)', () => {
    const behind = { of: 'order', in: ['web'], states: ['new', 'old'] };
    const read = (service: string, reading: string, structuralHash = 'same') => entry('Order', { declaredIn: `${service}#order.ts`, structuralHash, meta: { declared: { shape: reading, reading, behind } } });
    const [LISTED, WEB, API, OTHER, SAME] = ['type:@shop/ui#Order', 'type:web#Order', 'type:api#Order', 'type:api#Other', 'type:stock#Order'] as const;
    const states: TypeRegistry = {
      [LISTED]: entry('Order', { meta: { sharedPackage: '@shop/ui', buildAgain: ['web'] } }),
      [WEB]: read('web', 'old'),
      [API]: read('api', 'new'),
      [OTHER]: read('api', 'new', 'other'),
      [SAME]: read('stock', 'new'),
    };
    const held = { type: (id: string) => states[id] } as unknown as GraphDb;
    const note = 'Order was read in more than one state of its file; build web again';
    expect(classify(held, LISTED, LISTED)).toMatchObject({ status: 'unchecked', note });
    expect(classify(held, WEB, API)).toMatchObject({ status: 'unchecked', note });
    expect(classify(held, WEB, OTHER).status).toBe('hash_differs');
    expect(classify(held, SAME, API)).toMatchObject({ status: 'identical' });
  });

  it('has the fields of each to whom it is one', () => {
    expect([shapeFields(db, ITEM, { service: 'web' }), shapeFields(db, `{item:${ITEM}}&${ITEM}`, { service: 'api' })]).toEqual([['tone'], ['item', 'size']]);
  });
});
