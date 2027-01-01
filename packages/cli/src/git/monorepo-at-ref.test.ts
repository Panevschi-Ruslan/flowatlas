import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { checkChangeAnswer, type ChangeCheck } from '@flowatlas/mcp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runCheck } from '../commands/check.js';
import { runDiff, type DiffOptions } from '../commands/diff.js';
import { runSpecDiff } from '../commands/spec.js';
import { git, makeRepository, writeFiles, type Files } from '../commands/test-superproject.js';
import { changesAgainst } from '../commands/visualise.js';
import { EXIT } from '../exit.js';
import { ownBin } from '../own-path.js';
import { commentFacts } from '../report/diff-comment.js';

/**
 * Services that are folders of one repository, compared at a ref of it (R235).
 *
 * `shop` is a workspace: `gateway` posts an item to `orders` and to `catalog`,
 * whose bodies are one type of the local package `@shop/contracts`.
 */
vi.setConfig({ testTimeout: 240_000 });

const quiet = { out(): void {}, err(): void {}, tty: false };
const BIN = ownBin(import.meta.url);
const posixOnly = process.platform === 'win32';
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-monorepo-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const manifest = (name: string, rest: object = {}): object => ({ name: `@shop/${name}`, dependencies: { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0', '@shop/contracts': '*' }, ...rest });
const tsconfig = { extends: '../../tsconfig.base.json', include: ['src'] };
const main = `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
void NestFactory.create(AppModule).then((app) => app.listen(3000));
`;
const appModule = `import { Module } from '@nestjs/common';
import { ItemsController } from './items.controller';
@Module({ controllers: [ItemsController] })
export class AppModule {}
`;
const under = (dir: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([path, content]) => [`${dir}/${path}`, content]));

/** A service that takes an item. */
const taker = (name: string): Files => ({
  'package.json': manifest(name),
  'tsconfig.json': tsconfig,
  'src/main.ts': main,
  'src/app.module.ts': appModule,
  'src/items.controller.ts': `import { Body, Controller, Get, Post } from '@nestjs/common';
import type { NewItem } from '@shop/contracts';
@Controller('${name}')
export class ItemsController {
  @Get('list')
  list(): string[] {
    return [];
  }
  @Post('items')
  add(@Body() item: NewItem): string {
    return item.id;
  }
}
`,
});
const gateway: Files = {
  'package.json': manifest('gateway'),
  'tsconfig.json': tsconfig,
  'src/main.ts': main,
  'src/app.module.ts': appModule,
  'src/items.controller.ts': `import { Controller, Post } from '@nestjs/common';
@Controller('gateway')
export class ItemsController {
  @Post('orders')
  async order(): Promise<void> {
    const item: { id: string } = { id: 'a' };
    await fetch(\`\${process.env.ORDERS_URL}/orders/items\`, { method: 'POST', body: JSON.stringify(item) });
  }
  @Post('catalog')
  async stock(): Promise<void> {
    const item: { id: string } = { id: 'a' };
    await fetch(\`\${process.env.CATALOG_URL}/catalog/items\`, { method: 'POST', body: JSON.stringify(item) });
  }
}
`,
};
const contracts = (...fields: string[]): string => `export interface NewItem {\n  id: string;\n${fields.map((field) => `  ${field}: string;\n`).join('')}}\n`;
const entry = (name: string, repo = `./apps/${name}`): object => ({ name, repo, type: 'nestjs', baseUrlEnv: [`${name.toUpperCase()}_URL`] });
const configOf = (...services: object[]): object => ({ services, sharedPackages: ['@shop/contracts'], output: '.flowatlas' });
const shopFiles: Files = {
  'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('catalog')),
  '.gitignore': '.flowatlas/\nnode_modules\n.env\n',
  'package.json': { name: 'shop', private: true, workspaces: ['apps/*', 'services/*', 'packages/*'] },
  'tsconfig.base.json': { compilerOptions: { target: 'ES2022', module: 'commonjs', moduleResolution: 'node', experimentalDecorators: true, strict: true } },
  'packages/contracts/package.json': { name: '@shop/contracts', main: './src/index.ts', types: './src/index.ts' },
  'packages/contracts/src/index.ts': contracts(),
  ...under('apps/gateway', gateway),
  ...under('apps/orders', taker('orders')),
  ...under('apps/catalog', taker('catalog')),
};

let made = 0;
interface Shop {
  root: string;
  config: string;
  at: (path: string) => string;
  edit: (path: string, from: string, to: string) => void;
  commit: (message: string) => string;
  diff: (base?: string, options?: DiffOptions, head?: string) => ReturnType<typeof runDiff>;
}
/** The shop in a directory of its own, committed and tagged `v1`. */
const makeShop = (files: Files = shopFiles, name = 'shop'): Shop => {
  const root = join(scratch, `${(made += 1)}`, name);
  makeRepository(root, files);
  git(root, 'tag', 'v1');
  const at = (path: string): string => join(root, path);
  return {
    root,
    config: at('flowatlas.config.json'),
    at,
    edit: (path, from, to) => {
      const was = readFileSync(at(path), 'utf8');
      const now = was.replace(from, to);
      expect(now).not.toBe(was);
      writeFileSync(at(path), now);
    },
    commit: (message) => {
      git(root, 'add', '-A');
      git(root, 'commit', '-qm', message);
      return git(root, 'rev-parse', 'HEAD').trim();
    },
    diff: (base = 'v1', options = {}, head = undefined as string | undefined) => runDiff(base, head, { config: at('flowatlas.config.json'), ...options }, quiet),
  };
};
type Ran = Awaited<ReturnType<typeof runDiff>>;
const verdict = (run: Ran): string => commentFacts(run.report, run.docs, false).verdict;
/** What the warnings say, but for installs, as `reason service`. */
const said = (run: Ran): string[] => run.report.warnings.filter(({ reason }) => !reason.startsWith('node-modules')).map(({ reason, service }) => `${reason} ${service}`).sort();
const changes = ({ report: { nodes, edges, unresolved } }: Ran): number[] => [nodes.added.length, nodes.removed.length, nodes.changed.length, edges.added.length, edges.removed.length, unresolved.added.length, unresolved.removed.length];
const NOTHING = [0, 0, 0, 0, 0, 0, 0];
/** The services a new contract error is received in. */
const brokenIn = ({ report }: Ran): string[] => report.contracts.new.map((finding) => /entry:(\w+):/.exec(JSON.stringify(finding))?.[1] ?? '?').sort();
/** The node ids of a service, gone or new. */
const idsOf = (ids: readonly { id: string }[] | readonly string[], service: string): string[] => ids.map((each) => (typeof each === 'string' ? each : each.id)).filter((id) => id.startsWith(`entry:${service}:`)).sort();

describe('two services in one repository', () => {
  it('are compared at a ref of it: safe with nothing changed, a break found by every command alike', async () => {
    const shop = makeShop();
    await buildProject({ config: shop.config });
    const same = await shop.diff('v1', { failOnContractBreak: true, failOnBrokenCall: true });
    expect([verdict(same), same.exitCode, said(same), changes(same)]).toEqual(['safe', EXIT.ok, [], NOTHING]);

    shop.edit('apps/catalog/src/items.controller.ts', "@Post('items')", "@Post('things')");
    const broken = await shop.diff('v1', { failOnBrokenCall: true, spec: true });
    expect([verdict(broken), broken.exitCode, said(broken)]).toEqual(['unsafe', EXIT.failed, []]);
    expect(broken.report.base.services['catalog']).toMatchObject({ ref: 'v1', sha: git(shop.root, 'rev-parse', 'v1').trim() });

    const spec = await runSpecDiff('v1', undefined, { config: shop.config }, quiet);
    expect(spec.unread).toBeUndefined();
    expect(spec.report.changes).toEqual(broken.report.spec?.changes);
    expect(spec.exitCode).toBe(EXIT.failed);

    const printed: string[] = [];
    const page = await changesAgainst('v1', { config: shop.config }, (line) => printed.push(line));
    expect(printed.filter((line) => !line.includes('node_modules'))).toEqual([]);
    expect(JSON.stringify(page)).toContain('/catalog/things');

    const check = await checkWorkingTree(loadConfig(shop.config), { base: 'v1' });
    const answer = checkChangeAnswer(check as ChangeCheck, { maxNodes: 20 }) as { verdict?: string };
    expect(answer.verdict).toBe('unsafe');
    expect(check.report.nodes).toEqual(broken.report.nodes);
    expect(check.report.edges).toEqual(broken.report.edges);
  });

  it('are read once for a commit, and each kept for the next run', async () => {
    const shop = makeShop();
    const first = await shop.diff();
    const again = await shop.diff();
    const cached = (run: Ran): boolean[] => Object.values(run.report.base.services).map((each) => each.cached);
    expect(cached(first)).toEqual([false, false, false]);
    expect(cached(again)).toEqual([true, true, true]);
    expect(changes(again)).toEqual(NOTHING);
  });

  it('are compared at two refs, what is uncommitted being named by the service it is in', async () => {
    const shop = makeShop();
    shop.edit('apps/catalog/src/items.controller.ts', "@Post('items')", "@Post('things')");
    shop.commit('renamed');
    shop.edit('apps/orders/src/items.controller.ts', "@Get('list')", "@Get('all')");
    const run = await shop.diff('v1', {}, 'HEAD');
    expect(idsOf(run.report.nodes.removed, 'catalog')).toHaveLength(1);
    expect(idsOf(run.report.nodes.removed, 'orders')).toEqual([]);
    expect(said(run)).toEqual(['dirty-working-tree orders']);
  });
});

describe('what a service reads above its folder', () => {
  /** The local package, where npm, yarn or pnpm puts it: a link by its name. */
  const install = (shop: Shop, ...folders: string[]): void => {
    for (const folder of folders) {
      const scope = shop.at(join(folder, 'node_modules', '@shop'));
      mkdirSync(scope, { recursive: true });
      symlinkSync(shop.at('packages/contracts'), join(scope, 'contracts'), process.platform === 'win32' ? 'junction' : 'dir');
      writeFiles(shop.at(join(folder, 'node_modules', 'left-pad')), { 'package.json': { name: 'left-pad', version: '1.0.0', types: 'index.d.ts' }, 'index.d.ts': 'export {};\n' });
    }
  };
  const found = async (shop: Shop): Promise<void> => {
    expect(changes(await shop.diff())).toEqual(NOTHING);
    shop.edit('packages/contracts/src/index.ts', contracts(), contracts('dueOn'));
    const run = await shop.diff('v1', { failOnContractBreak: true, cache: false });
    expect(brokenIn(run)).toEqual(['catalog', 'orders']);
    expect([verdict(run), run.exitCode]).toEqual(['unsafe', EXIT.failed]);
  };

  it('is of that commit: a field a local package now wants is a break in both services, with nothing installed', async () => {
    await found(makeShop());
  });

  it('is so with the package linked at the top, as npm and yarn do', async () => {
    const shop = makeShop();
    install(shop, '.');
    await found(shop);
  });

  it('is so with the package linked in each service, as pnpm does', async () => {
    const shop = makeShop({ ...shopFiles,'package.json': { name: 'shop', private: true }, 'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n", 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" });
    install(shop, 'apps/gateway', 'apps/orders', 'apps/catalog');
    await found(shop);
  });

  it('is so with no workspace, the package named by the shared tsconfig', async () => {
    const paths = { '@shop/contracts': ['packages/contracts/src/index.ts'] };
    const base = shopFiles['tsconfig.base.json'] as { compilerOptions: object };
    const shop = makeShop({ ...shopFiles, 'package.json': { name: 'shop', private: true }, 'tsconfig.base.json': { compilerOptions: { ...base.compilerOptions, baseUrl: '.', paths } } });
    await found(shop);
  });

  it('is found by check-change where only the package changed, though no service\'s own folder did', async () => {
    const shop = makeShop();
    await buildProject({ config: shop.config });
    shop.edit('packages/contracts/src/index.ts', contracts(), contracts('dueOn'));
    const check = await checkWorkingTree(loadConfig(shop.config), { base: 'v1' });
    expect(check.report.contracts.new).toHaveLength(2);
  });

  it('is so where the configuration does not name the package (R256)', async () => {
    await found(makeShop({ ...shopFiles, 'flowatlas.config.json': { ...(shopFiles['flowatlas.config.json'] as object), sharedPackages: [] } }));
  });

  it('is not compared, and said, where the types of local packages are not read', async () => {
    const shop = makeShop({ ...shopFiles, 'flowatlas.config.json': { ...(shopFiles['flowatlas.config.json'] as object), sharedPackages: [], types: { localPackages: false } } });
    expect(changes(await shop.diff())).toEqual(NOTHING);
    shop.edit('packages/contracts/src/index.ts', contracts(), contracts('dueOn'));
    const run = await shop.diff('v1', { failOnContractBreak: true, cache: false });
    expect([verdict(run), run.exitCode]).toEqual(['unknown', EXIT.failed]);
    expect(said(run)).toEqual(expect.arrayContaining(['package-not-read catalog', 'package-not-read orders']));
    expect(run.report.warnings.find(({ reason }) => reason === 'package-not-read')?.hint).toContain('Add "@shop/contracts" to "sharedPackages"');
  });

  it('is the compose file of that commit too, and the environment file git ignores as it stands', async () => {
    const compose = (url: string): string => `services:\n  gateway:\n    build: ./apps/gateway\n    environment:\n      ORDERS_URL: ${url}\n      CATALOG_URL: http://catalog:3000\n  orders:\n    build: ./apps/orders\n  catalog:\n    build: ./apps/catalog\n`;
    const plain = (name: string): object => ({ name, repo: `./apps/${name}`, type: 'nestjs' });
    // Nothing of a service is above its folder, so nothing but the compose file is shared.
    const alone = { 'tsconfig.json': { compilerOptions: { target: 'ES2022', module: 'commonjs', experimentalDecorators: true }, include: ['src'] } };
    const shop = makeShop({
      'flowatlas.config.json': configOf(plain('gateway'), plain('orders'), plain('catalog')),
      '.gitignore': shopFiles['.gitignore'],
      ...under('apps/gateway', { ...gateway, ...alone }),
      ...under('apps/orders', { ...taker('orders'), ...alone }),
      ...under('apps/catalog', { ...taker('catalog'), ...alone }),
      'docker-compose.yml': compose('http://orders:3000'),
    });
    writeFileSync(shop.at('.env'), 'ORDERS_HOST=catalog\n');
    await buildProject({ config: shop.config });
    expect(changes(await shop.diff())).toEqual(NOTHING);
    // The gateway is sent to the wrong service, and nothing but the compose file says so.
    writeFileSync(shop.at('docker-compose.yml'), compose('http://${ORDERS_HOST}:3000'));
    const run = await shop.diff('v1', { failOnBrokenCall: true });
    expect([verdict(run), run.exitCode]).toEqual(['unsafe', EXIT.failed]);
    expect(run.report.joins.lost.map(({ target }) => target)).toEqual(['entry:orders:http:POST:/orders/items']);
    // Kept graphs, and the same answer.
    expect(changes(await shop.diff())).toEqual(changes(run));
    const check = await checkWorkingTree(loadConfig(shop.config), { base: 'v1' });
    expect((checkChangeAnswer(check as ChangeCheck, { maxNodes: 20 }) as { verdict?: string }).verdict).toBe('unsafe');
    // Put right again. That it was wrong at the base is known only with the ignored file there.
    shop.commit('wrong');
    writeFileSync(shop.at('docker-compose.yml'), compose('http://orders:3000'));
    const back = await shop.diff('HEAD');
    expect([back.report.joins.lost, back.report.edges.added.length]).toEqual([[], 1]);
    // The call is joined by what that file says on both sides: to HEAD, which leaves it to the file, and to `v1`, which does not.
    writeFileSync(shop.at('.env'), 'ORDERS_HOST=orders\n');
    writeFileSync(shop.at('docker-compose.yml'), compose('http://${ORDERS_HOST}:3000'));
    expect([(await shop.diff('HEAD')).report.edges, (await shop.diff('v1')).report.joins.lost]).toEqual([expect.objectContaining({ added: [], removed: [] }), []]);
  });
});

describe('a change that breaks nobody', () => {
  it('is safe: a comment, a page at the top, other formatting, a file moved within a service', async () => {
    const shop = makeShop();
    const controller = 'apps/catalog/src/items.controller.ts';
    shop.edit(controller, "@Controller('catalog')", "// What the shop holds.\n@Controller( 'catalog' )");
    writeFiles(shop.root, { 'README.md': 'A shop.\n' });
    const plain = await shop.diff('v1', { failOnContractBreak: true, failOnBrokenCall: true });
    // The line a field is read at moved with the comment, which is all that is told of it.
    expect([said(plain), verdict(plain), plain.exitCode, plain.report.nodes.changed.map(({ fields }) => fields)]).toEqual([[], 'safe', EXIT.ok, [['meta.fieldsRead']]]);

    mkdirSync(shop.at('apps/catalog/src/items'));
    renameSync(shop.at(controller), shop.at('apps/catalog/src/items/items.controller.ts'));
    shop.edit('apps/catalog/src/app.module.ts', './items.controller', './items/items.controller');
    const moved = await shop.diff('v1', { failOnContractBreak: true, failOnBrokenCall: true });
    expect([said(moved), verdict(moved), moved.exitCode, moved.report.contracts.new, moved.report.joins.lost]).toEqual([[], 'safe', EXIT.ok, [], []]);
  });

  it('is a service taken out together with everything that called it', async () => {
    const shop = makeShop();
    rmSync(shop.at('apps/catalog'), { recursive: true });
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders')) });
    const file = 'apps/gateway/src/items.controller.ts';
    const source = readFileSync(shop.at(file), 'utf8');
    shop.edit(file, source.slice(source.indexOf("  @Post('catalog')")), '}\n');
    const run = await shop.diff('v1', { failOnContractBreak: true, failOnBrokenCall: true });
    expect([said(run), run.report.joins.lost.length, run.report.contracts.new.length, run.exitCode]).toEqual([['service-absent catalog'], 0, 0, EXIT.ok]);
    expect(idsOf(run.report.nodes.removed, 'catalog')).toHaveLength(2);
  });
});

describe('a change of the configuration alone', () => {
  it('that gives a service another name compares it with what it was', async () => {
    const shop = makeShop();
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), { ...entry('stock', './apps/catalog'), baseUrlEnv: ['CATALOG_URL'] }) });
    const run = await shop.diff();
    expect([said(run), changes(run), verdict(run)]).toEqual([[], NOTHING, 'safe']);
    shop.edit('apps/catalog/src/items.controller.ts', "@Post('items')", "@Post('things')");
    expect(verdict(await shop.diff())).toBe('unsafe');
  });

  it('that gives two services each other\'s folder is not called safe', async () => {
    const shop = makeShop();
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders', './apps/catalog'), entry('catalog', './apps/orders')) });
    const run = await shop.diff('v1', { failOnBrokenCall: true });
    expect([said(run), verdict(run), run.exitCode]).toEqual([['service-moved catalog', 'service-moved orders'], 'unsafe', EXIT.failed]);
  });
});

describe('a folder that is on one side only', () => {
  it('is a new service, and not one that could not be read', async () => {
    const shop = makeShop({ ...Object.fromEntries(Object.entries(shopFiles).filter(([path]) => !path.startsWith('apps/catalog/'))), 'flowatlas.config.json': configOf(entry('gateway'), entry('orders')) });
    writeFiles(shop.at('apps/catalog'), taker('catalog'));
    writeFiles(shop.root, { 'flowatlas.config.json': shopFiles['flowatlas.config.json'] });
    for (const step of ['untracked', 'committed']) {
      const run = await shop.diff('v1', { failOnContractBreak: true });
      expect([step, said(run), run.exitCode, verdict(run)]).toEqual([step, ['service-absent catalog'], EXIT.ok, 'safe']);
      expect(run.report.warnings.find(({ reason }) => reason === 'service-absent')?.message).toContain('new since then');
      expect(idsOf(run.report.nodes.added, 'catalog')).toHaveLength(2);
      expect(run.report.base.services['catalog']).toBeUndefined();
      if (step === 'untracked') shop.commit('catalog');
    }
  });

  it('is a removed one, its callers broken, when the configuration dropped it with the folder', async () => {
    const shop = makeShop();
    await buildProject({ config: shop.config });
    rmSync(shop.at('apps/catalog'), { recursive: true });
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders')) });
    const run = await shop.diff('v1', { failOnBrokenCall: true });
    expect([said(run), run.exitCode, verdict(run)]).toEqual([['service-absent catalog'], EXIT.failed, 'unsafe']);
    expect(idsOf(run.report.nodes.removed, 'catalog')).toHaveLength(2);
    const check = await checkWorkingTree(loadConfig(shop.config), { base: 'v1' });
    expect((checkChangeAnswer(check as ChangeCheck, { maxNodes: 20 }) as { verdict?: string }).verdict).toBe('unsafe');
    const spec = await runSpecDiff('v1', undefined, { config: shop.config }, quiet);
    expect([spec.exitCode, spec.report.changes.filter(({ service }) => service === 'catalog').length]).toEqual([EXIT.failed, 2]);
    // The same between two commits, whose configurations say it.
    shop.commit('without catalog');
    const between = await shop.diff('v1', { failOnBrokenCall: true }, 'HEAD');
    expect([said(between), between.exitCode, verdict(between)]).toEqual([['service-absent catalog'], EXIT.failed, 'unsafe']);
    // And no change of anything afterwards.
    expect(changes(await shop.diff('HEAD'))).toEqual(NOTHING);
  });

  it('is a removed one when the configuration still names it, where a team\'s graph lets it be elsewhere', async () => {
    const shop = makeShop({ ...shopFiles, 'flowatlas.config.json': { ...(shopFiles['flowatlas.config.json'] as object), remote: { url: 'gh:acme/shop/flowatlas-graph' } } });
    rmSync(shop.at('apps/catalog'), { recursive: true });
    for (const step of ['on disk', 'committed']) {
      const run = await shop.diff('v1');
      expect([step, said(run), verdict(run)]).toEqual([step, ['service-absent catalog'], 'unsafe']);
      if (step === 'on disk') shop.commit('without catalog');
    }
  });

  it('is one that was moved, compared with where it was, under a new name too', async () => {
    const moves: Array<[to: string, name: string, rename: boolean]> = [['services/catalog', 'catalog', false], ['apps/stock', 'stock', true]];
    for (const [to, name, rename] of moves) {
      const shop = makeShop();
      mkdirSync(dirname(shop.at(to)), { recursive: true });
      renameSync(shop.at('apps/catalog'), shop.at(to));
      if (rename) shop.edit(`${to}/package.json`, '@shop/catalog', '@shop/stock');
      writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), { ...entry(name, `./${to}`), baseUrlEnv: ['CATALOG_URL'] }) });
      const run = await shop.diff();
      expect(run.report.nodes.changed).toEqual([]);
      expect([to, said(run), changes(run), verdict(run)]).toEqual([to, [`service-moved ${name}`], NOTHING, 'safe']);
      expect(run.report.warnings.find(({ reason }) => reason === 'service-moved')?.message).toContain('was apps/catalog at v1');
      // A break made with the move is a break.
      shop.edit(`${to}/src/items.controller.ts`, "@Post('items')", "@Post('things')");
      expect(verdict(await shop.diff())).toBe('unsafe');
    }
  });

  it('is one that was moved and written anew, where the configuration of the ref says it is the same service', async () => {
    const shop = makeShop();
    rmSync(shop.at('apps/catalog'), { recursive: true });
    const files = taker('catalog');
    // Not one file as it was.
    writeFiles(shop.at('services/catalog'), Object.fromEntries(Object.entries(files).map(([path, content]) => [path, typeof content === 'string' ? `// catalog\n${content}` : { ...(content as object), description: 'catalog' }])));
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('catalog', './services/catalog')) });
    const run = await shop.diff();
    expect([said(run), verdict(run)]).toEqual([['service-moved catalog'], 'safe']);
    expect(run.report.nodes.removed).toEqual([]);
  });

  it('is a removed one where a sparse checkout never had it', async () => {
    const shop = makeShop();
    git(shop.root, 'sparse-checkout', 'set', 'apps/gateway', 'apps/orders', 'packages');
    git(shop.root, 'rm', '-rq', '--sparse', 'apps/catalog');
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders')) });
    shop.commit('without catalog');
    const run = await shop.diff();
    expect([said(run), verdict(run)]).toEqual([['service-absent catalog'], 'unsafe']);
    expect(idsOf(run.report.nodes.removed, 'catalog')).toHaveLength(2);
  });

  it('is new, and not another service of the same template that was removed', async () => {
    const shop = makeShop();
    rmSync(shop.at('apps/catalog'), { recursive: true });
    writeFiles(shop.at('apps/stores'), { ...taker('stores'), 'src/items.controller.ts': String(taker('stores')['src/items.controller.ts']).replace("@Get('list')", "@Get('near')") });
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('stores')) });
    const run = await shop.diff();
    expect([said(run), verdict(run)]).toEqual([['service-absent catalog', 'service-absent stores'], 'unsafe']);
  });

  it('is new when it was copied from a folder that is still there', async () => {
    const shop = makeShop({ ...shopFiles, ...under('templates/service', taker('stores')) });
    writeFiles(shop.at('apps/stores'), taker('stores'));
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('catalog'), entry('stores')) });
    const run = await shop.diff();
    expect([said(run), verdict(run)]).toEqual([['service-absent stores'], 'safe']);
    expect(idsOf(run.report.nodes.added, 'stores')).toHaveLength(2);
  });
});

describe('what cannot be read', () => {
  const unread = async (shop: Shop, base: string, service = 'catalog'): Promise<{ message: string; hint: string }> => {
    const run = await shop.diff(base, { failOnContractBreak: true });
    expect([verdict(run), run.exitCode]).toEqual(['unknown', EXIT.failed]);
    expect(run.unread).toContain(service);
    const warning = run.report.warnings.find((each) => each.service === service && !each.reason.startsWith('node-modules'));
    return { message: warning?.message ?? '', hint: warning?.hint ?? '' };
  };

  it('is a base that is not fetched, with the command that brings it', async () => {
    const shop = makeShop();
    const shallow = join(scratch, `${(made += 1)}`, 'shop');
    shop.edit('apps/catalog/src/items.controller.ts', "@Post('items')", "@Post('things')");
    shop.commit('renamed');
    git(shop.root, 'branch', 'before', 'v1');
    git(scratch, 'clone', '-q', '--depth=1', `file://${shop.root}`, shallow);
    const cut: Shop = { ...shop, root: shallow, config: join(shallow, 'flowatlas.config.json'), diff: (base = 'v1', options = {}) => runDiff(base, undefined, { config: join(shallow, 'flowatlas.config.json'), ...options }, quiet) };
    expect((await unread(cut, 'origin/before')).hint).toBe('Fetch it first: git -C . fetch origin before');
    expect((await unread(cut, 'HEAD~1')).hint).toBe('Fetch it first: git -C . fetch --unshallow');
    git(shallow, 'fetch', '--unshallow', '-q');
    expect(verdict(await cut.diff('HEAD~1'))).toBe('unsafe');
  });

  // Git composes the names of folders on macOS alone.
  it.runIf(process.platform === 'darwin')('is a folder git ignores by a name the disk keeps as a letter and a mark', async () => {
    const folder = 'apps/cafe\u0301';
    const shop = makeShop({ ...shopFiles, '.gitignore': '.flowatlas/\nnode_modules\napps/caf\u00e9/\n' });
    writeFiles(shop.at(folder), taker('local'));
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('catalog'), { ...entry('local'), repo: `./${folder}` }) });
    expect((await unread(shop, 'v1', 'local')).message).toContain('git ignores ./apps/caf');
  });

  it('is a folder git ignores, which no commit says anything of', async () => {
    const shop = makeShop({ ...shopFiles, '.gitignore': '.flowatlas/\nnode_modules\napps/local/\n' });
    writeFiles(shop.at('apps/local'), taker('local'));
    writeFiles(shop.root, { 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('catalog'), entry('local')) });
    const { message, hint } = await unread(shop, 'v1', 'local');
    expect(message).toContain('git ignores ./apps/local');
    expect(hint).toContain('git -C . add --force -- apps/local');
  });

  it('is a folder a sparse checkout leaves out, on disk or at the base', async () => {
    const shop = makeShop({ ...shopFiles, 'flowatlas.config.json': { ...(shopFiles['flowatlas.config.json'] as object), remote: { url: 'gh:acme/shop/flowatlas-graph' } } });
    git(shop.root, 'sparse-checkout', 'set', 'apps/gateway', 'apps/orders', 'packages');
    expect(existsSync(shop.at('apps/catalog'))).toBe(false);
    expect((await unread(shop, 'v1')).hint).toBe('Take it in: git -C . sparse-checkout add apps/catalog');
    git(shop.root, 'sparse-checkout', 'add', 'apps/catalog');
    expect(verdict(await shop.diff())).toBe('safe');
  });

  it('is a folder that was a submodule, or a link out of the repository', async () => {
    const catalog = makeRepository(join(scratch, `${(made += 1)}`, 'catalog'), taker('catalog'));
    const shop = makeShop();
    const now = git(shop.root, 'rev-parse', 'HEAD').trim();
    git(shop.root, 'rm', '-rq', 'apps/catalog');
    git(shop.root, 'submodule', '--quiet', 'add', catalog, 'apps/catalog');
    git(shop.root, 'commit', '-qm', 'as a submodule');
    git(shop.root, 'tag', 'submodule');
    git(shop.root, 'rm', '-rqf', 'apps/catalog');
    symlinkSync(catalog, shop.at('apps/catalog'));
    shop.commit('as a link');
    git(shop.root, 'tag', 'link');
    git(shop.root, 'checkout', '-q', now, '-f');
    expect((await unread(shop, 'submodule')).message).toContain('apps/catalog was a submodule at submodule');
    expect((await unread(shop, 'link')).message).toContain('was a link out of the repository at link');
  });

  it('is still refused of an environment, which pins repositories', async () => {
    const shop = makeShop();
    const run = await runCheck({ config: shop.config, env: ['prod'], pin: ['catalog=v1'] }, quiet);
    expect(run.exitCode).toBe(EXIT.cannotRun);
  });
});

describe('where the services are', () => {
  it('may be the root beside folders, and one inside another', async () => {
    const own = taker('orders');
    const shop = makeShop({
      ...shopFiles,
      ...own,
      'package.json': { ...(own['package.json'] as object), workspaces: ['apps/*', 'packages/*'] },
      'tsconfig.json': { extends: './tsconfig.base.json', include: ['src'] },
      ...under('apps/gateway/admin', { ...taker('admin'), 'tsconfig.json': { extends: '../../../tsconfig.base.json', include: ['src'] } }),
      'flowatlas.config.json': configOf(entry('gateway'), entry('orders', '.'), entry('catalog'), entry('admin', './apps/gateway/admin')),
    });
    const same = await shop.diff();
    expect([said(same), changes(same)]).toEqual([[], NOTHING]);
    shop.edit('apps/gateway/admin/src/items.controller.ts', "@Get('list')", "@Get('all')");
    const run = await shop.diff();
    expect(run.report.nodes.removed.length).toBe(1);
    expect(idsOf(run.report.nodes.removed, 'admin')).toHaveLength(1);
  });

  it('may be a folder with spaces, a quote or a leading dash', async () => {
    for (const folder of ["my apps/it's", '-apps/-catalog', posixOnly ? 'apps/[a]' : 'apps/[a]*']) {
      const files = Object.fromEntries(Object.entries(shopFiles).map(([path, content]) => [path.replace('apps/catalog', folder), content]));
      const shop = makeShop({ ...files, 'package.json': { name: 'shop', private: true, workspaces: ['apps/*', 'packages/*', folder] }, 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('catalog', `./${folder}`)) });
      const same = await shop.diff();
      expect([folder, said(same), changes(same)]).toEqual([folder, [], NOTHING]);
      shop.edit(`${folder}/src/items.controller.ts`, "@Post('items')", "@Post('things')");
      expect([folder, verdict(await shop.diff())]).toEqual([folder, 'unsafe']);
    }
  });

  it.skipIf(posixOnly)('may be reached through a link, followed as the commit has it', async () => {
    const shop = makeShop({ ...shopFiles, 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('catalog', './current')), ...under('apps/older', { ...taker('catalog'), 'src/items.controller.ts': String(taker('catalog')['src/items.controller.ts']).replace("@Get('list')", "@Get('older')") }) });
    symlinkSync('apps/older', shop.at('current'));
    shop.commit('linked');
    expect(changes(await shop.diff('HEAD'))).toEqual(NOTHING);
    unlinkSync(shop.at('current'));
    symlinkSync('apps/catalog', shop.at('current'));
    const run = await shop.diff('HEAD');
    expect(idsOf(run.report.nodes.removed, 'catalog')).toEqual(['entry:catalog:http:GET:/catalog/older']);
  });

  it('may be beside a second repository, each read at its own ref of the name', async () => {
    const shop = makeShop({ ...Object.fromEntries(Object.entries(shopFiles).filter(([path]) => !path.startsWith('apps/catalog/'))), 'flowatlas.config.json': configOf(entry('gateway'), entry('orders'), entry('catalog', '../catalog')) });
    const beside = makeRepository(join(shop.root, '..', 'catalog'), { ...taker('catalog'), 'tsconfig.json': { compilerOptions: { target: 'ES2022', experimentalDecorators: true }, include: ['src'] } });
    git(beside, 'tag', 'v1');
    const same = await shop.diff();
    expect([said(same), changes(same)]).toEqual([[], NOTHING]);
    writeFiles(beside, { 'src/items.controller.ts': String(taker('catalog')['src/items.controller.ts']).replace("@Post('items')", "@Post('things')") });
    const run = await shop.diff();
    expect(verdict(run)).toBe('unsafe');
    expect(run.report.base.services['catalog']?.sha).toBe(git(beside, 'rev-parse', 'v1').trim());
    expect(run.report.base.services['orders']?.sha).toBe(git(shop.root, 'rev-parse', 'v1').trim());
  });

  it('may keep a library in a submodule: only the service that reads one that is missing is not compared', async () => {
    const money = makeRepository(join(scratch, `${(made += 1)}`, 'money'), { 'round.ts': 'export const round = (value: number): number => value;\n' });
    const root = join(scratch, `${(made += 1)}`, 'shop');
    makeRepository(root, { ...shopFiles, 'apps/orders/src/main.ts': `import '../../../libs/money/round';\n${main}` }, { 'libs/money': money });
    git(root, 'update-index', '--cacheinfo', '160000,1234567890abcdef1234567890abcdef12345678,libs/money');
    git(root, 'tag', 'gone', git(root, 'commit-tree', git(root, 'write-tree').trim(), '-m', 'gone').trim());
    git(root, 'reset', '-q');
    const config = join(root, 'flowatlas.config.json');
    const same = await runDiff('HEAD', undefined, { config }, quiet);
    expect([verdict(same), changes(same)]).toEqual(['safe', NOTHING]);
    const run = await runDiff('gone', undefined, { config }, quiet);
    expect([said(run), verdict(run)]).toEqual([['ref-not-found orders'], 'unknown']);
    expect(run.report.warnings.find(({ reason }) => reason === 'ref-not-found')?.hint).toContain('git -C libs/money fetch origin 1234567890abcdef1234567890abcdef12345678');
  });

  it('may have a library missing that only a test, or a folder no service reads, names', async () => {
    const money = makeRepository(join(scratch, `${(made += 1)}`, 'money'), { 'round.ts': 'export const round = (value: number): number => value;\n' });
    const uses = "import { round } from '../../../libs/money/round';\n";
    const missingIn = async (files: Files): Promise<string[]> => {
      const root = join(scratch, `${(made += 1)}`, 'shop');
      makeRepository(root, { ...shopFiles, ...files }, { 'libs/money': money });
      git(root, 'update-index', '--cacheinfo', '160000,1234567890abcdef1234567890abcdef12345678,libs/money');
      git(root, 'tag', 'gone', git(root, 'commit-tree', git(root, 'write-tree').trim(), '-m', 'gone').trim());
      git(root, 'reset', '-q');
      return said(await runDiff('gone', undefined, { config: join(root, 'flowatlas.config.json') }, quiet));
    };
    expect(await missingIn({ 'apps/orders/src/main.test.ts': uses, 'tools/totals/src/main.ts': uses })).toEqual([]);
    // Through a folder the service does read, by a path or by the name of a package it declares.
    expect(await missingIn({ 'apps/orders/src/main.ts': `import '../../../shared/src/sum';\n${main}`, 'shared/src/sum.ts': `${uses.replace('../../../', '../../')}export const sum = round;\n` })).toEqual(['ref-not-found orders']);
  });
});

describe('the checkout it is run in', () => {
  const records = (root: string): string[] => git(root, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).slice(1);
  const state = (root: string): object => ({
    records: records(root),
    head: git(root, 'rev-parse', 'HEAD'),
    index: readFileSync(join(root, '.git', 'index')).toString('hex'),
    config: readFileSync(join(root, '.git', 'config'), 'utf8'),
    refs: git(root, 'for-each-ref'),
    files: readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((path) => !/^(?:\.git|\.flowatlas)(?:[\\/]|$)/.test(path)).sort(),
  });
  const cli = (shop: Shop, temporary: string, env: Record<string, string> = {}, ...more: string[]) => {
    mkdirSync(temporary, { recursive: true });
    const child = spawn(process.execPath, [BIN, 'diff', 'v1', '--config', shop.config, '--no-cache', '--format', 'json', '--out', join(temporary, 'out'), ...more], { cwd: shop.root, env: { ...process.env, TMPDIR: temporary, TEMP: temporary, TMP: temporary, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    let log = '';
    child.stdout.setEncoding('utf8').on('data', (each: string) => (text += each));
    child.stderr.setEncoding('utf8').on('data', (each: string) => (log += each));
    return { child, ended: new Promise<{ code: number | null; signal: NodeJS.Signals | null; text: string; log: string }>((done) => child.on('close', (code, signal) => done({ code, signal, text, log }))) };
  };
  const left = (temporary: string): string[] => readdirSync(temporary).filter((name) => name !== 'out');

  it('has one worktree made for every service, and keeps nothing of it', async () => {
    const shop = makeShop();
    const before = state(shop.root);
    const temporary = join(scratch, `${(made += 1)}`);
    const trace = join(scratch, `trace-${made}`);
    const { code } = await cli(shop, temporary, { GIT_TRACE: trace }).ended;
    expect(code).toBe(0);
    expect(readFileSync(trace, 'utf8').split('\n').filter((line) => /built-in: git worktree add/.test(line))).toHaveLength(1);
    expect(left(temporary)).toEqual([]);
    expect(state(shop.root)).toEqual(before);
  });

  it('has it taken away after a reading that fails', async () => {
    const shop = makeShop();
    const before = state(shop.root);
    const temporary = join(scratch, `${(made += 1)}`);
    // Only what is started below reads this: every reading of a service ends at once.
    writeFiles(temporary, { 'out/keep': '', 'fail.cjs': "if (process.argv.includes('extract')) { process.stderr.write('stopped\\n'); process.exit(3); }\n" });
    const { code, log } = await cli(shop, temporary, { NODE_OPTIONS: `--require ${join(temporary, 'fail.cjs')}` }).ended;
    expect([code, log]).toEqual([2, expect.stringContaining('could not read')]);
    expect(left(temporary)).toEqual(['fail.cjs']);
    expect(state(shop.root)).toEqual(before);
  });

  it.skipIf(posixOnly)('has it taken away after Ctrl-C', async () => {
    const shop = makeShop();
    const before = state(shop.root);
    const temporary = join(scratch, `${(made += 1)}`);
    const { child, ended } = cli(shop, temporary);
    while (records(shop.root).length === 0 && child.exitCode === null) await new Promise((done) => setTimeout(done, 20));
    expect(records(shop.root)).toHaveLength(1);
    child.kill('SIGINT');
    expect((await ended).signal).toBe('SIGINT');
    expect(left(temporary)).toEqual([]);
    expect(state(shop.root)).toEqual(before);
  });

  const SECRET = 'q7-never-to-be-seen';
  /** Every file below a directory, a link as a link. */
  const filesBelow = (dir: string): Array<{ path: string; isLink: boolean }> =>
    readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? [] : [{ path: join(entry.parentPath, entry.name), isLink: entry.isSymbolicLink() }]));
  /** The files a value is written in, not those that are only linked to. */
  const holding = (dir: string, value: string): string[] => filesBelow(dir).flatMap(({ path, isLink }) => (!isLink && readFileSync(path, 'utf8').includes(value) ? [path] : []));
  const withSecrets = (): Shop => {
    const shop = makeShop();
    writeFileSync(shop.at('.env'), `API_TOKEN=${SECRET}\nGREETING=${SECRET}\n`);
    writeFileSync(shop.at('apps/catalog/.env'), `DB_PASSWORD=${SECRET}\nPORT=3400\n`);
    return shop;
  };

  it('keeps its environment files to itself: no value of one is in what a comparison writes or prints', async () => {
    const shop = withSecrets();
    shop.edit('apps/catalog/src/items.controller.ts', "@Post('items')", "@Post('things')");
    await buildProject({ config: shop.config });
    const printed: string[] = [];
    const io = { out: (line: string) => void printed.push(line), err: (line: string) => void printed.push(line), tty: false };
    for (const format of ['comment', 'json', 'markdown'] as const) await runDiff('v1', undefined, { config: shop.config, format, spec: true }, io);
    await runSpecDiff('v1', undefined, { config: shop.config }, io);
    expect(printed.join('\n')).toContain('/catalog/things');
    expect(printed.join('\n')).not.toContain(SECRET);
    expect(holding(shop.at('.flowatlas'), SECRET)).toEqual([]);
  });

  it('has a call joined by an address only such a file holds, on both sides', async () => {
    const plain = (name: string): object => ({ name, repo: `./apps/${name}`, type: 'nestjs' });
    const shop = makeShop({ ...shopFiles, '.gitignore': '.flowatlas/\n.env*\n', 'flowatlas.config.json': configOf(plain('gateway'), plain('orders')) });
    writeFileSync(shop.at('apps/orders/.env.development'), 'PORT=3400\n');
    shop.edit('apps/orders/src/main.ts', 'listen(3000)', 'listen(process.env.PORT)');
    // A name that says nothing of the service it is of.
    shop.edit('apps/gateway/src/items.controller.ts', 'process.env.ORDERS_URL', 'process.env.UPSTREAM');
    writeFileSync(shop.at('apps/gateway/.env.development'), 'UPSTREAM=http://localhost:3400\n');
    shop.commit('a port of its own');
    // A file that may hold settings has them read at the commit, and not from the checkout for both.
    writeFileSync(shop.at('notes.yml'), 'kept: true\n');
    const same = await shop.diff('HEAD');
    expect([changes(same), same.report.edges.changed]).toEqual([NOTHING, []]);
    shop.edit('apps/orders/src/items.controller.ts', "@Post('items')", "@Post('things')");
    expect((await shop.diff('HEAD')).report.joins.lost.map(({ target }) => target)).toEqual(['entry:orders:http:POST:/orders/items']);
  });

  it('has no copy of an environment file made, for a run that is killed or a tree that is kept to leave behind', async () => {
    const shop = withSecrets();
    const temporary = join(scratch, `${(made += 1)}`);
    const { child, ended } = cli(shop, temporary);
    const linked = (): string[] => (existsSync(temporary) ? filesBelow(temporary).filter(({ path }) => path.endsWith('.env')).map(({ path }) => path) : []);
    while (linked().length < 2 && child.exitCode === null) await new Promise((done) => setTimeout(done, 10));
    child.kill('SIGKILL');
    await ended;
    expect(linked()).toHaveLength(2);
    expect(holding(temporary, SECRET)).toEqual([]);

    const kept = join(scratch, `${(made += 1)}`);
    mkdirSync(kept);
    expect((await cli(shop, kept, {}, '--keep-worktrees').ended).code).toBe(0);
    expect(readdirSync(kept).some((name) => name.startsWith('flowatlas-wt-'))).toBe(true);
    expect(holding(kept, SECRET)).toEqual([]);
    expect(readFileSync(shop.at('.env'), 'utf8')).toContain(SECRET);
  });

  it('keeps what was stashed there', async () => {
    const shop = makeShop();
    shop.edit('apps/orders/src/items.controller.ts', "@Get('list')", "@Get('all')");
    git(shop.root, 'stash', 'push', '-q', '-m', 'later');
    const stashes = (): string => git(shop.root, 'stash', 'list', '--format=%H %gs');
    const before = [stashes(), state(shop.root)];
    expect(before[0]).toContain('later');
    expect((await cli(shop, join(scratch, `${(made += 1)}`)).ended).code).toBe(0);
    expect([stashes(), state(shop.root)]).toEqual(before);
  });

  it('may have two runs at once, each with its own', async () => {
    const shop = makeShop();
    shop.edit('apps/catalog/src/items.controller.ts', "@Post('items')", "@Post('things')");
    const before = state(shop.root);
    const runs = await Promise.all([1, 2].map(() => cli(shop, join(scratch, `${(made += 1)}`)).ended));
    for (const { code, text } of runs) {
      expect(code).toBe(0);
      expect((JSON.parse(text) as Ran['report']).warnings.filter(({ reason }) => !reason.startsWith('node-modules'))).toEqual([]);
      expect((JSON.parse(text) as Ran['report']).nodes.removed).toHaveLength(1);
    }
    expect(state(shop.root)).toEqual(before);
  });
});
