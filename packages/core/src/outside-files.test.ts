import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GraphBuilder } from './builder.js';
import type { TypeEntry, TypeRegistry } from './model/types.js';
import { outsideFilesRead, outsideOf, outsideRows } from './outside-files.js';
import { createProject } from './project.js';
import { TypeCollector } from './types/collector.js';
import { declaredOf, isSameDeclaration } from './types/declared.js';
import { forgetCheckouts } from './upward-walk.js';
import { forgetWorkspaces } from './workspace.js';

let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-outside-')));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  forgetCheckouts();
  forgetWorkspaces();
});

const above = (path: string): string => ['..', '..', path].join('/');

/** A checkout holding one service in `apps/orders`, whose only source file is given. */
const inRepository = (source: string, files: Record<string, string>, manifest: Record<string, unknown> = { name: 'orders' }): string => {
  const all = { '.git/HEAD': '', 'apps/orders/package.json': JSON.stringify(manifest), 'apps/orders/app.ts': source, ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return join(root, 'apps/orders');
};

const outside = (...given: Parameters<typeof inRepository>): ReturnType<typeof outsideOf> => {
  const rootDir = inRepository(...given);
  return outsideOf(createProject({ rootDir }), rootDir);
};

describe('what a service reaches outside its own code (R235)', () => {
  it('is nothing where it imports nothing, or types alone', () => {
    expect(outside('export const a = 1;\n', {})).toBeUndefined();
    expect(outside(`import type { Item } from '${above('lib/item')}';\nexport const a = (item: Item) => item;\n`, { 'lib/item.ts': '@shape()\nexport class Item { id!: string }\ndeclare function shape(): ClassDecorator;\n' })).toBeUndefined();
  });

  it('is code with a call in it, by its path from the top of the repository, at whatever remove', () => {
    const source = `import { send } from '${above('lib/send')}';\nexport const a = () => send();\n`;
    expect(outside(source, { 'lib/send.ts': "export { send } from './deep';\n", 'lib/deep.ts': "export const send = () => fetch('/items');\n" })).toEqual({ unread: ['lib/deep.ts'] });
  });

  it('is no code that only another service leads to, which that one is asked for', () => {
    const files = { 'apps/catalog/index.ts': `export { send } from '${above('lib/send')}';\nexport const list = () => fetch('/items');\n`, 'lib/send.ts': "export const send = () => fetch('/items');\n" };
    const rootDir = inRepository(`import { list, send } from '${above('apps/catalog/index')}';\nexport const a = () => [list(), send()];\n`, files);
    const project = createProject({ rootDir });
    expect(outsideOf(project, rootDir)).toEqual({ unread: ['apps/catalog/index.ts', 'lib/send.ts'] });
    expect(outsideOf(project, rootDir, {}, [join(root, 'apps/catalog')])).toEqual({ unread: ['apps/catalog/index.ts'] });
  });

  it('is not code whose types alone are taken, by however the import is written, and is where it is loaded at run time', () => {
    const lib = { 'lib/index.ts': "export { send } from './send';\nexport type { Item } from './send';\n", 'lib/send.ts': "export interface Item { id: string }\nexport const send = () => fetch('/items');\n" };
    const file = above('lib/index');
    for (const line of [`import type { Item } from '${file}';`, `import { type Item } from '${file}';`, `import { Item } from '${file}';`]) {
      expect([line, outside(`${line}\nexport const a = (item: Item) => item;\n`, lib)]).toEqual([line, undefined]);
    }
    for (const line of [`import { send } from '${file}';`, `import * as all from '${file}';`, `import '${file}';`, `export * from '${file}';`, `void import('${file}');`, `import { type Item, send } from '${file}';`]) {
      expect([line, outside(`${line}\nexport const a = 1;\n`, lib)]).toEqual([line, { unread: ['lib/send.ts'] }]);
    }
  });

  it('is a build by the declarations it was read from, and a package that resolves to nothing by its name', () => {
    const build = `import type { Item } from '${above('lib/dist/item')}';\nexport const a = (item: Item) => item;\n`;
    expect(outside(build, { 'lib/dist/item.d.ts': 'export interface Item { id: string }\n' })).toEqual({ built: ['lib/dist/item.d.ts'] });
    expect(outside("import type { Item } from '@shop/gone';\nexport const a = (item: Item) => item;\n", {}, { name: 'orders', dependencies: { '@shop/gone': 'file:gone' } })).toEqual({ missing: ['@shop/gone'] });
  });

  it('is a note of the build where calls are missing, at the first file, and none for a build or a copy', () => {
    const rootDir = inRepository('', {});
    expect(outsideRows('orders', rootDir, undefined)).toEqual([]);
    expect(outsideRows('orders', rootDir, { built: ['lib/dist/item.d.ts'], copied: ['@shop/lib'] })).toEqual([]);
    expect(outsideRows('orders', rootDir, { unread: ['lib/a.ts', 'lib/b.ts'], missing: ['@shop/gone'], named: ['@shop/contracts'] })).toMatchObject([
      { reason: 'outside-code-unread', level: 'info', file: above('lib/a.ts'), message: expect.stringContaining('orders imports lib/a.ts, lib/b.ts from elsewhere in its repository') },
      { reason: 'outside-code-unread', level: 'info', file: 'package.json', message: 'orders imports @shop/gone from elsewhere in its repository, which does not resolve' },
      { reason: 'shared-package-unlisted', level: 'info', hint: 'Add "@shop/contracts" to "sharedPackages" in the configuration.' },
    ]);
  });

  it('is code where a decorator gives a framework something to run, and a shape where it describes a field', () => {
    const marks = 'declare const Mark: (...args: unknown[]) => any;\n';
    const load = (text: string): ReturnType<typeof outsideOf> => outside(`import { Part } from '${above('lib/part')}';\nexport const a = Part;\n`, { 'lib/part.ts': `${marks}${text}` });
    const code = ["@Mark('health')\nexport class Part {\n  up() { return 'up'; }\n}\n", 'export class Part {\n  @Mark()\n  up() {}\n}\n', '@Mark({ parts: [] })\nexport class Part {}\n'];
    for (const text of code) expect([text, load(text)]).toEqual([text, { unread: ['lib/part.ts'] }]);
    const shapes = ['export class Part {\n  @Mark()\n  id!: string;\n}\n', '@Mark()\nexport class Part {\n  @Mark({ max: 3 })\n  id!: string;\n}\n', 'export class Part {\n  constructor(@Mark() readonly id: string) {}\n}\n'];
    for (const text of shapes) expect([text, load(text)]).toEqual([text, undefined]);
  });

  it('is a type the graph has by name alone, with the files it is made of, a package behind the package among them', () => {
    const files = {
      'packages/contracts/package.json': '{ "name": "@shop/contracts" }',
      'packages/contracts/index.ts': "export * from './item';\nexport * from './other';\n",
      'packages/contracts/item.ts': `import { Base } from '../core/base';\nexport interface Item extends Base { title: string }\n`,
      'packages/contracts/other.ts': 'export interface Other { id: string }\n',
      'packages/core/package.json': '{ "name": "@shop/core" }',
      'packages/core/base.ts': 'export interface Base { id: string }\n',
    };
    const rootDir = inRepository(`import type { Item } from '${above('packages/contracts/index')}';\nexport const a = (item: Item) => item;\n`, files);
    const types: TypeRegistry = { 'type:@shop/contracts#Item': { name: 'Item', kind: 'external', declaredIn: '@shop/contracts', structuralHash: '', meta: { package: '@shop/contracts' } } };
    const project = createProject({ rootDir });
    expect(outsideOf(project, rootDir, types)).toEqual({ named: ['@shop/contracts'], behind: ['packages/contracts/item.ts', 'packages/core/base.ts'] });
    expect(outsideOf(project, rootDir, {})).toBeUndefined();
  });

  it('has beside it for the build to stamp a file in the folder that no listing has and an import led to (R261)', () => {
    const rootDir = inRepository("import type { Place } from './place';\nimport './env';\nexport const a = (place: Place) => place;\n", {
      'apps/orders/place.d.ts': 'export interface Place { id: string }\n',
      'apps/orders/unused.d.ts': 'export interface Unused { id: string }\n',
      'apps/orders/env.ts': 'export {};\n',
    });
    expect(outsideFilesRead(createProject({ rootDir }), rootDir)).toEqual(['place.d.ts']);
  });

  it('has a declaration file of a package of the workspace, by the name of the package', () => {
    const rootDir = inRepository("import type { Item } from '@shop/contracts';\nexport const a = (item: Item) => item;\n", {
      'package.json': '{ "name": "shop", "workspaces": ["apps/*", "packages/*"] }',
      'packages/contracts/package.json': '{ "name": "@shop/contracts", "types": "./index.d.ts" }',
      'packages/contracts/index.d.ts': 'export interface Item { id: string }\n',
    });
    mkdirSync(join(root, 'node_modules/@shop'), { recursive: true });
    symlinkSync(join(root, 'packages/contracts'), join(root, 'node_modules/@shop/contracts'), 'junction');
    expect(outsideFilesRead(createProject({ rootDir }), rootDir)).toContain(above('packages/contracts/index.d.ts'));
  });

  it('is stamped by the build: a file an import led to, and the manifest, the build and the source of a package it is in, there or not', () => {
    const rootDir = inRepository(`import type { Item } from '${above('packages/contracts/src/index')}';\nimport type { Place } from '${above('lib/place')}';\nexport const a = (item: Item, place: Place) => [item, place];\n`, {
      'packages/contracts/package.json': '{ "name": "@shop/contracts", "types": "./dist/index.d.ts" }',
      'packages/contracts/src/index.ts': 'export interface Item { id: string }\n',
      'lib/place.ts': 'export interface Place { id: string }\n',
    });
    const stamped = outsideFilesRead(createProject({ rootDir }), rootDir);
    expect(stamped).toEqual(expect.arrayContaining(['lib/place.ts', 'packages/contracts/dist/index.d.ts', 'packages/contracts/package.json', 'packages/contracts/src/index.ts', 'packages/contracts/src/index.tsx'].map(above)));
    // The rest is where else a source could be, and none of it is there (R256).
    const isThere = (stamped ?? []).filter((file) => existsSync(join(rootDir, file)));
    expect(isThere).toEqual(['lib/place.ts', 'packages/contracts/package.json', 'packages/contracts/src/index.ts'].map(above));
  });
});

describe('a package listed as shared (R235)', () => {
  const manifest = (rest: object = {}): string => JSON.stringify({ name: '@shop/contracts', main: './dist/index.js', types: './dist/index.d.ts', ...rest });
  const root_ = '{ "name": "shop", "workspaces": ["apps/*", "packages/*"] }';
  const shape = 'export interface Item { id: string }\n';
  /** The file the import of the service leads to, from the top of the repository. */
  const leadsTo = (files: Record<string, string>, listed: string[], specifier = '@shop/contracts', given: Record<string, unknown> = { name: 'orders' }): string | undefined => {
    const rootDir = inRepository(`import type { Item } from '${specifier}';\nexport const a = (item: Item) => item;\n`, { 'package.json': root_, ...files }, given);
    const project = createProject({ rootDir, sharedPackages: listed });
    const found = project.getSourceFileOrThrow(join(rootDir, 'app.ts')).getImportDeclarations()[0]?.getModuleSpecifierSourceFile()?.getFilePath();
    return found?.slice(root.length + 1);
  };
  const listed = ['@shop/contracts'];
  const paths = { 'apps/orders/tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@shop/contracts': ['../../packages/contracts/dist'] } } }) };
  const built = { 'packages/contracts/package.json': manifest(), 'packages/contracts/dist/index.d.ts': shape, ...paths };

  it('is read from its source, whatever was built of it, and from the build where nothing lists it or it has no source', () => {
    const source = { 'packages/contracts/src/index.ts': shape };
    expect(leadsTo({ ...built, ...source }, listed)).toBe('packages/contracts/src/index.ts');
    expect(leadsTo({ ...built, ...source }, [])).toBe('packages/contracts/dist/index.d.ts');
    rmSync(join(root, 'packages/contracts/src'), { recursive: true });
    expect(leadsTo(built, listed)).toBe('packages/contracts/dist/index.d.ts');
  });

  it('is read from its source by a path inside it, and in a folder named as a build is', () => {
    const exported = { 'packages/contracts/package.json': manifest({ exports: { './item': { types: './dist/item.d.ts' } } }), 'packages/contracts/dist/item.d.ts': shape, 'packages/contracts/src/item.ts': shape };
    expect(leadsTo(exported, listed, '@shop/contracts/item')).toBe('packages/contracts/src/item.ts');
    expect(leadsTo({ 'packages/contracts/package.json': manifest({ main: './lib/index.js', types: './lib/index.d.ts' }), 'packages/contracts/lib/index.ts': shape, 'packages/contracts/lib/index.d.ts': shape }, listed)).toBe('packages/contracts/lib/index.ts');
  });

  it('is read as it is installed where a registry gave it, and from its folder where the service names that', () => {
    const files = {
      'packages/contracts/package.json': manifest(),
      'packages/contracts/src/index.ts': shape,
      'node_modules/@shop/contracts/package.json': manifest(),
      'node_modules/@shop/contracts/dist/index.d.ts': shape,
      'apps/orders/tsconfig.json': JSON.stringify({ compilerOptions: { moduleResolution: 'node' } }),
    };
    expect(leadsTo(files, listed)).toBe('node_modules/@shop/contracts/dist/index.d.ts');
    const byFolder = { name: 'orders', dependencies: { '@shop/contracts': 'file:../../packages/contracts' } };
    expect(leadsTo(files, listed, '@shop/contracts', byFolder)).toBe('packages/contracts/src/index.ts');
    // Its types would go by the name in the folder's manifest, which nothing lists.
    expect(leadsTo({ ...files, 'packages/contracts/package.json': manifest({ name: '@shop/wire' }) }, listed, '@shop/contracts', byFolder)).toBe('node_modules/@shop/contracts/dist/index.d.ts');
  });
});

describe('a type written elsewhere in the repository (R235)', () => {
  const typeOf = (sharedPackages: readonly string[], source: string, files: Record<string, string>) => {
    const rootDir = inRepository(source, files);
    const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
    const collector = new TypeCollector({ builder, repo: 'orders', repoDir: rootDir, sharedPackages, report: () => undefined });
    collector.collectSignature(createProject({ rootDir }).getSourceFileOrThrow(join(rootDir, 'app.ts')).getFunctionOrThrow('read'));
    collector.finalize();
    return Object.entries(builder.build().types).map(([id, { fields }]) => [id, (fields ?? []).map(({ name }) => name)]);
  };
  const source = `import type { Item } from '${above('packages/contracts/item')}';\nexport function read(item: Item): void {}\n`;
  const contracts = { 'packages/contracts/package.json': '{ "name": "@shop/contracts" }', 'packages/contracts/item.ts': 'interface Base { id: string }\nexport interface Item extends Base { title: string }\n' };

  it('is its name alone in a package of its own, and has its fields where the package is shared', () => {
    expect(typeOf([], source, contracts)).toEqual([['type:@shop/contracts#Item', []]]);
    expect(typeOf(['@shop/contracts'], source, contracts)).toEqual([
      ['type:@shop/contracts#Base', ['id']],
      ['type:@shop/contracts#Item', ['title', 'id']],
    ]);
  });

  it('says what it was declared by, where another service may have read it too', () => {
    const declaredBy = (shared: readonly string[], from: string, files: Record<string, string>, fieldMetaReaders: ConstructorParameters<typeof TypeCollector>[0]['fieldMetaReaders'] = []) => {
      const rootDir = inRepository(from, files);
      const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
      const collector = new TypeCollector({ builder, repo: 'orders', repoDir: rootDir, sharedPackages: shared, fieldMetaReaders, report: () => undefined });
      collector.collectSignature(createProject({ rootDir }).getSourceFileOrThrow(join(rootDir, 'app.ts')).getFunctionOrThrow('read'));
      collector.finalize();
      return Object.values(builder.build().types).find(({ name }) => name === 'Item') as TypeEntry;
    };
    const loose = [{ name: 'test', read: () => ({ optional: true }) }];
    const shared = ['@shop/contracts'];
    const [plain, read] = [declaredBy(shared, source, contracts), declaredBy(shared, source, contracts, loose)];
    // One declaration, of which a reader of annotations makes another shape.
    expect(plain.structuralHash).not.toBe(read.structuralHash);
    expect(isSameDeclaration(plain, read)).toBe(true);
    expect(declaredOf(read)).toEqual({ ...declaredOf(plain), annotated: true });
    // Another copy where its own text is another, or that of what it extends. A comment, and where a line ends, are nobody's.
    for (const [was, is, expected] of [
      ['title: string', 'title: String', false],
      ['id: string', 'readonly id: string', false],
      ['title: string', '/* long */ title: string', true],
      ['title: string', '/**\n * Long.\n * @see Base\n */\n  title: string // or short\n', true],
      ['id: string', '/* short */ id: string', true],
      // The compiler has this one among the parts of the declaration.
      ['export interface', '/** An item. */\nexport interface', true],
      ['title: string', 'title: Missing', false],
    ] as const) {
      const text = contracts['packages/contracts/item.ts'].replace(was, is);
      expect([is, isSameDeclaration(plain, declaredBy(shared, source, { ...contracts, 'packages/contracts/item.ts': text }))]).toEqual([is, expected]);
    }
    // What no reading could see to its end is not known to be the same, even as itself.
    for (const [type, isOpen] of [['Missing', true], ['{ a: { b: { c: { d: string } } } }', true], ['unknown', undefined]] as const) {
      const files = { ...contracts, 'packages/contracts/item.ts': contracts['packages/contracts/item.ts'].replace('title: string', `title: ${type}`) };
      const item = declaredBy(shared, source, files);
      expect([type, declaredOf(item)?.open, isSameDeclaration(item, declaredBy(shared, source, files, loose))]).toEqual([type, isOpen, isOpen !== true]);
    }
    inRepository(source, contracts);
    // A declaration file shows its shape alone.
    const built = { 'packages/contracts/item.d.ts': contracts['packages/contracts/item.ts'] };
    rmSync(join(root, 'packages/contracts/item.ts'));
    const file = declaredBy(shared, source, { 'packages/contracts/package.json': contracts['packages/contracts/package.json'], ...built }, loose);
    expect(Object.keys(declaredOf(file) ?? {})).toEqual(['shape', 'file']);
    expect([declaredOf(plain)?.file, declaredOf(file)?.file]).toEqual([above('packages/contracts/item.ts'), above('packages/contracts/item.d.ts')]);
    expect(isSameDeclaration(read, file)).toBe(true);
    // A type of this service alone has nobody to be compared with.
    expect(declaredOf(declaredBy([], 'interface Item { id: string }\nexport function read(item: Item): void {}\n', {}))).toBeUndefined();
    const own = declaredBy([], source.replace('packages/contracts/item', 'lib/item'), { 'package.json': '{ "name": "shop" }', 'lib/item.ts': 'export interface Item { id: string }\n' });
    expect(declaredOf(own)?.at).toBe('lib/item.ts');
  });

  it('has its fields in no package but the one at the root, as the code of this service', () => {
    const lib = { 'package.json': '{ "name": "shop" }', 'lib/item.ts': 'export interface Item { id: string }\n' };
    const from = source.replace('packages/contracts/item', 'lib/item');
    expect(typeOf([], from, lib)).toEqual([['type:orders#Item', ['id']]]);
    expect(typeOf(['shop'], from, lib)).toEqual([['type:shop#Item', ['id']]]);
  });
});
