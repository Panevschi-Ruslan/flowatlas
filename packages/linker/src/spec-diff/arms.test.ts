import { describe, expect, it } from 'vitest';
import { compareSchemas, type SchemaSide, type UnreadShape } from './compare.js';

/**
 * A choice in a document (R259): its shapes stand in any order and may have
 * other names, and which of them is which decides what is said of it.
 */
type Shapes = Readonly<Record<string, Readonly<Record<string, string>>>>;

const written = (shapes: Shapes, isEarlier = false): SchemaSide => {
  const schemas = Object.fromEntries(
    Object.entries(shapes).map(([name, fields]) => [name, { type: 'object', properties: Object.fromEntries(Object.entries(fields).map(([field, type]) => [field, { type }])), required: Object.keys(fields) }]),
  );
  const arms = Object.keys(shapes).map((name) => ({ $ref: `#/components/schemas/${name}` }));
  return { document: { components: { schemas } }, schema: { type: 'object', properties: { pay: { anyOf: arms } }, required: ['pay'] }, ...(isEarlier ? { isEarlier } : {}) };
};

const between = (base: SchemaSide, head: SchemaSide): { changed: string[]; left: string[] } => {
  const left: UnreadShape[] = [];
  const changed = compareSchemas(base, head, 'body', undefined, (at) => void left.push(at), true);
  return { changed: changed.map(({ change, field }) => `${change} ${field}`), left: left.map(({ field, behind }) => `${behind} ${field}`) };
};

const [CARD, BANK] = [{ pan: 'string' }, { iban: 'string' }];

describe('which shape of a choice is which on the other side (R259)', () => {
  it('is the one that says the same, whatever it is called and wherever it stands', () => {
    expect(between(written({ Card: CARD, Bank: BANK }), written({ Transfer: BANK, Plastic: CARD }))).toEqual({ changed: [], left: [] });
  });

  it('is the one that is left where every other is known', () => {
    expect(between(written({ Card: CARD, Bank: BANK }), written({ Card: CARD, Transfer: { iban: 'number' } }))).toEqual({ changed: ['type body.pay.iban'], left: [] });
  });

  it('is not known of two that have another name and say another thing', () => {
    const now = written({ Plastic: { pan: 'number' }, Transfer: { iban: 'number' } });
    expect(between(written({ Card: CARD, Bank: BANK }), now)).toEqual({ changed: [], left: ['changed body.pay'] });
    expect(between(written({ Card: CARD, Bank: BANK }, true), now)).toEqual({ changed: [], left: ['unknown body.pay'] });
  });
});
