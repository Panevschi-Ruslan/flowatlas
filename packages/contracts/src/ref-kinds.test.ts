import { KNOWN_HASH_META, KNOWN_META, parseTypeRef, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffRefs } from './compare.js';
import { placeIn } from './places.js';
import { field, object } from './test-graph.js';

/**
 * Every form a reference to a named type can have, declared alike in two
 * repositories (R259). The text of each has the id of its own repository in it,
 * so two that say the same are never equal as text: whatever compares them has
 * to go to the type itself.
 */
type Form = readonly [name: string, ref: (leaf: string) => string, at: string | undefined];

const FORMS: readonly Form[] = [
  ['id', (leaf) => leaf, ''],
  ['array', (leaf) => `${leaf}[]`, '[]'],
  ['array of arrays', (leaf) => `${leaf}[][]`, '[][]'],
  ['union with nothing', (leaf) => `${leaf}|null`, ''],
  ['union of shapes', (leaf) => `${leaf}|{other:string}`, ''],
  // A choice of a shape and a value is wrong as a whole, and not at a field.
  ['union with a value', (leaf) => `${leaf}|string`, undefined],
  ['intersection', (leaf) => `${leaf}&{other:string}`, ''],
  ['intersection with a choice', (leaf) => `(${leaf}|{more:string})&{other:string}`, ''],
  ['object', (leaf) => `{in:${leaf}}`, 'in'],
  ['tuple', (leaf) => `[string,${leaf}]`, '[1]'],
  ['tuple in an array', (leaf) => `[string,${leaf}][]`, '[][1]'],
  ['array in a tuple', (leaf) => `[${leaf}[]]`, '[0][]'],
  ['tuple of two', (leaf) => `[${leaf},${leaf}]`, '[0]'],
  ['tuple with a rest', (leaf) => `[string,...${leaf}[]]`, '[]'],
  ['tuple with a rest in front', (leaf) => `[...${leaf}[],string]`, '[]'],
  ['tuple with an optional place', (leaf) => `[string,${leaf}|undefined]`, '[1]'],
  ['tuple in an object', (leaf) => `{in:[${leaf}]}`, 'in[0]'],
  ['tuple or nothing', (leaf) => `[${leaf}]|null`, '[0]'],
  ['promise', (leaf) => `Promise<${leaf}>`, ''],
  ['promise of an array', (leaf) => `Promise<${leaf}[]>`, '[]'],
  ['iterable', (leaf) => `Iterable<${leaf}>`, '[]'],
  ['map of the language', (leaf) => `ReadonlyMap<string,${leaf}>`, '*'],
  ['record', (leaf) => `Record<string,${leaf}>`, '*'],
  ['record of arrays', (leaf) => `Record<string,${leaf}[]>`, '*[]'],
  ['record in a record', (leaf) => `Record<string,Record<string,${leaf}>>`, '*.*'],
  ['record and a shape', (leaf) => `Record<string,${leaf}>&{id:string}`, '*'],
];

const LEAF = 'Leaf';

const typeOf = (repo: string, name: string, entry: TypeEntry): TypeRegistry => ({ [`type:${repo}#${name}`]: { ...entry, declaredIn: `${repo}#src/types.ts` } });

const holds = (repo: string, leaf: readonly string[], more: (id: string, own: TypeRegistry) => TypeRegistry = () => ({})): TypeRegistry => {
  const own = typeOf(repo, LEAF, object(LEAF, leaf.map((name) => field(name, 'string'))));
  return { ...own, ...more(`type:${repo}#${LEAF}`, own) };
};

const said = (types: TypeRegistry, sent: string, wanted: string, isWhole: boolean): string[] =>
  diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => types[id], { isWhole }).diffs.map(({ kind, path }) => `${kind} ${path}`);

/** What is said of a field `more` that is asked for in what a form holds, where the form is under `field`. */
const missingAt = (at: string | undefined, under = ''): string => (at === undefined ? `type_mismatch ${under}` : `missing_required ${placeIn(placeIn(under, at), 'more')}`);

describe.each([
  ['to its end', true],
  ['as deep as asked', false],
])('a reference to a named type, compared %s (R259)', (_, isWhole) => {
  const compare = (refOf: (leaf: string) => string, web: readonly string[], orders: readonly string[]): string[] =>
    said({ ...holds('web', web), ...holds('orders', orders) }, refOf(`type:orders#${LEAF}`), refOf(`type:web#${LEAF}`), isWhole);

  it.each(FORMS)('has no finding where both declare it alike: %s', (_name, refOf) => {
    expect(compare(refOf, ['deep'], ['deep'])).toEqual([]);
  });

  it.each(FORMS)('has a finding where one asks for more: %s', (_name, refOf, at) => {
    expect(compare(refOf, ['deep', 'more'], ['deep'])).toContain(missingAt(at));
  });

  it.each(FORMS)('and in a field of another type: %s', (_name, refOf, at) => {
    const inside = (repo: string, leaf: readonly string[]): TypeRegistry => holds(repo, leaf, (id, own) => typeOf(repo, 'Top', object('Top', [field('by', refOf(id))], own)));
    const compareTop = (web: readonly string[]): string[] => said({ ...inside('web', web), ...inside('orders', ['deep']) }, 'type:orders#Top', 'type:web#Top', isWhole);
    expect(compareTop(['deep'])).toEqual([]);
    expect(compareTop(['deep', 'more'])).toContain(missingAt(at, 'by'));
  });

  it('reads what an entry has beside its text', () => {
    const known = (repo: string, leaf: readonly string[]): TypeRegistry =>
      holds(repo, leaf, (id) => ({
        ...typeOf(repo, 'Top', { ...object('Top', [field('by', 'object')]), meta: { [KNOWN_META]: { fields: { by: `Record<string,${id}>` } }, [KNOWN_HASH_META]: leaf.join() } }),
        ...typeOf(repo, 'Any', { ...object('Any', []), meta: { [KNOWN_META]: { index: id }, [KNOWN_HASH_META]: leaf.join() } }),
      }));
    const compareKnown = (name: string, web: readonly string[]): string[] => said({ ...known('web', web), ...known('orders', ['deep']) }, `type:orders#${name}`, `type:web#${name}`, isWhole);
    expect([compareKnown('Top', ['deep']), compareKnown('Any', ['deep'])]).toEqual([[], []]);
    expect(compareKnown('Top', ['deep', 'more'])).toEqual(['missing_required by.*.more']);
    expect(compareKnown('Any', ['deep', 'more'])).toEqual(['missing_required *.more']);
  });

  it.each([
    ['fewer places than are asked for', '[string]', '[string,number]', ['missing_required [1]']],
    ['more places', '[string,number]', '[string]', ['extra_field [1]']],
    ['a place that may be left out and is asked for', '[string,number|undefined]', '[string,number]', ['optionality_mismatch [1]']],
    ['a place that may be left out at the receiver', '[string]', '[string,number|undefined]', []],
    ['another type at a place', '[string,string]', '[string,number]', ['type_mismatch [1]']],
    ['a list for a tuple', 'number[]', '[number]', ['optionality_mismatch [0]']],
    ['a list of another type for a tuple', 'string[]', '[number]', ['optionality_mismatch [0]', 'type_mismatch [0]']],
    ['a tuple for a list', '[string,number]', 'string[]', ['type_mismatch [1]']],
    ['a rest for a rest of another type', '[string,...number[]]', '[string,...string[]]', ['type_mismatch []']],
    ['a place for a rest', '[string,number]', '[string,...number[]]', []],
    ['rests that stand elsewhere', '[...string[],number]', '[number,...string[]]', []],
    ['a shape for a record', '{a:number}', 'Record<string,string>', ['type_mismatch a']],
    ['a shape that fits a record', '{a:number}', 'Record<string,number>', []],
    ['a record for a shape', 'Record<string,number>', '{a:number}', []],
  ])('compares %s', (_name, sent, wanted, expected) => {
    expect(said({}, sent, wanted, isWhole)).toEqual(expected);
  });
});
