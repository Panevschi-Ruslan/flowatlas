import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { loadConfig, type ProjectGraph } from '@flowatlas/core';
import { checkContracts } from '@flowatlas/contracts';
import { checkChangeAnswer, type ChangeCheck } from '@flowatlas/mcp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { watchProject } from '../build/watch.js';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runContracts } from '../commands/contracts.js';
import { runDiff } from '../commands/diff.js';
import { runDoctorCommand } from '../commands/doctor.js';
import { driftOf } from '../commands/types.js';
import { git, makeRepository, writeFiles, type Files } from '../commands/test-superproject.js';
import { commentFacts } from '../report/diff-comment.js';

// Each builds a whole repository, some several times over: a slow machine needs more than the usual minute.
vi.setConfig({ testTimeout: 240_000 });

/**
 * A workspace of a Nest service and a React application that share a package
 * nothing in the configuration names (R256).
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-local-packages-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const under = (dir: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${dir}/${path}`, content]));
const compilerOptions = { target: 'ES2022', module: 'commonjs', moduleResolution: 'node', experimentalDecorators: true, strict: true, jsx: 'react-jsx' };
const uses = { '@shop/contracts': '*' };

interface End {
  readonly type: string;
  readonly imports?: string;
  /** Written beside it. */
  readonly own?: string;
  readonly dependencies?: Record<string, string>;
}
const takesFrom = (names: string, from = '@shop/contracts'): string => `import type { ${names} } from '${from}';`;
const order: End = { type: 'Order', imports: takesFrom('Order') };

const app = (name: string, { dependencies = uses }: End, more: Record<string, string>): Files => ({
  'package.json': { name: `@shop/${name}`, dependencies: { ...more, ...dependencies } },
  'tsconfig.json': { compilerOptions },
});
const api = (end: End): Files => ({
  ...app('api', end, { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0' }),
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nvoid NestFactory.create(AppModule).then((app) => app.listen(3000));\n",
  'src/app.module.ts': "import { Module } from '@nestjs/common';\nimport { OrdersController } from './orders.controller';\n@Module({ controllers: [OrdersController] })\nexport class AppModule {}\n",
  'src/orders.controller.ts': `import { Body, Controller, Post } from '@nestjs/common';\n${end.imports ?? ''}\n${end.own ?? ''}\n@Controller('orders')\nexport class OrdersController {\n  @Post()\n  add(@Body() order: ${end.type}): void {}\n}\n`,
});
const web = (end: End): Files => ({
  ...app('web', end, { react: '18.0.0' }),
  'src/orders.tsx': `${end.imports ?? ''}\n${end.own ?? ''}\nexport const send = async (order: ${end.type}): Promise<void> => {\n  await fetch(\`\${process.env.API_URL}/orders\`, { method: 'POST', body: JSON.stringify(order) });\n};\nexport const Orders = () => <button onClick={() => void send(undefined as never)} />;\n`,
});
const services = (repos: { web?: string; api?: string } = {}) => [
  { name: 'web', repo: repos.web ?? './apps/web', type: 'react' },
  { name: 'api', repo: repos.api ?? './apps/api', type: 'nestjs', baseUrlEnv: ['API_URL'] },
];
const contracts = (files: Files): Files => under('packages/contracts', { 'package.json': { name: '@shop/contracts', main: './dist/index.js', types: './dist/index.d.ts' }, ...files });
const root = { 'package.json': { name: 'shop', private: true, workspaces: ['apps/*', 'packages/*'] } };
const configured = (rest: object = {}): Files => ({ 'flowatlas.config.json': { services: services(), output: '.flowatlas', ...rest } });
const shopOf = (sent: End, taken: End, files: Files, rest: object = {}): Files => ({
  ...configured(rest),
  '.gitignore': '.flowatlas/\nnode_modules\ndist\n',
  ...root,
  ...under('apps/web', web(sent)),
  ...under('apps/api', api(taken)),
  ...contracts(files),
});

let made = 0;
const makeShop = (files: Files) => {
  const dir = join(scratch, `${(made += 1)}`, 'shop');
  makeRepository(dir, files);
  git(dir, 'tag', 'v1');
  const at = (path: string): string => join(dir, path);
  const config = at('flowatlas.config.json');
  const graph = (): ProjectGraph => JSON.parse(readFileSync(at('.flowatlas/project-graph.json'), 'utf8')) as ProjectGraph;
  const build = (...service: string[]) => buildProject({ config, ...(service.length === 0 ? {} : { service }) });
  return {
    at,
    config,
    graph,
    build,
    write: (written: Files): void => writeFiles(dir, written),
    remove: (path: string): void => rmSync(at(path), { recursive: true }),
    link: (): void => {
      mkdirSync(dirname(at('node_modules/@shop/contracts')), { recursive: true });
      symlinkSync(at('packages/contracts'), at('node_modules/@shop/contracts'), process.platform === 'win32' ? 'junction' : 'dir');
    },
    /** What is found, once these services are built, or all of them. */
    found: async (...service: string[]): Promise<string[]> => {
      await build(...service);
      const report = checkContracts(graph());
      expect(report.edges.length + report.unchecked.length).toBeGreaterThan(0);
      return report.findings.map(({ severity, kind, field }) => [severity, kind, field].join(' '));
    },
    unchecked: (): string[] => checkContracts(graph()).unchecked.filter(({ direction }) => direction === 'request').map(({ reason }) => reason),
    fieldsOf: (id: string) => graph().types[id]?.fields?.map(({ name, optional, type }) => `${name}${optional ? '?' : ''}: ${type}`),
    sinceBuild: async (options = {}) => (checkChangeAnswer((await checkWorkingTree(loadConfig(config), options)) as ChangeCheck, { maxNodes: 20 }) as { verdict?: string }).verdict,
    diff: async () => {
      const run = await runDiff('v1', undefined, { config, cache: false }, quiet);
      return commentFacts(run.report, run.docs, false).verdict;
    },
  };
};

const id = '@IsString() id!: string;';
const klass = (...lines: string[]): string => `import { IsOptional, IsString } from 'class-validator';\nexport class Order {\n${[id, ...lines].map((line) => `  ${line}\n`).join('')}}\n`;
const typings = (...lines: string[]): string => `export declare class Order {\n${['id: string;', ...lines].map((line) => `  ${line}\n`).join('')}}\n`;
const bare: End = { type: '{ id: string }' };
const source = 'packages/contracts/src/index.ts';
const built = 'packages/contracts/dist/index.d.ts';

describe('the types of a package of the repository that nothing lists', () => {
  const kinds: ReadonlyArray<readonly [name: string, declared: string, type: string, sent: string]> = [
    ['an interface', 'export interface Order { id: string; note: string }', 'Order', '{ id: string }'],
    ['a class', "import { IsString } from 'class-validator';\nexport class Order { @IsString() id!: string; @IsString() note!: string }", 'Order', '{ id: string }'],
    ['an alias of an object', 'export type Order = { id: string; note: string };', 'Order', '{ id: string }'],
    ['an alias of an intersection', 'interface Base { id: string }\nexport type Order = Base & { note: string };', 'Order', '{ id: string }'],
    ['a generic', 'export interface Page<T> { item: T; note: string }', 'Page<string>', '{ item: string }'],
    ['one inside a type of the service', 'export interface Line { id: string; note: string }', '{ line: Line }', '{ line: { id: string } }'],
    ['one a mapped type is made of', 'export interface Order { id: string; note?: string }', 'Required<Order>', '{ id: string }'],
    ['one a class of the service extends', 'export class Order { id!: string; note!: string }', 'Own', '{ id: string }'],
  ];
  it.each(kinds)('are read with their fields: %s', async (name, declared, type, sent) => {
    const names = ['Order', 'Page', 'Line'].filter((each) => type.includes(each) || (type === 'Own' && each === 'Order')).join(', ');
    const own = type === 'Own' ? 'export class Own extends Order {}' : '';
    const taken: End = { type, imports: takesFrom(names).replace('import type', type === 'Own' ? 'import' : 'import type'), own };
    const shop = makeShop(shopOf({ type: sent }, taken, { 'src/index.ts': declared }));
    expect(await shop.found()).toEqual([`error missing_required ${type.includes('Line') ? 'line.note' : 'note'}`]);
    expect(await makeShop(shopOf(taken, taken, { 'src/index.ts': declared })).found()).toEqual([]);
  });

  it('are read with their members: an enum and a union', async () => {
    const shop = makeShop(shopOf({ type: "{ state: 'gone'; kind: 'cash' }" }, { type: '{ state: State; kind: Kind }', imports: takesFrom('State, Kind') }, { 'src/index.ts': "export enum State { New = 'new', Paid = 'paid' }\nexport type Kind = 'card' | 'voucher';\n" }));
    expect(await shop.found()).toEqual(['error type_mismatch kind', 'error type_mismatch state']);
  });

  it('are read by an Angular application as well', async () => {
    const angular: Files = {
      ...app('web', order, { '@angular/core': '17.0.0', '@angular/common': '17.0.0' }),
      'src/orders.service.ts': "import { HttpClient } from '@angular/common/http';\nimport { Injectable } from '@angular/core';\nimport type { Sent } from '@shop/contracts';\nimport { environment } from './environments/environment';\n@Injectable({ providedIn: 'root' })\nexport class OrdersService {\n  constructor(private readonly http: HttpClient) {}\n  send(order: Sent) {\n    return this.http.post(`${environment.apiUrl}/orders`, order);\n  }\n}\n",
      'src/environments/environment.ts': "export const environment = { apiUrl: 'http://localhost:3000' };\n",
    };
    const files = shopOf(bare, { type: 'Taken', imports: takesFrom('Taken') }, { 'src/index.ts': 'export interface Sent { id: string }\nexport interface Taken { id: string; note: string }\n' });
    const shop = makeShop({
      ...Object.fromEntries(Object.entries(files).filter(([path]) => !path.startsWith('apps/web/'))),
      ...under('apps/web', angular),
      ...configured({ services: [{ name: 'web', repo: './apps/web', type: 'angular', apiBaseEnv: ['apiUrl'], apiTarget: { apiUrl: 'api' } }, services()[1]] }),
    });
    // A warning, for nothing calls `send`.
    expect(await shop.found()).toEqual(['warning missing_required note']);
    expect(checkContracts(shop.graph()).findings[0]?.message).not.toContain('annotations');
    expect(shop.fieldsOf('type:@shop/contracts#Sent')).toEqual(['id: string']);
  });

  it('are read where no manifest of the service declares the package', async () => {
    const undeclared = { ...order, dependencies: {} };
    const shop = makeShop(shopOf(undeclared, undeclared, { 'src/index.ts': klass('@IsOptional() coupon!: string;') }));
    expect(await shop.found()).toEqual([]);
    expect(Object.keys(shop.graph().types)).toEqual(['type:@shop/contracts#Order']);
  });

  it.each([{}, { sharedPackages: ['@shop/contracts'] }])('are read again by a watch when a file of the package is saved: %o', async (rest) => {
    const from = (end: End): End => ({ ...end, imports: takesFrom('Order', '@shop/contracts/src/order') });
    const orderFile = 'packages/contracts/src/order.ts';
    const shop = makeShop(shopOf(bare, from(order), { 'src/index.ts': "export * from './order';\n", 'src/order.ts': 'export interface Order { id: string }\n' }, rest));
    let built = 0;
    const watching = await watchProject({ config: shop.config, debounceMs: 20, print: () => {}, onRebuild: () => (built += 1) });
    try {
      const before = built;
      shop.write({ [orderFile]: 'export interface Order { id: string; note: string }\n' });
      await vi.waitFor(() => expect(built).toBeGreaterThan(before), { timeout: 60_000, interval: 50 });
      await watching.settled();
      expect(shop.fieldsOf('type:@shop/contracts#Order')).toEqual(['id: string', 'note: string']);
    } finally {
      await watching.close();
    }
  });

  it('are a break where a change to the package is one, against the build and against a commit', async () => {
    const shop = makeShop(shopOf(bare, order, { 'src/index.ts': klass() }));
    expect(await shop.found()).toEqual([]);
    shop.write({ [source]: klass('@IsString() due!: string;') });
    expect([await shop.sinceBuild(), await shop.sinceBuild({ base: 'v1' }), await shop.diff()]).toEqual(['unsafe', 'unsafe', 'unsafe']);
  });

  it('are left a name alone by `types.localPackages: false`', async () => {
    const shop = makeShop(shopOf(bare, order, { 'src/index.ts': klass('@IsString() due!: string;') }, { types: { localPackages: false } }));
    expect(await shop.found()).toEqual([]);
    expect(shop.graph().types['type:@shop/contracts#Order']?.kind).toBe('external');
    expect(shop.unchecked()).toEqual(['type-kind-unsupported']);
    shop.write(configured());
    expect(await shop.found()).toEqual(['error missing_required due']);
  });

  it('are left a name alone where the package is installed, and read where it is another service (R262)', async () => {
    const taken: End = { type: 'Order', imports: takesFrom('Order'), dependencies: uses };
    const installed = under('node_modules/@shop/contracts', { 'package.json': { name: '@shop/contracts', version: '1.0.0', types: './index.d.ts' }, 'index.d.ts': 'export interface Order { id: string; note: string }\n' });
    const { 'packages/contracts/package.json': _manifest, 'packages/contracts/src/index.ts': _source, ...rest } = shopOf(bare, taken, { 'src/index.ts': '' });
    const shop = makeShop({ ...rest, ...installed });
    expect(await shop.found()).toEqual([]);
    expect(shop.graph().types['type:@shop/contracts#Order']?.kind).toBe('external');
    const other = makeShop({
      ...shopOf(bare, taken, { 'src/index.ts': 'export interface Order { id: string; note: string }\n' }),
      ...configured({ services: [...services(), { name: 'contracts', repo: './packages/contracts', type: 'nestjs' }] }),
    });
    expect(await other.found()).toEqual(['error missing_required note']);
    expect(other.graph().types['type:@shop/contracts#Order']?.kind).toBe('object');
  });
});

describe('which file of the package is read', () => {
  const optional = klass('@IsOptional() coupon!: string;');
  const none: string[] = [];

  it('is its source, whatever was built of it', async () => {
    const shop = makeShop(shopOf(bare, order, { 'src/index.ts': optional }));
    expect(await shop.found()).toEqual(none);
    shop.link();
    shop.write({ [built]: typings('coupon: string;', 'gone: string;') });
    expect([await shop.sinceBuild(), await shop.sinceBuild({ base: 'v1' }), await shop.diff()]).toEqual(['safe', 'safe', 'safe']);
    expect(await shop.found()).toEqual(none);
    shop.remove('packages/contracts/dist');
    expect([await shop.sinceBuild(), await shop.sinceBuild({ base: 'v1' })]).toEqual(['safe', 'safe']);
    expect(await shop.found()).toEqual(none);
  });

  it('is its source where no manifest declares it and nothing links it, too', async () => {
    const undeclared = { ...order, dependencies: {} };
    const shop = makeShop(shopOf(bare, undeclared, { 'src/index.ts': optional, 'dist/index.d.ts': typings('coupon: string;', 'gone: string;') }));
    expect(await shop.found()).toEqual(none);
    expect(shop.graph().types['type:@shop/contracts#Order']?.kind).toBe('object');
  });

  it('is its build where it has no source, and a field no annotation could be seen on is no error', async () => {
    const shop = makeShop(shopOf(bare, order, { 'dist/index.d.ts': typings('coupon: string;') }));
    shop.link();
    expect(await shop.found()).toEqual(['warning missing_required coupon']);
    const [finding] = checkContracts(shop.graph()).findings;
    expect(finding?.message).toMatch(/api has the class from its package's build, which shows no annotations/);
    // The source that comes is read by the next build, though nothing that was read has changed.
    shop.write({ [source]: optional });
    expect(await shop.found()).toEqual(none);
    shop.remove('packages/contracts/src');
    expect(await shop.found()).toEqual(['warning missing_required coupon']);
  });

  it('is its build for a class of the service that extends one, too', async () => {
    const own: End = { type: 'Own', imports: "import { Order } from '@shop/contracts';", own: 'export class Own extends Order { note!: string }' };
    const shop = makeShop(shopOf(bare, own, { 'dist/index.d.ts': typings('coupon: string;') }));
    shop.link();
    expect(await shop.found()).toEqual(['warning missing_required coupon', 'error missing_required note']);
  });

  it('is an error out of a build where no annotation could have said otherwise', async () => {
    const shop = makeShop(shopOf(bare, order, { 'dist/index.d.ts': 'export interface Order { id: string; coupon: string }\n' }));
    shop.link();
    expect(await shop.found()).toEqual(['error missing_required coupon']);
  });

  it('is the one the compiler is told to take, where that is no build of the package', async () => {
    const paths = { 'apps/api/tsconfig.json': { compilerOptions: { ...compilerOptions, baseUrl: '.', paths: { '@shop/contracts': ['./src/stand-in'] } } }, 'apps/api/src/stand-in.ts': 'export interface Order { id: string; own: string }\n' };
    const shop = makeShop({ ...shopOf(bare, order, { 'src/index.ts': optional }), ...paths });
    expect(await shop.found()).toEqual(['error missing_required own']);
  });
});

describe('two types under one id', () => {
  const two: Files = {
    'src/index.ts': '',
    'src/a.ts': 'export interface Item { id: string; note: string }\nexport interface Cart { item: Item }\n',
    'src/b.ts': 'export interface Item { id: string; due: string }\nexport interface Bag { item: Item }\n',
  };
  const from = (file: string, names = 'Item'): string => takesFrom(names, `@shop/contracts/src/${file}`);
  const item = (file: string): End => ({ type: 'Item', imports: from(file) });

  it.each([[{}], [{ sharedPackages: ['@shop/contracts'] }]])('are compared by their fields where each is in a file of its own (%o)', async (listed) => {
    expect(await makeShop(shopOf(item('a'), item('b'), two, listed)).found()).toEqual(['error missing_required due', 'info extra_field note']);
    expect(await makeShop(shopOf(item('b'), item('b'), two, listed)).found()).toEqual([]);
  });

  it('are no body that was not read, to the API section of a diff', async () => {
    const shop = makeShop(shopOf(item('a'), item('b'), two));
    shop.write({ 'packages/contracts/src/a.ts': 'export interface Item { id: string; name: string }\n' });
    const { report } = await runDiff('v1', undefined, { config: shop.config, cache: false }, quiet);
    expect(report.spec?.uncompared).toBeUndefined();
  });

  it('are each the one its service means, inside another type, a list and a generic', async () => {
    const inside: Array<[string, string]> = [['{ item: Item }', 'item.due'], ['Item[]', '[].due'], ['Page<Item>', 'item.due']];
    for (const [type, field] of inside) {
      const own = 'export interface Page<T> { item: T }';
      const ends = [item('a'), item('b')].map((end) => ({ ...end, type, own })) as [End, End];
      const found = await makeShop(shopOf(...ends, two)).found();
      expect([type, found.filter((each) => each.startsWith('error'))]).toEqual([type, [`error missing_required ${field}`]]);
    }
  });

  it('are told apart behind a type both read, whose own is a third', async () => {
    // Each service meets the other's `Item` first, so that one id means two things to them.
    const web: End = { type: 'Bag', imports: `${from('a')}\n${from('b', 'Bag')}`, own: 'export const first = (item: Item): void => void item;' };
    const taken: End = { type: '{ item: { id: string; due: string } }', imports: from('b', 'Bag'), own: 'export const other = (bag: Bag): void => void bag;' };
    expect(await makeShop(shopOf(web, taken, two)).found()).toEqual([]);
    expect(await makeShop(shopOf(web, { ...taken, type: 'Bag' }, two)).found()).toEqual([]);
  });

  it('are one for a service that has it under the name of its file', async () => {
    const files = { ...two, 'src/b.ts': `import { IsOptional, IsString } from 'class-validator';\nexport class Item { @IsString() id!: string; @IsOptional() due!: string }\n` };
    const sent: End = { type: '{ a: A; b: B }', imports: `import type { Item as A } from '@shop/contracts/src/a';\nimport type { Item as B } from '@shop/contracts/src/b';` };
    const taken: End = { type: '{ b: B }', imports: "import type { Item as B } from '@shop/contracts/src/b';" };
    expect((await makeShop(shopOf(sent, taken, files)).found()).filter((each) => !each.includes('extra_field'))).toEqual([]);
  });

  const inTwo = (listed: object): Files => {
    const each = (dir: string, end: Files, fields: string): Files => under(dir, { ...root, ...end, ...contracts({ 'src/index.ts': `export interface Order { ${fields} }\n` }) });
    return {
      'flowatlas.config.json': { services: services({ web: './one/apps/web', api: './two/apps/api' }), output: '.flowatlas', ...listed },
      ...each('one', under('apps/web', web(order)), 'id: string; note: string'),
      ...each('two', under('apps/api', api(order)), 'id: string; due: string'),
    };
  };
  const apart = (files: Files) => {
    const shop = makeShop(files);
    for (const dir of ['one', 'two']) makeRepository(shop.at(dir), {});
    return shop;
  };
  it('are compared by their fields where they are of two repositories, unless the configuration says they are one', async () => {
    const shop = apart(inTwo({}));
    expect(await shop.found()).toEqual(['error missing_required due', 'info extra_field note']);
    expect(driftOf(Object.entries(shop.graph().types).map(([key, entry]) => ({ ...entry, id: key }))).map(({ name, declarations }) => [name, declarations.length])).toEqual([['Order', 2]]);
    const listed = apart(inTwo({ sharedPackages: ['@shop/contracts'] }));
    expect(await listed.found()).toEqual(['error type_mismatch ']);
    expect(checkContracts(listed.graph()).findings[0]?.message).toMatch(/do not hold the same copy/);
  });
});

describe('a type with more fields of an installed package than are written', () => {
  const kit = (count: number): Files => ({
    'node_modules/kit/package.json': { name: 'kit', version: '1.0.0', types: './index.d.ts' },
    'node_modules/kit/index.d.ts': `export interface Attributes { need: string; ${Array.from({ length: count - 1 }, (_, at) => `a${at}?: string;`).join(' ')} }\n`,
  });
  const asked = (own: string, base = 'Attributes'): string => `import type { Attributes } from 'kit';\nexport interface Order extends ${base} { id: string${own} }\n`;
  const shopWith = (sent: End, taken: End, text: string, count = 65) => {
    const shop = makeShop({ ...shopOf(sent, taken, { 'src/index.ts': text }), ...kit(count) });
    return {
      ...shop,
      /** The rows of the text report that say where the fields could not all be compared. */
      inPart: (): string[] => {
        const lines: string[] = [];
        runContracts({ config: shop.config }, { ...quiet, out: (text) => void lines.push(text) });
        const said = lines.join('').split('\n');
        const from = said.findIndex((line) => line.startsWith('compared in part'));
        return from < 0 ? [] : said.slice(from).filter((line) => line.includes('POST:/orders') && !line.includes('flowatlas'));
      },
    };
  };

  it('has a break in its own fields, and none in what was not read, which is said', async () => {
    const shop = shopWith(bare, order, asked('; due: string'));
    expect(await shop.found()).toEqual(['error missing_required due']);
    expect(shop.inPart()).toHaveLength(1);
    // Nothing of its own is missing, and it may still want what was not read.
    const whole = shopWith({ type: '{ id: string; due: string }' }, order, asked('; due: string'));
    expect(await whole.found()).toEqual([]);
    expect(whole.inPart()).toHaveLength(1);
  });

  it('is compared whole where there are 64 of them', async () => {
    const shop = shopWith(bare, order, asked('; due: string'), 64);
    expect(await shop.found()).toEqual(['error missing_required due', 'error missing_required need']);
    expect(shop.inPart()).toEqual([]);
  });

  it('is no break where it is sent, and is not known to be one', async () => {
    const shop = shopWith(order, { type: '{ id: string; need: string; other: string }' }, asked(''));
    expect(await shop.found()).toEqual([]);
    expect(shop.inPart()).toHaveLength(1);
  });

  it('is a break or not known where it changes, and never safe', async () => {
    const shop = shopWith(bare, order, asked('', "Omit<Attributes, 'a1'>"), 67);
    expect(await shop.found()).toEqual([]);
    const answers = async () => [await shop.sinceBuild(), await shop.sinceBuild({ base: 'v1' }), await shop.diff()];
    expect(await answers()).toEqual(['safe', 'safe', 'safe']);
    shop.write({ [source]: asked('', "Omit<Attributes, 'a2'>") });
    expect(await answers()).toEqual(['unknown', 'unknown', 'unknown']);
    shop.write({ [source]: asked('; due: string', "Omit<Attributes, 'a1'>") });
    expect(await answers()).toEqual(['unsafe', 'unsafe', 'unsafe']);
  });

  it('is read whole once its package is listed', async () => {
    const shop = shopWith(bare, order, asked('; due: string'));
    shop.write(configured({ sharedPackages: ['@shop/contracts'] }));
    expect(await shop.found()).toEqual(['error missing_required due', 'error missing_required need']);
  });
});

describe('a type whose only member is a method', () => {
  it('is no break where it is sent, and is said to be compared in part', async () => {
    const shop = makeShop(shopOf(order, bare, { 'src/index.ts': 'export interface Order { json(body: unknown): void }\n' }));
    expect(await shop.found()).toEqual([]);
    expect(checkContracts(shop.graph()).edges.map(({ rulesApplied }) => rulesApplied)).toEqual([['open-shape:.']]);
  });
});

describe('what is written of such types', () => {
  const fields = Array.from({ length: 70 }, (_, at) => `a${at}?: Deep;`).join(' ');
  const files: Files = {
    'src/index.ts': '',
    // What the checker writes as `import("…").Deep`: the names are not in scope where they are used.
    'src/a.ts': "import { made, type Attributes } from 'kit';\nimport { inner } from './inner';\nexport interface Item extends Attributes { id: string; due: ReturnType<typeof inner>; deep: ReturnType<typeof made> }\nexport type Whole = Omit<Attributes, 'a1'> & { id: string };\n",
    'src/b.ts': "import { inner } from './inner';\nexport interface Item { id: string; own: ReturnType<typeof inner>[] }\nexport type Whole = Awaited<Promise<typeof kept>>;\nconst kept = { id: '', inner: inner() };\n",
    'src/inner.ts': 'interface Hidden { place: string }\nexport const inner = (): Hidden => ({ place: "" });\n',
  };
  const kit: Files = { 'package.json': { name: 'kit', version: '1.0.0', types: './index.d.ts' }, 'index.d.ts': `interface Deep { at: string }\nexport interface Attributes { ${fields} }\nexport declare const made: () => Deep;\n` };
  const from = (file: string): End => ({ type: '{ item: Item; whole: Whole }', imports: takesFrom('Item, Whole', `@shop/contracts/src/${file}`) });

  it.each(['in the repository', 'in a folder linked from outside it'])('holds no path of the machine, reached through a link, with a package installed %s', async (where) => {
    const isInside = where === 'in the repository';
    const shop = makeShop({ ...shopOf(from('a'), from('b'), files), ...(isInside ? under('node_modules/kit', kit) : {}) });
    shop.link();
    const here = shop.at('.');
    const linked = join(dirname(here), 'linked');
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    if (!isInside) {
      const outside = join(dirname(here), 'outside');
      writeFiles(outside, kit);
      symlinkSync(outside, shop.at('node_modules/kit'), type);
    }
    symlinkSync(here, linked, type);
    for (const config of [shop.config, join(linked, 'flowatlas.config.json')]) {
      rmSync(shop.at('.flowatlas'), { recursive: true, force: true });
      await buildProject({ config });
      expect(Object.keys(shop.graph().types)).toContain('type:@shop/contracts#Item');
      for (const file of ['project-graph.json', 'services/web/graph.json', 'services/api/graph.json']) {
        const text = readFileSync(shop.at(`.flowatlas/${file}`), 'utf8');
        expect([file, [basename(scratch), 'import(', 'linked/', 'outside'].filter((each) => text.includes(each))]).toEqual([file, []]);
      }
    }
  });
});

describe('a graph built when such types were a name alone', () => {
  it.each([['web', 'api'], ['api', 'web']])('leaves its end unchecked beside a new one: %s', async (old, young) => {
    const shop = makeShop(shopOf(order, order, { 'src/index.ts': klass('@IsString() due!: string;') }, { types: { localPackages: false } }));
    await shop.build();
    shop.write(configured());
    expect(await shop.found(young)).toEqual([]);
    expect(shop.unchecked()).toEqual(['type-kind-unsupported']);
    expect(shop.fieldsOf('type:@shop/contracts#Order')).toEqual(['id: string', 'due: string']);
    await shop.build(old);
    expect(shop.unchecked()).toEqual([]);
  });
});

describe('what is said of findings on types nothing lists', () => {
  it('is how many they are and of which package, by contracts and by doctor, and nothing once it is listed', async () => {
    const files = shopOf(bare, { type: '{ id: string; own: string; order: Order }', imports: takesFrom('Order') }, { 'src/index.ts': klass() });
    const sent = web({ type: '{ id: string; order: { note: string } }' });
    const shop = makeShop({ ...files, ...under('apps/web', sent) });
    expect(await shop.found()).toEqual(['error missing_required order.id', 'info extra_field order.note', 'error missing_required own']);
    const said = (): string[] => {
      const lines: string[] = [];
      const io = { ...quiet, out: (text: string): void => void lines.push(text) };
      runContracts({ config: shop.config }, io);
      runDoctorCommand({ config: shop.config }, io);
      return lines.join('').split('\n').filter((line) => line.includes('sharedPackages does not list'));
    };
    // `doctor` lists errors alone.
    expect(said().map((line) => line.trim().split(', which')[0])).toEqual(['2 of these are on types of @shop/contracts', '1 of these is on types of @shop/contracts']);
    shop.write(configured({ sharedPackages: ['@shop/contracts'] }));
    await shop.build();
    expect(said()).toEqual([]);
  });
});
