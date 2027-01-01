import type { TypeEntry, TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { typeToJsonSchema } from '../document/write-shapes.js';
import { compareSchemas, fieldIn, type SchemaSide } from './compare.js';

const object = (name: string, fields: Record<string, string>, unreadParts: readonly string[] = []): TypeEntry => ({
  name,
  kind: 'object',
  declaredIn: `shop#src/${name}.ts`,
  structuralHash: JSON.stringify([fields, unreadParts]),
  fields: Object.entries(fields).map(([field, type]) => ({ name: field, type, optional: false })),
  ...(unreadParts.length === 0 ? {} : { meta: { open: true, unreadParts } }),
});
const external = (name: string): TypeEntry => ({ name, kind: 'external', declaredIn: 'kit', structuralHash: '', meta: { package: 'kit' } });

const REGISTRY: TypeRegistry = { 'type:kit#Base': external('Base'), 'type:kit#Other': external('Other'), 'type:shop#Item': object('Item', { sku: 'string' }), 'type:shop#Priced': object('Priced', { price: 'number' }) };

const sideOf = (ref: string, types: TypeRegistry = {}): SchemaSide => {
  const registry = { ...REGISTRY, ...types };
  const { schema, components } = typeToJsonSchema(ref, { type: (id) => registry[id] });
  return { document: { components: { schemas: components } }, schema };
};
const ORDER = 'type:shop#Order';
const order = (fields: Record<string, string>, ...parts: string[]): SchemaSide => sideOf(ORDER, { [ORDER]: object('Order', fields, parts) });

const compared = (base: SchemaSide, head: SchemaSide): [string[], string[]] => {
  const unread: string[] = [];
  const changes = compareSchemas(base, head, 'body', undefined, ({ field, side }) => unread.push(`${field} ${side}`));
  return [changes.map(({ change, field }) => `${change} ${field}`), unread];
};

describe('two revisions of a shape with a part that was not read (R257)', () => {
  it('writes the part beside the fields that were, by its name', () => {
    const { document, schema } = order({ note: 'string' }, 'type:kit#Base');
    expect(schema).toEqual({ $ref: '#/components/schemas/Order' });
    expect((document['components'] as { schemas: object }).schemas).toMatchObject({
      Order: {
        allOf: [
          { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] },
          { 'x-flowatlas-unread': 'external-type', 'x-flowatlas-type': 'type:kit#Base' },
        ],
      },
    });
  });

  it('names what changed in the fields that were read, and that the rest was not compared', () => {
    expect(compared(order({ note: 'string', gone: 'string' }, 'type:kit#Base'), order({ note: 'number', more: 'string' }, 'type:kit#Base'))).toEqual([
      ['type body.note', 'removed body.gone', 'added body.more'],
      ['body both'],
    ]);
  });

  it('is not read any more where such a part is new or another', () => {
    expect(compared(order({ id: 'string', note: 'string' }), order({ note: 'string' }, 'type:kit#Base'))).toEqual([[], ['body head']]);
    expect(compared(order({ note: 'string' }, 'type:kit#Base'), order({ note: 'string' }, 'type:kit#Other'))).toEqual([[], ['body head']]);
  });

  it('takes no field for added that the part that is gone may have had', () => {
    expect(compared(order({ note: 'string' }, 'type:kit#Base'), order({ id: 'string', note: 'string' }))).toEqual([[], ['body base']]);
  });

  it('does not say of a field that it is not there', () => {
    expect(fieldIn(order({ note: 'string' }, 'type:kit#Base'), 'id')).toBe('unread');
    expect(fieldIn(order({ note: 'string' }, 'type:kit#Base'), 'note')).toBe('yes');
  });
});

describe('two revisions of a shape written as its parts', () => {
  it('are compared by the fields of all of them', () => {
    const parts = 'type:shop#Item&type:shop#Priced';
    const before = sideOf(parts);
    expect(compared(before, sideOf(parts))).toEqual([[], []]);
    expect(compared(before, sideOf(parts, { 'type:shop#Priced': object('Priced', { price: 'string' }) }))).toEqual([['type body.price'], []]);
    expect(compared(before, sideOf(parts, { 'type:shop#Item': object('Item', {}) }))).toEqual([['removed body.sku'], []]);
  });

  it('are the same as one with the same fields', () => {
    expect(compared(sideOf('type:shop#Item&type:shop#Priced'), order({ sku: 'string', price: 'number' }))).toEqual([[], []]);
  });
});
