import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, type ProjectGraph } from '@flowatlas/core';
import { checkContracts, type ContractFinding } from '@flowatlas/contracts';
import type { SpecUncompared } from '@flowatlas/linker';
import { checkChangeAnswer, verdictOf, type ChangeCheck } from '@flowatlas/mcp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runDiff } from '../commands/diff.js';
import { runDoctorCommand } from '../commands/doctor.js';
import { runPublish, runPull } from '../commands/team.js';
import { git, makeRepository, writeFiles, type Files } from '../commands/test-superproject.js';

// Each builds a whole repository several times over: a slow machine needs more than the usual minute.
vi.setConfig({ testTimeout: 240_000 });

/** A file that two services of one repository read before and after it was written anew (R262). */
const quiet = { out(): void {}, err(): void {}, tty: false };
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-two-states-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const compilerOptions = { target: 'ES2022', module: 'commonjs', moduleResolution: 'node', experimentalDecorators: true, strict: true, jsx: 'react-jsx' };
const DTO = 'apps/api/src/order.dto.ts';
const CLIENT = 'apps/web/src/orders.tsx';
const NAMES = 'Order, Page, Line';

/** One route for each type the server takes, and one call for each the client sends. */
const server = (types: readonly string[]): string =>
  `import { Body, Controller, Post } from '@nestjs/common';\nimport { ${NAMES} } from './order.dto';\n@Controller()\nexport class Orders {\n${types.map((type, at) => `  @Post('r${at}') r${at}(@Body() order: ${type}): void {}\n`).join('')}}\n`;
const client = (types: readonly string[], extra = ''): string =>
  `import type { ${NAMES} } from '@shop/api';\n${extra}${types
    .map((type, at) => `export const send${at} = async (order: ${type}): Promise<void> => {\n  await fetch(\`\${process.env.API_URL}/r${at}\`, { method: 'POST', body: JSON.stringify(order) });\n};\n`)
    .join('')}export const Orders = () => <button onClick={() => { ${types.map((_type, at) => `void send${at}(undefined as never);`).join(' ')} }} />;\n`;
const dto = (order = '', line = ''): string =>
  `import { Expose } from 'class-transformer';\nexport class Line { sku!: string; ${line} }\nexport class Page<T> { items!: T[]; total!: number }\nexport class Order {\n  id!: string;\n  @Expose({ name: 'order_no' }) number!: string;\n  lines!: Line[];\n  ${order}\n}\n`;

const WAYS: ReadonlyArray<readonly [way: string, isDeclared: boolean, rest: object]> = [
  ['does not declare it', false, {}],
  ['declares it', true, {}],
  ['declares it and lists it', true, { sharedPackages: ['@shop/api'] }],
];

const errorsIn = (findings: readonly ContractFinding[]): string[] => findings.filter(({ severity }) => severity === 'error').map(({ kind, field }) => `${kind} ${field}`);
const isWarnedOf = (findings: readonly ContractFinding[], field: string): boolean => findings.some((each) => each.severity === 'warning' && each.field === field);

let made = 0;
const makeShop = (wanted: readonly string[], sent: readonly string[], { isDeclared = false, rest = {}, extra = '', text = dto() }: { isDeclared?: boolean; rest?: object; extra?: string; text?: string } = {}) => {
  const dir = join(scratch, `${(made += 1)}`, 'shop');
  const team = join(dir, 'team.tgz');
  makeRepository(dir, {
    'flowatlas.config.json': {
      services: [
        { name: 'web', repo: './apps/web', type: 'react' },
        { name: 'api', repo: './apps/api', type: 'nestjs', baseUrlEnv: ['API_URL'] },
      ],
      output: '.flowatlas',
      remote: { url: team },
      ...rest,
    },
    '.gitignore': '.flowatlas/\nnode_modules\nteam.tgz\nflowatlas.baseline.json\n',
    'package.json': { name: 'shop', private: true, workspaces: ['apps/*'] },
    'apps/web/package.json': { name: '@shop/web', dependencies: { react: '18.0.0', ...(isDeclared ? { '@shop/api': '*' } : {}) } },
    'apps/web/tsconfig.json': { compilerOptions },
    [CLIENT]: client(sent, extra),
    'apps/api/package.json': { name: '@shop/api', main: './src/index.ts', dependencies: { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0' } },
    'apps/api/tsconfig.json': { compilerOptions },
    'apps/api/src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nvoid NestFactory.create(AppModule).then((app) => app.listen(3000));\n",
    'apps/api/src/app.module.ts': "import { Module } from '@nestjs/common';\nimport { Orders } from './orders.controller';\n@Module({ controllers: [Orders] })\nexport class AppModule {}\n",
    'apps/api/src/orders.controller.ts': server(wanted),
    'apps/api/src/index.ts': "export * from './order.dto';\n",
    [DTO]: text,
  });
  const config = join(dir, 'flowatlas.config.json');
  /** The findings on each route, in the order of the routes. */
  const routes = (): ContractFinding[][] => {
    const { findings } = checkContracts(JSON.parse(readFileSync(join(dir, '.flowatlas/project-graph.json'), 'utf8')) as ProjectGraph);
    return wanted.map((_type, at) => findings.filter(({ edge, severity }) => edge.to.endsWith(`/r${at}`) && severity !== 'info'));
  };
  return {
    dir,
    config,
    routes,
    write: (files: Files): void => writeFiles(dir, files),
    build: async (...service: string[]): Promise<ContractFinding[][]> => {
      await buildProject({ config, ...(service.length === 0 ? {} : { service }) });
      return routes();
    },
    pull: async (): Promise<void> => {
      runPublish({ config, output: team }, quiet);
      await runPull(undefined, { config }, quiet);
    },
    checked: async () => (checkChangeAnswer((await checkWorkingTree(loadConfig(config), {})) as ChangeCheck, { maxNodes: 20 }) as { verdict?: string }).verdict,
  };
};

/** What the server takes and what the client sends. */
const FORMS: Readonly<Record<string, readonly [wanted: string, sent: string]>> = {
  'the class': ['Order', 'Order'],
  'a list where one is wanted': ['Order', 'Order[]'],
  'one where a list is wanted': ['Order[]', 'Order'],
  'a list in a field where one is wanted': ['{ order: Order }', '{ order: Order[] }'],
  'maybe nothing': ['Order', 'Order | null'],
  'maybe undefined in a field': ['{ order: Order }', '{ order?: Order }'],
  picked: ['Order', "Pick<Order, 'id' | 'lines' | 'number'>"],
  'by hand': ['Order', '{ id: string; number: string; lines: Line[] }'],
  'by hand, one element': ['Order', "{ id: string; number: string; lines: Pick<Line, 'sku'>[] }"],
  'its own type extends it': ['Order', 'Mine'],
  'its own type extends a pick': ['Order', 'MinePicked'],
  'an own type of the name': ['Order', 'Own'],
  'a choice with a shape': ['Order', 'Order | { id: string; order_no: string; lines: Line[] }'],
  'a choice of the class and a pick': ['Order', "Order | Pick<Order, 'id'>"],
  'the class and more': ['Order', 'Order & { more: string }'],
  partial: ['Order', 'Partial<Order>'],
  'a generic': ['Page<Order>', 'Page<Order>'],
  'a generic of a pick': ['Page<Order>', "Page<Pick<Order, 'id' | 'number' | 'lines'>>"],
  'a generic of an own type': ['Page<Order>', 'Page<Alone>'],
  'a generic for a shape': ['{ items: Order[]; total: number }', 'Page<Order>'],
  'a wrapper': ['{ order: Order }', '{ order: Order }'],
  'a wrapper of a pick': ['{ order: Order }', "{ order: Pick<Order, 'id' | 'number' | 'lines'> }"],
  'a wrapper type of its own': ['{ order: Order }', 'Wrap'],
  'the class of a line for an order': ['Order', 'Line'],
  'a record': ['Record<string, Order>', "Record<string, Pick<Order, 'id'>>"],
};
const EXTRA = [
  'interface Mine extends Order { more: string }',
  "interface MinePicked extends Pick<Order, 'id' | 'number' | 'lines'> { more: string }",
  'interface Own { id: string; number: string; lines: Line[]; was?: Order }',
  'interface Alone { id: string; number: string; lines: Line[] }',
  "interface Wrap { order: Omit<Order, 'lines'>; whole?: Order }",
  '',
].join('\n');

/** Those whose fields were written out where they were read, so that what the class has now is not known of them. */
const WRITTEN_OUT = ['its own type extends it', 'partial', 'a wrapper type of its own'];

describe('a break found where only one of two services was built again (R262)', () => {
  it.each(WAYS)('is what a full build finds, whatever is sent and wanted, where the application %s', async (_way, isDeclared, rest) => {
    const forms = Object.keys(FORMS);
    const [wanted, sent] = [0, 1].map((at) => Object.values(FORMS).map((form) => form[at] as string)) as [string[], string[]];
    const shop = makeShop(wanted, sent, { isDeclared, rest, extra: EXTRA });
    const byForm = (routes: ContractFinding[][]) => new Map(forms.map((form, at) => [form, errorsIn(routes[at] as ContractFinding[])]));
    for (const text of [dto('due!: string;'), dto('colour?: string;'), dto('', 'count!: number;')]) {
      shop.write({ [DTO]: dto() });
      await shop.build();
      shop.write({ [DTO]: text });
      const part = byForm(await shop.build('api'));
      const full = byForm(await shop.build());
      const rows = forms.map((form) => {
        const [found, truth] = [part.get(form) as string[], full.get(form) as string[]];
        return { form, hidden: truth.filter((each) => !found.includes(each)), tooMuch: found.filter((each) => !truth.includes(each)) };
      });
      expect(rows.filter(({ hidden }) => hidden.length > 0)).toEqual([]);
      expect(rows.filter(({ tooMuch, form }) => tooMuch.length > 0 && !WRITTEN_OUT.includes(form))).toEqual([]);
    }
  });
});

describe('a real break after a warning for a file read in two states (R262)', () => {
  const PICKED = "Pick<Order, 'id' | 'number' | 'lines'>";

  it.each(WAYS)('fails every gate, where the application %s', async (_way, isDeclared, rest) => {
    const shop = makeShop(['Order'], ['Order'], { isDeclared, rest });
    await shop.build();
    shop.write({ [DTO]: dto('due!: string;') });
    const [built] = await shop.build('api');
    expect(errorsIn(built as ContractFinding[])).toEqual([]);
    expect((built as ContractFinding[]).length).toBeGreaterThan(0);
    await shop.pull();
    runDoctorCommand({ config: shop.config, accept: true }, quiet);
    expect(runDoctorCommand({ config: shop.config, strict: true }, quiet).exitCode).toBe(0);
    const pulledDiff = () => runDiff(undefined, undefined, { config: shop.config, pulled: true, failOnContractBreak: true }, quiet);
    expect((await pulledDiff()).exitCode).toBe(0);
    expect(await shop.checked()).not.toBe('unsafe');

    shop.write({ [CLIENT]: client([PICKED]) });
    expect(await shop.checked()).toBe('unsafe');
    const diff = await pulledDiff();
    expect(diff.exitCode).toBe(1);
    expect(errorsIn(diff.report.contracts.new)).toContain('missing_required due');
    await shop.build();
    expect(runDoctorCommand({ config: shop.config, strict: true }, quiet).exitCode).toBe(1);
  });
});

describe('a file read in two states, one of them in a graph that was pulled (R262)', () => {
  it('names both services: the one built last may be of the older commit', async () => {
    const shop = makeShop(['Order'], ['Order']);
    // The team's graph is of the first commit, and is built after the one here will be.
    await buildProject({ config: shop.config, builtAt: '2099-01-01T00:00:00.000Z' });
    await shop.pull();
    shop.write({ [DTO]: dto('due!: string;') });
    git(shop.dir, 'rm', '-rq', '--cached', 'apps/web');
    git(shop.dir, 'commit', '-qm', 'elsewhere');
    rmSync(join(shop.dir, 'apps/web'), { recursive: true });
    await buildProject({ config: shop.config, onPulled: true });
    const [found = []] = shop.routes();
    expect(errorsIn(found)).toEqual([]);
    expect(isWarnedOf(found, 'due')).toBe(true);
    const dueIn = (findings: readonly ContractFinding[]): string[] => findings.filter(({ field }) => field === 'due').map(({ message }) => message);
    for (const message of dueIn(found)) expect(message).toContain('build web and api from one commit');
    // The same where a comparison reads the service that is here again.
    shop.write({ [DTO]: dto('due!: string; paid!: string;') });
    const { report } = await checkWorkingTree(loadConfig(shop.config), {});
    const said = [...report.contracts.new, ...report.contracts.preexisting].filter(({ field }) => field === 'paid' || field === 'due').map(({ message }) => message);
    expect(said).toHaveLength(2);
    for (const message of said) expect(message).toContain('build web and api from one commit');
  });
});

describe('a mismatch that only a build of both would show (R262)', () => {
  it.each(WAYS)('is not known, and says whom to build, until it is what the base has too, where the application %s', async (_way, isDeclared, rest) => {
    const shop = makeShop(['Order & { due: string }'], ['Order'], { isDeclared, rest, text: dto('due!: string;') });
    await shop.build();
    await shop.pull();
    // The client is not here, so its class has the field the server's has no more.
    shop.write({ [DTO]: dto() });
    git(shop.dir, 'rm', '-rq', '--cached', 'apps/web');
    git(shop.dir, 'commit', '-qm', 'elsewhere');
    rmSync(join(shop.dir, 'apps/web'), { recursive: true });
    const err: string[] = [];
    const { report, exitCode } = await runDiff(undefined, undefined, { config: shop.config, pulled: true, failOnContractBreak: true }, { ...quiet, err: (text) => void err.push(text) });
    const inStates = (rows: readonly SpecUncompared[] = []) => rows.filter(({ behind }) => behind === 'states').map(({ field, build }) => [field, build]);
    expect(errorsIn(report.contracts.new)).toEqual([]);
    expect(inStates(report.spec?.uncompared)).toEqual([['body.due', ['web', 'api']]]);
    expect(verdictOf(report).verdict).toBe('unknown');
    expect(exitCode).toBe(0);
    expect(err.join('')).toContain('build web and api again, from one commit');
    const before = await checkWorkingTree(loadConfig(shop.config), {});
    expect(inStates(before.report.spec?.uncompared)).toHaveLength(1);

    await buildProject({ config: shop.config, onPulled: true });
    const after = await checkWorkingTree(loadConfig(shop.config), {});
    expect(inStates(after.report.spec?.uncompared)).toEqual([]);
  });
});

describe('two clients that read a class in two states, and its service in a third (R262)', () => {
  it.each(WAYS.filter(([, isDeclared]) => isDeclared))('is no error for either, where they %s', async (_way, _isDeclared, rest) => {
    const web = { name: 'web', repo: './apps/web', type: 'react' };
    const services = [web, { ...web, name: 'desk', repo: './apps/desk' }, { name: 'api', repo: './apps/api', type: 'nestjs', baseUrlEnv: ['API_URL'] }];
    const shop = makeShop(['Order'], ['Order'], { isDeclared: true, rest: { ...rest, services } });
    shop.write({
      'apps/desk/package.json': { name: '@shop/desk', dependencies: { react: '18.0.0', '@shop/api': '*' } },
      'apps/desk/tsconfig.json': { compilerOptions },
      'apps/desk/src/orders.tsx': client(['Order']),
    });
    await shop.build();
    shop.write({ [DTO]: dto('due!: string;') });
    await shop.build('web');
    shop.write({ [DTO]: dto('due!: string; page!: number;') });
    const [found = []] = await shop.build('api');
    expect(errorsIn(found)).toEqual([]);
    for (const client of ['web', 'desk']) expect(isWarnedOf(found.filter(({ sender }) => sender.service === client), 'page')).toBe(true);
    expect((await shop.build()).map(errorsIn)).toEqual([[]]);
  });
});

describe('a class in something that has no name, beside one at the top of its file (R262)', () => {
  const TOP = 'export class Body { id!: string; due!: string }\n';
  const HELD: ReadonlyArray<readonly [what: string, text: string]> = [
    ['a default function', `${TOP}export default function () { class Body { id!: string } return Body; }\nimport held from './order.dto';\nexport type Held = InstanceType<ReturnType<typeof held>>;\n`],
    ['a default arrow', `export default () => { class Body { id!: string } return Body; };\n${TOP}import held from './order.dto';\nexport type Held = InstanceType<ReturnType<typeof held>>;\n`],
    ['a callback', `${TOP}const run = <T>(make: () => T): T => make();\nexport type Held = InstanceType<ReturnType<typeof made>>;\nexport const { made } = { made: run(() => () => { class Body { id!: string } return Body; }) };\n`],
    ['a computed method', `${TOP}const key = 'go';\nexport const { go } = { [key as 'go']() { class Body { id!: string } return Body; } };\nexport type Held = InstanceType<ReturnType<typeof go>>;\n`],
  ];

  it.each(HELD)('is another type: %s', async (_what, text) => {
    const file = `${text}export class Order {}\nexport class Page<T> { items!: T[] }\nexport class Line {}\n`;
    const using = (type: string) => client([type]).replace(NAMES, `${NAMES}, Body, Held`);
    const shop = makeShop(['Body'], ['Order'], { text: file });
    shop.write({ 'apps/api/src/orders.controller.ts': server(['Body']).replace('{ Body, Controller', '{ Body as Sent, Controller').replace('@Body()', '@Sent()').replace(NAMES, `${NAMES}, Body`), [CLIENT]: using('Body') });
    expect((await shop.build()).map(errorsIn)).toEqual([[]]);
    shop.write({ [CLIENT]: using('Held') });
    expect((await shop.build()).map(errorsIn)).toEqual([['missing_required due']]);
  });
});
