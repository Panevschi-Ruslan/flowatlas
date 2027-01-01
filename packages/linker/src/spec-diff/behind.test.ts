import { inPlaceName, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { BEHIND_KEY, typeToJsonSchema } from '../document/write-shapes.js';
import { compareSchemas, type SchemaSide, type UnreadShape } from './compare.js';
import { parseSpecDiff } from './schema.js';
import { endOfReadingSaid } from './types.js';

const entry = (name: string, fields: Record<string, string>, meta: Record<string, unknown> = {}): TypeEntry => ({
  name,
  kind: 'object',
  declaredIn: `shop#src/${name}.ts`,
  structuralHash: JSON.stringify(fields),
  fields: Object.entries(fields).map(([field, type]) => ({ name: field, type, optional: false })),
  meta,
});
const cut = (name: string, hash?: string): TypeEntry => ({
  name,
  kind: 'unknown',
  declaredIn: `shop#src/${name}.ts`,
  structuralHash: '',
  meta: { unread: 'it goes on for ever', ...(hash === undefined ? {} : { behind: { '': hash } }) },
});

const sideOf = (ref: string, types: TypeRegistry): SchemaSide => {
  const { schema, components } = typeToJsonSchema(ref, { type: (id) => types[id] }, { comparedOf: 'shop' });
  return { document: { components: { schemas: components } }, schema };
};
const compared = (ref: string, before: TypeRegistry, now: TypeRegistry): { changes: string[]; unread: UnreadShape[] } => {
  const unread: UnreadShape[] = [];
  const changes = compareSchemas(sideOf(ref, before), sideOf(ref, now), 'response', undefined, (at) => unread.push(at), true);
  return { changes: changes.map(({ change, field }) => `${change} ${field}`), unread };
};

const TREE = 'type:shop#Tree';
const ORDER = 'type:shop#Order';
const order = (type: string, tree: TypeEntry): TypeRegistry => ({ [ORDER]: entry('Order', { id: 'string', tree: type }), [TREE]: tree });

describe('two documents that both end at a type (R259)', () => {
  it.each([
    ['a field', TREE, 'response.tree'],
    ['a list', `${TREE}[][]`, 'response.tree[][]'],
    ['one that may be null', `${TREE}|null`, 'response.tree'],
    ['a choice', `${TREE}|string`, 'response.tree'],
    ['a record', `Record<string,${TREE}>`, 'response.tree.*'],
    ['a part of a shape', `${TREE}&{note:string}`, 'response.tree'],
  ])('are not known to be the same where what is behind it changed: %s', (_what, type, field) => {
    const before = order(type, cut('Tree', 'aaaa'));
    expect(compared(ORDER, before, before)).toEqual({ changes: [], unread: [] });
    expect(compared(ORDER, before, order(type, cut('Tree', 'bbbb')))).toEqual({ changes: [], unread: [{ field, side: 'both', type: TREE, behind: 'changed' }] });
  });

  it('are said not to be known of a base that kept nothing', () => {
    expect(compared(ORDER, order(TREE, cut('Tree')), order(TREE, cut('Tree', 'bbbb'))).unread).toEqual([{ field: 'response.tree', side: 'both', type: TREE, behind: 'unknown' }]);
  });

  it('are as they were where neither kept anything', () => {
    expect(compared(ORDER, order(TREE, cut('Tree')), order(TREE, cut('Tree')))).toEqual({ changes: [], unread: [] });
  });

  it('are told of the field of the shape it is in, by the name it is sent under', () => {
    const shape = (hash: string): TypeRegistry => {
      const own = entry('Order', { id: 'string', place: '{town:object}' }, { behind: { 'place.town': hash } });
      return { [ORDER]: { ...own, fields: own.fields!.map((field) => (field.name === 'place' ? { ...field, meta: { rename: 'at' } } : field)) } };
    };
    expect(compared(ORDER, shape('aaaa'), shape('bbbb')).unread).toEqual([{ field: expect.stringMatching(/^response\.(?:at|place)\.town$/), side: 'both', type: ORDER, behind: 'changed' }]);
  });

  it('are told of a shape written in place, which has no name', () => {
    const REF = '{at:{town:object}}';
    const types = (hash: string): TypeRegistry => ({ [`type:shop#${inPlaceName(REF)}`]: { ...cut('in place'), meta: { behind: { 'at.town': hash } } } });
    for (const ref of [REF, `${REF}[]`, `${REF}|null`]) {
      expect(compared(ref, types('aaaa'), types('bbbb')).unread).toEqual([{ field: ref.endsWith('[]') ? 'response[].at.town' : 'response.at.town', side: 'both', behind: 'changed' }]);
    }
  });
});

describe('two documents written to the end of every type (R259)', () => {
  const COUNT = 40;
  const line = (last: string, list = ''): TypeRegistry =>
    Object.fromEntries(Array.from({ length: COUNT }, (_, at) => [`type:shop#Step${at}`, entry(`Step${at}`, at === COUNT - 1 ? { last } : { next: `type:shop#Step${at + 1}${list}` })]));

  it.each(['', '[]', '[][]'])('are compared to the last one%s, each pair once', (list) => {
    const { changes } = compared('type:shop#Step0', line('string', list), line('number', list));
    expect(changes).toEqual([`type response.${`next${list}.`.repeat(COUNT - 1)}last`]);
  });

  it('say once what changed in a type that contains itself', () => {
    const NODE = 'type:shop#Node';
    const node = (type: string): TypeRegistry => ({ [NODE]: entry('Node', { value: type, child: NODE }) });
    expect(compared(NODE, node('string'), node('number')).changes).toEqual(['type response.value']);
    expect(compareSchemas(sideOf(NODE, node('string')), sideOf(NODE, node('number')), 'response').map(({ field, elsewhere }) => [field, elsewhere])).toEqual([['response.value', undefined]]);
  });

  it('have what a document that is kept does not', () => {
    const types = order(TREE, cut('Tree', 'aaaa'));
    const kept = typeToJsonSchema(ORDER, { type: (id) => types[id] });
    expect(JSON.stringify(kept)).not.toContain(BEHIND_KEY);
    expect(kept.components['Order']!['properties']).toMatchObject({ tree: { 'x-flowatlas-unread': 'type-unread' } });
    expect(Object.keys(typeToJsonSchema('type:shop#Step0', { type: (id) => line('string')[id] }).components)).toHaveLength(8);
  });
});

describe('spec-diff.json with the end of a reading in it', () => {
  it('is read back', () => {
    const report = {
      specDiffFormatVersion: 2,
      documents: { base: 1, head: 1 },
      changes: [],
      summary: { errors: 0, warnings: 0, infos: 0, breaking: 0, uncalled: 0 },
      uncompared: [{ service: 'shop', operation: 'GET /orders', field: 'response.tree', side: 'both', users: ['web'], type: TREE, behind: 'changed' }],
    };
    expect(parseSpecDiff(report)).toEqual(report);
  });

  it('is said with the type, or that it has no name', () => {
    expect(endOfReadingSaid({ type: TREE, behind: 'changed' })).toBe('where the reading of `Tree` ends, and what the source declares behind it changed');
    expect(endOfReadingSaid({ behind: 'new' })).toBe('where the reading of a shape written in place ends, and it was read there before');
  });
});
