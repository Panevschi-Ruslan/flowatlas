import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadConfig, type ProjectGraph } from '@flowatlas/core';
import { checkContracts } from '@flowatlas/contracts';
import { checkChangeAnswer, type ChangeCheck } from '@flowatlas/mcp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runDiff } from '../commands/diff.js';
import { git, makeRepository, writeFiles, type Files } from '../commands/test-superproject.js';
import { commentFacts } from '../report/diff-comment.js';

// Each compares whole repositories, several times over: a slow machine needs more than the usual minute.
vi.setConfig({ testTimeout: 240_000 });

/**
 * One class of a local package on both ends of a request (R235): a Nest service
 * takes it and a React application imports it. Only the server's reader reads
 * decorators, and a declaration file has none, so one class was found to differ
 * from itself wherever the two were read by different readers or files.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-declaration-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const under = (dir: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${dir}/${path}`, content]));
const compilerOptions = { target: 'ES2022', module: 'commonjs', moduleResolution: 'node', experimentalDecorators: true, strict: true, jsx: 'react-jsx' };
const uses = { '@shop/contracts': '*' };
const nest = (takes: string): Files => ({
  'package.json': { name: '@shop/api', dependencies: { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0', ...uses } },
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nvoid NestFactory.create(AppModule).then((app) => app.listen(3000));\n",
  'src/app.module.ts': "import { Module } from '@nestjs/common';\nimport { OrdersController } from './orders.controller';\n@Module({ controllers: [OrdersController] })\nexport class AppModule {}\n",
  'src/orders.controller.ts': takes,
});
const takes = (from = '@shop/contracts', type = 'CreateOrder'): string => `import { Body, Controller, Post } from '@nestjs/common';\nimport { CreateOrder } from '${from}';\n@Controller('orders')\nexport class OrdersController {\n  @Post()\n  add(@Body() order: ${type}): void {}\n}\n`;
const sends = (written: string, imports = "import type { CreateOrder } from '@shop/contracts';"): string =>
  `${imports}\nexport const send = async (order: CreateOrder): Promise<void> => {\n  await fetch(\`\${process.env.API_URL}/orders\`, { method: 'POST', body: JSON.stringify(${written}) });\n};\nexport const Orders = () => <button onClick={() => void send({ id: 'a', coupon: 'b' })} />;\n`;
const gives = "import { Controller, Get } from '@nestjs/common';\nimport { CreateOrder } from '@shop/contracts';\n@Controller('orders')\nexport class OrdersController {\n  @Get()\n  last(): CreateOrder {\n    return new CreateOrder();\n  }\n}\n";
const reads = (type: string): string =>
  `import axios from 'axios';\nimport type { CreateOrder } from '@shop/contracts';\nexport const last = () => axios.get<${type}>(\`\${process.env.API_URL}/orders\`).then((answer) => answer.data);\nexport const Orders = () => <button onClick={() => void last()} />;\n`;
const web = (screen: string): Files => ({ 'package.json': { name: '@shop/web', dependencies: { react: '18.0.0', axios: '1.7.0', ...uses } }, 'src/orders.tsx': screen });
const order = (...lines: string[]): string => `import { Exclude, Expose } from 'class-transformer';\nimport { IsOptional, IsString } from 'class-validator';\nexport class CreateOrder {\n  @IsString()\n  id!: string;\n${lines.map((line) => `  ${line}\n`).join('')}}\n`;
const optional = '@IsOptional() coupon!: string;';
const named = (dir: string): string => dir.split('/').at(-1) as string;
const services = [
  { name: 'web', repo: './apps/web', type: 'react' },
  { name: 'api', repo: './apps/api', type: 'nestjs', baseUrlEnv: ['API_URL'] },
];
const shopOf = (source: string, screen = sends('order'), rest: Files = {}): Files => ({
  'flowatlas.config.json': { services, sharedPackages: ['@shop/contracts'], output: '.flowatlas' },
  '.gitignore': '.flowatlas/\nnode_modules\ndist\n',
  'package.json': { name: 'shop', private: true, workspaces: ['apps/*', 'packages/*'] },
  ...under('apps/api', { ...nest(takes()), 'tsconfig.json': { compilerOptions } }),
  ...under('apps/web', { ...web(screen), 'tsconfig.json': { compilerOptions } }),
  ...under('packages/contracts', { 'package.json': { name: '@shop/contracts', main: './dist/index.js', types: './dist/index.d.ts' }, 'src/index.ts': source }),
  ...rest,
});
/** A class with a type of an installed package nothing lists, and that package. */
const withId = `import { ObjectId } from 'mongodb';\n${order(optional, 'owner!: ObjectId;')}`;
const mongodb = under('node_modules/mongodb', { 'package.json': { name: 'mongodb', version: '6.0.0', types: './index.d.ts' }, 'index.d.ts': 'export declare class ObjectId {\n  readonly id: string;\n}\n' });
/** A class with a field a compiler sees as optional only where it is strict, and a server that is not. */
const withUndefined = order(optional, 'note!: string | undefined;');
const loose = { compilerOptions: { ...compilerOptions, strict: false } };
const looseApi: Files = { 'apps/api/tsconfig.json': loose };

let made = 0;
const makeShop = (files: Files) => {
  const root = join(scratch, `${(made += 1)}`, 'shop');
  makeRepository(root, files);
  git(root, 'tag', 'v1');
  const at = (path: string): string => join(root, path);
  const config = at('flowatlas.config.json');
  return {
    at,
    write: (written: Files): void => writeFiles(root, written),
    /** As a package manager puts it: a link by its name. */
    link: (): void => {
      mkdirSync(dirname(at('node_modules/@shop/contracts')), { recursive: true });
      symlinkSync(at('packages/contracts'), at('node_modules/@shop/contracts'), process.platform === 'win32' ? 'junction' : 'dir');
    },
    build: (...lines: string[]): void => writeFiles(root, { 'packages/contracts/dist/index.d.ts': `export declare class CreateOrder {\n  id: string;\n${lines.map((line) => `  ${line}\n`).join('')}}\n`, 'packages/contracts/dist/index.js': '' }),
    unbuild: (): void => rmSync(at('packages/contracts/dist'), { recursive: true }),
    /** What is found once these services are built, or all of them; the others are as they were built last. */
    found: async (...service: string[]): Promise<Array<[string, string, string]>> => {
      await buildProject({ config, ...(service.length === 0 ? {} : { service }) });
      const report = checkContracts(JSON.parse(readFileSync(at('.flowatlas/project-graph.json'), 'utf8')) as ProjectGraph);
      expect(report.edges.length).toBeGreaterThan(0);
      return report.findings.map(({ severity, kind, field }) => [severity, kind, field]);
    },
    sinceBuild: async (options = {}) => (checkChangeAnswer((await checkWorkingTree(loadConfig(config), options)) as ChangeCheck, { maxNodes: 20 }) as { verdict?: string }).verdict,
    diff: async () => {
      const run = await runDiff('v1', undefined, { config, cache: false }, quiet);
      return commentFacts(run.report, run.docs, false).verdict;
    },
  };
};

describe('one class of a local package on both ends', () => {
  it('is one type, whichever of its two readers reads decorators and whatever was built', async () => {
    const shop = makeShop(shopOf(order(optional)));
    expect(await shop.found()).toEqual([]);
    shop.link();
    shop.build('coupon: string;');
    expect(await shop.found()).toEqual([]);
    shop.unbuild();
    expect([await shop.sinceBuild(), await shop.sinceBuild({ base: 'v1' })]).toEqual(['safe', 'safe']);
    expect(await shop.found()).toEqual([]);
  });

  it('is what the server says it takes, against an object the client writes', async () => {
    const shop = makeShop(shopOf(order(optional), sends("{ id: order.id }")));
    expect(await shop.found()).toEqual([]);
    shop.link();
    shop.build('coupon: string;');
    expect(await shop.found()).toEqual([]);
    expect(await shop.diff()).toBe('safe');
    // What it takes and is not sent is still a break, and the source says so before anybody builds it.
    shop.write({ 'packages/contracts/src/index.ts': order(optional, '@IsString() dueOn!: string;') });
    expect([await shop.sinceBuild(), await shop.sinceBuild({ base: 'v1' }), await shop.diff()]).toEqual(['unsafe', 'unsafe', 'unsafe']);
    expect(await shop.found()).toEqual([['error', 'missing_required', 'dueOn']]);
  });

  it('is no error where a field is renamed or left out as it is written', async () => {
    const renamed = order("@Expose({ name: 'order_id' }) number!: string;", '@Exclude() secret!: string;');
    expect(await makeShop(shopOf(renamed)).found()).toEqual([]);
  });

  it('is an error where the client writes neither name of a renamed field', async () => {
    const source = order("@Expose({ name: 'order_id' }) number!: string;");
    const written = async (each: string) => (await makeShop(shopOf(source, sends(each))).found()).filter(([, kind]) => kind !== 'extra_field');
    expect(await written('{ id: order.id }')).toEqual([['error', 'missing_required', 'order_id']]);
    expect(await written('{ id: order.id, order_id: 5 }')).toEqual([['error', 'type_mismatch', 'order_id']]);
    expect(await written('{ id: order.id, number: order.number }')).toEqual([['warning', 'missing_required', 'order_id']]);
  });

  it('is one type where the field is optional as it is written, whatever decorators say', async () => {
    const shop = makeShop(shopOf(order('coupon?: string;')));
    expect(await shop.found()).toEqual([]);
    shop.link();
    shop.build('coupon?: string;');
    expect(await shop.found()).toEqual([]);
    shop.write({ 'apps/web/src/orders.tsx': sends('{ id: order.id }') });
    expect(await shop.found()).toEqual([]);
  });

  it('is one type in an answer as well', async () => {
    const answering = (source: string, type = 'CreateOrder'): Files => shopOf(source, reads(type), { 'apps/api/src/orders.controller.ts': gives });
    const fields = [optional, 'note?: string;', "@Expose({ name: 'order_id' }) number!: string;", '@Exclude() secret!: string;'];
    const shop = makeShop(answering(order(...fields)));
    expect(await shop.found()).toEqual([]);
    shop.link();
    shop.build('coupon: string;', 'note?: string;', 'number: string;', 'secret: string;');
    expect(await shop.found()).toEqual([]);
    expect(await shop.diff()).toBe('safe');
    shop.unbuild();
    expect([await shop.sinceBuild(), await shop.sinceBuild({ base: 'v1' })]).toEqual(['safe', 'safe']);
    const read = async (type: string) => (await makeShop(answering(order(...fields), type)).found()).filter(([, kind]) => kind !== 'extra_field');
    expect(await read('{ dueOn: string }')).toEqual([['error', 'missing_required', 'dueOn']]);
    expect(await read('{ order_id: number }')).toEqual([['error', 'type_mismatch', 'order_id']]);
  });

  it('is one type whatever else is in it and however each service is compiled', async () => {
    for (const [source, rest] of [[withId, mongodb], [withUndefined, looseApi], [order(optional, 'total!: Missing;'), {}]] as const) {
      expect(await makeShop(shopOf(source, sends('order'), rest)).found()).toEqual([]);
    }
  });

  it('is two where the services were built from two states of it', async () => {
    const shop = makeShop(shopOf(order(optional)));
    expect(await shop.found()).toEqual([]);
    shop.write({ 'packages/contracts/src/index.ts': order(optional, 'dueOn!: string;') });
    // One file and no second copy: the server has the field too once it is built again, so nothing is certain (R262).
    expect((await shop.found('web')).map(([severity, kind]) => [severity, kind])).toEqual([['warning', 'type_mismatch']]);
    expect(await shop.found()).toEqual([]);
  });

  it('is two where an import in it leads each service to another file', async () => {
    const leading = (version: string): Files[string] => ({ compilerOptions: { ...compilerOptions, baseUrl: '.', paths: { '@lib/money': [`../../libs/money-${version}/index.ts`] } } });
    const priced = `import type { Money } from '@lib/money';\n${order(optional, 'total!: Money;')}`;
    const libs = { 'libs/money-v1/index.ts': 'export interface Money { amount: string }\n', 'libs/money-v2/index.ts': 'export interface Money { amount: number }\n' };
    const found = (version: string) => makeShop(shopOf(priced, sends('order'), { ...libs, 'apps/api/tsconfig.json': leading('v1'), 'apps/web/tsconfig.json': leading(version) })).found();
    expect(await found('v1')).toEqual([]);
    expect((await found('v2')).map(([severity, kind]) => [severity, kind])).toEqual([['error', 'type_mismatch']]);
  });

  it('is one type with one manifest at the root too, inside another shape as well', async () => {
    const lib = { 'libs/orders.ts': order(optional, "@Expose({ name: 'order_id' }) number!: string;") };
    const files = (type: string, written: string): Files => {
      const every = shopOf('', sends(written, "import type { CreateOrder } from '../../../libs/orders';"), lib);
      const kept = Object.entries(every).filter(([path]) => !path.startsWith('packages/') && !(path.startsWith('apps/') && named(path) === 'package.json'));
      const extended = { extends: '../../tsconfig.json', include: ['src'] };
      const configs = { 'tsconfig.json': { compilerOptions }, 'apps/api/tsconfig.json': extended, 'apps/web/tsconfig.json': extended };
      return { ...Object.fromEntries(kept), ...configs, 'package.json': { name: 'shop', dependencies: { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0', react: '18.0.0' } }, 'apps/api/src/orders.controller.ts': takes('../../../libs/orders', type) };
    };
    expect(await makeShop(files('CreateOrder', 'order')).found()).toEqual([]);
    expect(await makeShop(files('{ orders: CreateOrder[] }', '{ orders: [order] }')).found()).toEqual([]);
  });
});

describe('two copies of one class', () => {
  /** What is found where each of two repositories has its own install of the packages. */
  const between = async (api: Files, web_: Files, isAnswer = false): Promise<string[][]> => {
    const root = join(scratch, `${(made += 1)}`);
    writeFiles(join(root, 'api'), { ...nest(isAnswer ? gives : takes()), 'tsconfig.json': { compilerOptions }, ...api });
    writeFiles(join(root, 'web'), { ...web(isAnswer ? reads('CreateOrder') : sends('order')),'tsconfig.json': { compilerOptions }, ...web_ });
    writeFiles(root, { 'flowatlas.config.json': { services: services.map((each) => ({ ...each, repo: `./${each.name}` })), sharedPackages: ['@shop/contracts', '@shop/money'], output: '.flowatlas' } });
    await buildProject({ config: join(root, 'flowatlas.config.json') });
    const report = checkContracts(JSON.parse(readFileSync(join(root, '.flowatlas/project-graph.json'), 'utf8')) as ProjectGraph);
    expect(report.edges.length).toBeGreaterThan(0);
    return report.findings.map(({ severity, kind }) => [severity, kind]);
  };
  const contracts = (source: string): Files => under('node_modules/@shop/contracts', { 'package.json': { name: '@shop/contracts', types: './index.ts' }, 'index.ts': source });
  const mismatch = [['error', 'type_mismatch']];

  it('that differ are said to, by a field or by a decorator alone, and not by a comment', async () => {
    const said = order('/** What the buyer has. */', '// May be left out.', '@IsOptional(/* always */)', 'coupon!: string;', '/** Nothing. */');
    for (const isAnswer of [false, true]) {
      for (const other of [order(), order('coupon!: string;')]) expect(await between(contracts(order(optional)), contracts(other), isAnswer)).toEqual(mismatch);
      expect(await between(contracts(order(optional)), contracts(said), isAnswer)).toEqual([]);
    }
  });

  it('are one with a type of a package nothing lists, and two where the compilers differ', async () => {
    const both = { ...contracts(withId), ...mongodb };
    expect(await between(both, both)).toEqual([]);
    expect(await between({ ...contracts(withUndefined), 'tsconfig.json': loose }, contracts(withUndefined))).toEqual(mismatch);
  });

  it('that differ in a type of another package are said to, behind whatever leads there', async () => {
    const money = (fields: string): Files =>
      under('node_modules/@shop/money', { 'package.json': { name: '@shop/money', types: './index.d.ts' }, 'index.d.ts': "export * from './money';\n", 'money.d.ts': `export interface Money { ${fields} }\n` });
    const imports = "import type { Money } from '@shop/money';\n";
    const ways: Array<[string, string]> = [
      ['a field', `${imports}${order(optional, 'total!: Money;')}`],
      ['a type written in place', order(optional, "total!: import('@shop/money').Money;")],
      ['what it extends', `${imports}${order(optional).replace('class CreateOrder', 'class CreateOrder implements Money')}export interface CreateOrder extends Money {}\n`],
    ];
    for (const [name, source] of ways) {
      const api = { ...contracts(source), ...money('amount: string') };
      expect([name, await between(api, { ...contracts(source), ...money('amount: string') })]).toEqual([name, []]);
      expect([name, await between(api, { ...contracts(source), ...money('amount: number') })]).toEqual([name, mismatch]);
    }
  });
});
