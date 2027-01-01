import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { toPosixPath } from './ids.js';
import {
  createProject,
  listLanguageSources,
  listDeclarations,
  listRepoSources,
  nestedServiceDirs,
  nestedServicesOf,
  skippedTestDirectories,
  skippedTestDirectoryRows,
  sourceRootsOf,
} from './project.js';

/**
 * A workspace package imported by its name, with nothing installed (R152).
 *
 * Each case builds a small workspace on disk and asks which file an import in
 * the service's own code lands on. The answers are about module resolution
 * alone; what a reader makes of the file is the fixture's business.
 */

const temporary: string[] = [];

afterEach(() => {
  while (temporary.length > 0) {
    const dir = temporary.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

const write = (root: string, files: Record<string, string | object>): void => {
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
};

const TSCONFIG = {
  compilerOptions: { module: 'NodeNext', moduleResolution: 'NodeNext', strict: false, types: [] },
};

/**
 * A workspace with a service `api` that declares `@acme/stock` and not
 * `@acme/ledger`, plus whatever a case adds.
 */
const workspace = (extra: Record<string, string | object> = {}): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-project-')));
  temporary.push(root);
  write(root, {
    'package.json': { name: 'root', private: true, workspaces: ['api', 'packages/*'] },
    'api/package.json': { name: '@acme/api', dependencies: { '@acme/stock': 'workspace:*' } },
    'api/tsconfig.json': TSCONFIG,
    'packages/stock/package.json': {
      name: '@acme/stock',
      type: 'module',
      exports: {
        '.': { types: './dist/index.d.ts', import: './src/index.js' },
        './levels/*': './src/levels/*.js',
        './escape': '../../outside/secret.ts',
        './hidden': null,
      },
    },
    'packages/stock/src/index.ts': 'export const stock = 1;\n',
    'packages/stock/src/levels/format.ts': 'export const format = 1;\n',
    'packages/ledger/package.json': { name: '@acme/ledger', exports: { '.': './src/index.ts' } },
    'packages/ledger/src/index.ts': 'export const ledger = 1;\n',
    'outside/secret.ts': 'export const secret = 1;\n',
    ...extra,
  });
  return root;
};

/** Where each import of `api/src/main.ts` lands, relative to the workspace. */
const landings = (root: string, imports: readonly string[]): Record<string, string | undefined> => {
  write(root, {
    'api/src/main.ts': imports.map((specifier, i) => `import * as m${i} from '${specifier}';\n`).join(''),
  });
  const project = createProject({ rootDir: join(root, 'api') });
  const main = project.getSourceFileOrThrow(join(root, 'api/src/main.ts'));
  return Object.fromEntries(
    main.getImportDeclarations().map((declaration) => [
      declaration.getModuleSpecifierValue(),
      declaration.getModuleSpecifierSourceFile()?.getFilePath().slice(root.length + 1),
    ]),
  );
};

describe('a workspace package imported by its name', () => {
  it('lands on the source its exports map names, when nothing is installed', () => {
    const root = workspace();
    expect(landings(root, ['@acme/stock', '@acme/stock/levels/format'])).toEqual({
      '@acme/stock': 'packages/stock/src/index.ts',
      '@acme/stock/levels/format': 'packages/stock/src/levels/format.ts',
    });
  });

  it('lands on the source of a member whose exports name only its build, which a fresh clone has not got (R180)', () => {
    const root = workspace({
      'packages/stock/package.json': {
        name: '@acme/stock',
        exports: {
          '.': { types: './dist/index.d.ts', require: './dist/index.cjs' },
          './levels': { types: './dist/levels/index.d.ts', import: './dist/levels.mjs' },
        },
      },
      'packages/stock/src/levels/index.ts': 'export const levels = 1;\n',
    });
    expect(landings(root, ['@acme/stock', '@acme/stock/levels', '@acme/stock/src/index'])).toEqual({
      '@acme/stock': 'packages/stock/src/index.ts',
      '@acme/stock/levels': 'packages/stock/src/levels/index.ts',
      // A subpath the map does not name is still not importable.
      '@acme/stock/src/index': undefined,
    });
  });

  it('keeps a member that was built on its build (R180)', () => {
    const root = workspace({
      'packages/stock/package.json': { name: '@acme/stock', exports: { '.': { types: './dist/index.d.ts' } } },
      'packages/stock/dist/index.d.ts': 'export declare const stock: number;\n',
    });
    expect(landings(root, ['@acme/stock'])).toEqual({ '@acme/stock': 'packages/stock/dist/index.d.ts' });
  });

  it('leaves a package the service does not declare unresolved', () => {
    expect(landings(workspace(), ['@acme/ledger'])).toEqual({ '@acme/ledger': undefined });
  });

  it('refuses a target outside the package, and a subpath the map withholds', () => {
    expect(landings(workspace(), ['@acme/stock/escape', '@acme/stock/hidden', '@acme/stock/src/index'])).toEqual({
      '@acme/stock/escape': undefined,
      '@acme/stock/hidden': undefined,
      '@acme/stock/src/index': undefined,
    });
  });

  it('refuses a path that climbs out of a package without an exports map', () => {
    const root = workspace({
      'packages/stock/package.json': { name: '@acme/stock', main: './src/index.ts' },
    });
    expect(landings(root, ['@acme/stock', '@acme/stock/../../outside/secret'])).toEqual({
      '@acme/stock': 'packages/stock/src/index.ts',
      '@acme/stock/../../outside/secret': undefined,
    });
  });

  it('lets an installed package win', () => {
    const root = workspace({
      'api/node_modules/@acme/stock/package.json': { name: '@acme/stock', types: './index.d.ts' },
      'api/node_modules/@acme/stock/index.d.ts': 'export declare const stock: number;\n',
    });
    expect(landings(root, ['@acme/stock'])).toEqual({
      '@acme/stock': 'api/node_modules/@acme/stock/index.d.ts',
    });
  });

  it('reaches every member of a workspace read from its root', () => {
    const root = workspace();
    write(root, {
      'tsconfig.json': TSCONFIG,
      'packages/stock/src/uses-ledger.ts': "import { ledger } from '@acme/ledger';\nexport const used = ledger;\n",
    });
    const project = createProject({ rootDir: root });
    const file = project.getSourceFileOrThrow(join(root, 'packages/stock/src/uses-ledger.ts'));
    // Named as the compiler names files, with forward slashes on every OS (P199).
    expect(file.getImportDeclarations()[0]?.getModuleSpecifierSourceFile()?.getFilePath()).toBe(
      toPosixPath(join(root, 'packages/ledger/src/index.ts')),
    );
  });
});

/**
 * A directory named like tests, which may hold code the application runs.
 *
 * Skipped by default and recorded with the files it held, so the skip is a row
 * rather than a silence; read when the service names it. The survey of what to
 * rebuild must list exactly what the project opens, either way.
 */
describe('a directory named like tests', () => {
  const tree = (): string =>
    workspace({
      'api/src/main.ts': 'export const main = 1;\n',
      'api/src/fixtures/catalogue.ts': 'export const catalogue = 1;\n',
      'api/src/e2e/client.ts': 'export const client = 1;\n',
      'api/src/orders.spec.ts': 'export const spec = 1;\n',
      'packages/stock/src/fixtures/seed.ts': 'export const seed = 1;\n',
    });

  /** The files a project opened, relative to the workspace. */
  const opened = (root: string, read?: readonly string[]): string[] => {
    const project = createProject({
      rootDir: join(root, 'api'),
      ...(read === undefined ? {} : { readTestDirectories: read }),
    });
    return project
      .getSourceFiles()
      .map((file) => file.getFilePath().slice(root.length + 1))
      .sort();
  };

  /** The survey's list, spelled the same way. */
  const listed = (root: string, read?: readonly string[]): string[] =>
    listRepoSources(join(root, 'api'), read)
      .map((file) => join('api', file).replace(/\\/g, '/'))
      .map((file) => file.replace(/^api\/\.\.\//, ''))
      .sort();

  it('skips it by default, and records it with the files it held', () => {
    const root = tree();
    const project = createProject({ rootDir: join(root, 'api') });
    const skipped = [...skippedTestDirectories(project)].map(([dir, files]) => [
      dir.slice(root.length + 1),
      files.map((file) => file.slice(root.length + 1)),
    ]);
    expect(skipped).toEqual([
      ['api/src/e2e', ['api/src/e2e/client.ts']],
      ['api/src/fixtures', ['api/src/fixtures/catalogue.ts']],
      ['packages/stock/src/fixtures', ['packages/stock/src/fixtures/seed.ts']],
    ]);
    expect(opened(root)).toEqual(['api/src/main.ts', 'packages/stock/src/index.ts', 'packages/stock/src/levels/format.ts']);
    expect(listed(root)).toEqual(opened(root));
  });

  it('reads one the service names, and does not record it', () => {
    const root = tree();
    const read = ['src/fixtures', '../packages/stock/src/fixtures'];
    expect(opened(root, read)).toEqual([
      'api/src/fixtures/catalogue.ts',
      'api/src/main.ts',
      'packages/stock/src/fixtures/seed.ts',
      'packages/stock/src/index.ts',
      'packages/stock/src/levels/format.ts',
    ]);
    const project = createProject({ rootDir: join(root, 'api'), readTestDirectories: read });
    expect([...skippedTestDirectories(project).keys()].map((dir) => dir.slice(root.length + 1))).toEqual([
      'api/src/e2e',
    ]);
    expect(listed(root, read)).toEqual(opened(root, read));
  });

  it('leaves a test by its name out without a record, whatever is named', () => {
    const root = tree();
    const project = createProject({ rootDir: join(root, 'api'), readTestDirectories: ['src'] });
    const files = project.getSourceFiles().map((file) => file.getBaseName());
    expect(files).not.toContain('orders.spec.ts');
    for (const held of skippedTestDirectories(project).values()) {
      expect(held.some((file) => file.endsWith('orders.spec.ts'))).toBe(false);
    }
  });
});

/**
 * Where a service's own code is (R170): the tsconfig's `include` and `files`,
 * `src` when it names nothing, and the directories a deployment packages from,
 * the same answer for the files opened and the files listed.
 */
describe('the source roots of a service', () => {
  const repository = (files: Record<string, string | object>): string => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-roots-')));
    temporary.push(root);
    write(root, {
      'src/holds.ts': 'export const holds = 1;\n',
      'functions/place-hold.ts': 'export const handler = 1;\n',
      'functions/shared/request.ts': 'export const request = 1;\n',
      'scripts/seed.ts': 'export const seed = 1;\n',
      ...files,
    });
    return root;
  };

  const opened = (root: string, options: { tsconfig?: string; deployed?: readonly string[] } = {}): string[] =>
    createProject({ rootDir: root, ...options })
      .getSourceFiles()
      .map((file) => file.getFilePath().slice(root.length + 1))
      .sort();

  it('falls back to src when the tsconfig names nothing, and to the whole repository without src', () => {
    const root = repository({ 'tsconfig.json': TSCONFIG });
    expect(sourceRootsOf(root)).toEqual(['src']);
    rmSync(join(root, 'src'), { recursive: true });
    expect(sourceRootsOf(root)).toEqual(['.']);
  });

  it('takes the directories the tsconfig includes, before any wildcard, and drops those not there', () => {
    const root = repository({
      'tsconfig.json': { ...TSCONFIG, include: ['src/**/*.ts', 'functions', 'lambdas/*/index.ts'] },
    });
    expect(sourceRootsOf(root)).toEqual(['functions', 'src']);
    expect(opened(root)).toEqual(['functions/place-hold.ts', 'functions/shared/request.ts', 'src/holds.ts']);
  });

  it('takes the directory of a file the tsconfig names, since the compiler follows imports from it', () => {
    const root = repository({ 'tsconfig.json': { ...TSCONFIG, files: ['functions/place-hold.ts'] } });
    expect(sourceRootsOf(root)).toEqual(['functions']);
  });

  it('follows a relative extends when the tsconfig itself names nothing', () => {
    const root = repository({
      'tsconfig.base.json': { ...TSCONFIG, include: ['functions'] },
      'tsconfig.json': { extends: './tsconfig.base.json' },
    });
    expect(sourceRootsOf(root)).toEqual(['functions']);
  });

  it('falls back on a solution tsconfig, whose files list is empty', () => {
    const root = repository({ 'tsconfig.json': { files: [], references: [{ path: './tsconfig.app.json' }] } });
    expect(sourceRootsOf(root)).toEqual(['src']);
  });

  it('keeps the outermost of nested roots, and the whole repository over everything', () => {
    const nested = repository({ 'tsconfig.json': { ...TSCONFIG, include: ['functions', 'functions/shared'] } });
    expect(sourceRootsOf(nested)).toEqual(['functions']);
    const whole = repository({ 'tsconfig.json': { ...TSCONFIG, include: ['**/*.ts', 'src'] } });
    expect(sourceRootsOf(whole)).toEqual(['.']);
  });

  it('never climbs out of the repository, nor into an output or hidden directory', () => {
    const root = repository({
      'tsconfig.json': { ...TSCONFIG, include: ['../elsewhere', 'dist/functions', '.next/types/**/*.ts', 'src'] },
      'dist/functions/place-hold.ts': 'export const built = 1;\n',
      '.next/types/app.ts': 'export const generated = 1;\n',
    });
    expect(sourceRootsOf(root)).toEqual(['src']);
  });

  it('adds the directories a deployment packages from beside src, for the reading and the listing alike', () => {
    const root = repository({ 'tsconfig.json': { ...TSCONFIG, include: ['src'] } });
    expect(sourceRootsOf(root, { deployed: ['functions'] })).toEqual(['functions', 'src']);
    expect(opened(root)).toEqual(['src/holds.ts']);
    const files = opened(root, { deployed: ['functions'] });
    expect(files).toEqual(['functions/place-hold.ts', 'functions/shared/request.ts', 'src/holds.ts']);
    expect(listRepoSources(root, undefined, { deployed: ['functions'] })).toEqual(files);
  });

  it('reads the whole repository when a reader asks for that as its fallback', () => {
    const root = repository({ 'tsconfig.json': TSCONFIG });
    expect(sourceRootsOf(root, { fallback: 'repository' })).toEqual(['.']);
  });

  it('leaves out a root named like a test, and records it', () => {
    const root = repository({
      'tsconfig.json': { ...TSCONFIG, include: ['src', 'e2e'] },
      'e2e/client.ts': 'export const client = 1;\n',
    });
    const project = createProject({ rootDir: root });
    expect(project.getSourceFiles().map((file) => file.getBaseName())).toEqual(['holds.ts']);
    expect([...skippedTestDirectories(project).keys()].map((dir) => dir.slice(root.length + 1))).toEqual(['e2e']);
    expect(listRepoSources(root)).toEqual(['src/holds.ts']);
  });

  it('lists the declaration files where the sources are, and none of an install or a test', () => {
    const root = repository({
      'tsconfig.json': TSCONFIG,
      'src/place.d.ts': 'export interface Place { id: string }\n',
      'src/deep/env.d.ts': 'interface Env { a: string }\n',
      'src/__tests__/made.d.ts': 'interface Made { a: string }\n',
      'node_modules/kit/index.d.ts': 'export interface Kit { a: string }\n',
    });
    expect(listDeclarations(root)).toEqual(['src/deep/env.d.ts', 'src/place.d.ts']);
    expect(listRepoSources(root)).toEqual(['src/holds.ts']);
    expect(listDeclarations(root, undefined, { extensions: ['.py'] })).toEqual([]);
  });

  /**
   * A service at the root of its own workspace: functions in `src/`, the client
   * they share in `packages/` (R175). The members it declares are read wherever
   * they sit, and a member its own roots already cover is listed once.
   */
  describe('of a service that is the root of a workspace', () => {
    const rooted = (files: Record<string, string | object> = {}): string =>
      repository({
        'package.json': { name: 'loans', workspaces: ['packages/*'], dependencies: { '@lib/workflows': 'workspace:*' } },
        'packages/workflows/package.json': { name: '@lib/workflows', main: './src/index.ts' },
        'packages/workflows/src/index.ts': 'export const start = 1;\n',
        'packages/tools/package.json': { name: '@lib/tools', main: './src/index.ts' },
        'packages/tools/src/index.ts': 'export const reindex = 1;\n',
        ...files,
      });

    it('reads a member it declares beside its own src, and not one it does not', () => {
      const root = rooted({ 'tsconfig.json': { ...TSCONFIG, include: ['src'] } });
      const files = ['packages/workflows/src/index.ts', 'src/holds.ts'];
      expect(opened(root)).toEqual(files);
      expect(listRepoSources(root)).toEqual(files);
    });

    it('lists a member once when the service is read whole', () => {
      const root = rooted({ 'tsconfig.json': { ...TSCONFIG, include: ['**/*.ts'] } });
      const files = listRepoSources(root);
      expect(files).toEqual([...new Set(files)]);
      expect(files).toContain('packages/workflows/src/index.ts');
      expect(opened(root)).toEqual(files);
    });
  });
});

describe('a repository written in JavaScript alone (P274)', () => {
  const repo = (files: Record<string, string | object>): string => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-scripts-')));
    temporary.push(root);
    write(root, files);
    return root;
  };
  const opened = (root: string): string[] =>
    createProject({ rootDir: root })
      .getSourceFiles()
      .map((file) => file.getFilePath().slice(root.length + 1))
      .filter((file) => !file.startsWith('node_modules'))
      .sort();

  it('reads its scripts where its roots hold no TypeScript, and lists the same files', () => {
    const root = repo({
      'package.json': { name: 'payments', main: 'index.js' },
      'index.js': "const { charge } = require('./charge');\nmodule.exports = { charge };\n",
      'charge.js': 'module.exports = { charge: async () => ({}) };\n',
      'lib/util.cjs': 'exports.x = 1;\n',
      'vendor.min.js': 'var a=1;\n',
      'dist/out.js': 'exports.built = 1;\n',
    });
    expect(opened(root)).toEqual(['charge.js', 'index.js', 'lib/util.cjs']);
    expect(listRepoSources(root)).toEqual(['charge.js', 'index.js', 'lib/util.cjs']);
  });

  it('reads TypeScript alone where there is any, its scripts left as what it compiles to', () => {
    const root = repo({
      'package.json': { name: 'api' },
      'src/main.ts': 'export const main = 1;\n',
      'src/legacy.js': 'exports.legacy = 1;\n',
    });
    expect(opened(root)).toEqual(['src/main.ts']);
    expect(listRepoSources(root)).toEqual(['src/main.ts']);
  });
});

/**
 * R216: `.mts` and `.cts` are TypeScript with the module kind in the name, and
 * were never opened. They are read and listed as `.ts` is, reached the way the
 * compiler reaches them, and their declaration files are left out.
 */
describe('ES module and CommonJS sources (R216)', () => {
  const repo = (files: Record<string, string | object>): string => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-modules-')));
    temporary.push(root);
    write(root, files);
    return root;
  };
  const opened = (root: string): string[] =>
    createProject({ rootDir: root })
      .getSourceFiles()
      .map((file) => file.getFilePath().slice(root.length + 1))
      .filter((file) => !file.startsWith('node_modules'))
      .sort();
  const importsOf = (root: string, file: string): Record<string, string | undefined> => {
    const source = createProject({ rootDir: root }).getSourceFileOrThrow(join(root, file));
    return Object.fromEntries(
      source.getImportDeclarations().map((declaration) => [
        declaration.getModuleSpecifierValue(),
        declaration.getModuleSpecifierSourceFile()?.getFilePath().slice(root.length + 1),
      ]),
    );
  };
  const MODULES = {
    'package.json': { name: 'orders' },
    'src/server.mts': [
      "import { router } from './router.mjs';",
      "import { store } from './store.cjs';",
      "import { health } from './health.js';",
      "import type { Order } from './types.mjs';",
      "import { nothing } from './store';",
      'export const app = { router, store, health, nothing } as { order?: Order };',
      '',
    ].join('\n'),
    'src/router.mts': 'export const router = 1;\n',
    'src/store.cts': 'export const store = 1;\n',
    'src/health.ts': 'export const health = 1;\n',
    'src/types.d.mts': 'export interface Order { id: string }\n',
    'src/legacy.d.cts': 'export declare const legacy: number;\n',
    'src/server.test.mts': 'export const test = 1;\n',
    'src/store.spec.cts': 'export const spec = 1;\n',
  };

  it('opens and lists them beside .ts, never a declaration file or a test of either kind', () => {
    const root = repo({ ...MODULES, 'tsconfig.json': TSCONFIG });
    const sources = ['src/health.ts', 'src/router.mts', 'src/server.mts', 'src/store.cts'];
    expect(listRepoSources(root)).toEqual(sources);
    expect(opened(root).filter((file) => !file.endsWith('.d.mts'))).toEqual(sources);
  });

  it.each([
    ['NodeNext', { 'tsconfig.json': TSCONFIG }],
    ['CommonJS', { 'tsconfig.json': { compilerOptions: { module: 'commonjs', strict: false, types: [] } } }],
    ['no tsconfig', {}],
  ])('reaches ./x.mjs as x.mts, ./x.cjs as x.cts and ./x.js as x.ts, and never x.cts with no extension (%s)', (_name, config) => {
    const root = repo({ ...MODULES, ...config });
    expect(importsOf(root, 'src/server.mts')).toEqual({
      './router.mjs': 'src/router.mts',
      './store.cjs': 'src/store.cts',
      './health.js': 'src/health.ts',
      './types.mjs': 'src/types.d.mts',
      './store': undefined,
    });
  });

  it('reads them as TypeScript in a repository that has no .ts at all, its scripts left out', () => {
    const root = repo({
      'package.json': { name: 'storefront' },
      'src/index.cts': "import { client } from './client.cjs';\nexport const app = client;\n",
      'src/client.cts': 'export const client = 1;\n',
      'src/legacy.js': 'exports.legacy = 1;\n',
    });
    expect(opened(root)).toEqual(['src/client.cts', 'src/index.cts']);
    expect(listRepoSources(root)).toEqual(['src/client.cts', 'src/index.cts']);
  });

  it('lands on the .mts source of a workspace member whose exports name only its .mjs build', () => {
    const root = workspace({
      'api/package.json': { name: '@acme/api', dependencies: { '@acme/stock': 'workspace:*', '@acme/esm': 'workspace:*' } },
      'packages/esm/package.json': { name: '@acme/esm', type: 'module', exports: { '.': './dist/index.mjs', './lazy': './dist/lazy.cjs' } },
      'packages/esm/src/index.mts': 'export const esm = 1;\n',
      'packages/esm/src/lazy.cts': 'export const lazy = 1;\n',
    });
    expect(landings(root, ['@acme/esm', '@acme/esm/lazy'])).toEqual({
      '@acme/esm': 'packages/esm/src/index.mts',
      '@acme/esm/lazy': 'packages/esm/src/lazy.cts',
    });
  });
});

/**
 * R205: a service configured inside another was read twice, once as itself and
 * once as part of the service around it.
 */
describe('the services nested in a service', () => {
  const outer = (): string => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-nested-')));
    temporary.push(root);
    write(root, {
      'package.json': { name: 'server' },
      'main.ts': 'export const main = 1;\n',
      'shared/clock.ts': 'export const now = 1;\n',
      'apps/gateway/package.json': { name: 'gateway' },
      'apps/gateway/src/main.ts': 'export const gateway = 1;\n',
      'apps/gateway/test/e2e.ts': 'export const e2e = 1;\n',
      'apps/worker/package.json': { name: 'worker' },
      'apps/worker/src/main.ts': 'export const worker = 1;\n',
    });
    return root;
  };

  const opened = (root: string, excluded?: readonly string[]): string[] =>
    createProject({ rootDir: root, ...(excluded === undefined ? {} : { excluded }) })
      .getSourceFiles()
      .map((file) => file.getFilePath().slice(root.length + 1))
      .sort();

  it('names the configured services below a directory, and nothing beside or above it', () => {
    const root = outer();
    const parent = dirname(root);
    expect(
      nestedServiceDirs(root, [root, join(root, 'apps/worker'), join(root, 'apps/gateway'), parent, join(parent, 'other')]),
    ).toEqual(['apps/gateway', 'apps/worker']);
    const config = { services: [{ repo: root }, { repo: join(root, 'apps/gateway') }, { repo: './elsewhere' }] };
    expect(nestedServicesOf(root, config, parent)).toEqual(['apps/gateway']);
    expect(nestedServicesOf(join(root, 'apps/gateway'), config, parent)).toBeUndefined();
    expect(nestedServicesOf(root, config, undefined)).toBeUndefined();
  });

  it('leaves their directories out of the reading and of the listing, and keeps a folder that is no service', () => {
    const root = outer();
    expect(opened(root)).toEqual(['apps/gateway/src/main.ts', 'apps/worker/src/main.ts', 'main.ts', 'shared/clock.ts']);
    expect(opened(root, ['apps/gateway', 'apps/worker'])).toEqual(['main.ts', 'shared/clock.ts']);
    expect(listRepoSources(root, undefined, { excluded: ['apps/gateway'] })).toEqual([
      'apps/worker/src/main.ts',
      'main.ts',
      'shared/clock.ts',
    ]);
  });

  it('records no test directory of a nested service as skipped', () => {
    const root = outer();
    const skipped = (excluded: readonly string[]): string[] =>
      [...skippedTestDirectories(createProject({ rootDir: root, excluded })).keys()].map((dir) =>
        dir.slice(toPosixPath(root).length + 1),
      );
    expect(skipped([])).toEqual(['apps/gateway/test']);
    expect(skipped(['apps/gateway'])).toEqual([]);
  });

  it('drops a root its tsconfig names inside a nested service', () => {
    const root = outer();
    write(root, { 'tsconfig.json': { include: ['apps/gateway/src', 'shared'] } });
    expect(opened(root, ['apps/gateway'])).toEqual(['shared/clock.ts']);
  });
});


describe('the sources of a service in another language (P435)', () => {
  const LANGUAGE = {
    extensions: ['.lang'],
    skipDirectories: ['installed', 'env'],
    testFiles: ['^test_.*\\.lang$', '_test\\.lang$'],
    fallback: 'repository',
  } as const;
  const service = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'flowatlas-language-'));
    temporary.push(root);
    write(root, {
      'main.lang': '',
      'src/orders.lang': '',
      'src/orders_test.lang': '',
      'src/test_orders.lang': '',
      'src/index.ts': '',
      'src/env/a.lang': '',
      'installed/lib/b.lang': '',
      '.hidden/c.lang': '',
      'tests/helpers.lang': '',
      'tests/test_all.lang': '',
      'nested/api/main.lang': '',
      // Names a root of the other language, which says nothing about this one.
      'tsconfig.json': { include: ['src'] },
    });
    return root;
  };

  it('are listed by its extensions, without what it installs and its tests', () => {
    const root = service();
    expect(listRepoSources(root, undefined, LANGUAGE)).toEqual(['main.lang', 'nested/api/main.lang', 'src/orders.lang']);
    expect(listRepoSources(root, ['tests'], LANGUAGE)).toContain('tests/helpers.lang');
    expect(listRepoSources(root, undefined, { ...LANGUAGE, excluded: ['nested/api'] })).toEqual(['main.lang', 'src/orders.lang']);
  });

  it('come with the test directories left out, for the reading to say', () => {
    const root = service();
    const { files, skippedTests } = listLanguageSources(root, undefined, LANGUAGE);
    expect(files).toEqual(listRepoSources(root, undefined, LANGUAGE));
    expect(skippedTestDirectoryRows(skippedTests, root)).toEqual([
      expect.objectContaining({ file: 'tests/helpers.lang', reason: 'test-directory-skipped', level: 'info', sites: 1, symbol: 'tests' }),
    ]);
  });

  it('change nothing for a service that names none', () => {
    const root = service();
    write(root, { 'src/env/b.ts': '', 'src/test_a.ts': '' });
    expect(listRepoSources(root)).toEqual(['src/env/b.ts', 'src/index.ts', 'src/test_a.ts']);
  });
});
