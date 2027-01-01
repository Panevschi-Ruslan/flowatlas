import { readFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, type ProjectGraph } from '@flowatlas/core';
import { checkContracts } from '@flowatlas/contracts';
import { checkChangeAnswer, type ChangeCheck } from '@flowatlas/mcp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runDiff } from '../commands/diff.js';
import { runDoctorCommand } from '../commands/doctor.js';
import { git, makeRepository, writeFiles, type Files } from '../commands/test-superproject.js';

// Each builds a whole repository, some several times over: a slow machine needs more than the usual minute.
vi.setConfig({ testTimeout: 240_000 });

/** An application that takes a class from the package that is the service it calls (R262). */
const quiet = { out(): void {}, err(): void {}, tty: false };
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-service-types-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const under = (dir: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${dir}/${path}`, content]));
const compilerOptions = { target: 'ES2022', module: 'commonjs', moduleResolution: 'node', experimentalDecorators: true, strict: true, jsx: 'react-jsx' };
const NEST = { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0' };

const nest = (name: string, controller: string, manifest: object = {}): Files => ({
  'package.json': { name: `@shop/${name}`, dependencies: NEST, ...manifest },
  'tsconfig.json': { compilerOptions },
  'src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nvoid NestFactory.create(AppModule).then((app) => app.listen(3000));\n",
  'src/app.module.ts': "import { Module } from '@nestjs/common';\nimport { Orders } from './orders.controller';\n@Module({ controllers: [Orders] })\nexport class AppModule {}\n",
  'src/orders.controller.ts': `import { Body, Controller, Post } from '@nestjs/common';\n${controller}`,
});

const ORDER = 'src/order.dto.ts';
const klass = (...lines: string[]): string =>
  `import { Exclude, Expose } from 'class-transformer';\nimport { IsOptional, IsString } from 'class-validator';\nexport class Line { @IsString() sku!: string; @Expose({ name: 'line_no' }) number!: string }\nexport class Order {\n  @IsString() id!: string;\n  @Expose({ name: 'order_no' }) number!: string;\n  @IsOptional() note!: string;\n  @Exclude() secret?: string;\n  lines!: Line[];\n${lines.map((line) => `  ${line}\n`).join('')}}\n`;
const typings = (...lines: string[]): string =>
  `export declare class Line { sku: string; number: string }\nexport declare class Order {\n  id: string;\n  number: string;\n  note: string;\n  secret?: string;\n  lines: Line[];\n${lines.map((line) => `  ${line}\n`).join('')}}\n`;

interface Asked {
  readonly from?: string;
  readonly sent?: string;
  readonly isDeclared?: boolean;
  readonly order?: string;
  readonly files?: Files;
  readonly rest?: object;
}

const web = ({ from = '@shop/api', sent = 'Order', isDeclared = false }: Asked): Files => ({
  'package.json': { name: '@shop/web', dependencies: { react: '18.0.0', ...(isDeclared ? { '@shop/api': '*' } : {}) } },
  'tsconfig.json': { compilerOptions },
  'src/orders.tsx': `import type { Order } from '${from}';\nexport const send = async (order: ${sent}): Promise<void> => {\n  await fetch(\`\${process.env.API_URL}/orders\`, { method: 'POST', body: JSON.stringify(order) });\n};\nexport const Orders = () => <button onClick={() => void send(undefined as never)} />;\n`,
});

const SERVICES = [
  { name: 'web', repo: './apps/web', type: 'react' },
  { name: 'api', repo: './apps/api', type: 'nestjs', baseUrlEnv: ['API_URL'] },
];
const ADD = "import { Order } from './order.dto';\n@Controller('orders')\nexport class Orders { @Post() add(@Body() order: Order): void {} }\n";

let made = 0;
const makeShop = (asked: Asked = {}) => {
  const dir = join(scratch, `${(made += 1)}`, 'shop');
  const { order = klass(), files = {}, rest = {} } = asked;
  makeRepository(dir, {
    'flowatlas.config.json': { services: SERVICES, output: '.flowatlas', ...rest },
    '.gitignore': '.flowatlas/\nnode_modules\ndist\n',
    'package.json': { name: 'shop', private: true, workspaces: ['apps/*', 'packages/*'] },
    ...under('apps/web', web(asked)),
    ...under('apps/api', { ...nest('api', ADD, { main: './dist/index.js', types: './dist/index.d.ts' }), 'src/index.ts': "export * from './order.dto';\n", [ORDER]: order }),
    ...files,
  });
  git(dir, 'tag', 'v1');
  const config = join(dir, 'flowatlas.config.json');
  const graph = (): ProjectGraph => JSON.parse(readFileSync(join(dir, '.flowatlas/project-graph.json'), 'utf8')) as ProjectGraph;
  return {
    config,
    graph,
    build: (...service: string[]) => buildProject({ config, ...(service.length === 0 ? {} : { service }) }),
    write: (written: Files): void => writeFiles(dir, written),
    found: async (...service: string[]): Promise<string[]> => {
      await buildProject({ config, ...(service.length === 0 ? {} : { service }) });
      const report = checkContracts(graph());
      expect(report.edges.length).toBeGreaterThan(0);
      return report.findings.map(({ severity, kind, field }) => [severity, kind, field].join(' '));
    },
    messages: (): string[] => checkContracts(graph()).findings.filter(({ severity }) => severity !== 'info').map(({ message }) => message),
    unchecked: (): string[] => checkContracts(graph()).unchecked.filter(({ direction }) => direction === 'request').map(({ reason }) => reason),
    sinceBuild: async () => checkChangeAnswer((await checkWorkingTree(loadConfig(config), {})) as ChangeCheck, { maxNodes: 20 }) as { verdict?: string },
    diff: async () => (await runDiff('v1', undefined, { config, cache: false }, quiet)).report,
  };
};

const LISTED = { sharedPackages: ['@shop/api'] };
const OFF = { types: { localPackages: false } };
const WAYS: ReadonlyArray<readonly [way: string, asked: Asked, id: string]> = [
  ['does not declare it', {}, 'type:web#Order'],
  ['declares it', { isDeclared: true }, 'type:@shop/api#Order'],
  ['declares it and lists it', { isDeclared: true, rest: LISTED }, 'type:@shop/api#Order'],
  ['names its file by a path', { from: '../../api/src/order.dto' }, 'type:@shop/api#Order'],
];

describe('a class an application takes from the package that is the service it calls (R262)', () => {
  it.each(WAYS)('is the one the service has, where the application %s', async (_way, asked, id) => {
    const shop = makeShop(asked);
    expect(await shop.found()).toEqual([]);
    expect(shop.unchecked()).toEqual([]);
    const { types } = shop.graph();
    // Accepted findings name the server's own, and each has the id it had.
    expect(Object.keys(types).filter((each) => each.endsWith('#Order')).sort()).toEqual([id, 'type:api#Order'].sort());
    expect(types[id]?.fields?.map(({ name }) => name)).toContain('number');
  });

  it.each(WAYS)('is still wanted whole of an object the application writes itself, where it %s', async (_way, asked) => {
    const shop = makeShop({ ...asked, sent: "Pick<Order, 'id' | 'lines'>" });
    expect(await shop.found()).toContain('error missing_required order_no');
  });

  it.each(WAYS)('may be renamed on the way where the application writes it field by field and has the class, and %s', async (_way, asked) => {
    const shop = makeShop({ ...asked, sent: "{ id: string; number: string; lines: Order['lines']; was?: Order }" });
    expect(await shop.found()).toEqual(['info extra_field number', 'warning missing_required order_no', 'info extra_field was']);
  });

  it('is the one the service has under each of the two names an application may have it by', async () => {
    const both = ADD.replace('order: Order', "both: { named: Order['lines'][0]; placed: Order['lines'][0] }");
    const files = under('apps/api', { 'src/orders.controller.ts': `import { Body, Controller, Post } from '@nestjs/common';\n${both}` });
    const shop = makeShop({ files, sent: "{ named: Order['lines'][0]; placed: import('../../api/src/order.dto').Line }" });
    expect(await shop.found()).toEqual([]);
    expect(Object.keys(shop.graph().types).sort()).toEqual(['type:@shop/api#Line', 'type:api#Line', 'type:web#Line']);
  });

  it('is one with the switch of local types off, where its fields are read all the same', async () => {
    expect(await makeShop({ rest: OFF }).found()).toEqual([]);
    expect(await makeShop({ isDeclared: true, rest: { ...OFF, ...LISTED } }).found()).toEqual([]);
  });

  it('is one where it leads to a type of a third package', async () => {
    const files = under('packages/money', { 'package.json': { name: '@shop/money', main: './src/index.ts' }, 'src/index.ts': "import { Expose } from 'class-transformer';\nexport class Money { @Expose({ name: 'sum' }) amount!: string }\n" });
    const order = `import { Money } from '@shop/money';\n${klass('total!: Money;')}`;
    for (const [, asked] of WAYS) expect(await makeShop({ ...asked, order, files }).found()).toEqual([]);
  });

  it('is two where one of them read it before it changed', async () => {
    for (const [, asked] of WAYS) {
      const shop = makeShop(asked);
      await shop.build();
      shop.write({ [`apps/api/${ORDER}`]: klass('@IsString() due!: string;') });
      // Of one file in two states the older one says nothing certain: the application has the field once it is read again.
      expect(await shop.found('api')).toEqual(expect.arrayContaining(['warning missing_required due', 'warning missing_required order_no']));
      expect(shop.messages().every((said) => said.includes('build web again'))).toBe(true);
      expect(await shop.found()).toEqual([]);
    }
  });

  it('is no certain break where a field that may be left out was added since the application was read', async () => {
    for (const [, asked] of WAYS) {
      const shop = makeShop(asked);
      await shop.build();
      shop.write({ [`apps/api/${ORDER}`]: klass('@IsOptional() colour?: string;') });
      expect((await shop.found('api')).filter((said) => said.startsWith('error'))).toEqual([]);
      expect(await shop.found()).toEqual([]);
    }
  });

  it('is certain all the same of an object the application writes itself, whichever was built last', async () => {
    for (const [, asked] of WAYS) {
      const shop = makeShop({ ...asked, sent: "Pick<Order, 'number' | 'id' | 'lines'>" });
      await shop.build();
      shop.write({ [`apps/api/${ORDER}`]: klass('@IsString() due!: string;') });
      expect(await shop.found('api')).toContain('error missing_required due');
      expect(await shop.found()).toContain('error missing_required due');
    }
  });

  it('is read by a server that names the file by an alias of its own', async () => {
    const relay = (sent: string): Files =>
      under('apps/web', {
        ...nest('web', `import type { Order } from '@api/order.dto';\n@Controller('relay')\nexport class Orders {\n  @Post() async relay(@Body() order: ${sent}): Promise<void> {\n    await fetch(\`\${process.env.API_URL}/orders\`, { method: 'POST', body: JSON.stringify(order) });\n  }\n}\n`),
        'tsconfig.json': { compilerOptions: { ...compilerOptions, paths: { '@api/*': ['../api/src/*'] } } },
      });
    const rest = { services: SERVICES.map((service) => ({ ...service, type: 'nestjs' })) };
    const shop = makeShop({ files: { ...relay('Order'), 'apps/web/src/orders.tsx': '' }, rest });
    expect(await shop.found()).toEqual([]);
    expect(shop.unchecked()).toEqual([]);
    shop.write(relay("Pick<Order, 'number' | 'lines'>"));
    expect(await shop.found()).toContain('error missing_required id');
  });

  it('is said of no server type nobody else reads', async () => {
    const shop = makeShop({ sent: '{ id: string }' });
    await shop.build();
    expect(shop.graph().types['type:api#Line']?.meta?.['declared']).toBeUndefined();
  });
});

/** Two types of one name in one file, which only their whole names tell apart. */
const PAIRS: ReadonlyArray<readonly [what: string, text: string, now: string, old: string]> = [
  ['two classes in two namespaces', 'export namespace Create { export class Body { id!: string; due!: string } }\nexport namespace Find { export class Body { id!: string } }\n', 'Create.Body', 'Find.Body'],
  ['two interfaces in two namespaces', 'export namespace Create { export interface Body { id: string; due: string } }\nexport namespace Find { export interface Body { id: string } }\n', 'Create.Body', 'Find.Body'],
  [
    'two classes of two functions',
    'const create = () => { class Body { id!: string; due!: string } return Body; };\nconst find = () => { class Body { id!: string } return Body; };\nexport type Now = InstanceType<ReturnType<typeof create>>;\nexport type Old = InstanceType<ReturnType<typeof find>>;\n',
    'Now',
    'Old',
  ],
  [
    'two classes of two functions with no name',
    'export const made = [() => { class Body { id!: string; due!: string } return Body; }, () => { class Body { id!: string } return Body; }] as const;\nexport type Now = InstanceType<ReturnType<(typeof made)[0]>>;\nexport type Old = InstanceType<ReturnType<(typeof made)[1]>>;\n',
    'Now',
    'Old',
  ],
];
const rootOf = (type: string): string => type.split('.')[0] as string;
const taking = (type: string, from: string, more = ''): string => `import { Body, Controller, Post } from '@nestjs/common';\nimport { ${rootOf(type)}${more} } from '${from}';\n@Controller('orders')\nexport class Orders { @Post() add(@Body() order: ${type}): void {} }\n`;
const sending = (type: string, from: string): string => (web({ from, sent: type })['src/orders.tsx'] as string).replace('{ Order }', `{ ${rootOf(type)} }`);

describe('two types of one name in one file (R262)', () => {
  const shopOf = (asked: Asked, text: string, now: string, sent: string, more?: string) =>
    makeShop({ ...asked, order: text, files: { 'apps/web/src/orders.tsx': sending(sent, asked.from ?? '@shop/api'), 'apps/api/src/orders.controller.ts': taking(now, './order.dto', more) } });

  it.each(PAIRS)('are two: %s', async (_what, text, now, old) => {
    for (const [, asked] of WAYS) {
      const shop = shopOf(asked, text, now, now);
      expect(await shop.found()).toEqual([]);
      shop.write({ 'apps/web/src/orders.tsx': sending(old, asked.from ?? '@shop/api') });
      expect((await shop.sinceBuild()).verdict).toBe('unsafe');
      expect(await shop.found()).toEqual(['error missing_required due']);
      expect((await shop.diff()).contracts.new.map(({ severity, field }) => [severity, field])).toEqual([['error', 'due']]);
    }
  });

  it('are both there for a service that reads both, and only the second has more to its id', async () => {
    const [, text] = PAIRS[0] as (typeof PAIRS)[number];
    const shop = shopOf({}, text, 'Create.Body', 'Find.Body', ', Find');
    shop.write({ 'apps/api/src/orders.controller.ts': taking('Create.Body', './order.dto', ', Find').replace(/\}\n$/, "  @Post('find') find(@Body() order: Find.Body): void {} }\n") });
    expect(await shop.found()).toEqual(['error missing_required due']);
    const { types } = shop.graph();
    const fieldsOf = (id: string) => types[id]?.fields?.map(({ name }) => name);
    expect(fieldsOf('type:api#Body')).toEqual(['id', 'due']);
    expect(fieldsOf('type:api#Body@src/order.dto.ts#Find.Body')).toEqual(['id']);
    shop.write({ 'apps/web/src/orders.tsx': sending('Create.Body', '@shop/api') });
    expect(await shop.found()).toEqual([]);
  });

  it('are one where the compiler makes one of them', async () => {
    const merged = "import { Expose } from 'class-transformer';\nexport namespace Create { export interface Body { id: string } }\nexport namespace Create { export interface Body { due: string } }\nexport class Order { @Expose({ name: 'order_no' }) number!: string; body!: Create.Body }\nexport namespace Order { export const kind = 'order'; }\n";
    for (const [, asked] of WAYS) {
      for (const type of ['Create.Body', 'Order']) expect(await shopOf(asked, merged, type, type).found()).toEqual([]);
    }
  });

  it('are told apart inside a generic too', async () => {
    const [, text] = PAIRS[0] as (typeof PAIRS)[number];
    const paged = `${text}export class Page<T> { items!: T[] }\n`;
    for (const [, asked] of WAYS) {
      const shop = shopOf(asked, paged, 'Page<Create.Body>', 'Page<Find.Body>', ', Create');
      const sends = (type: string): string => sending(type, asked.from ?? '@shop/api').replace('import type { Page<Create }', 'import type { Page, Create }').replace('import type { Page<Find }', 'import type { Page, Find }');
      shop.write({ 'apps/api/src/orders.controller.ts': taking('Page<Create.Body>', './order.dto', ', Create').replace('{ Page<Create,', '{ Page,'), 'apps/web/src/orders.tsx': sends('Page<Find.Body>') });
      expect(await shop.found()).toEqual(['error missing_required items[].due']);
      shop.write({ 'apps/web/src/orders.tsx': sends('Page<Create.Body>') });
      expect(await shop.found()).toEqual([]);
    }
  });

  it.each([
    ['listed', { sharedPackages: ['@shop/base'] }],
    ['not listed', {}],
  ])('are two in a package that is no service, %s', async (_how, rest) => {
    const [, text, now, old] = PAIRS[1] as (typeof PAIRS)[number];
    const files = {
      'packages/base/package.json': { name: '@shop/base', main: './src/index.ts' },
      'packages/base/src/index.ts': text,
      'apps/web/src/orders.tsx': sending(now, '@shop/base'),
      'apps/api/src/orders.controller.ts': taking(now, '@shop/base'),
    };
    const shop = makeShop({ files, rest });
    expect(await shop.found()).toEqual([]);
    shop.write({ 'apps/web/src/orders.tsx': sending(old, '@shop/base') });
    expect((await shop.sinceBuild()).verdict).toBe('unsafe');
    expect(await shop.found()).toEqual(['error missing_required due']);
  });
});

describe('such a class out of what was built of the service (R262)', () => {
  const built = (text: string): Files => under('apps/api', { 'dist/index.d.ts': "export * from './order.dto';\n", 'dist/order.dto.d.ts': text });
  const from = '../../api/dist/order.dto';

  it.each([
    ['a build of it as it is', { from }],
    ['the same, listed', { from, rest: LISTED }],
    ['the same, by the name of its package', { from: '@shop/api/dist/order.dto', isDeclared: true }],
  ] as ReadonlyArray<readonly [string, Asked]>)('is the one the service has: %s', async (_name, asked) => {
    expect(await makeShop({ ...asked, files: built(typings()) }).found()).toEqual([]);
  });

  it('is its source where the package is named, whatever was built', async () => {
    for (const [, asked] of WAYS) expect(await makeShop({ ...asked, files: built('export declare class Order { old: string }\n') }).found()).toEqual([]);
  });

  it('is another version where the build is of another shape: a break is one, and a renamed field is not certain', async () => {
    const shop = makeShop({ from, order: klass('@IsString() due!: string;'), files: built(typings()) });
    const found = await shop.found();
    expect(found).toContain('error missing_required due');
    expect(found).toContain('warning missing_required order_no');
  });
});

describe('a class out of a package another repository publishes, which may be another version (R262)', () => {
  const published = (text: string): Files => under('apps/web/node_modules/@shop/api', { 'package.json': { name: '@shop/api', version: '1.0.0', types: './index.d.ts' }, 'index.d.ts': text });
  const apart = (asked: Asked) => {
    const shop = makeShop({ isDeclared: true, ...asked });
    const web = join(shop.config, '..', 'apps/web');
    git(web, 'init', '-q');
    return shop;
  };

  it('is compared by its fields where it is listed, and never called one', async () => {
    const shop = apart({ files: published(typings()), order: klass('@IsString() due!: string;'), rest: LISTED });
    expect(await shop.found()).toContain('error missing_required due');
    expect(shop.graph().types['type:@shop/api#Order']?.meta?.['declared']).toBeUndefined();
  });

  it('is a name alone where it is not', async () => {
    const shop = apart({ files: published(typings()) });
    await shop.build();
    expect(shop.unchecked()).toEqual(['type-kind-unsupported']);
  });
});

describe('a change of such a class (R262)', () => {
  const STOCK = "@Controller('stock')\nexport class Orders { @Post() add(@Body() order: { id: string; number: string }): void {} }\n";
  /** The application sends the class to a third service, which says for itself what it takes. */
  const withStock = (asked: Asked) => {
    const shop = makeShop({
      ...asked,
      files: under('apps/stock', nest('stock', STOCK)),
      rest: { services: [...SERVICES, { name: 'stock', repo: './apps/stock', type: 'nestjs', baseUrlEnv: ['STOCK_URL'] }], ...asked.rest },
    });
    const sending = web(asked)['src/orders.tsx'] as string;
    shop.write({ 'apps/web/src/orders.tsx': sending.replace('API_URL', 'STOCK_URL').replace('/orders`', '/stock`') });
    git(join(shop.config, '..'), 'commit', '-qam', 'stock');
    git(join(shop.config, '..'), 'tag', '-f', 'v1');
    return shop;
  };

  it.each(WAYS)('is compared for the application too, where it %s', async (_way, asked) => {
    const shop = withStock(asked);
    expect((await shop.found()).filter((said) => !said.startsWith('info'))).toEqual([]);
    shop.write({ [`apps/api/${ORDER}`]: klass().replace('id!: string;', 'code!: string;') });
    expect((await shop.sinceBuild()).verdict).toBe('unsafe');
    const report = await shop.diff();
    expect(report.contracts.new.map(({ kind, field }) => `${kind} ${field}`)).toContain('missing_required id');
    expect(JSON.stringify(report.warnings)).not.toContain('package-not-read');
  });

  it('is not answered by listing the package, which is a service', async () => {
    const shop = withStock({ isDeclared: true, rest: OFF });
    await shop.build();
    const lines: string[] = [];
    runDoctorCommand({ config: shop.config }, { ...quiet, out: (text) => void lines.push(text) });
    expect(lines.join('')).not.toContain('shared-package-unlisted');
    shop.write({ [`apps/api/${ORDER}`]: klass().replace('id!: string;', 'code!: string;') });
    const said = (await shop.diff()).warnings.filter(({ reason }) => reason === 'package-not-read');
    expect(said).toHaveLength(1);
    expect(said[0]?.hint).toContain('localPackages');
    expect(said[0]?.hint).not.toContain('sharedPackages');
  });
});
