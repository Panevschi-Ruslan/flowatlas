import { parseTypeRef, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffRefs, type CompareOptions } from './compare.js';
import { field, object } from './test-graph.js';

const brand = (name: string, optional = true) => field(name, "'Order'", optional, optional ? { optionalBy: 'brand' } : undefined);

const REGISTRY: TypeRegistry = {
  'type:web#Branded': object('Branded', [brand('__brand'), field('id', 'string')]),
  'type:web#Plain': object('Plain', [field('id', 'string')]),
  'type:web#Written': object('Written', [brand('__brand', false), field('id', 'string')]),
  'type:web#Text': object('Text', [field('_brand', 'string', true, { optionalBy: 'question' }), field('id', 'string')]),
  'type:desk#Branded': object('Branded', [brand('__brand'), field('id', 'string'), field('note', 'string', true)]),
  'type:desk#Plain': object('Plain', [field('id', 'string')]),
  'type:desk#Text': object('Text', [field('_brand', 'string'), field('id', 'string')]),
  'type:desk#Strict': object('Strict', [field('id', 'string')], {}, { refusesUndeclared: true }),
  'type:desk#Checked': object('Checked', [field('id', 'string', false, { validators: ['IsString'] })]),
  'type:desk#CheckedBrand': object('CheckedBrand', [brand('__brand'), field('id', 'string', false, { validators: ['IsString'] })]),
  'type:desk#Required': object('Required', [brand('__brand', false), field('id', 'string'), field('note', 'string', true)]),
};

const said = (sent: string, wanted: string, options: CompareOptions = {}): [string[], string[]] => {
  const { diffs, rulesApplied } = diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => REGISTRY[id], options);
  return [diffs.map(({ kind, path }) => `${kind} ${path}`), [...rulesApplied]];
};

const UNREAD = [[], ['presence-unread:__brand']];

describe('a brand among data, which is sent or not (R257)', () => {
  it('is said to be left open where the other end does not have it, or always sends it', () => {
    expect(said('type:web#Plain', 'type:desk#Branded')).toEqual(UNREAD);
    expect(said('{id:string}', "{__brand?:'Order';id:string}")).toEqual(UNREAD);
    expect(said('type:web#Written', 'type:desk#Branded')).toEqual(UNREAD);
  });

  it('is in no question where both ends have it', () => {
    expect(said('type:web#Branded', 'type:desk#Branded')).toEqual([[], []]);
  });

  it.each([
    ['that takes any field', 'type:desk#Plain', {}],
    ['that refuses one it does not declare', 'type:desk#Strict', {}],
    ['whose pipe takes such a field out', 'type:desk#Checked', { whitelist: true }],
    ['whose pipe refuses it', 'type:desk#Checked', { whitelist: true, forbid: true }],
    ['whose pipe refuses it, though it declares it', 'type:desk#CheckedBrand', { whitelist: true, forbid: true }],
  ])('is not said to be sent to an end %s', (_name, wanted, options) => {
    expect(said('type:web#Branded', wanted, options)).toEqual(UNREAD);
  });

  it('is not said to be left out where it is required', () => {
    expect(said('type:web#Branded', 'type:desk#Required')).toEqual(UNREAD);
  });

  it('is told by its name and its one value in a type that is written in place', () => {
    expect(said("{__brand?:'Order';id:string}", 'type:desk#Strict')).toEqual(UNREAD);
    expect(said('{__brand?:symbol;id:string}', 'type:desk#Strict')).toEqual(UNREAD);
    expect(said("{_tag?:'Order';id:string}", 'type:desk#Strict')[0]).toEqual(['extra_field _tag']);
  });

  it('is a field as any other where it is written with a value', () => {
    expect(said('type:web#Written', 'type:desk#Strict')[0]).toEqual(['extra_field __brand']);
    expect(said('type:web#Plain', 'type:desk#Required')[0]).toEqual(['missing_required __brand']);
  });

  it('is not what a text is that is called so, named or written in place', () => {
    expect(said('type:web#Plain', 'type:desk#Text')).toEqual([['missing_required _brand'], []]);
    for (const text of ['type:web#Text', '{_brand?:string;id:string}']) {
      expect(said(text, 'type:desk#Strict')).toEqual([['extra_field _brand'], []]);
      expect(said(text, 'type:desk#Text')).toEqual([['optionality_mismatch _brand'], []]);
    }
  });
});
