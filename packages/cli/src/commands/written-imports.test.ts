import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { isModule, pythonImports, sourceThen, tsconfigOf, writtenImports } from './written-imports.js';

/** Where an import leads by its text alone, for a file no build has read yet. */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-written-imports-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, text: string): string => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
  return join(root, file);
};

put('package.json', JSON.stringify({ name: 'shop', devDependencies: { typescript: '1' } }));
put('tsconfig.base.json', JSON.stringify({ compilerOptions: { paths: { '@api/*': ['./api/src/*'], '@one': ['./api/src/order.ts'] } } }));
put('web/tsconfig.json', JSON.stringify({ extends: '../tsconfig.base.json' }));
put('web/package.json', JSON.stringify({ name: 'web', dependencies: { rxjs: '1' } }));
put('api/src/order.ts', 'export {};\n');
const dir = join(root, 'web');

describe('the imports a changed file is written with', () => {
  const leadsOf = (specifier: string): [paths: string[], names: string[], isAnywhere: boolean] => {
    const file = put('web/src/main.ts', `import { a } from '${specifier}';\n`);
    const { paths, names, isAnywhere } = writtenImports([file], { dir, top: root, tsconfig: tsconfigOf(dir, undefined), isPackage: (name) => name.startsWith('@shop/notes') });
    return [paths, names, isAnywhere];
  };

  it.each([
    ['./shelf', ['web/src/shelf'], [], false],
    ['@api/order', ['api/src/order'], [], false],
    ['@one', ['api/src/order.ts'], [], false],
    ['@shop/notes/list', [], ['@shop/notes/list'], false],
    ['rxjs/operators', [], [], false],
    ['typescript', [], [], false],
    ['fs', [], [], false],
    ['node:fs', [], [], false],
    ['the list of orders', [], [], false],
    ['@api/gone', [], [], true],
    ['@elsewhere/order', [], [], true],
  ] as const)('%s', (specifier, paths, names, isAnywhere) => {
    expect(leadsOf(specifier)).toEqual([paths.map((path) => join(root, path)), names, isAnywhere]);
  });

  it('reads them as they were at a ref, with the files and the packages of then', () => {
    const file = put('web/src/main.ts', '');
    const at = (specifier: string, more: Record<string, string | undefined>): [string[], boolean] => {
      const then = new Map<string, string | undefined>([[file, `import { a } from '${specifier}';\n`], ...Object.entries(more).map(([name, text]) => [join(root, name), text] as const)]);
      const { paths, isAnywhere } = writtenImports([file, join(root, 'web/src/new.ts')], { dir, top: root, tsconfig: tsconfigOf(dir, undefined), isPackage: () => false, source: sourceThen(then) });
      return [paths, isAnywhere];
    };
    expect(at('@api/gone', { 'api/src/gone.ts': 'export {};\n' })).toEqual([[join(root, 'api/src/gone')], false]);
    expect(at('@api/list', { 'api/src/list/index.ts': 'export {};\n' })).toEqual([[join(root, 'api/src/list')], false]);
    // It is there now, and was not then.
    expect(at('@api/order', { 'api/src/order.ts': undefined })).toEqual([[], true]);
    expect(at('left-pad', { 'web/package.json': '{ "dependencies": { "left-pad": "1" } }' })).toEqual([[], false]);
    expect(at('rxjs', { 'web/package.json': '{' })).toEqual([[], true]);
  });

  it('knows the files a tsconfig is written in', () => {
    expect(tsconfigOf(dir, undefined).files).toEqual(expect.arrayContaining([join(dir, 'tsconfig.json'), join(root, 'tsconfig.base.json')]));
  });
});

describe('the modules a Python file imports', () => {
  it('takes those the service does not have itself, and what is named from the file', () => {
    put('jobs/app/tasks.py', '');
    const file = put('jobs/app/main.py', 'import json, shop.shapes as shapes\nfrom shop.orders import Order  # one\nfrom app.tasks import run\nfrom ...libs.notes import (\n    Note,\n    Line as Row,\n)\n');
    const { paths, ends } = pythonImports([file], join(root, 'jobs'));
    expect(ends.sort()).toEqual(['json', 'shop/orders', 'shop/shapes']);
    expect(paths).toEqual(['libs/notes', 'libs/notes/Note', 'libs/notes/Line'].map((path) => join(root, path)));
  });

  it('takes what a file imported at a ref, one that is gone too', () => {
    const then = sourceThen(new Map([[join(root, 'jobs/app/gone.py'), 'import shop.orders\nimport app.old\n'], [join(root, 'jobs/app/old.py'), '']]));
    expect(pythonImports([join(root, 'jobs/app/gone.py')], join(root, 'jobs'), then)).toEqual({ paths: [], ends: ['shop/orders'] });
    expect(pythonImports([join(root, 'jobs/app/gone.py')], join(root, 'jobs'))).toEqual({ paths: [], ends: [] });
  });

  it('finds a module in a file, in a package around it and in one inside it', () => {
    const files = ['api/shop/orders.py', 'api/shop/orders/__init__.py', 'api/shop/orders/lines.py', 'api/shop/__init__.py', 'api/shop/carts.py', 'api/shop/orders.ts'];
    expect(files.filter((file) => isModule(file, 'shop/orders'))).toEqual(files.slice(0, 4));
  });
});
