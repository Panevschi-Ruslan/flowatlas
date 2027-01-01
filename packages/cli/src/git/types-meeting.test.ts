import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashReading, loadConfig, type ProjectGraph } from '@flowatlas/core';
import { checkContracts, type ContractFinding } from '@flowatlas/contracts';
import { checkChangeAnswer, verdictOf, type ChangeCheck } from '@flowatlas/mcp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runDiff } from '../commands/diff.js';
import { runPublish, runPull } from '../commands/team.js';
import { makeRepository, writeFiles, type Files } from '../commands/test-superproject.js';

// Each builds a whole repository several times over: a slow machine needs more than the usual minute.
vi.setConfig({ testTimeout: 240_000 });

/**
 * A class an application takes from a service's package (R262), where what is
 * known of the class is more than the text of its fields says, or more than is
 * compared (R259).
 */
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-types-meeting-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const compilerOptions = { target: 'ES2022', module: 'commonjs', moduleResolution: 'node', experimentalDecorators: true, strict: true, jsx: 'react-jsx' };
const DTO = 'apps/api/src/order.dto.ts';
const CLIENT = 'apps/web/src/orders.tsx';
const EXPOSE = "import { Expose } from 'class-transformer';\n";

const client = (sent: string): string =>
  `import type { Order } from '@shop/api';\nexport const send = async (order: ${sent}): Promise<void> => {\n  await fetch(\`\${process.env.API_URL}/orders\`, { method: 'POST', body: JSON.stringify(order) });\n};\nexport const Orders = () => <button onClick={() => void send(undefined as never)} />;\n`;

const WAYS: ReadonlyArray<readonly [way: string, isDeclared: boolean, rest: object]> = [
  ['does not declare it', false, {}],
  ['declares it', true, {}],
  ['declares it and lists it', true, { sharedPackages: ['@shop/api'] }],
];

let made = 0;
const makeShop = (text: string, { isDeclared = false, rest = {}, sent = 'Order' }: { isDeclared?: boolean; rest?: object; sent?: string } = {}) => {
  const dir = join(scratch, `${(made += 1)}`, 'shop');
  const team = join(dir, 'team.tgz');
  const settings = {
    services: [
      { name: 'web', repo: './apps/web', type: 'react' },
      { name: 'api', repo: './apps/api', type: 'nestjs', baseUrlEnv: ['API_URL'] },
    ],
    output: '.flowatlas',
    remote: { url: team },
  };
  makeRepository(dir, {
    'flowatlas.config.json': { ...settings, ...rest },
    '.gitignore': '.flowatlas/\nnode_modules\nteam.tgz\n',
    'package.json': { name: 'shop', private: true, workspaces: ['apps/*'] },
    'apps/web/package.json': { name: '@shop/web', dependencies: { react: '18.0.0', ...(isDeclared ? { '@shop/api': '*' } : {}) } },
    'apps/web/tsconfig.json': { compilerOptions },
    [CLIENT]: client(sent),
    'apps/api/package.json': { name: '@shop/api', main: './src/index.ts', dependencies: { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0' } },
    'apps/api/tsconfig.json': { compilerOptions },
    'apps/api/src/main.ts': "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nvoid NestFactory.create(AppModule).then((app) => app.listen(3000));\n",
    'apps/api/src/app.module.ts': "import { Module } from '@nestjs/common';\nimport { Orders } from './orders.controller';\n@Module({ controllers: [Orders] })\nexport class AppModule {}\n",
    'apps/api/src/orders.controller.ts': "import { Body, Controller, Post } from '@nestjs/common';\nimport { Order } from './order.dto';\n@Controller('orders')\nexport class Orders { @Post() add(@Body() order: Order): void {} }\n",
    'apps/api/src/index.ts': "export * from './order.dto';\n",
    [DTO]: text,
  });
  const config = join(dir, 'flowatlas.config.json');
  const quiet = { out(): void {}, err(): void {}, tty: false };
  return {
    dir,
    config,
    write: (files: Files): void => writeFiles(dir, files),
    configure: (more: object): void => writeFiles(dir, { 'flowatlas.config.json': { ...settings, ...more } }),
    build: async (...service: string[]): Promise<ContractFinding[]> => {
      await buildProject({ config, ...(service.length === 0 ? {} : { service }) });
      const report = checkContracts(JSON.parse(readFileSync(join(dir, '.flowatlas/project-graph.json'), 'utf8')) as ProjectGraph, { isWhole: true });
      expect(report.edges.filter(({ status }) => status !== 'unchecked').length).toBeGreaterThan(0);
      return report.findings.filter(({ severity }) => severity !== 'info');
    },
    pull: async (): Promise<void> => {
      runPublish({ config, output: team }, quiet);
      await runPull(undefined, { config }, quiet);
    },
    checked: async () => (checkChangeAnswer((await checkWorkingTree(loadConfig(config), {})) as ChangeCheck, { maxNodes: 20 }) as { verdict?: string }).verdict,
    /** As CI asks it, with what is said beside the answer. */
    pulledDiff: async () => {
      const said: string[] = [];
      const run = await runDiff(undefined, undefined, { config, pulled: true, failOnContractBreak: true }, { ...quiet, err: (line) => void said.push(line) });
      return { ...run, said: said.join('') };
    },
  };
};

const brief = (findings: readonly ContractFinding[]): string[] => findings.map(({ severity, kind, field }) => `${severity} ${kind} ${field}`).sort();

const RECORD = (line = ''): string => `${EXPOSE}export class Line { sku!: string; @Expose({ name: 'line_no' }) number!: string; ${line} }\nexport class Order {\n  id!: string;\n  lines!: Record<string, Line>;\n}\n`;
const ITSELF = (more = ''): string => `${EXPOSE}export class Order {\n  id!: string;\n  @Expose({ name: 'order_no' }) number!: string;\n  parts!: Order[];\n  near!: Record<string, Order>;\n  ${more}\n}\n`;
const LARGE = (more = ''): string => {
  const kinds = Array.from({ length: 40 }, (_, at) => `Kind${at}`);
  return `${EXPOSE}${kinds.map((name, at) => `export class ${name} { kind!: '${at}'; @Expose({ name: 'kind_no' }) number!: string; f${at}!: string }\n`).join('')}export class Order {\n  id!: string;\n  what!: ${kinds.join(' | ')};\n  ${more}\n}\n`;
};

describe('a class of a service’s package with a record in it', () => {
  it.each(WAYS)('is one at both ends, and wanted whole of an object the application writes itself, where it %s', async (_way, isDeclared, rest) => {
    const shop = makeShop(RECORD(), { isDeclared, rest });
    expect(brief(await shop.build())).toEqual([]);
    shop.write({ [CLIENT]: client('{ id: string; lines: Record<string, { sku: string; number: string }> }') });
    expect(brief(await shop.build())).toEqual(['error missing_required lines.*.line_no']);
  });

  it.each(WAYS)('is warned of where only the service was built again, and told whom to build, where the application %s', async (_way, isDeclared, rest) => {
    const shop = makeShop(RECORD(), { isDeclared, rest });
    await shop.build();
    shop.write({ [DTO]: RECORD('count!: number;') });
    const found = await shop.build('api');
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(found.map(({ message }) => message).join('\n')).toContain('build web');
    expect(brief(await shop.build())).toEqual([]);
  });
});

describe('a class of a service’s package that leads to itself', () => {
  it.each(WAYS)('is one at both ends, in one state and in two, where the application %s', async (_way, isDeclared, rest) => {
    const shop = makeShop(ITSELF(), { isDeclared, rest });
    expect(brief(await shop.build())).toEqual([]);
    shop.write({ [DTO]: ITSELF('due!: string;') });
    const found = await shop.build('api');
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter(({ severity }) => severity === 'error')).toEqual([]);
    // What the application writes itself lacks the field whichever state it has the class in.
    shop.write({ [CLIENT]: client("{ id: string; order_no: string; parts: Order[]; near: Record<string, Pick<Order, 'id'>> }") });
    const own = (await shop.build()).filter(({ severity }) => severity === 'error').map(({ kind, field }) => `${kind} ${field}`);
    expect(own).toContain('missing_required due');
    expect(own.some((each) => each.startsWith('missing_required near.*.'))).toBe(true);
  });
});

describe('a class of a service’s package with a large choice in it, read in two states', () => {
  it.each(WAYS)('makes no error, and is never safe, until both are built, where the application %s', async (_way, isDeclared, rest) => {
    const shop = makeShop(LARGE(), { isDeclared, rest });
    expect(brief(await shop.build())).toEqual([]);
    await shop.pull();
    shop.write({ [DTO]: LARGE('due!: string;') });
    const found = await shop.build('api');
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(brief(await shop.build())).toEqual([]);

    // A break beside it is one all the same.
    shop.write({ [CLIENT]: client("Pick<Order, 'id' | 'what'>") });
    expect(brief(await shop.build())).toEqual(['error missing_required due']);
    expect((await shop.pulledDiff()).exitCode).toBe(1);
  });
});

describe('a base of another version, which had a type of a package by its name alone (R256)', () => {
  /** The team's graph as another version made it: with the types of the packages unread, and under this configuration. */
  const pulledOfOther = async (shop: ReturnType<typeof makeShop>, isUnread = true): Promise<void> => {
    if (isUnread) shop.configure({ types: { localPackages: false } });
    await buildProject({ config: shop.config });
    await shop.pull();
    if (isUnread) shop.configure({});
    const path = join(shop.dir, '.flowatlas/pulled/source.json');
    const record = JSON.parse(readFileSync(path, 'utf8')) as { manifest: Record<string, unknown> };
    Object.assign(record.manifest, { flowatlasVersion: '0.8.0', readHash: hashReading(loadConfig(shop.config).config) });
    writeFileSync(path, JSON.stringify(record));
  };
  const KIT = 'packages/kit/src/index.ts';
  const withKit = (sent: string, count = 'number'): Files => ({
    'package.json': { name: 'shop', private: true, workspaces: ['apps/*', 'packages/*'] },
    'packages/kit/package.json': { name: '@shop/kit', main: './src/index.ts' },
    'apps/web/package.json': { name: '@shop/web', dependencies: { react: '18.0.0', '@shop/kit': '*' } },
    [KIT]: `export interface Line { sku: string; count: ${count} }\n`,
    [CLIENT]: `import type { Line } from '@shop/kit';\n${client(sent)}`,
    [DTO]: 'export class Order { id!: string; line!: { sku: string; count: string } }\n',
  });

  it('is asked nothing about it: the finding is not compared, on code nobody touched', async () => {
    const shop = makeShop(RECORD());
    shop.write(withKit('{ id: string; line: Line }'));
    await pulledOfOther(shop);
    const { report, exitCode, said } = await shop.pulledDiff();
    expect(brief(report.contracts.new.filter(({ severity }) => severity !== 'info'))).toEqual([]);
    expect(report.spec?.uncompared).toContainEqual(expect.objectContaining({ field: 'body.line.count', behind: 'apart' }));
    expect(verdictOf(report).verdict).toBe('unknown');
    expect(exitCode).toBe(0);
    expect(said).toMatch(/^not compared: POST \/orders body\.line\.count, between web and api: .* does not say whether they did$/m);
  });

  it('is asked of what both read in full: a break there is new', async () => {
    const shop = makeShop(RECORD());
    shop.write(withKit('{ id: string; line: Line }'));
    await pulledOfOther(shop);
    shop.write(withKit('{ line: Line }'));
    const { report, exitCode } = await shop.pulledDiff();
    expect(brief(report.contracts.new.filter(({ severity }) => severity !== 'info'))).toEqual(['error missing_required id']);
    expect(exitCode).toBe(1);
    expect(verdictOf(report).verdict).toBe('unsafe');
  });

  it('is asked of a type it had read, whatever its version', async () => {
    const shop = makeShop(RECORD());
    shop.write(withKit('{ id: string; line: Line }', 'string'));
    await pulledOfOther(shop, false);
    expect((await shop.pulledDiff()).exitCode).toBe(0);
    shop.write({ [KIT]: 'export interface Line { sku: string; count: number }\n' });
    const { report, exitCode } = await shop.pulledDiff();
    expect(brief(report.contracts.new.filter(({ severity }) => severity !== 'info'))).toEqual(['error type_mismatch line.count']);
    expect(exitCode).toBe(1);
  });
});
