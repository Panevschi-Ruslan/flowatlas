import { DECLARED_FILES_META, parseConfig, READ_FROM_META, readingsOf, SCHEMA_VERSION, UNSEEN_META, type RepoGraph, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffGraphs } from './diff/diff-graphs.js';
import { shapeWriter, typesReadBy } from './document/write-shapes.js';
import { linkGraphs } from './link.js';

/** The types of a package of the repository that no configuration lists, out of what each service read of them (R256). */
const ID = 'type:@shop/contracts#Item';
const CART = 'type:@shop/contracts#Cart';
const above = (path: string): string => ['..', '..', path].join('/');
const FOLDER = above('packages/contracts');

const configOf = (repos: Record<string, string>, sharedPackages: string[] = []) => parseConfig({ services: Object.entries(repos).map(([name, repo]) => ({ name, repo, type: 'nestjs' })), sharedPackages });
const ONE = { web: './apps/web', api: './apps/api' };

const item = (field: string, file: string, declared: object = {}): TypeEntry => ({
  name: 'Item',
  kind: 'object',
  declaredIn: '@shop/contracts',
  structuralHash: field,
  fields: [{ name: field, type: 'string', optional: false }],
  meta: { declared: { shape: field, text: field, file: above(`packages/contracts/src/${file}.ts`), package: FOLDER, ...declared } },
});
const byName: TypeEntry = { name: 'Item', kind: 'external', declaredIn: '@shop/contracts', structuralHash: 'name', meta: { package: '@shop/contracts' } };
const graph = (repo: string, types: TypeRegistry): RepoGraph => {
  const files = Object.values(types).flatMap(({ meta }) => (meta?.['declared'] as { file?: string } | undefined)?.file ?? []);
  return { schemaVersion: SCHEMA_VERSION, repo, generatedAt: '2026-01-01T00:00:00.000Z', nodes: [], edges: [], types, unresolved: [], meta: { [DECLARED_FILES_META]: Object.fromEntries(files.map((file) => [file, ['1']])) } };
};
const linked = (web: TypeRegistry, api: TypeRegistry, config = configOf(ONE)) => linkGraphs([graph('web', web), graph('api', api)], config).project;
const others = (entry: TypeEntry | undefined): unknown => readingsOf(entry).map((other) => [other.in, other.type.structuralHash]);

describe('one id for two types of a package nothing lists', () => {
  it('has the one of each service, whichever is linked first, and is no version of the other', () => {
    const project = linked({ [ID]: item('price', 'catalog') }, { [ID]: item('place', 'stock') });
    const entry = project.types[ID];
    expect([entry?.structuralHash, others(entry), entry?.meta?.['versions']]).toEqual(['price', [[['api'], 'place']], undefined]);
  });

  it('is one where both read one file', () => {
    const entry = linked({ [ID]: item('price', 'catalog') }, { [ID]: item('price', 'catalog') }).types[ID];
    expect([entry?.structuralHash, others(entry)]).toEqual(['price', []]);
  });

  it('is two in two repositories, and two versions of one where the configuration says it is one', () => {
    const two = { web: './one/apps/web', api: './two/apps/api' };
    const types: [TypeRegistry, TypeRegistry] = [{ [ID]: item('price', 'item') }, { [ID]: item('place', 'item') }];
    expect(others(linked(...types, configOf(two)).types[ID])).toEqual([[['api'], 'place']]);
    const listed = linked(...types, configOf(two, ['@shop/contracts'])).types[ID];
    expect([others(listed), listed?.meta?.['versions']]).toEqual([[], [expect.anything(), expect.anything()]]);
  });

  it('has the fields where one graph has the name alone, and says which service that is', () => {
    for (const entry of [linked({ [ID]: byName }, { [ID]: item('price', 'item') }).types[ID], linked({ [ID]: item('price', 'item') }, { [ID]: byName }).types[ID]]) {
      expect(entry?.structuralHash).toBe('price');
      expect(readingsOf(entry).map(({ type }) => type.kind)).toEqual(['external']);
    }
  });

  it('says of a type that has it whose of the two it means', () => {
    const cart = (hash: string): TypeEntry => ({ ...item('item', 'cart'), name: 'Cart', structuralHash: hash, fields: [{ name: 'item', type: ID, optional: false }] });
    const project = linked({ [ID]: item('price', 'catalog'), [CART]: cart('c') }, { [ID]: item('place', 'stock') });
    expect(project.types[CART]?.meta?.[READ_FROM_META]).toBe('web');
  });

  it('says so too where only what is known beside the text, a base or any other key leads to it (R259)', () => {
    const plain: TypeEntry = { ...item('item', 'cart'), name: 'Cart', structuralHash: 'c', fields: [{ name: 'item', type: 'object', optional: false }] };
    for (const more of [{ known: { fields: { item: ID } } }, { known: { index: ID } }, { index: ID }, { extends: [ID] }]) {
      const project = linked({ [ID]: item('price', 'catalog'), [CART]: { ...plain, meta: { ...plain.meta, ...more } } }, { [ID]: item('place', 'stock') });
      expect([more, project.types[CART]?.meta?.[READ_FROM_META]]).toEqual([more, 'web']);
    }
  });

  it('says which service read a class whose annotations its build does not show, unless another read them', () => {
    const built = item('price', 'item', { unseen: true });
    expect(linked({ [ID]: item('price', 'item') }, { [ID]: built }).types[ID]?.meta?.[UNSEEN_META]).toEqual(['api']);
    expect(linked({ [ID]: item('price', 'item', { annotated: true }) }, { [ID]: built }).types[ID]?.meta?.[UNSEEN_META]).toBeUndefined();
  });

  it('is written into the document of a service as that one has it', () => {
    const { types } = linked({ [ID]: item('price', 'catalog') }, { [ID]: item('place', 'stock') });
    const written = (service: string): string => {
      const writer = shapeWriter(typesReadBy({ type: (id) => types[id] }, service), [{ ref: ID, side: 'receiver' }]);
      return JSON.stringify(writer.finish(writer.schemaOf(ID, 'receiver')).components);
    };
    expect(written('web')).toContain('price');
    expect(written('web')).not.toContain('place');
    expect(written('api')).toContain('place');
  });
});

describe('a diff of such an id', () => {
  const base = linked({ [ID]: item('price', 'catalog') }, { [ID]: item('place', 'stock') });
  it('compares the type of each service with its own before', () => {
    expect(diffGraphs(base, base).types.changed).toEqual([]);
    const head = linked({ [ID]: item('price', 'catalog') }, { [ID]: item('row', 'stock') });
    const [changed] = diffGraphs(base, head).types.changed;
    expect([changed?.baseHash, changed?.headHash]).toEqual(['place', 'row']);
  });
});
