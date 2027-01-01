import { DECLARED_FILES_META, declaredOf, parseConfig, SCHEMA_VERSION, type Declared, type RepoGraph, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { linkGraphs } from './link.js';

/** A service's own class, and what another service has of it out of that service's package (R262). */
const OWN = 'type:api#Order';
const TAKEN = 'type:@shop/api#Order';
const above = (path: string): string => ['..', path].join('/');
const configOf = (repos: Record<string, string>, sharedPackages: string[] = []) => parseConfig({ services: Object.entries(repos).map(([name, repo]) => ({ name, repo, type: 'nestjs' })), sharedPackages });
const ONE = { web: './apps/web', api: './apps/api' };

const order = (declaredIn: string, declared: Partial<Declared>, fields = ['id'], name = 'Order'): TypeEntry => ({
  name,
  kind: 'object',
  declaredIn,
  structuralHash: fields.join(),
  fields: fields.map((field) => ({ name: field, type: 'string', optional: false })),
  meta: { exported: true, declared: { shape: fields.join(), text: fields.join(), ...declared } },
});
const own = (declared: Partial<Declared> = {}, file = 'src/order.ts', fields?: string[]): TypeEntry => order(`api#${file}`, { at: `apps/api/${file}`, file, annotated: true, ...declared }, fields);
const taken = (declared: Partial<Declared> = {}, file = 'src/order.ts', fields?: string[]): TypeEntry => order('@shop/api', { at: `apps/api/${file}`, file: above(`api/${file}`), ...declared }, fields);
const built = (declared: Partial<Declared> = {}, fields?: string[]): TypeEntry => {
  const { meta, ...entry } = taken({}, 'dist/order.d.ts', fields);
  const { text: _text, ...rest } = meta?.['declared'] as Declared;
  return { ...entry, meta: { ...meta, declared: { ...rest, ...declared } } };
};

/** A service's graph, with what was in each file it read. */
const graph = (repo: string, types: TypeRegistry, state = '1'): RepoGraph => {
  const files = Object.values(types).flatMap((entry) => declaredOf(entry)?.file ?? []);
  return { schemaVersion: SCHEMA_VERSION, repo, generatedAt: '2026-01-01T00:00:00.000Z', nodes: [], edges: [], types, unresolved: [], meta: { [DECLARED_FILES_META]: Object.fromEntries(files.map((file) => [file, [state]])) } };
};
const linked = (web: RepoGraph, api: RepoGraph, config = configOf(ONE)): TypeRegistry => linkGraphs([web, api], config).project.types;

describe("a service's own type that another service has too", () => {
  it('is marked as one reading by both, and says who has it', () => {
    const types = linked(graph('web', { [TAKEN]: taken() }), graph('api', { [OWN]: own() }), configOf(ONE, ['@shop/api']));
    expect(declaredOf(types[OWN])?.reading).toBeDefined();
    expect(declaredOf(types[TAKEN])?.reading).toBe(declaredOf(types[OWN])?.reading);
    expect(declaredOf(types[OWN])?.takenBy).toEqual(['web']);
  });

  it('says nothing of where it is once nobody else has it', () => {
    const types = linked(graph('web', {}), graph('api', { [OWN]: own() }));
    expect(types[OWN]?.meta).toEqual({ exported: true });
  });

  it('is no reading of the same where the file had something else in it', () => {
    const types = linked(graph('web', { [TAKEN]: taken({ shape: 'old', text: 'old' }) }, '1'), graph('api', { [OWN]: own() }, '2'), configOf(ONE, ['@shop/api']));
    expect(declaredOf(types[TAKEN])?.reading).not.toBe(declaredOf(types[OWN])?.reading);
    expect(declaredOf(types[OWN])?.takenBy).toBeUndefined();
  });

  it('is not one with a file at the same place of another repository', () => {
    const config = configOf({ web: './one/apps/web', api: './two/apps/api' }, ['@shop/api']);
    const types = linked(graph('web', { [TAKEN]: taken() }), graph('api', { [OWN]: own() }), config);
    expect(declaredOf(types[OWN])).toBeUndefined();
  });

  it('is named by neither of two versions the other services have of it, and by two states of its file', () => {
    const entryWith = (shop: string): TypeEntry | undefined => {
      const graphs = [graph('web', { [TAKEN]: taken() }), graph('api', { [OWN]: own() }), graph('shop', { [TAKEN]: taken({ shape: 'old', text: 'old' }, 'src/order.ts', ['old']) }, '2')];
      return linkGraphs(graphs, configOf({ web: './one/apps/web', api: './one/apps/api', shop }, ['@shop/api'])).project.types[TAKEN];
    };
    const [version, state] = [entryWith('./two/apps/shop'), entryWith('./one/apps/shop')];
    for (const entry of [version, state]) expect(entry?.meta?.['versions']).toHaveLength(2);
    expect(declaredOf(version)).toBeUndefined();
    expect(declaredOf(state)?.behind?.states).toHaveLength(2);
  });
});

describe('one that a service read before its file was written anew', () => {
  const later = (built: RepoGraph): RepoGraph => ({ ...built, generatedAt: '2026-01-02T00:00:00.000Z' });
  const old = { shape: 'old', text: 'old' };
  const behindOf = (types: TypeRegistry) => [TAKEN, OWN].map((id) => declaredOf(types[id])?.behind?.in);

  it('says on both readings who has to be built again', () => {
    const types = linked(graph('web', { [TAKEN]: taken(old) }, '1'), later(graph('api', { [OWN]: own() }, '2')));
    expect(behindOf(types)).toEqual([['web'], ['web']]);
    expect(declaredOf(types[TAKEN])?.behind?.of).toBe(declaredOf(types[OWN])?.behind?.of);
    expect(behindOf(linked(later(graph('web', { [TAKEN]: taken(old) }, '1')), graph('api', { [OWN]: own() }, '2')))).toEqual([['api'], ['api']]);
  });

  it('says nothing of that where the two are of one state', () => {
    expect(behindOf(linked(graph('web', { [TAKEN]: taken() }), later(graph('api', { [OWN]: own() }))))).toEqual([undefined, undefined]);
  });

  it('names both where their graphs do not tell which state is the earlier one', () => {
    const [web, api] = [graph('web', { [TAKEN]: taken(old) }, '1'), graph('api', { [OWN]: own() }, '2')];
    const both = [['api', 'web'], ['api', 'web']];
    expect(behindOf(linked(web, api))).toEqual(both);
    // One that was pulled may be of an older commit than one that was built before it.
    for (const undated of ['web', 'api']) expect(behindOf(linkGraphs([web, later(api)], configOf(ONE), { undated: [undated] }).project.types)).toEqual(both);
    expect(behindOf(linkGraphs([web, later(api)], configOf(ONE), { undated: ['other'] }).project.types)).toEqual([['web'], ['web']]);
  });

  it('says in which order the states were built, and who read no annotations', () => {
    const types = linked(graph('web', { [TAKEN]: taken(old) }, '1'), later(graph('api', { [OWN]: own() }, '2')));
    const [web, api] = [TAKEN, OWN].map((id) => declaredOf(types[id]));
    expect(web?.behind).toEqual(api?.behind);
    expect(api?.behind).toMatchObject({ states: [api?.reading, web?.reading], plain: ['web'] });
  });

  it('says nothing of that where an import in it leads each to another file, whatever is written in it', () => {
    const leading = (built: RepoGraph, state: string, to: string): RepoGraph => {
      const [file] = Object.keys(built.meta?.[DECLARED_FILES_META] as object) as [string];
      const place = above(above(`libs/${to}.ts`));
      return { ...built, meta: { [DECLARED_FILES_META]: { [file]: [state, { '@lib/money': place }], [place]: ['1'] } } };
    };
    for (const state of ['1', '2']) {
      const types = linked(leading(graph('web', { [TAKEN]: taken(old) }), '1', 'one'), later(leading(graph('api', { [OWN]: own() }), state, 'other')));
      expect(behindOf(types)).toEqual([undefined, undefined]);
    }
  });

  it('says it of no generic each gives a type of its own to', () => {
    const paged = (scope: string, entry: TypeEntry, given: string): TypeRegistry => ({ [`type:${scope}#Page<${given}>`]: { ...entry, name: 'Page', meta: { ...entry.meta, typeArgs: [given] } } });
    const behindPages = (of: (service: string) => string) => {
      const types = linked(graph('web', paged('@shop/api', taken(old), of('web')), '1'), later(graph('api', paged('api', own(), of('api')), '2')));
      return Object.values(types).map((entry) => declaredOf(entry)?.behind?.in);
    };
    expect(behindPages(() => 'string')).toEqual([['web'], ['web']]);
    expect(behindPages((service) => (service === 'web' ? 'type:@shop/api#State' : 'type:api#State'))).toEqual([undefined, undefined]);
  });

  it('is named where a listed package has both under one id, and is no version of another type of its file', () => {
    const config = configOf({ web: './apps/web', shop: './apps/shop' }, ['@shop/api']);
    const of = (one: Partial<Declared>, other: Partial<Declared>, state: string) =>
      linkGraphs([graph('web', { [TAKEN]: taken(one) }), later(graph('shop', { [TAKEN]: taken(other, 'src/order.ts', ['id', 'due']) }, state))], config).project.types[TAKEN]?.meta;
    expect(of(old, {}, '2')).toMatchObject({ buildAgain: ['web'], versions: [{}, {}] });
    const graphs = [graph('web', { [TAKEN]: taken(old) }), later(graph('shop', { [TAKEN]: taken({}, 'src/order.ts', ['id', 'due']) }, '2'))];
    for (const each of [graphs, [...graphs].reverse()]) {
      const entry = linkGraphs(each, config).project.types[TAKEN];
      expect(entry?.fields).toHaveLength(2);
      // Its own service may have read a third state, and is told by this that it is the same class.
      expect(declaredOf(entry)?.behind).toMatchObject({ in: ['web'] });
    }
    const apart = of({ ...old, called: 'Create.Order' }, { called: 'Find.Order' }, '1');
    expect(apart?.['versions']).toBeUndefined();
    expect(apart?.['readings']).toHaveLength(1);
  });

  it('is three types where two of one name are in one file and a third is in another', () => {
    const repos = { web: './apps/web', shop: './apps/shop', stock: './apps/stock' };
    const read = (repo: string, called: string, file: string) => {
      const text = `${called} ${file}`;
      return graph(repo, { [TAKEN]: taken({ called, shape: text, text, package: above('api') }, file, [called]) });
    };
    const graphs = [read('web', 'Create.Order', 'src/order.ts'), read('shop', 'Find.Order', 'src/order.ts'), read('stock', 'Create.Order', 'src/old.ts')];
    const meta = linkGraphs(graphs, configOf(repos, ['@shop/api'])).project.types[TAKEN]?.meta;
    expect(meta?.['readings']).toHaveLength(2);
    expect(meta?.['versions']).toBeUndefined();
  });

  it('is two generics where each service gives one of two types of a name to it', () => {
    const paged = 'type:@shop/api#Page<type:@shop/api#Order>';
    const read = (repo: string, called: string, fields: string[]) => {
      const said = { shape: called, text: called, package: above('api') };
      const { meta, ...page } = taken(said, 'src/page.ts', fields);
      return graph(repo, { [TAKEN]: taken({ ...said, called }, 'src/order.ts', fields), [paged]: { ...page, name: 'Page', meta: { ...meta, typeArgs: [TAKEN] } } });
    };
    const types = linkGraphs([read('web', 'Create.Order', ['id', 'due']), read('shop', 'Find.Order', ['id'])], configOf({ web: './apps/web', shop: './apps/shop' })).project.types;
    expect([types[TAKEN], types[paged]].map((entry) => (entry?.meta?.['readings'] as unknown[] | undefined)?.length)).toEqual([1, 1]);
  });
});

describe('one of two types of a name', () => {
  it('names the services that have it whatever id each gave it', () => {
    const second = 'type:api#Order@src/order.ts#Find.Order';
    const types = linked(graph('web', { [TAKEN]: taken({ called: 'Find.Order' }) }), graph('api', { [OWN]: own({ called: 'Create.Order' }), [second]: own({ called: 'Find.Order' }) }));
    expect(declaredOf(types[second])?.takenBy).toEqual(['web']);
    expect(declaredOf(types[OWN])).toBeUndefined();
  });

  it('names them too where it is of no service, and each has it as its own', () => {
    const file = above(above('libs/order.ts'));
    const read = (scope: string, called: string, annotated?: true) => order(scope, { at: 'libs/order.ts', file, called, ...(annotated === undefined ? {} : { annotated }) });
    const second = 'type:api#Order@../../libs/order.ts#Find.Order';
    const types = linked(graph('web', { 'type:web#Order': read('web', 'Find.Order') }), graph('api', { [OWN]: read('api', 'Create.Order', true), [second]: read('api', 'Find.Order', true) }));
    expect([OWN, second].map((id) => declaredOf(types[id])?.takenBy)).toEqual([undefined, ['web']]);
  });
});

describe('one out of what was built of the service', () => {
  const of = (entry: TypeEntry, api: TypeRegistry): TypeEntry | undefined => linked(graph('web', { [TAKEN]: entry }), graph('api', api), configOf(ONE, ['@shop/api']))[TAKEN];

  it('is the one the service has where that is of the same shape', () => {
    expect(declaredOf(of(built(), { [OWN]: own() }))).toMatchObject({ at: 'apps/api/src/order.ts', builtOf: 'api' });
  });

  it.each([
    ['of another shape', built({}, ['id', 'gone']), { [OWN]: own() }],
    ['of a shape not read to its end', built({ open: true }), { [OWN]: own() }],
    ['of a name the service has twice', built(), { [OWN]: own(), 'type:api#Order@src/old.ts': own({}, 'src/old.ts') }],
  ])('is another version, or not known, where it is %s', (_name, entry, api) => {
    expect(declaredOf(of(entry, api))).toMatchObject({ at: 'apps/api/dist/order.d.ts', builtOf: 'api' });
  });
});
