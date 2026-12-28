import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkChangeAnswer, movedSinceCompared, readDiff, verdictOf } from '@flowatlas/mcp';
import { loadConfig, parseRepoGraph } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject, sinceBuild } from './build.js';
import { changedSinceBuild, checkWorkingTree, runCheckChange } from './check-change.js';
import { GraphCache } from '../git/graph-cache.js';
import { runDiff } from './diff.js';

/**
 * `flowatlas check-change` (P387): the working tree against the graph already
 * built, reading only the services whose files changed since, or against a
 * base ref for the same services.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const FIXTURES = join(ROOT, 'fixtures');
const FIXTURE = join(FIXTURES, 'edit-breaks-other-repos');

// Beside the fixtures, so the copy still resolves the type stubs hoisted there.
const scratch = mkdtempSync(join(FIXTURES, '.scratch-check-change-'));
const project = join(scratch, 'project');
const config = join(project, 'flowatlas.config.json');
const ROUTE = 'entry:catalog-api:http:PATCH:/items/:param/archive';

const git = (repo: string, ...args: string[]): void => {
  execFileSync('git', ['-C', join(project, repo), '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
};

let unchanged: string[];

beforeAll(async () => {
  cpSync(FIXTURE, project, { recursive: true, filter: (source) => !/[\\/](?:\.flowatlas|edits|expected\.[^\\/]+)$/.test(source) });
  // Each a repository of its own: a folder of this checkout would be compared with what this checkout has at the ref (R235).
  for (const repo of ['catalog-api', 'storefront', 'alerts-bot']) {
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'base');
  }
  await buildProject({ config });
  unchanged = changedSinceBuild(loadConfig(config)).changed;
  // The archive route renamed and `sku` sent under another key, not committed and not built.
  cpSync(join(FIXTURE, 'edits'), project, { recursive: true });
}, 120_000);

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('check-change', () => {
  it('reads nothing again when nothing changed since the build', () => {
    expect(unchanged).toEqual([]);
  });

  it('reads only the service whose files changed, and finds the call that lost its route', async () => {
    const check = await checkWorkingTree(loadConfig(config), {});
    expect(check.read).toEqual(['catalog-api']);
    expect(check.report.joins.lost.map((join) => [join.caller, join.target, join.now])).toEqual([
      ['http_out:storefront#src/catalog.client.ts:25:26', ROUTE, 'target-route-not-found'],
    ]);
    const answer = checkChangeAnswer(check, { maxNodes: 10 }) as Record<string, any>;
    expect(answer.verdict).toBe('unsafe');
    expect(answer.compared).toMatch(/^working tree against built graph/);
    expect(answer.retest.map((row: { id: string }) => row.id)).toEqual(['entry:storefront:http:DELETE:/shop/items/:param']);
  }, 120_000);

  it('compares with a base ref for the services that differ from it', async () => {
    const check = await checkWorkingTree(loadConfig(config), { base: 'HEAD' });
    expect(check.read).toEqual(['catalog-api']);
    expect(check.report.base.ref).toBe('HEAD');
    expect(check.report.joins.lost.map((join) => join.target)).toEqual([ROUTE]);
  }, 120_000);

  it('reads only the services named, which here changed nothing, and refuses one there is none of', async () => {
    const check = await checkWorkingTree(loadConfig(config), { services: ['alerts-bot'] });
    expect(check.read).toEqual(['alerts-bot']);
    expect(check.report.joins.lost).toEqual([]);
    await expect(checkWorkingTree(loadConfig(config), { services: ['payments'] })).rejects.toThrow(/no service named "payments"; the services are catalog-api, storefront, alerts-bot/);
  }, 120_000);

  it('prints the verdict and what it rests on as text', async () => {
    const out: string[] = [];
    await runCheckChange({ config }, { out: (text) => void out.push(text), err: () => {} });
    const text = out.join('');
    expect(text).toMatch(/^unsafe: working tree against built graph/);
    expect(text).toContain('lost what they joined (1):');
    expect(text).toContain('ways in the change reaches (1):');
  }, 120_000);
});

/**
 * `safe` rests on every service as it is now (R236): a graph the build read
 * before a service changed knows nothing of a call added since, and a route
 * taken away under that call read as safe. Each case leaves the storefront
 * calling a route the build never saw it call, then takes the route away.
 */
describe('a build older than the working tree', () => {
  const SERVICES = ['catalog-api', 'storefront', 'alerts-bot'];
  const TAKE = 'entry:catalog-api:http:POST:/items/:param/take';
  const CALL = "  async take(id: string, count: number): Promise<void> {\n    await firstValueFrom(this.http.post(`${this.config.get('CATALOG_API_URL')}/items/${id}/take`, { count }));\n  }\n";
  const swap = (file: string, from: string, to: string): void => {
    const text = readFileSync(file, 'utf8');
    expect(text).toContain(from);
    writeFileSync(file, text.replace(from, to));
  };
  const run = (dir: string, ...args: string[]): void => {
    execFileSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
  };
  const commit = (dir: string): void => {
    run(dir, 'add', '-A');
    run(dir, 'commit', '-qm', 'more');
  };

  let made = 0;
  const copyOf = (fixture: string): string => {
    const root = join(scratch, `older${(made += 1)}`);
    cpSync(join(FIXTURES, fixture), root, { recursive: true, filter: (source) => !/[\\/](?:\.flowatlas|edits|expected\.[^\\/]+)$/.test(source) });
    return root;
  };
  /** The project built with `built` alone of its services, each a repository of its own. */
  const projectOf = async (built: readonly string[] = SERVICES): Promise<{ root: string; config: string }> => {
    const root = copyOf('edit-breaks-other-repos');
    const config = join(root, 'flowatlas.config.json');
    for (const repo of SERVICES) {
      run(join(root, repo), 'init', '-q', '-b', 'main');
      commit(join(root, repo));
    }
    const whole = readFileSync(config, 'utf8');
    const { services, ...rest } = JSON.parse(whole) as { services: Array<{ name: string }> };
    if (built.length < SERVICES.length) writeFileSync(config, JSON.stringify({ ...rest, services: services.filter(({ name }) => built.includes(name)) }));
    await buildProject({ config });
    if (built.length < SERVICES.length) writeFileSync(config, whole);
    return { root, config };
  };

  const callAdded = (root: string): void => swap(join(root, 'storefront/src/catalog.client.ts'), '  async item(', `${CALL}\n  async item(`);
  const fileAdded = (root: string): void => {
    const text = readFileSync(join(root, 'storefront/src/catalog.client.ts'), 'utf8');
    writeFileSync(join(root, 'storefront/src/take.client.ts'), `${text.slice(0, text.indexOf('  async items')).replace('CatalogClient', 'TakeClient')}${CALL}}\n`);
  };
  const routeGone = (root: string): void => swap(join(root, 'catalog-api/src/items/items.controller.ts'), "':id/take'", "':id/grab'");

  const answerOf = async (config: string, input: { base?: string; services?: string[] }): Promise<Record<string, any>> =>
    checkChangeAnswer(await checkWorkingTree(loadConfig(config), input), { maxNodes: 10 }) as Record<string, any>;
  const lostIn = (answer: Record<string, any>): string[] => answer.vanishedTargets.map((row: { target: string }) => row.target);

  it.each([
    ['in a file it had', callAdded],
    ['in a new file', fileAdded],
  ])('with --base reads again a service that was committed since, the call %s', async (_where, add) => {
    const { root, config } = await projectOf();
    add(root);
    commit(join(root, 'storefront'));
    const still = await answerOf(config, { base: 'HEAD' });
    expect([still.verdict, still.counts.nodes.added]).toEqual(['safe', 0]);
    routeGone(root);
    const answer = await answerOf(config, { base: 'HEAD' });
    expect(answer.verdict).toBe('unsafe');
    expect(lostIn(answer)).toEqual([TAKE]);
    // The same as `diff`, which reads every service at the ref.
    const { report } = await runDiff('HEAD', undefined, { config, spec: true }, { out: () => {}, err: () => {} });
    expect(report.joins.lost.map(({ target }) => target)).toEqual([TAKE]);
    expect(answer.counts.nodes).toEqual({ added: report.nodes.added.length, removed: report.nodes.removed.length, changed: report.nodes.changed.length, moved: report.nodes.moved.length });
  }, 240_000);

  it.each([
    ['committed', (repo: string) => commit(repo)],
    ['staged', (repo: string) => run(repo, 'add', '-A')],
    ['untracked', () => undefined],
    ['ignored by git', (repo: string) => writeFileSync(join(repo, '.git/info/exclude'), 'take.client.ts\n')],
  ])('without a base never says safe of a file added since, %s', async (_how, then) => {
    const { root, config } = await projectOf();
    fileAdded(root);
    then(join(root, 'storefront'));
    routeGone(root);
    const answer = await answerOf(config, {});
    expect(answer.read).toEqual(['catalog-api', 'storefront']);
    expect(answer.verdict).not.toBe('safe');
  }, 240_000);

  it('holds a service the configuration gained since on both sides', async () => {
    const { root, config } = await projectOf(['catalog-api', 'alerts-bot']);
    swap(join(root, 'catalog-api/src/items/items.controller.ts'), "':id/archive'", "':id/retire'");
    for (const input of [{}, { base: 'HEAD' }]) {
      const answer = await answerOf(config, input);
      expect(lostIn(answer)).toEqual([ROUTE]);
      expect(answer.verdict).toBe('unsafe');
    }
  }, 240_000);

  it('takes a service that moved and was not named as it is now', async () => {
    const { root, config } = await projectOf();
    callAdded(root);
    routeGone(root);
    const answer = await answerOf(config, { services: ['catalog-api'] });
    expect([answer.verdict, answer.read, answer.readAsNow]).toEqual(['unsafe', ['catalog-api'], ['storefront']]);
    expect(lostIn(answer)).toEqual([TAKE]);
  }, 240_000);

  it('is never safe against a graph built under another configuration', async () => {
    const { root, config } = await projectOf();
    writeFileSync(config, JSON.stringify({ ...(JSON.parse(readFileSync(config, 'utf8')) as object), contracts: { depth: 2 } }));
    swap(join(root, 'catalog-api/src/items/items.service.ts'), 'return id;', "console.log('found');\n    return id;");
    const answer = await answerOf(config, {});
    expect(answer.verdict).toBe('unknown');
    expect(answer.because.join(' ')).toContain('run flowatlas build');
    expect((await answerOf(config, { base: 'HEAD' })).verdict).toBe('safe');
    // A graph of a commit kept from a comparison is one configuration's too: the other side is read with this one.
    const cache = new GraphCache(join(root, '.flowatlas'));
    const graph = parseRepoGraph(JSON.parse(readFileSync(join(root, '.flowatlas/services/catalog-api/graph.json'), 'utf8')));
    cache.put({ sha: 'a1', service: 'catalog-api', repo: './catalog-api', ref: null, graph, nodeModules: 'present', config: 'then' });
    const kept = (words: string): boolean => cache.get('a1', 'catalog-api', './catalog-api', { config: words }) !== null;
    expect([kept('then'), kept('now')]).toEqual([true, false]);
  }, 240_000);

  it('sees a change with --base in a package the service reads beside it', async () => {
    const root = copyOf('workspace-shared-library');
    const config = join(root, 'flowatlas.config.json');
    run(root, 'init', '-q', '-b', 'main');
    commit(root);
    await buildProject({ config });
    const file = join(root, 'libs/catalog/src/stock.controller.ts');
    swap(file, '@Get(', "@Get('moved') moved(): string {\n    return 'moved';\n  }\n\n  @Get(");
    // Read as a build reads it, with the workspace's own configuration: the library's route in the services that serve it.
    const { report } = await checkWorkingTree(loadConfig(config), {});
    expect(report.nodes.removed).toEqual([]);
    expect(report.nodes.added.filter((id) => id.startsWith('entry:'))).toEqual(['entry:reports:http:GET:/stock/moved', 'entry:storefront:http:GET:/stock/moved']);
    // And at a ref of the repository the services are folders of (R235).
    const { report: since } = await checkWorkingTree(loadConfig(config), { base: 'HEAD' });
    expect([since.nodes.added, since.nodes.removed]).toEqual([report.nodes.added, []]);
    const answer = await answerOf(config, { base: 'HEAD' });
    expect([answer.verdict, answer.read]).toEqual(['safe', ['reports', 'storefront', 'warehouse']]);
  }, 240_000);

  it('keeps a service that is read from a document on both sides', async () => {
    const root = copyOf('multi-repo-declared');
    const config = join(root, 'flowatlas.config.json');
    for (const dir of [join(root, 'api'), join(root, 'contracts')]) {
      run(dir, 'init', '-q', '-b', 'main');
      commit(dir);
    }
    await buildProject({ config });
    writeFileSync(join(root, 'api/src/main.ts'), `${readFileSync(join(root, 'api/src/main.ts'), 'utf8')}\nconsole.log('up');\n`);
    for (const input of [{}, { base: 'HEAD' }]) {
      const answer = await answerOf(config, input);
      expect([answer.verdict, answer.counts.nodes.removed], answer.because.join('; ')).toEqual(['safe', 0]);
    }
    // The document drops a path this service calls: against the build, against a ref, and as `diff` reads it.
    swap(join(root, 'contracts/billing.json'), '"/invoices', '"/bills');
    for (const input of [{}, { base: 'HEAD' }]) {
      const answer = await answerOf(config, input);
      expect(answer.verdict).toBe('unsafe');
      expect(lostIn(answer).length).toBeGreaterThan(0);
    }
    const { report } = await runDiff('HEAD', undefined, { config, spec: true }, { out: () => {}, err: () => {} });
    expect(report.joins.lost.length).toBeGreaterThan(0);
  }, 240_000);

  it('says what a build would of a checkout nothing was written in, and of one where something was', async () => {
    const { root, config } = await projectOf();
    // The second build looks at a tree that is a while old, so the next look is the short one.
    await new Promise((done) => setTimeout(done, 1100));
    await buildProject({ config });
    const movedNow = (): string[] => [...sinceBuild(loadConfig(config)).moved.keys()];
    expect(movedNow()).toEqual([]);
    mkdirSync(join(root, 'storefront/src/late'));
    expect(movedNow()).toEqual([]);
    writeFileSync(join(root, 'storefront/src/late/late.service.ts'), 'export class LateService {}\n');
    expect(movedNow()).toEqual(['storefront']);
    rmSync(join(root, 'storefront/src/late'), { recursive: true });
    swap(join(root, 'alerts-bot/package.json'), '{', '{ "private": true,');
    expect(movedNow()).toEqual(['alerts-bot']);
    // A build of one service alone does not vouch for the others.
    writeFileSync(join(root, 'storefront/src/late.service.ts'), 'export class LateService {}\n');
    await new Promise((done) => setTimeout(done, 1100));
    await buildProject({ config, service: ['alerts-bot'] });
    expect(movedNow()).toEqual(['storefront']);
  }, 240_000);

  it('joins the services again when only a deployment file beside them changed', async () => {
    const root = copyOf('multi-repo-base-urls');
    const config = join(root, 'flowatlas.config.json');
    await buildProject({ config });
    expect((await answerOf(config, {})).counts.nodes.changed).toBe(0);
    swap(join(root, 'docker-compose.yml'), 'http://payments-api:4000', 'https://pay.example.com');
    const answer = await answerOf(config, {});
    expect(answer.read).toEqual([]);
    expect(answer.nodes.changed).toEqual([expect.objectContaining({ service: 'storefront', fields: ['meta.baseUrl'] })]);
  }, 240_000);

  it('is unknown to what_changed once the code moved on from the diff', async () => {
    const { root, config } = await projectOf();
    await runDiff('HEAD', undefined, { config, spec: true }, { out: () => {}, err: () => {} });
    const dbPath = join(root, '.flowatlas/graph.db');
    const verdict = (): string => {
      const read = readDiff(dbPath);
      if ('error' in read) throw new Error(read.error);
      return verdictOf(read.report, { notNow: movedSinceCompared(dbPath, read.report) }).verdict;
    };
    expect(verdict()).toBe('safe');
    fileAdded(root);
    expect(verdict()).toBe('unknown');
    rmSync(join(root, 'storefront/src/take.client.ts'));
    await runDiff('HEAD', undefined, { config, spec: true }, { out: () => {}, err: () => {} });
    expect(verdict()).toBe('safe');
    rmSync(join(root, 'alerts-bot/src/stock.alerts.ts'));
    expect(verdict()).toBe('unknown');
  }, 240_000);

  it('is unknown to what_changed once the configuration is another than the diff read with', async () => {
    const { root, config } = await projectOf(['catalog-api', 'storefront']);
    const whole = JSON.parse(readFileSync(config, 'utf8')) as { services: Array<{ name: string }>; adapters: object };
    const two = { ...whole, services: whole.services.filter(({ name }) => name !== 'alerts-bot') };
    writeFileSync(config, JSON.stringify(two));
    utimesSync(config, new Date(), new Date(Date.now() - 60_000));
    await runDiff('HEAD', undefined, { config, spec: true }, { out: () => {}, err: () => {} });
    const dbPath = join(root, '.flowatlas/graph.db');
    const said = (without: 'config' | '' = ''): string[] => {
      const read = readDiff(dbPath);
      if ('error' in read) throw new Error(read.error);
      const { config: _read, ...older } = read.report;
      return movedSinceCompared(dbPath, without === 'config' ? older : read.report, undefined, config);
    };
    expect(said()).toEqual([]);
    expect(said('config')).toEqual([]);
    // Written again with its keys in another order, it is the same configuration.
    writeFileSync(config, JSON.stringify(Object.fromEntries(Object.entries(two).reverse())));
    expect(said()).toEqual([]);
    const edits = [
      { ...two, adapters: {} },
      // A service it gained, which the diff did not read.
      whole,
    ];
    for (const edit of edits) {
      writeFileSync(config, JSON.stringify(edit));
      expect(said()).toEqual([expect.stringContaining('the configuration changed since this was compared')]);
      // A document of before R236 does not say which it was read with, so the file's date decides.
      expect(said('config')).toHaveLength(1);
      expect((await answerOf(config, {})).verdict).not.toBe('safe');
    }
    writeFileSync(config, '{');
    expect(said()).toHaveLength(1);
  }, 240_000);

  it('says that other services changed, when asked about some', async () => {
    const { root, config } = await projectOf();
    swap(join(root, 'catalog-api/src/items/items.controller.ts'), "':id/archive'", "':id/retire'");
    for (const base of [{}, { base: 'HEAD' }]) {
      const answer = await answerOf(config, { ...base, services: ['storefront'] });
      expect(answer.left).toEqual([expect.stringMatching(/^unchecked: catalog-api changed too and was not judged/)]);
      expect(answer.complete).toBe(false);
      const all = await answerOf(config, { ...base, services: ['catalog-api'] });
      expect((all.left ?? []).join(' ')).not.toContain('was not judged');
    }
  }, 240_000);

  it('reads both services of one repository, and a package both use', async () => {
    const root = copyOf('edit-breaks-other-repos');
    const config = join(root, 'flowatlas.config.json');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', private: true, workspaces: ['catalog-api', 'storefront', 'alerts-bot', 'libs/paths'] }));
    mkdirSync(join(root, 'libs/paths/src'), { recursive: true });
    const shared = join(root, 'libs/paths/src/index.ts');
    writeFileSync(join(root, 'libs/paths/package.json'), JSON.stringify({ name: '@shop/paths', version: '1.0.0', main: 'src/index.ts' }));
    writeFileSync(shared, "export const ITEMS = 'items';\nexport const TAKE = ':id/take';\n");
    const controller = join(root, 'catalog-api/src/items/items.controller.ts');
    const client = join(root, 'storefront/src/catalog.client.ts');
    const importing = (file: string, names: string): void => writeFileSync(file, `import { ${names} } from '@shop/paths';\n${readFileSync(file, 'utf8')}`);
    for (const service of ['catalog-api', 'storefront']) swap(join(root, service, 'package.json'), '"dependencies": {', '"dependencies": {\n    "@shop/paths": "1.0.0",');
    importing(controller, 'ITEMS, TAKE');
    swap(controller, "@Controller('items')", '@Controller(ITEMS)');
    swap(controller, "@Post(':id/take')", '@Post(TAKE)');
    importing(client, 'ITEMS');
    swap(client, '/items`', '/${ITEMS}`');
    callAdded(root);
    run(root, 'init', '-q', '-b', 'main');
    commit(root);
    await buildProject({ config });
    expect((await answerOf(config, {})).verdict).toBe('safe');

    // The package changes what one side alone takes from it: both are read, and the other's call is lost.
    swap(shared, ':id/take', ':id/grab');
    const broken = await answerOf(config, {});
    expect(broken.read).toEqual(['catalog-api', 'storefront']);
    expect([broken.verdict, lostIn(broken)]).toEqual(['unsafe', [TAKE]]);
    // A folder of a repository is not read at a ref, so with one the answer is never that all is well.
    expect((await answerOf(config, { base: 'HEAD' })).verdict).not.toBe('safe');
    swap(shared, ':id/grab', ':id/take');

    // An edit in one service of the repository, and the other is as it was.
    swap(controller, "':id/archive'", "':id/retire'");
    const one = await answerOf(config, {});
    expect([one.verdict, one.read, lostIn(one)]).toEqual(['unsafe', ['catalog-api'], [ROUTE]]);
    expect((await answerOf(config, { base: 'HEAD' })).verdict).not.toBe('safe');
  }, 240_000);
});
