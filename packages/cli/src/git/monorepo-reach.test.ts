import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, type RepoGraph } from '@flowatlas/core';
import { checkChangeAnswer, type ChangeCheck } from '@flowatlas/mcp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runDiff } from '../commands/diff.js';
import { runDoctorCommand } from '../commands/doctor.js';
import { runSpecDiff } from '../commands/spec.js';
import { runPublish, runPull } from '../commands/team.js';
import { git, makeRepository, writeFiles, type Files } from '../commands/test-superproject.js';
import { EXIT } from '../exit.js';
import { commentFacts } from '../report/diff-comment.js';
import type { BuildAtRefResult } from './build-at-ref.js';
import { hasCommit } from './folder-at-ref.js';
import { packagesNotRead } from './local-packages.js';

// Every function of it does what it does, and what was asked of it can be counted.
vi.mock('./folder-at-ref.js', { spy: true });

// Each compares whole repositories, several times over: a slow machine needs more than the usual minute.
vi.setConfig({ testTimeout: 240_000 });

/**
 * What a service reaches outside its folder is compared, or said not to be (R235).
 *
 * Each case changes nothing in the service's own folder. `orders` takes a body
 * whose type, or makes a call whose code, is somewhere else in the repository.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-reach-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const nest = { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0' };
const under = (dir: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${dir}/${path}`, content]));
const compilerOptions = { target: 'ES2022', module: 'commonjs', moduleResolution: 'node', experimentalDecorators: true, strict: true, baseUrl: '.' };
const nestApp = (controller: string): Files => ({
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nvoid NestFactory.create(AppModule).then((app) => app.listen(3000));\n",
  'src/app.module.ts': "import { Module } from '@nestjs/common';\nimport { ItemsController } from './items.controller';\n@Module({ controllers: [ItemsController] })\nexport class AppModule {}\n",
  'src/items.controller.ts': controller,
});
const takes = (imports: string, body = 'NewItem'): string => `import { Body, Controller, Post } from '@nestjs/common';
${imports}
@Controller('orders')
export class ItemsController {
  @Post('items')
  add(@Body() item: ${body}): string {
    return item.id;
  }
  @Post('things')
  thing(): string {
    return '';
  }
}
`;
const sends = (imports = '', call = "await fetch(`${process.env.ORDERS_URL}/orders/items`, { method: 'POST', body: JSON.stringify(item) });"): string => `import { Controller, Post } from '@nestjs/common';
${imports}
@Controller('gateway')
export class ItemsController {
  @Post('orders')
  async order(): Promise<void> {
    const item: { id: string } = { id: 'a' };
    ${call}
  }
}
`;
const item = (...fields: string[]): string => `export interface NewItem {\n  id: string;\n${fields.map((field) => `  ${field}: string;\n`).join('')}}\n`;
const services = [
  { name: 'gateway', repo: './apps/gateway', type: 'nestjs' },
  { name: 'orders', repo: './apps/orders', type: 'nestjs', baseUrlEnv: ['ORDERS_URL'] },
];
const config = (rest: object = {}): object => ({ services, output: '.flowatlas', ...rest });
const inWorkspace = (name: string, uses: string[] = []): Files => ({
  'package.json': { name: `@shop/${name}`, dependencies: { ...nest, ...Object.fromEntries(uses.map((each) => [each, '*'])) } },
  'tsconfig.json': { extends: '../../tsconfig.base.json', include: ['src'] },
});
const workspace = (...files: Files[]): Files => ({
  'flowatlas.config.json': config(),
  '.gitignore': '.flowatlas/\nnode_modules\n.env\n',
  'package.json': { name: 'shop', private: true, workspaces: ['apps/*', 'packages/*'] },
  'tsconfig.base.json': { compilerOptions },
  ...under('apps/gateway', { ...inWorkspace('gateway'), ...nestApp(sends()) }),
  ...Object.assign({}, ...files),
});
/** The same, where the types of a local package nothing lists are a name alone. */
const byName = (files: Files): Files => ({ ...files, 'flowatlas.config.json': config({ types: { localPackages: false } }) });
/** The same, whose configuration lists these packages. */
const sharing = (names: string[], files: Files): Files => ({ ...files, 'flowatlas.config.json': config({ sharedPackages: names }) });
const local = (name: string, source: string, rest: object = {}): Files => under(`packages/${name}`, { 'package.json': { name: `@shop/${name}`, main: './src/index.ts', types: './src/index.ts', ...rest }, 'src/index.ts': source });

let made = 0;
const makeShop = (files: Files) => {
  const root = join(scratch, `${(made += 1)}`, 'shop');
  makeRepository(root, files);
  git(root, 'tag', 'v1');
  const at = (path: string): string => join(root, path);
  const diff = async (options: Parameters<typeof runDiff>[2] = {}, head?: string) => {
    const run = await runDiff(options.pulled === true ? undefined : 'v1', head, { config: at('flowatlas.config.json'), cache: false, ...options }, quiet);
    const warnings = run.report.warnings.filter(({ reason }) => !reason.startsWith('node-modules'));
    return { run, verdict: commentFacts(run.report, run.docs, false).verdict, warnings, said: warnings.map(({ reason, service }) => `${reason} ${service}`).sort() };
  };
  return {
    root,
    at,
    diff,
    edit: (path: string, from: string, to: string): void => {
      const was = readFileSync(at(path), 'utf8');
      const now = was.replace(from, to);
      expect(now).not.toBe(was);
      writeFileSync(at(path), now);
    },
    /** The answer of the diff, which `check-change` has to give too, but where it knows more of the last build. */
    answers: async (checked?: string): Promise<[string, string[]]> => {
      const { verdict, said } = await diff();
      const loaded = loadConfig(at('flowatlas.config.json'));
      const check = checkChangeAnswer((await checkWorkingTree(loaded, { base: 'v1' })) as ChangeCheck, { maxNodes: 20 }) as { verdict?: string };
      expect([check.verdict, 'check-change']).toEqual([checked ?? verdict, 'check-change']);
      return [verdict, said];
    },
  };
};
type Shop = ReturnType<typeof makeShop>;
/** The hint of the one warning there is. */
const hintOf = async (shop: Shop): Promise<string | undefined> => {
  const { warnings } = await shop.diff();
  expect(warnings).toHaveLength(1);
  return warnings[0]?.hint;
};
/** What `check-change` says against the built graph. */
const sinceBuild = async (shop: Shop): Promise<{ verdict?: string; because?: string[] }> =>
  checkChangeAnswer((await checkWorkingTree(loadConfig(shop.at('flowatlas.config.json')), {})) as ChangeCheck, { maxNodes: 20 }) as { verdict?: string; because?: string[] };
/** Nothing changed is safe, and a field the body now wants, wherever it is written, is a break. */
const isCompared = async (shop: Shop, path: string, label = path): Promise<void> => {
  await buildProject({ config: shop.at('flowatlas.config.json') });
  expect([label, ...(await shop.answers())]).toEqual([label, 'safe', []]);
  shop.edit(path, item(), item('dueOn'));
  expect([label, ...(await shop.answers())]).toEqual([label, 'unsafe', []]);
};

describe('one manifest at the root', () => {
  const app = (name: string, controller: string): Files => under(`apps/${name}`, { 'tsconfig.app.json': { extends: '../../tsconfig.json', include: ['src/**/*'] }, ...nestApp(controller) });
  const oneManifest = (orders: Files): Files => ({
    'flowatlas.config.json': config(),
    '.gitignore': '.flowatlas/\nnode_modules\n',
    'package.json': { name: 'shop', private: true, dependencies: nest },
    'tsconfig.json': { compilerOptions: { ...compilerOptions, paths: { '@shop/items': ['libs/items/src'], '@shop/items/*': ['libs/items/src/*'] } } },
    'libs/items/tsconfig.lib.json': { extends: '../../tsconfig.json', include: ['src/**/*'] },
    'libs/items/src/index.ts': "export * from './new-item';\n",
    'libs/items/src/new-item.ts': item(),
    ...app('gateway', sends()),
    ...orders,
  });

  it('has the types of a library compared', async () => {
    await isCompared(makeShop(oneManifest(app('orders', takes("import type { NewItem } from '@shop/items';")))), 'libs/items/src/new-item.ts');
  });

  it.each(['import', 'import type'])('has a file of it an %s led to counted among those of the build', async (keyword) => {
    const dto = (rest = ''): string => `import { IsString } from 'class-validator';\nexport class NewItem {\n  @IsString()\n  id!: string;\n${rest}}\n`;
    const shop = makeShop({ ...oneManifest(app('orders', takes(`${keyword} { NewItem } from '@shop/items';`))), 'libs/items/src/new-item.ts': dto() });
    const build = async () => (await buildProject({ config: shop.at('flowatlas.config.json') })).plan;
    await build();
    expect(await build()).toMatchObject({ gateway: { mode: 'skip' }, orders: { mode: 'skip' } });
    expect((await sinceBuild(shop)).verdict).toBe('safe');
    shop.edit('libs/items/src/new-item.ts', dto(), dto('  @IsString()\n  dueOn!: string;\n'));
    const { services: known } = JSON.parse(readFileSync(shop.at('.flowatlas/freshness.json'), 'utf8')) as { services: Record<string, { files: object }> };
    expect(Object.keys(known['orders']?.files ?? {})).toContain('../../libs/items/src/new-item.ts');
    expect((await sinceBuild(shop)).verdict).toBe('unsafe');
    const plan = await build();
    expect([plan['gateway']?.mode, plan['orders']?.mode === 'skip']).toEqual(['skip', false]);
    expect(readFileSync(shop.at('.flowatlas/services/orders/graph.json'), 'utf8')).toContain('dueOn');
  });

  it('has code of it with routes and no calls named', async () => {
    const health = (path: string): string => `import { Controller, Get, Module } from '@nestjs/common';\n@Controller('health')\nclass HealthController {\n  @Get('${path}')\n  up(): string {\n    return 'up';\n  }\n}\n@Module({ controllers: [HealthController] })\nexport class HealthModule {}\n`;
    const orders = app('orders', takes('', '{ id: string }'));
    const withHealth = String(orders['apps/orders/src/app.module.ts']).replace("import { ItemsController }", "import { HealthModule } from '../../../tools/health';\nimport { ItemsController }").replace('controllers:', 'imports: [HealthModule], controllers:');
    const shop = makeShop({ ...oneManifest({ ...orders, 'apps/orders/src/app.module.ts': withHealth }), 'tools/health.ts': health('live') });
    expect(await shop.diff()).toMatchObject({ verdict: 'safe', said: [] });
    shop.edit('tools/health.ts', 'live', 'ready');
    expect((await shop.diff()).said).toEqual(['package-not-read orders']);
  });

  it('has the types of an application compared', async () => {
    const orders = { ...app('orders', takes("import type { NewItem } from './new-item';")), 'apps/orders/src/new-item.ts': item() };
    await isCompared(makeShop(oneManifest(orders)), 'apps/orders/src/new-item.ts');
  });
});

describe('a local package', () => {
  const orders = (uses: string[], controller: string): Files => under('apps/orders', { ...inWorkspace('orders', uses), ...nestApp(controller) });
  const taking = orders(['@shop/contracts'], takes("import type { NewItem } from '@shop/contracts';"));

  it('is compared where the configuration lists it', async () => {
    await isCompared(makeShop(sharing(['@shop/contracts'], workspace(taking, local('contracts', item())))), 'packages/contracts/src/index.ts');
  });

  it('is compared where the configuration does not list it (R256)', async () => {
    await isCompared(makeShop(workspace(taking, local('contracts', item()))), 'packages/contracts/src/index.ts');
  });

  it('is compared where it is the package of another service (R262), and named with the switch of local types off', async () => {
    const files = workspace(orders(['@shop/gateway'], takes("import type { NewItem } from '@shop/gateway/src/new-item';")), { 'apps/gateway/src/new-item.ts': item() });
    await isCompared(makeShop(files), 'apps/gateway/src/new-item.ts');
    const shop = makeShop(byName(files));
    await buildProject({ config: shop.at('flowatlas.config.json') });
    expect(await shop.answers()).toEqual(['safe', []]);
    shop.edit('apps/gateway/src/new-item.ts', item(), item('dueOn'));
    expect(await shop.answers()).toEqual(['unknown', ['package-not-read orders']]);
  });

  it('is named where its types are not read, with the line that has it compared', async () => {
    const shop = makeShop(byName(workspace(taking, local('contracts', item()))));
    await buildProject({ config: shop.at('flowatlas.config.json') });
    const graph = JSON.parse(readFileSync(shop.at('.flowatlas/services/orders/graph.json'), 'utf8')) as RepoGraph;
    expect(graph.types['type:@shop/contracts#NewItem']?.kind).toBe('external');
    expect(JSON.stringify(graph)).not.toContain('packages/contracts/src');
    expect(await shop.answers()).toEqual(['safe', []]);
    const doctor = runDoctorCommand({ config: shop.at('flowatlas.config.json'), baseline: false, out: shop.at('.flowatlas/doctor') }, quiet);
    const notes = doctor.report.unresolved.byReason.filter(({ reason }) => reason === 'shared-package-unlisted');
    expect(notes).toMatchObject([{ count: 1, kind: 'note' }]);
    expect(JSON.stringify(notes)).toContain('orders takes types from @shop/contracts');
    shop.edit('packages/contracts/src/index.ts', item(), item('dueOn'));
    expect(await shop.answers()).toEqual(['unknown', ['package-not-read orders']]);
    expect(await hintOf(shop)).toBe('Add "@shop/contracts" to "sharedPackages" in the configuration.');
    // The built graph alone says the same.
    expect(await sinceBuild(shop)).toMatchObject({ verdict: 'unknown', because: [expect.stringContaining('orders')] });
    writeFiles(shop.root, { 'flowatlas.config.json': config({ sharedPackages: ['@shop/contracts'] }) });
    expect(await shop.diff()).toMatchObject({ verdict: 'unsafe', said: [] });
  });

  it('is named, where it is a class with decorators and one behind it is what changed', async () => {
    const dto = (...lines: string[]): string => `import { IsString } from 'class-validator';\nexport class Base {\n  @IsString()\n  id!: string;\n${lines.join('\n')}}\n`;
    const through = "import { Base } from '@shop/core';\nexport class NewItem extends Base {}\n";
    const files = workspace(orders(['@shop/contracts'], takes("import { NewItem } from '@shop/contracts';")), local('contracts', through, { dependencies: { '@shop/core': '*' } }), local('core', dto()));
    const [shop, read] = [makeShop(byName(files)), makeShop(files)];
    for (const each of [shop, read]) {
      expect(await each.diff()).toMatchObject({ verdict: 'safe', said: [] });
      each.edit('packages/core/src/index.ts', dto(), dto('  @IsString()\n  dueOn!: string;\n'));
    }
    expect(await shop.diff()).toMatchObject({ verdict: 'unknown', said: ['package-not-read orders'] });
    expect(await hintOf(shop)).toBe('Add "@shop/contracts", "@shop/core" to "sharedPackages" in the configuration.');
    expect(await read.diff()).toMatchObject({ verdict: 'unsafe', said: [] });
  });

  it('is not named for a file no type of it comes from', async () => {
    const shop = makeShop(workspace(taking, local('contracts', "export * from './item';\n"), { 'packages/contracts/src/item.ts': item(), 'packages/contracts/src/other.ts': 'export interface Other { id: string }\n' }));
    shop.edit('packages/contracts/src/other.ts', 'id', 'key');
    expect(await shop.diff()).toMatchObject({ verdict: 'safe', said: [] });
  });

  it('is compared behind another: extended, or exported again', async () => {
    const throughs = [
      "import type { NewItem as Base } from '@shop/core';\nexport interface NewItem extends Base {}\n",
      "export type { NewItem } from '@shop/core';\n",
    ];
    for (const through of throughs) {
      const shop = makeShop(sharing(['@shop/contracts', '@shop/core'], workspace(taking, local('contracts', through, { dependencies: { '@shop/core': '*' } }), local('core', item()))));
      await isCompared(shop, 'packages/core/src/index.ts', through);
    }
  });

  it('is compared by a relative path out of the folder, in a package or in none', async () => {
    const files = workspace(orders([], takes("import type { NewItem } from '../../../shared/new-item';")), { 'shared/new-item.ts': item() });
    await isCompared(makeShop(files), 'shared/new-item.ts');
  });

  const client = (path = '/orders/items'): string => `export const post = async (item: { id: string }): Promise<void> => {\n  await fetch(\`\${process.env.ORDERS_URL}${path}\`, { method: 'POST', body: JSON.stringify(item) });\n};\n`;
  const callers = (from: string, uses: string[]): Files => under('apps/gateway', { ...inWorkspace('gateway', uses), ...nestApp(sends(`import { post } from '${from}';`, 'await post(item);')) });
  const taker = orders([], takes('', '{ id: string }'));

  it('has the calls in it read', async () => {
    const shop = makeShop(workspace(callers('@shop/client', ['@shop/client']), taker, local('client', client())));
    await buildProject({ config: shop.at('flowatlas.config.json') });
    expect(await shop.answers()).toEqual(['safe', []]);
    shop.edit('packages/client/src/index.ts', '/orders/items', '/orders/gone');
    expect((await shop.answers())[0]).toBe('unsafe');
  });

  const aliased = { 'tsconfig.base.json': { compilerOptions: { ...compilerOptions, paths: { '@shop/client': ['packages/client/src'] } } } };

  it('is named where no manifest declares the code, and read once one does', async () => {
    const shop = makeShop(workspace(callers('@shop/client', []), taker, local('client', client()), aliased));
    await buildProject({ config: shop.at('flowatlas.config.json') });
    expect(await shop.answers()).toEqual(['safe', []]);
    // `doctor` says so before anything there changes.
    const doctor = runDoctorCommand({ config: shop.at('flowatlas.config.json'), baseline: false, out: shop.at('.flowatlas/doctor') }, quiet);
    const notes = doctor.report.unresolved.byReason.filter(({ reason }) => reason === 'outside-code-unread');
    expect(notes).toMatchObject([{ count: 1, kind: 'note' }]);
    expect(JSON.stringify(notes)).toContain('gateway imports packages/client/src/index.ts from elsewhere in its repository');
    shop.edit('packages/client/src/index.ts', '/orders/items', '/orders/gone');
    expect(await shop.answers()).toEqual(['unknown', ['package-not-read gateway']]);
    // Neither a gate nor `spec diff` lets it pass.
    expect((await shop.diff({ failOnContractBreak: true })).run.exitCode).toBe(EXIT.failed);
    expect((await runSpecDiff('v1', undefined, { config: shop.at('flowatlas.config.json') }, quiet)).exitCode).toBe(EXIT.failed);
    expect(await hintOf(shop)).toBe('Declare "@shop/client" in the dependencies of apps/gateway/package.json, and its code is read as part of the service.');
    // The same between two commits.
    git(shop.root, 'commit', '-qam', 'gone');
    expect((await shop.diff({}, 'HEAD')).said).toEqual(['package-not-read gateway']);
    // What it says to do is what helps: declared since before the change, the call is compared.
    git(shop.root, 'checkout', '-q', 'v1');
    writeFiles(shop.at('apps/gateway'), { 'package.json': inWorkspace('gateway', ['@shop/client'])['package.json'] });
    git(shop.root, 'commit', '-qam', 'declared');
    git(shop.root, 'tag', '-f', 'v1');
    shop.edit('packages/client/src/index.ts', '/orders/items', '/orders/gone');
    expect(await shop.diff()).toMatchObject({ verdict: 'unsafe', said: [] });
  });

  it('is named where only its name led to the code', async () => {
    const shop = makeShop(workspace(callers('@shop/client', []), taker, local('client', client())));
    expect(await shop.diff()).toMatchObject({ verdict: 'safe', said: [] });
    shop.edit('packages/client/src/index.ts', '/orders/items', '/orders/gone');
    expect(await shop.diff()).toMatchObject({ verdict: 'unknown', said: ['package-not-read gateway'] });
  });

  it('is named by a relative path to code in no package', async () => {
    const shop = makeShop(workspace(callers('../../../shared/client', []), taker, { 'shared/client.ts': client() }));
    await buildProject({ config: shop.at('flowatlas.config.json') });
    expect(await shop.answers()).toEqual(['safe', []]);
    shop.edit('shared/client.ts', '/orders/items', '/orders/gone');
    expect(await shop.answers()).toEqual(['unknown', ['package-not-read gateway']]);
    expect(await hintOf(shop)).toBe('Make it a package of the workspace, declared in apps/gateway/package.json, and the code is read as part of the service.');
  });

  it('is not named for a change nothing can come of', async () => {
    const shop = makeShop(workspace(callers('@shop/client', []), taker, local('client', `// Sends.\n${client()}`), aliased));
    shop.edit('packages/client/src/index.ts', '// Sends.\n', '/* Sends an item,\n   and waits. */\n\n');
    shop.edit('packages/client/src/index.ts', "{ method: 'POST', body", "{\n    method: 'POST',\n    body");
    writeFiles(shop.root, {
      'README.md': 'A shop.\n',
      'eslint.config.js': 'export default [];\n',
      'packages/client/README.md': 'A client.\n',
      'packages/client/src/index.test.ts': "import { post } from './index';\nvoid post({ id: 'a' });\n",
    });
    expect(await shop.diff()).toMatchObject({ verdict: 'safe', said: [] });
  });

  /** `orders` with the package outside the workspace, declared as the folder it is. */
  const byFolder = (): Files => {
    const own = { ...inWorkspace('orders'), 'package.json': { name: '@shop/orders', dependencies: { ...nest, '@shop/contracts': 'file:../../lib/contracts' } } };
    return workspace(under('apps/orders', { ...own, ...nestApp(takes("import type { NewItem } from '@shop/contracts';")) }), under('lib/contracts', { 'package.json': { name: '@shop/contracts', types: './src/index.ts' }, 'src/index.ts': item() }));
  };

  it('is named where its name resolves to nothing', async () => {
    const shop = makeShop(byFolder());
    expect(await shop.diff()).toMatchObject({ verdict: 'safe', said: [] });
    shop.edit('lib/contracts/package.json', '"types"', '"version": "1.0.1",\n  "scripts": { "lint": "eslint ." },\n  "types"');
    expect((await shop.diff()).said).toEqual([]);
    shop.edit('lib/contracts/src/index.ts', item(), item('dueOn'));
    expect(await shop.diff()).toMatchObject({ verdict: 'unknown', said: ['package-not-read orders'] });
    expect(await hintOf(shop)).toBe('Declare "@shop/contracts" in the dependencies of apps/orders/package.json, or run the package manager\'s install.');
  });

  const built = { main: './dist/index.js', types: './dist/index.d.ts' };
  /** A class whose optional field only its decorator tells, which a declaration file has lost. */
  const dto = (rest = ''): string => `import { IsOptional } from 'class-validator';\nexport class NewItem {\n  id!: string;\n  @IsOptional()\n  note!: string;\n${rest}}\n`;
  const declared = (rest = ''): string => `export declare class NewItem {\n  id: string;\n  note: string;\n${rest}}\n`;
  const ignoring = (files: Files): Files => ({ ...files, '.gitignore': `${String(files['.gitignore'])}dist\n` });
  const buildOf = (shop: Shop, rest = ''): void => writeFiles(shop.at('packages/contracts/dist'), { 'index.d.ts': declared(rest), 'index.js': '' });
  const unbuild = (shop: Shop): void => rmSync(shop.at('packages/contracts/dist'), { recursive: true });
  const shopOfClass = (): Shop => makeShop(ignoring(sharing(['@shop/contracts'], workspace(orders(['@shop/contracts'], takes("import { NewItem } from '@shop/contracts';")), local('contracts', dto(), built)))));

  it('is read from its source on both sides where its build is in no commit', async () => {
    const shop = shopOfClass();
    symlinkSync('../../packages/contracts', (mkdirSync(shop.at('node_modules/@shop'), { recursive: true }), shop.at('node_modules/@shop/contracts')));
    buildOf(shop);
    const { run, ...rest } = await shop.diff();
    expect([rest.verdict, rest.said, run.report.types.changed]).toEqual(['safe', [], []]);
    // A build from before the change says nothing of it, and one made since the same as its source.
    shop.edit('packages/contracts/src/index.ts', dto(), dto('  dueOn!: string;\n'));
    expect(await shop.diff()).toMatchObject({ verdict: 'unsafe', said: [] });
    buildOf(shop, '  dueOn: string;\n');
    expect(await shop.diff()).toMatchObject({ verdict: 'unsafe', said: [] });
  });

  it('is compared with a built graph by its source, whether its build came or went since', async () => {
    const shop = shopOfClass();
    const path = shop.at('flowatlas.config.json');
    await buildProject({ config: path });
    expect(await sinceBuild(shop)).toMatchObject({ verdict: 'safe' });
    buildOf(shop);
    expect(await sinceBuild(shop)).toMatchObject({ verdict: 'safe' });
    // Nothing the build read is another for it, so it reads nothing again.
    expect((await buildProject({ config: path })).plan['orders']?.reason ?? '').not.toContain('dist');
    writeFiles(shop.at('packages/contracts'), { 'src/index.ts': dto('  dueOn!: string;\n') });
    expect(await sinceBuild(shop)).toMatchObject({ verdict: 'unsafe' });
    writeFiles(shop.at('packages/contracts'), { 'src/index.ts': dto() });
    unbuild(shop);
    expect(await sinceBuild(shop)).toMatchObject({ verdict: 'safe' });
  });

  it('is compared by its source where git keeps its build as well', async () => {
    const shop = makeShop(sharing(['@shop/contracts'], workspace(taking, local('contracts', item(), built), { 'packages/contracts/dist/index.d.ts': item() })));
    expect(await shop.diff()).toMatchObject({ verdict: 'safe', said: [] });
    shop.edit('packages/contracts/dist/index.d.ts', item(), item('note'));
    expect(await shop.diff()).toMatchObject({ verdict: 'safe', said: [] });
    shop.edit('packages/contracts/src/index.ts', item(), item('dueOn'));
    expect(await shop.diff()).toMatchObject({ verdict: 'unsafe', said: [] });
  });

  it('is read from its build where it has no source, and named where that is another', async () => {
    const files = { 'packages/contracts/package.json': { name: '@shop/contracts', ...built }, 'packages/contracts/dist/index.d.ts': item() };
    await isCompared(makeShop(sharing(['@shop/contracts'], workspace(taking, files))), 'packages/contracts/dist/index.d.ts');
  });

  it('is not compared by its build where its types are not read, whichever of the two changed, and by its source where they are', async () => {
    const changes: Array<[string, (shop: Shop) => void, string]> = [
      ['source changed', (shop) => shop.edit('packages/contracts/src/index.ts', item(), item('dueOn')), 'unsafe'],
      ['build changed', (shop) => shop.edit('packages/contracts/dist/index.d.ts', item(), item('dueOn')), 'safe'],
      ['build gone', unbuild, 'safe'],
    ];
    const files = workspace(taking, local('contracts', item(), built), { 'packages/contracts/dist/index.d.ts': item() });
    for (const [name, change, bySource] of changes) {
      for (const [each, after] of [[byName(files), ['unknown', 'unknown', ['package-not-read orders']]], [files, [bySource, bySource, []]]] as const) {
        const shop = makeShop(each);
        await buildProject({ config: shop.at('flowatlas.config.json') });
        expect([name, (await sinceBuild(shop)).verdict, ...(await shop.answers())]).toEqual([name, 'safe', 'safe', []]);
        change(shop);
        expect([name, (await sinceBuild(shop)).verdict, ...(await shop.answers())]).toEqual([name, ...after]);
      }
    }
  });

  it('is never safe where its types are not read and git ignores its build, once a change can be seen', async () => {
    const inSource = (shop: Shop): void => shop.edit('packages/contracts/src/index.ts', item(), item('dueOn'));
    const inBuild = (shop: Shop): void => shop.edit('packages/contracts/dist/index.d.ts', item(), item('dueOn'));
    const named = ['unknown', ['package-not-read orders']];
    // No commit has the build, so in a diff only the source tells a change. The last build has read it, which
    // check-change asks with a ref as well (R261).
    const changes: Array<[string, (shop: Shop) => void, unknown[]]> = [
      ['source changed', inSource, named],
      ['build changed', inBuild, ['safe', []]],
      ['both changed', (shop) => (inSource(shop), inBuild(shop)), named],
      ['build gone', unbuild, ['safe', []]],
    ];
    for (const [name, change, sinceCommit] of changes) {
      const shop = makeShop(ignoring(byName(workspace(taking, local('contracts', item(), built)))));
      writeFiles(shop.at('packages/contracts'), { 'dist/index.d.ts': item() });
      await buildProject({ config: shop.at('flowatlas.config.json') });
      expect([name, (await sinceBuild(shop)).verdict]).toEqual([name, 'safe']);
      change(shop);
      expect([name, (await sinceBuild(shop)).verdict, ...(await shop.answers('unknown'))]).toEqual([name, 'unknown', ...sinceCommit]);
    }
  });

  it("is named against the team's graph too, by the commit that was built at, and where that is not here", async () => {
    for (const isRead of [false, true]) {
      const files = workspace(taking, local('contracts', item()));
      const shop = makeShop(isRead ? files : byName(files));
      const config = shop.at('flowatlas.config.json');
      const team = shop.at('.flowatlas/team.tgz');
      await buildProject({ config });
      runPublish({ config, output: team }, quiet);
      await runPull(team, { config }, quiet);
      const against = async (): Promise<[string, string[], number]> => {
        const { run, verdict, warnings } = await shop.diff({ pulled: true, failOnContractBreak: true });
        return [verdict, warnings.map(({ message }) => message), run.exitCode];
      };
      expect(await against()).toEqual(['safe', [], EXIT.ok]);
      shop.edit('packages/contracts/src/index.ts', item(), item('dueOn'));
      if (isRead) {
        expect((await against())[0]).toBe('unsafe');
        continue;
      }
      expect(await against()).toEqual(['unknown', [expect.stringContaining('it has the types of @shop/contracts by name alone')], EXIT.failed]);
      shop.edit('packages/contracts/src/index.ts', item('dueOn'), item());
      expect((await against())[0]).toBe('safe');
      // Another history, which does not have the commit the graph is of.
      rmSync(shop.at('.git'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      git(shop.root, 'init', '-q');
      git(shop.root, 'add', '-A');
      git(shop.root, 'commit', '-qm', 'anew');
      expect(await against()).toEqual(['unknown', [expect.stringContaining("(@shop/contracts), and the commit the team's graph was built at is not here")], EXIT.failed]);
    }
  });

  it("is asked of the commit of the team's graph only where something of it is not read", () => {
    const shop = makeShop(workspace(taking, local('contracts', item())));
    const loaded = loadConfig(shop.at('flowatlas.config.json'));
    const side = (sha: string | null, ref: string | null, outside?: object): BuildAtRefResult =>
      ({ sources: { orders: { sha, ref } }, repoGraphs: { orders: { nodes: [{ id: 'repo:orders', meta: outside === undefined ? {} : { outside } }], types: {} } } }) as unknown as BuildAtRefResult;
    const asked = (outside?: object): [number, number] => {
      vi.mocked(hasCommit).mockClear();
      const { length } = packagesNotRead(loaded, side('0'.repeat(40), 'pulled'), side(null, null, outside));
      return [vi.mocked(hasCommit).mock.calls.length, length];
    };
    expect(asked()).toEqual([0, 0]);
    // What was read from a build of it was read.
    expect(asked({ built: ['packages/contracts/dist/index.d.ts'] })).toEqual([0, 0]);
    expect(asked({ named: ['@shop/contracts'] })).toEqual([1, 1]);
  });

  // Git composes the names of folders on macOS alone. How a name is asked of is tested on every system in git-names.test.ts.
  describe.runIf(process.platform === 'darwin')('in a folder whose name the disk keeps as a letter and a mark (R261)', () => {
    const KIT = 'packages/cafe\u0301-kit';
    const kit = (source: string, main: object = built, at = 'src/index.ts'): Files => under(KIT, { 'package.json': { name: '@shop/contracts', ...main }, [at]: source });
    const builtShop = async (files: Files, isBuilt = true): Promise<Shop> => {
      const shop = makeShop(ignoring(files));
      if (isBuilt) writeFiles(shop.at(KIT), { 'dist/index.d.ts': item() });
      await buildProject({ config: shop.at('flowatlas.config.json') });
      expect((await sinceBuild(shop)).verdict).toBe('safe');
      return shop;
    };

    it('is not compared by an old build of it, where the configuration lists it and where it does not', async () => {
      const listed = await builtShop(sharing(['@shop/contracts'], workspace(taking, kit(item(), built, 'code/contracts.ts'))));
      listed.edit(`${KIT}/code/contracts.ts`, item(), item('dueOn'));
      const check = await checkWorkingTree(loadConfig(listed.at('flowatlas.config.json')), {});
      expect(check.report.warnings.map(({ message }) => message).join('\n')).toContain('it takes types from a build of @shop/contracts that is older than what changed there');
      expect((await sinceBuild(listed)).verdict).toBe('unknown');
      // Read from its source where nothing lists it (R256), so what is new there is found.
      const files = workspace(taking, kit(item()));
      for (const [each, verdict] of [[byName(files), 'unknown'], [files, 'unsafe']] as const) {
        const unlisted = await builtShop(each);
        unlisted.edit(`${KIT}/src/index.ts`, item(), item('dueOn'));
        expect((await sinceBuild(unlisted)).verdict).toBe(verdict);
      }
    });

    it('is named where its types are not read and it has no build, with the line that has it compared, and compared where they are (R256)', async () => {
      const files = workspace(taking, kit(item(), { main: './src/index.ts', types: './src/index.ts' }));
      const [shop, read] = [await builtShop(byName(files), false), await builtShop(files, false)];
      for (const each of [shop, read]) each.edit(`${KIT}/src/index.ts`, item(), item('dueOn'));
      expect((await sinceBuild(shop)).verdict).toBe('unknown');
      expect(await hintOf(shop)).toContain('Add "@shop/contracts" to "sharedPackages"');
      expect((await sinceBuild(read)).verdict).toBe('unsafe');
    });

    it('is named where a file of it is imported by its path and changed', async () => {
      const callersOf = under('apps/gateway', { ...inWorkspace('gateway'), ...nestApp(sends(`import { post } from '../../../${KIT}/src/index';`, 'await post(item);')) });
      const shop = await builtShop(workspace(callersOf, taker, kit(client(), {})), false);
      shop.edit(`${KIT}/src/index.ts`, '/orders/items', '/orders/gone');
      expect((await sinceBuild(shop)).verdict).toBe('unknown');
      expect((await shop.diff()).said).toEqual(['package-not-read gateway']);
    });

    it('changes nothing in a diff by a build that is in no commit', async () => {
      const shop = makeShop(ignoring(sharing(['@shop/contracts'], workspace(taking, kit(item(), built, 'code/contracts.ts')))));
      writeFiles(shop.at(KIT), { 'dist/index.d.ts': item() });
      const { types, nodes } = (await shop.diff()).run.report;
      expect([types.added, types.removed, types.changed, nodes.changed]).toEqual([[], [], [], []]);
    });
  });

  it('is said by doctor at its own path, for the service that imports it alone, and no service is one to list', async () => {
    // `orders` runs the gateway's code, and the gateway the client's; `orders` has a type of the gateway's too.
    const gateway = under('apps/gateway', { ...inWorkspace('gateway'), ...nestApp(sends("import { post } from '../../../packages/client/src/index';", 'await post(item);')), 'src/index.ts': `import { post } from '../../../packages/client/src/index';\nexport const forward = post;\n${item()}` });
    const uses = "import { forward, type NewItem } from '../../gateway/src/index';\nexport const again = forward;";
    const shop = makeShop(workspace(gateway, orders([], takes(uses)), local('client', client())));
    await buildProject({ config: shop.at('flowatlas.config.json') });
    const { report, text } = runDoctorCommand({ config: shop.at('flowatlas.config.json'), baseline: false, out: shop.at('.flowatlas/doctor') }, quiet);
    const said = JSON.stringify(report);
    expect(said).toContain('gateway imports packages/client/src/index.ts');
    expect(said).not.toContain('orders imports packages/client');
    expect(said).not.toContain('\\"@shop/gateway\\" to');
    expect(text).toContain('packages/client/src/index.ts:1');
    expect(text).not.toContain('/../');
  });

  const installed = (shop: Shop, version: string, ...fields: string[]): void =>
    writeFiles(shop.at('node_modules/@shop/contracts'), { 'package.json': { name: '@shop/contracts', version, types: './src/index.ts' }, 'src/index.ts': item(...fields) });

  it('is named where an install made a copy of it', async () => {
    const shop = makeShop(byFolder());
    installed(shop, '1.0.0');
    writeFiles(shop.at('lib/contracts'), { 'README.md': 'Shapes.\n', '.eslintrc.json': {}, 'src/index.test.ts': 'export {};\n' });
    expect(await shop.diff()).toMatchObject({ verdict: 'safe', said: [] });
    shop.edit('lib/contracts/src/index.ts', item(), item('dueOn'));
    expect(await shop.diff()).toMatchObject({ verdict: 'unknown', said: ['package-not-read orders'] });
  });

  it('is read on both sides as it is installed, from the top or in a repository of its own', async () => {
    const shop = makeShop({ ...workspace(orders(['@shop/contracts'], takes("import type { NewItem } from '@shop/contracts';"))), 'flowatlas.config.json': config({ sharedPackages: ['@shop/contracts'] }) });
    installed(shop, '1.0.0', 'dueOn');
    // The gateway sends no such field: it was broken before, and is no news.
    const { run, said } = await shop.diff();
    expect([said, run.report.contracts.new, run.report.types.added]).toEqual([[], [], []]);

    const alone = makeShop({
      'flowatlas.config.json': { services: [{ name: 'orders', repo: '.', type: 'nestjs' }], sharedPackages: ['@shop/contracts'], output: '.flowatlas' },
      '.gitignore': '.flowatlas/\nnode_modules\n',
      'package.json': { name: 'orders', dependencies: { ...nest, '@shop/contracts': '1.0.0' } },
      'tsconfig.json': { compilerOptions, include: ['src'] },
      ...nestApp(takes("import type { NewItem } from '@shop/contracts';")),
    });
    installed(alone, '1.0.0');
    const { types, nodes } = (await alone.diff()).run.report;
    expect([types.added, types.removed, types.changed, nodes.changed]).toEqual([[], [], [], []]);
  });

  it('is named, as an installed one, where the lockfile moves it to another version', async () => {
    const lock = (version: string, other = '1.0.0'): string => `"@shop/contracts@^1.0.0":\n  version "${version}"\n\n"left-pad@^1.0.0":\n  version "${other}"\n`;
    const shop = makeShop({ ...workspace(orders(['@shop/contracts'], takes("import type { NewItem } from '@shop/contracts';"))), 'flowatlas.config.json': config({ sharedPackages: ['@shop/contracts'] }), 'yarn.lock': lock('1.0.0') });
    installed(shop, '1.1.0', 'dueOn');
    writeFileSync(shop.at('yarn.lock'), lock('1.0.0', '1.3.0'));
    expect((await shop.diff()).said).toEqual([]);
    writeFileSync(shop.at('yarn.lock'), lock('1.1.0'));
    expect(await shop.diff()).toMatchObject({ verdict: 'unknown', said: ['package-not-read orders'] });
    // The team's graph was read from an install of its own, so the two versions are compared.
    writeFileSync(shop.at('yarn.lock'), lock('1.0.0'));
    installed(shop, '1.0.0');
    const [path, team] = [shop.at('flowatlas.config.json'), shop.at('.flowatlas/team.tgz')];
    await buildProject({ config: path });
    runPublish({ config: path, output: team }, quiet);
    await runPull(team, { config: path }, quiet);
    writeFileSync(shop.at('yarn.lock'), lock('1.1.0'));
    installed(shop, '1.1.0', 'dueOn');
    expect(await shop.diff({ pulled: true })).toMatchObject({ verdict: 'unsafe', said: [] });
  });
});
