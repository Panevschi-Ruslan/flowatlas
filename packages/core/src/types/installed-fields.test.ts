import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import type { Unresolved } from '../model/graph.js';
import { createProject } from '../project.js';
import { TypeCollector } from './collector.js';
import { MOST_INSTALLED_FIELDS, unreadPackagesOf } from './installed-fields.js';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const attributes = (count: number): string => Array.from({ length: count }, (_, at) => `a${at}?: string;`).join(' ');

interface Asked {
  readonly fields?: number;
  readonly listed?: readonly string[];
  readonly own?: string;
  readonly isRead?: boolean;
  /** What the installed package has beside its attributes. */
  readonly kit?: string;
}

/** What is read of the type `Asked` of a package of the repository, whose service is asked for it. */
const read = (ui: string, { fields = MOST_INSTALLED_FIELDS + 1, listed = [], own = '', isRead = true, kit = '' }: Asked = {}) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-installed-fields-')));
  made.push(root);
  const files = {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'package.json': '{"name":"shop","private":true}',
    'node_modules/kit/package.json': '{"name":"kit","version":"1.0.0","types":"index.d.ts"}',
    'node_modules/kit/index.d.ts': `export interface Attributes<T> { ${attributes(fields)} }\nexport interface Elements { button: Attributes<string>; }\nexport type PropsOf<K extends keyof Elements> = K extends keyof Elements ? Elements[K] : never;\n${kit}`,
    'packages/ui/package.json': '{"name":"@shop/ui","main":"./index.ts"}',
    'packages/ui/index.ts': `import type { Attributes, PropsOf } from 'kit';\n${ui}\n`,
    'apps/web/package.json': '{"name":"web"}',
    'apps/web/tsconfig.json': '{"compilerOptions":{"strict":true,"module":"commonjs","moduleResolution":"node"}}',
    'apps/web/src/api.ts': `import type { Asked, Props } from '../../../packages/ui/index';\nimport type { Attributes } from 'kit';\n${own === '' ? '' : `${own}\n`}export declare function one(): ${own === '' ? 'Asked' : 'Own'};\n`,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const repoDir = join(root, 'apps/web');
  const project = createProject({ rootDir: repoDir, sharedPackages: listed, ...(isRead ? { localPackages: { services: [repoDir] } } : {}) });
  const builder = new GraphBuilder({ repo: 'web', generatedAt: '2026-01-01T00:00:00.000Z' });
  const rows: Unresolved[] = [];
  const collector = new TypeCollector({ builder, repo: 'web', repoDir, sharedPackages: listed, report: (row) => rows.push(row) });
  const fn = project.getSourceFileOrThrow('api.ts').getFunctionOrThrow('one');
  const ref = collector.collectType(fn.getReturnType(), fn);
  collector.finalize();
  const { types } = builder.build();
  const entry = types[ref];
  return { ref, types, rows, entry, names: (entry?.fields ?? []).map(({ name }) => name) };
};

const PROPS = 'export interface Props extends Attributes<string> { tone: string }\n';
const LEFT_OUT = /^type:kit#fields_[0-9a-f]{12}$/;
const parts = (entry: ReturnType<typeof read>['entry']): unknown => entry?.meta?.['unreadParts'];

describe('a type of a local package with fields of an installed one (R256)', () => {
  const EXTENDS = 'export interface Asked extends Attributes<string> { tone: string }';

  it('has them all where they are 64', () => {
    const { names, entry, rows } = read(EXTENDS, { fields: 64 });
    expect(names).toHaveLength(65);
    expect(entry?.meta?.['open']).toBeUndefined();
    expect(rows.filter(({ reason }) => reason === 'type-unread')).toEqual([]);
  });

  it('has its own alone where they are 65, is open, and says of which package the rest is', () => {
    const { names, entry, types, rows } = read(EXTENDS, { fields: 65 });
    expect(names).toEqual(['tone']);
    expect(entry).toMatchObject({ kind: 'object', meta: { open: true, unreadParts: [expect.stringMatching(LEFT_OUT)] } });
    expect(types[(parts(entry) as string[])[0] as string]).toMatchObject({ kind: 'external', declaredIn: 'kit' });
    expect(unreadPackagesOf(entry)).toEqual({ packages: ['kit'], list: ['@shop/ui'] });
    expect(rows.filter(({ reason }) => reason === 'type-unread')).toEqual([
      {
        file: '../../packages/ui/index.ts',
        line: 2,
        reason: 'type-unread',
        hint: 'Asked has more than 64 fields of kit, which are not read, so only the other fields are compared. List @shop/ui in sharedPackages to have them read.',
        symbol: 'kit',
        level: 'info',
        sites: 1,
      },
    ]);
  });

  it.each([
    ['of a list less one', "export interface Asked extends Omit<Attributes<string>, 'a1'> { tone: string }", ['tone']],
    ['of an element, by its name', "export interface Asked extends PropsOf<'button'> { tone: string }", ['tone']],
    ['in two parts', "export type Asked = Omit<Attributes<string>, 'a1'> & { tone: string };", ['tone']],
    ['with one written again', 'export interface Asked extends Attributes<string> { tone: string; a3: string }', ['tone', 'a3']],
    ['with one written again in a part', "export type Asked = Omit<Attributes<string>, 'a1'> & { a3: string };", ['a3']],
    ['of a class', 'export interface Asked extends Attributes<string> {}\nexport class Asked { tone!: string }', ['tone']],
    ['of its own argument', 'export interface Row<T> extends Attributes<T> { value: T }\nexport interface Asked extends Row<string> { tone: string }', ['tone', 'value']],
  ])('counts them by where they are declared: %s', (_, ui, own) => {
    const { names, entry } = read(ui, { fields: 67 });
    expect(names).toEqual(own);
    expect(parts(entry)).toEqual([expect.stringMatching(LEFT_OUT)]);
  });

  it.each([
    ['a mapped type', `${PROPS}export type Asked = { [K in keyof Props]: string };`, /^\{tone:string\}&type:kit#fields_\w{12}$/],
    ['a language type over it', `${PROPS}export type Asked = Partial<Props>;`, /^\{tone\?:string\}&type:kit#fields_\w{12}$/],
    ['nothing of its own', "export type Asked = Omit<Attributes<string>, 'a1'>;", LEFT_OUT],
  ])('writes the same in place: %s', (_, ui, written) => {
    expect(read(ui, { fields: 66 }).ref).toMatch(written);
  });

  it('does so within a type of the package', () => {
    const { entry } = read("export interface Asked { inner: Omit<Attributes<string>, 'a1'>; id: string }", { fields: 66 });
    expect(entry?.fields?.map(({ name, type }) => [name, type])).toEqual([['inner', expect.stringMatching(LEFT_OUT)], ['id', 'string']]);
    expect(entry?.meta?.['open']).toBeUndefined();
  });

  it('counts none that a part has which is not read anyway', () => {
    const { entry } = read('export type Asked = Attributes<string> & { tone: string };');
    expect(parts(entry)).toEqual(['type:kit#Attributes<string>']);
    expect(unreadPackagesOf(entry)?.list).toEqual(['kit']);
  });

  it('stands under another name, and has another hash, once one of them is another', () => {
    const [one, other, same] = ["'a1'", "'a2'", "'a1'"].map((left) => read(`export interface Asked extends Omit<Attributes<string>, ${left}> { tone: string }`, { fields: 66 }).entry);
    expect(one?.structuralHash).not.toBe(other?.structuralHash);
    expect(parts(one)).not.toEqual(parts(other));
    expect(parts(one)).toEqual(parts(same));
    const typed = (type: string): unknown => parts(read(EXTENDS, { kit: `export interface Attributes<T> { held?: T; more?: ${type} }` }).entry);
    expect(typed("'x' | 'y'")).toEqual(typed("'y' | 'x'"));
    expect(typed("'x' | 'y'")).not.toEqual(typed("'x' | 'z'"));
  });

  it('says the same of it in another folder, whatever the checker writes a type by', () => {
    for (const kit of ["export interface Attributes<T> { held?: T; more?: typeof import('./index') }", "export interface Attributes<T> { held?: T; more?: import('./index').Elements }"]) {
      const [here, there] = [read(EXTENDS, { kit }), read(EXTENDS, { kit })];
      expect(parts(here.entry)).toEqual(parts(there.entry));
      expect(JSON.stringify(here.types)).toBe(JSON.stringify(there.types));
    }
    // A module of the repository, which no `node_modules` is in the path of.
    const own = EXTENDS.replace('<string>', "<typeof import('./index')>");
    const kit = 'export interface Attributes<T> { held?: T }';
    expect(parts(read(own, { kit }).entry)).toEqual(parts(read(own, { kit }).entry));
  });

  it('is said once, with how many types it is of', () => {
    const { rows } = read(`${PROPS}export interface Asked extends Attributes<string> { inner: Props }`);
    expect(rows.filter(({ reason }) => reason === 'type-unread').map(({ hint, sites, line }) => [hint?.split(' have ')[0], sites, line])).toEqual([['Props and 1 more type of @shop/ui', 2, 2]]);
  });

  it('has them all where either package is listed', () => {
    for (const listed of ['@shop/ui', 'kit']) expect(read(EXTENDS, { listed: [listed] }).names).toHaveLength(66);
  });

  it('leaves the types of the service itself as they are', () => {
    expect(read('export interface Asked { id: string }\nexport interface Props { id: string }', { own: 'interface Own extends Attributes<string> { tone: string }' }).names).toHaveLength(66);
    const { names } = read(`${PROPS}export type Asked = Props;`, { own: 'interface Own extends Props { more: string }' });
    expect(names).toHaveLength(67);
  });

  it('is a name alone where local packages are not read', () => {
    expect(read(EXTENDS, { isRead: false }).entry).toMatchObject({ kind: 'external' });
  });
});

describe('a type of a local package with methods alone (R256)', () => {
  const METHODS = 'export interface Asked { json(body: unknown): void }';

  it('is open, for no field of it is known', () => {
    const { entry } = read(METHODS);
    expect(entry).toMatchObject({ kind: 'object', fields: [], meta: { open: true } });
  });

  it('is not where it has a field, or its package is listed', () => {
    expect(read('export interface Asked { json(): void; id: string }').entry?.meta?.['open']).toBeUndefined();
    expect(read(METHODS, { listed: ['@shop/ui'] }).entry?.meta?.['open']).toBeUndefined();
  });
});
