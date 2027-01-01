import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TypeEntry, TypeRegistry, Written } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { comparedInput, META_RULES } from './compared-input.js';
import { field, object } from './test-graph.js';

/** Whether a crossing is what it was, which decides that nothing of one that was not compared is news (R259). */
const TYPES: TypeRegistry = {
  'type:shop#Top': { ...object('Top', [field('box', 'type:shop#Box<type:shop#Leaf>'), field('list', '{ in: type:shop#Row }[]'), field('pair', '[type:shop#Row, string]')]), meta: { extends: ['type:shop#Base'] } },
  'type:shop#Box': { ...object('Box', [field('of', 'T')]), typeParams: ['T'] },
  'type:shop#Box<type:shop#Leaf>': object('Box', [field('of', 'type:shop#Leaf')]),
  'type:shop#Leaf': { ...object('Leaf', [field('by', 'object')]), meta: { known: { fields: { by: 'Record<string,type:shop#Under>' } } } },
  'type:shop#Row': object('Row', [field('id', 'string')]),
  'type:shop#Base': object('Base', [field('at', 'string')]),
  'type:shop#Under': object('Under', [field('sku', 'string'), field('or', 'type:shop#Row | null')]),
  'type:shop#Choice': { ...object('Choice', []), kind: 'union', members: ['type:shop#Row', 'null'] },
};
const REFS = ['type:shop#Top[]', 'type:shop#Choice'];
const endOf = (ref: string, more: Partial<Written> = {}): Written => ({ ref, behind: {}, ...more });
const inputOf = (types: TypeRegistry, asked: unknown = {}, refs: readonly string[] = REFS, ends: readonly Written[] = refs.map((ref) => endOf(ref))): string =>
  comparedInput((id) => types[id], refs, ends, asked);

const withEntry = (id: string, change: (entry: TypeEntry) => TypeEntry): TypeRegistry => ({ ...TYPES, [id]: change(TYPES[id] as TypeEntry) });
const withMeta = (key: string, value: unknown): TypeRegistry => withEntry('type:shop#Row', (entry) => ({ ...entry, meta: { [key]: value } }));

describe('all a crossing was compared by', () => {
  it.each(Object.keys(TYPES))('is another where anything is another in %s, by whatever it is reached', (id) => {
    expect(inputOf(withEntry(id, (entry) => ({ ...entry, meta: { ...entry.meta, behind: { '': 'other' } } })))).not.toBe(inputOf(TYPES));
    const { [id]: _gone, ...others } = TYPES;
    expect(inputOf(others)).not.toBe(inputOf(TYPES));
  });

  it('is another where the ends or what is asked of them are', () => {
    expect(inputOf(TYPES, { whitelist: true })).not.toBe(inputOf(TYPES));
    expect(inputOf(TYPES, {}, ['type:shop#Top', 'type:shop#Choice'])).not.toBe(inputOf(TYPES));
    expect(inputOf(TYPES, {}, REFS, [endOf('type:shop#Top[]', { behind: { box: 'a' } }), endOf('type:shop#Choice')])).not.toBe(inputOf(TYPES));
  });

  it('is the same with other types beside them, and in whatever order it is written', () => {
    const turned = Object.fromEntries(Object.entries({ ...TYPES, 'type:shop#Apart': object('Apart', []) }).reverse().map(([id, entry]) => [id, Object.fromEntries(Object.entries(entry).reverse()) as unknown as TypeEntry]));
    expect(inputOf(turned)).toBe(inputOf(TYPES));
  });

  it('is the same with fields or the members of a choice in another order, and with a type in another file', () => {
    for (const types of [
      withEntry('type:shop#Under', (entry) => ({ ...entry, fields: [...(entry.fields ?? [])].reverse() })),
      withEntry('type:shop#Choice', (entry) => ({ ...entry, members: [...(entry.members ?? [])].reverse() })),
      withEntry('type:shop#Under', (entry) => ({ ...entry, fields: [field('sku', 'string'), field('or', 'null | type:shop#Row')] })),
      withEntry('type:shop#Row', (entry) => ({ ...entry, declaredIn: 'shop#src/models.ts' })),
    ]) expect(inputOf(types)).toBe(inputOf(TYPES));
  });

  it('is another with the elements of a tuple or the arguments of a type in another order', () => {
    const top = (type: string): TypeRegistry => withEntry('type:shop#Top', (entry) => ({ ...entry, fields: [field('pair', type)] }));
    expect(inputOf(top('[string, type:shop#Row]'))).not.toBe(inputOf(top('[type:shop#Row, string]')));
    expect(inputOf(top('type:shop#Box<string,number>'))).not.toBe(inputOf(top('type:shop#Box<number,string>')));
  });

  it('is another where a field takes another name, type or presence', () => {
    for (const fields of [[field('ids', 'string')], [field('id', 'number')], [field('id', 'string', true)], [field('id', 'string', false, { exposeAs: 'key' })]]) {
      expect(inputOf(withEntry('type:shop#Row', (entry) => ({ ...entry, fields })))).not.toBe(inputOf(TYPES));
    }
  });

  it('is the same where the file in an id is another, and not where another type is meant by it', () => {
    const two = (file: string, meant: string): string =>
      inputOf({ 'type:shop#Row': object('Row', [field('id', 'string')]), [`type:shop#Row@${file}`]: object('Row', [field('no', 'number')]), 'type:shop#Top': object('Top', [field('a', meant), field('b', 'type:shop#Row')]) }, {}, ['type:shop#Top', 'string']);
    expect(two('src/a.ts', 'type:shop#Row@src/a.ts')).toBe(two('src/b.ts', 'type:shop#Row@src/b.ts'));
    expect(two('src/a.ts', 'type:shop#Row@src/a.ts')).not.toBe(two('src/a.ts', 'type:shop#Row'));
  });

  it('is the same where a file of another name has two of one name, whichever is the first, and tells them apart (R262)', () => {
    const called = (entry: TypeEntry, name: string): TypeEntry => ({ ...entry, meta: { declared: { shape: name, called: name } } });
    const [create, find] = [called(object('Body', [field('id', 'string')]), 'Create.Body'), called(object('Body', [field('no', 'number')]), 'Find.Body')];
    const two = (second: string, entries: readonly [TypeEntry, TypeEntry], meant: 'first' | 'second', kit = '@shop/kit.js'): string => {
      const ids = { first: `type:${kit}#Body`, second: `type:${kit}#Body@${second}` };
      return inputOf({ [ids.first]: entries[0], [ids.second]: entries[1], 'type:shop#Top': object('Top', [field('a', ids[meant]), field('b', ids.first), field('c', ids.second)]) }, {}, ['type:shop#Top', 'string']);
    };
    const was = two('src/order.dto.ts#Find.Body', [create, find], 'second');
    expect(two('src/orders.dto.ts#Find.Body', [create, find], 'second')).toBe(was);
    expect(two('src/order.dto.ts#Find.Body', [create, find], 'first')).not.toBe(was);
    expect(two('src/order.dto.ts#Find.Body', [create, find], 'second', '@shop/kit.ts')).not.toBe(was);
    const alone = (id: string, entry: TypeEntry): string => inputOf({ [id]: entry }, {}, [id, 'string']);
    expect(alone('type:kit#Body@src/order.dto.ts#Find.Body', find)).toBe(alone('type:kit#Body', find));
  });

  it('is the same however what is read as what is listed, and in a file of another name, and is another where that is (R262)', () => {
    const [row, base] = [TYPES['type:shop#Row'] as TypeEntry, TYPES['type:shop#Base'] as TypeEntry];
    const readAs = (file: string, pairs: (ids: readonly [string, string]) => unknown[][]): string => {
      const ids = [`type:kit#Row@${file}`, `type:kit#Base@${file}`] as const;
      return comparedInput((id) => ({ ...TYPES, [ids[0]]: row, [ids[1]]: base })[id], REFS, REFS.map((ref) => endOf(ref)), {}, pairs(ids));
    };
    const was = readAs('src/a.ts', ([a, b]) => [[[a, 'type:shop#Row'], [b, 'type:shop#Base']], [`${a}@orders`]]);
    expect(readAs('src/b.ts', ([a, b]) => [[[b, 'type:shop#Base'], [a, 'type:shop#Row']], [`${a}@orders`]])).toBe(was);
    expect(readAs('src/a.ts', ([a, b]) => [[[a, 'type:shop#Row'], [b, 'type:shop#Base']], [`${a}@web`]])).not.toBe(was);
    expect(readAs('src/a.ts', ([a]) => [[[a, 'type:shop#Row']], [`${a}@orders`]])).not.toBe(was);
    // What stands in one list is not what stands in another.
    expect(readAs('src/a.ts', ([a, b]) => [[`${a}@orders`], [[a, 'type:shop#Row'], [b, 'type:shop#Base']]])).not.toBe(was);
  });

  it('tells two types of one name and one shape apart, which may differ in what no hash of a shape has', () => {
    const [here, there] = ['type:shop#Row', 'type:shop#Row@src/b.ts'];
    const row = object('Row', [field('id', 'string')]);
    const rows: TypeRegistry = { [here]: row, [there]: { ...row, meta: { refusesUndeclared: true } } };
    const top = (last: string): string => inputOf({ ...rows, 'type:shop#Top': object('Top', [field('a', here), field('b', there), field('c', last)], rows) }, {}, ['type:shop#Top', 'string']);
    expect(top(here)).not.toBe(top(there));
  });

  it('has all that an end may be, whoever says it, and is another where one of it is', () => {
    const may = (...known: string[]): string => inputOf(TYPES, {}, ['object', 'string'], [endOf('object', { behind: { '': 'a hash of them' }, may: { '': known.map((each) => ({ known: each })) } }), endOf('string')]);
    const [row, under] = ['Record<string,type:shop#Row>', 'Record<string,type:shop#Under>'];
    expect(may(row, under)).toBe(may(under, row));
    expect(may(row, under)).not.toBe(may(row));
    // Another form of the same types, which no entry tells of.
    expect(may(row, under)).not.toBe(may('type:shop#Row[]', under));
    const changed = withEntry('type:shop#Under', (entry) => ({ ...entry, fields: [field('sku', 'number')] }));
    const ends = [endOf('object', { may: { '': [{ known: row }, { known: under }] } }), endOf('string')];
    expect(inputOf(changed, {}, ['object', 'string'], ends)).not.toBe(inputOf(TYPES, {}, ['object', 'string'], ends));
  });
});

/** Every key the `meta` of an entry can hold: two values of it that a comparison can tell apart, or that it cannot. */
const DIFFER: Readonly<Record<string, readonly [unknown, unknown]>> = {
  annotationsUnseen: [['shop'], ['web']],
  behind: [{ at: 'a' }, { at: 'b' }],
  buildAgain: [['shop'], ['web']],
  declaredBy:['protobuf', 'json-schema'],
  extends: [['type:shop#Base'], []],
  index: ['string', 'number'],
  known: [{ fields: { id: "'a'" } }, { fields: { id: "'b'" } }],
  knownHash: ['a', 'b'],
  leadsToUnread: [true, false],
  oneofArm: [['a'], ['b']],
  open: [true, false],
  package: ['express', 'koa'],
  plain: [{ in: ['shop'], fields: [field('id', 'string')] }, { in: ['shop'], fields: [field('id', 'number')] }],
  protoEnum: ['a.B', 'a.C'],
  protoFieldNames: ['proto', 'json'],
  protoMessage: ['a.B', 'a.C'],
  readFrom: ['shop', 'web'],
  readings: [[{ in: ['web'], type: object('Row', [field('id', 'string')]) }], [{ in: ['web'], type: object('Row', [field('id', 'number')]) }]],
  refusesUndeclared: [true, false],
  sharedPackage: ['@shop/a', '@shop/b'],
  typeArgs: [['string', 'number'], ['number', 'string']],
  unread: ['one reason', 'another'],
  unreadParts: [['type:shop#Base'], ['type:shop#Under']],
  uses: [[{ at: 'src/a.ts:f', as: '0', known: "'a'" }], [{ at: 'src/a.ts:f', as: '0', known: "'b'" }]],
  versions: [[{ repo: 'web', hash: 'a' }], [{ repo: 'web', hash: 'b' }]],
  wireShape: [true, false],
  // What no reader here writes yet.
  'a key nobody knows': [1, 2],
};
const ALIKE: Readonly<Record<string, readonly [unknown, unknown]>> = {
  annotationsUnseen: [['shop', 'web'], ['web', 'shop']],
  buildAgain: [['shop', 'web'], ['web', 'shop']],
  declKind: ['interface', 'type'],
  declared: [
    { shape: 'a', text: 'a', file: 'src/a.ts', at: 'orders/src/a.ts', package: '../kit', reading: 'a', takenBy: ['shop', 'web'], behind: { of: 'a', in: ['shop', 'web'], states: ['a', 'b'], plain: ['web', 'shop'] } },
    { shape: 'a', text: 'b', file: 'src/b.ts', at: 'orders/src/b.ts', package: '../tools', reading: 'b', takenBy: ['web', 'shop'], behind: { of: 'b', in: ['web', 'shop'], states: ['c', 'd'], plain: ['shop', 'web'] } },
  ],
  exported: [true, false],
  index: ['string | null', 'null | string'],
  known: [{ added: [field('a', 'string'), field('b', 'string')], members: ['string', 'null'] }, { added: [field('b', 'string'), field('a', 'string')], members: ['null', 'string'] }],
  plain: [{ in: ['shop', 'web'], fields: [field('a', 'string'), field('b', 'string')] }, { in: ['web', 'shop'], fields: [field('b', 'string'), field('a', 'string')] }],
  readings: [
    [{ in: ['web', 'admin'], type: { ...object('Row', [field('a', 'string'), field('b', 'string')]), declaredIn: 'kit#src/a.ts' } }, { in: ['pos'], type: object('Row', []) }],
    [{ in: ['pos'], type: object('Row', []) }, { in: ['admin', 'web'], type: { ...object('Row', [field('b', 'string'), field('a', 'string')]), declaredIn: 'kit#src/b.ts' } }],
  ],
  unreadParts: [['type:shop#Base', 'type:shop#Under'], ['type:shop#Under', 'type:shop#Base']],
  uses: [[{ at: 'src/a.ts:f', as: '0', calls: ['1:2'], known: "'a'" }], [{ at: 'src/b.ts:g', as: '0', calls: ['3:4'], known: "'a'" }]],
  versions: [[{ repo: 'web', hash: 'a' }], [{ repo: 'admin', hash: 'a' }]],
};

/** Every key of a field's `meta`, all of which stay in. */
const OF_FIELDS = 'acceptedNames annotationsUnseen converts exclude expose exposeAs oneof optionalBy protoForm protoName protoPresence sourceName transform typeFn unread validateNested validators'.split(' ');

describe('the meta of an entry in it', () => {
  it.each(Object.entries(DIFFER))('has %s', (key, [one, other]) => {
    expect(inputOf(withMeta(key, one))).not.toBe(inputOf(withMeta(key, other)));
  });

  it.each(Object.entries(ALIKE))('has nothing in %s that says where or in which order', (key, [one, other]) => {
    expect(inputOf(withMeta(key, one))).toBe(inputOf(withMeta(key, other)));
  });

  it.each<[string, unknown, unknown]>([
    ['shape', 'a', 'b'],
    ['called', 'Create.Body', 'Find.Body'],
    ['annotated', true, undefined],
    ['unseen', true, undefined],
    ['open', true, undefined],
    ['takenBy', ['web'], ['shop']],
    ['builtOf', 'web', 'shop'],
    ['behind', { in: ['web'] }, { in: ['shop'] }],
    ['behind', { in: ['web'], plain: ['web'] }, { in: ['web'] }],
  ])('has the %s a type is declared with', (key, one, other) => {
    expect(inputOf(withMeta('declared', { shape: 'a', [key]: one }))).not.toBe(inputOf(withMeta('declared', { shape: 'a', [key]: other })));
  });

  it.each(OF_FIELDS)('has %s of a field', (key) => {
    const of = (value: string): string => inputOf(withEntry('type:shop#Row', (entry) => ({ ...entry, fields: [field('id', 'string', false, { [key]: value })] })));
    expect(of('a')).not.toBe(of('b'));
  });

  it('is said of every key that a reader writes', () => {
    const fixtures = join(import.meta.dirname, '..', '..', '..', 'fixtures');
    const [ofEntries, ofFields] = [new Set<string>(Object.keys(META_RULES)), new Set<string>()];
    for (const name of readdirSync(fixtures)) {
      const file = join(fixtures, name, 'expected.project-graph.json');
      if (!existsSync(file)) continue;
      const { types = {} } = JSON.parse(readFileSync(file, 'utf8')) as { types?: TypeRegistry };
      for (const { meta, fields } of Object.values(types)) {
        for (const key of Object.keys(meta ?? {})) ofEntries.add(key);
        for (const each of fields ?? []) for (const key of Object.keys(each.meta ?? {})) ofFields.add(key);
      }
    }
    expect(ofEntries.size).toBeGreaterThan(20);
    expect([...ofEntries].filter((key) => DIFFER[key] === undefined && ALIKE[key] === undefined)).toEqual([]);
    expect([...ofFields].filter((key) => !OF_FIELDS.includes(key))).toEqual([]);
  });
});
