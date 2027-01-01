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

  it('with --base says which source files git ignores, and is not safe of one that changed since the build', async () => {
    const { root, config } = await projectOf();
    const file = join(root, 'storefront/src/take.client.ts');
    fileAdded(root);
    writeFileSync(join(root, 'storefront/.git/info/exclude'), 'take.client.ts\n');
    const [before, moved] = ['as the last build read it', 'since the last build'];
    const saidIn = (answer: Record<string, any>): string[] => (answer.left ?? []).filter((each: string) => each.includes('git ignores'));

    // Added since: no commit has it, and the build did not read it.
    const added = await answerOf(config, { base: 'HEAD' });
    expect(added.verdict).toBe('unknown');
    expect(saidIn(added)).toEqual([expect.stringMatching(/^unchecked: storefront: git ignores src\/take\.client\.ts, /)]);
    expect(added.because.join(' ')).toContain(moved);

    await buildProject({ config });
    const same = await answerOf(config, { base: 'HEAD' });
    expect([same.verdict, same.complete]).toEqual(['safe', false]);
    expect(saidIn(same)).toEqual([expect.stringContaining(before)]);
    // Against the built graph it is compared as any other.
    expect(saidIn(await answerOf(config, {}))).toEqual([]);

    // The call goes to a route there is none of. Asked about another service, it is said as well.
    swap(file, '/take`', '/grab`');
    expect((await answerOf(config, {})).verdict).toBe('unsafe');
    for (const services of [undefined, ['alerts-bot']]) {
      const answer = await answerOf(config, { base: 'HEAD', ...(services === undefined ? {} : { services }) });
      expect(answer.verdict).toBe('unknown');
      expect(answer.because.join(' ')).toMatch(/storefront: git ignores src\/take\.client\.ts, .*since the last build/);
    }
    rmSync(file);
    expect((await answerOf(config, { base: 'HEAD' })).verdict).toBe('unknown');
  }, 240_000);

  it('holds a service the configuration gained since on both sides', async () => {
    const { root, config } = await projectOf(['catalog-api', 'alerts-bot']);
    swap(join(root, 'catalog-api/src/items/items.controller.ts'), "':id/archive'", "':id/retire'");
    // The built graph is of the configuration without it, so what is lost against that is named and decides nothing (R261).
    for (const [input, verdict] of [[{}, 'unknown'], [{ base: 'HEAD' }, 'unsafe']] as const) {
      const answer = await answerOf(config, input);
      expect(lostIn(answer)).toEqual([ROUTE]);
      expect(answer.verdict).toBe(verdict);
    }
    // Asked about that service alone, every other one is read as it is now on both sides, and the graph is still another's.
    const alone = await answerOf(config, { services: ['storefront'] });
    expect(alone.verdict).toBe('unknown');
    expect(alone.because.join(' ')).toContain('configuration');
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
    expect(answer.because.join(' ')).toMatch(/run flowatlas check-change --base <ref>, .*; or flowatlas build, then ask again\. A build takes in /);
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

  it('with --base says that a document git ignores was not compared, and where git does not say what it ignores', async () => {
    const root = copyOf('multi-repo-declared');
    const config = join(root, 'flowatlas.config.json');
    for (const dir of [join(root, 'api'), join(root, 'contracts')]) run(dir, 'init', '-q', '-b', 'main');
    writeFileSync(join(root, 'contracts/.git/info/exclude'), 'billing.json\n');
    commit(join(root, 'api'));
    run(join(root, 'contracts'), 'commit', '-q', '--allow-empty', '-m', 'nothing');
    await buildProject({ config });
    const leftOf = (answer: Record<string, any>): string => (answer.left ?? []).join('\n');
    expect(leftOf(await answerOf(config, { base: 'HEAD' }))).toMatch(/git ignores billing\.json, which HEAD does not have, .*It is as the last build read it, but a build made after a change took it in/);
    swap(join(root, 'contracts/billing.json'), '"/invoices', '"/bills');
    const moved = await answerOf(config, { base: 'HEAD' });
    expect(moved.verdict).not.toBe('safe');
    expect(leftOf(moved)).toMatch(/git ignores billing\.json, .*since the last build/);
    // A repository git cannot open.
    rmSync(join(root, 'api/.git'), { recursive: true });
    writeFileSync(join(root, 'api/.git'), 'gitdir: nowhere\n');
    const lost = await answerOf(config, { base: 'HEAD' });
    expect(lost.verdict).not.toBe('safe');
    expect(leftOf(lost)).toMatch(/git did not say whether it ignores src\/.*, which HEAD may not have/);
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
      // Nothing changed in the storefront, and what it calls did.
      const answer = await answerOf(config, { ...base, services: ['storefront'] });
      expect(answer.because).toEqual([expect.stringMatching(/^catalog-api changed, is joined to storefront by a call, a channel, an API or an import, and was not judged: to judge them together, run flowatlas check-change (?:--base HEAD )?--service storefront --service catalog-api$/)]);
      expect([answer.verdict, answer.complete]).toEqual(['unknown', false]);
      const all = await answerOf(config, { ...base, services: ['catalog-api'] });
      expect((all.left ?? []).join(' ')).not.toContain('was not judged');
    }
  }, 240_000);

  /** What an answer about some services says of the others: the verdict, the services a command to judge them all names, and those only said. */
  const besideIn = async (config: string, input: { base?: string; services: string[] }): Promise<{ verdict: string; together: string[]; apart: string[] }> => {
    const { verdict, because, left = [] } = await answerOf(config, input);
    const said = (because as string[]).filter((line) => line.includes(': to judge them together'));
    const command = /run (flowatlas check-change .*)$/.exec(said[0] ?? '')?.[1];
    if (command !== undefined) expect(command.startsWith(`flowatlas check-change ${input.base === undefined ? '' : `--base ${input.base} `}--service ${input.services[0]}`)).toBe(true);
    return {
      verdict,
      together: [...(command ?? '').matchAll(/--service (\S+)/g)].map(([, name]) => name as string),
      apart: (left as string[]).flatMap((line) => /^unchecked: (\S+) changed too and was not judged/.exec(line)?.[1] ?? []),
    };
  };
  const touched = (root: string, file: string): void => writeFileSync(join(root, file), `${readFileSync(join(root, file), 'utf8')}\n// touched\n`);
  const [CLIENT, ITEMS, ALERTS, NOTE] = ['storefront/src/catalog.client.ts', 'catalog-api/src/items/items.service.ts', 'alerts-bot/src/stock.alerts.ts', 'alerts-bot/src/note.dto.ts'];

  it.each([
    ['a call into it', CLIENT, ITEMS, 'storefront', 'catalog-api'],
    ['a call from it', ITEMS, CLIENT, 'catalog-api', 'storefront'],
    ['a channel it listens to', ITEMS, ALERTS, 'catalog-api', 'alerts-bot'],
    ['a channel it publishes to', ALERTS, ITEMS, 'alerts-bot', 'catalog-api'],
  ])('is not safe about some services where another one changed and is reached by %s', async (_how, own, other, asked, reached) => {
    const { root, config } = await projectOf();
    touched(root, own);
    touched(root, other);
    for (const base of [{}, { base: 'HEAD' }]) {
      expect(await besideIn(config, { ...base, services: [asked] })).toEqual({ verdict: 'unknown', together: [asked, reached], apart: [] });
      expect(await besideIn(config, { ...base, services: [asked, reached] })).toEqual({ verdict: 'safe', together: [], apart: [] });
    }
  }, 240_000);

  it('only says so of a changed service that nothing joins to the one asked about, and names those that count alone', async () => {
    const { root, config } = await projectOf();
    touched(root, ALERTS);
    // Nothing changed in the storefront, and nothing joins it to what did.
    expect(await besideIn(config, { services: ['storefront'] })).toEqual({ verdict: 'safe', together: [], apart: ['alerts-bot'] });
    touched(root, CLIENT);
    for (const base of [{}, { base: 'HEAD' }]) {
      expect(await besideIn(config, { ...base, services: ['storefront'] })).toEqual({ verdict: 'safe', together: [], apart: ['alerts-bot'] });
      expect(await besideIn(config, { ...base, services: ['alerts-bot'] })).toEqual({ verdict: 'safe', together: [], apart: ['storefront'] });
    }
    touched(root, ITEMS);
    expect(await besideIn(config, { services: ['storefront'] })).toEqual({ verdict: 'unknown', together: ['storefront', 'catalog-api'], apart: ['alerts-bot'] });
  }, 240_000);

  it('stays unknown where something the other one is not joined to changes in the one asked about', async () => {
    const { root, config } = await projectOf();
    swap(join(root, 'catalog-api/src/items/items.controller.ts'), "':id/archive'", "':id/retire'");
    const asked = { verdict: 'unknown', together: ['storefront', 'catalog-api'], apart: [] };
    for (const file of [undefined, 'storefront/src/main.ts', 'storefront/src/unused.ts']) {
      if (file?.endsWith('unused.ts') === true) writeFileSync(join(root, file), 'export const unused = (): number => 1;\n');
      else if (file !== undefined) touched(root, file);
      for (const base of [{}, { base: 'HEAD' }]) expect(await besideIn(config, { ...base, services: ['storefront'] }), file).toEqual(asked);
    }
  }, 240_000);

  it('stays unsafe where another service is reached too', async () => {
    const { root, config } = await projectOf();
    callAdded(root);
    routeGone(root);
    expect(await besideIn(config, { services: ['catalog-api'] })).toEqual({ verdict: 'unsafe', together: ['catalog-api', 'storefront'], apart: [] });
  }, 240_000);

  it('knows a channel the other service was on when it was built, and with --base that it cannot know', async () => {
    const { root, config } = await projectOf();
    touched(root, ITEMS);
    swap(join(root, ALERTS), "@Consumes('stock_events')", "@Consumes('stock_news')");
    expect(await besideIn(config, { services: ['catalog-api'] })).toEqual({ verdict: 'unknown', together: ['catalog-api', 'alerts-bot'], apart: [] });
    await buildProject({ config });
    expect(await besideIn(config, { base: 'HEAD', services: ['catalog-api'] })).toEqual({ verdict: 'unknown', together: ['catalog-api', 'alerts-bot'], apart: [] });
  }, 240_000);

  const requested = (body: string) => (root: string): void => swap(join(root, CLIENT), '  async item(', `  async extra(id: string): Promise<void> {\n    ${body}\n  }\n\n  async item(`);
  const publishing = (channel: string): string =>
    `import { Injectable } from '@nestjs/common';\n\n@Injectable()\nexport class EventBus {\n  async publish(channel: string, body: unknown): Promise<void> {\n    console.log(channel, body);\n  }\n}\n\n@Injectable()\nexport class Told {\n  constructor(private readonly bus: EventBus) {}\n\n  async tell(id: string): Promise<void> {\n    await this.bus.publish('${channel}', { id });\n  }\n}\n`;
  const consuming = (channel: string): string =>
    `import { Injectable } from '@nestjs/common';\nimport { Consumes } from '@flowatlas/markers';\n\n@Injectable()\nexport class Heard {\n  @Consumes('${channel}')\n  heard(evt: { id: string }): void {\n    console.log(evt.id);\n  }\n}\n`;
  /** The requests of the storefront and the channels that are joined to nothing in the graph just built. */
  const openIn = (root: string): string[] => {
    const { nodes, edges } = JSON.parse(readFileSync(join(root, '.flowatlas/project-graph.json'), 'utf8')) as { nodes: Array<{ id: string; type: string; repo: string }>; edges: Array<{ from: string; to: string }> };
    const [from, to] = [new Set(edges.map((edge) => edge.from)), new Set(edges.map((edge) => edge.to))];
    return nodes.filter(({ id, type, repo }) => (type === 'http_out' && repo === 'storefront' && !from.has(id)) || (type === 'channel' && !(from.has(id) && to.has(id)))).map(({ id }) => id);
  };
  const EXTRA = 'src/extra.ts';

  it.each([
    ['an address from an environment name nobody configured', requested("await firstValueFrom(this.http.get(`${this.config.get('RATES_API_URL')}/v1/rates`));")],
    ['the same by fetch', requested('await fetch(`${process.env.RATES_URL}/v1/rates/${id}`);')],
    ['a whole address from a setting', requested("await firstValueFrom(this.http.get(this.config.get('WEBHOOK_URL') as string));")],
    ['an address that is a parameter', requested('await firstValueFrom(this.http.get(id));')],
    ['a health check on localhost', requested("await fetch('http://localhost:3000/health');")],
    ['a route a known service does not have', requested("await firstValueFrom(this.http.get(`${this.config.get('CATALOG_API_URL')}/health`));")],
    ['a message nobody consumes', (root: string) => writeFileSync(join(root, 'storefront', EXTRA), publishing('order.audited'))],
    ['a consumer nobody publishes to', (root: string) => writeFileSync(join(root, 'storefront', EXTRA), consuming('billing.closed'))],
  ])('with --base is safe where the service has %s, and one it has nothing to do with changed', async (_what, add) => {
    const { root, config } = await projectOf();
    add(root);
    commit(join(root, 'storefront'));
    await buildProject({ config });
    expect(openIn(root)).not.toEqual([]);
    touched(root, CLIENT);
    touched(root, 'alerts-bot/src/main.ts');
    expect(await besideIn(config, { base: 'HEAD', services: ['storefront'] })).toEqual({ verdict: 'safe', together: [], apart: ['alerts-bot'] });
  }, 240_000);

  const ROUTE_OF_NOTES = "import { Controller, Get } from '@nestjs/common';\n\n@Controller('notes')\nexport class Notes {\n  @Get()\n  all(): string[] {\n    return [];\n  }\n}\n";
  const CALL_OF_NOTES = "import { Injectable } from '@nestjs/common';\n\n@Injectable()\nexport class NotesClient {\n  async all(): Promise<void> {\n    await fetch(`${process.env.ALERTS_BOT_URL}/notes`);\n  }\n}\n";
  it.each([
    ['a call', CALL_OF_NOTES, ROUTE_OF_NOTES],
    ['a channel it publishes to', publishing('notes.told'), consuming('notes.told')],
    ['a channel it listens to', consuming('notes.told'), publishing('notes.told')],
  ])('with --base knows %s that joined the two at the ref, whichever of them lost its end before the build', async (_what, ofStorefront, ofAlerts) => {
    const { root, config } = await projectOf();
    swap(config, '"repo": "./alerts-bot",', '"repo": "./alerts-bot", "baseUrlEnv": ["ALERTS_BOT_URL"],');
    const ends = { storefront: ofStorefront, 'alerts-bot': ofAlerts };
    for (const [repo, text] of Object.entries(ends)) {
      writeFileSync(join(root, repo, EXTRA), text);
      commit(join(root, repo));
    }
    for (const [loser, named] of [['alerts-bot', 'storefront'], ['storefront', 'alerts-bot']] as const) {
      rmSync(join(root, loser, EXTRA));
      await buildProject({ config });
      // Nothing changed in the named one, and then something did.
      for (const file of [undefined, 'src/main.ts']) {
        if (file !== undefined) touched(root, `${named}/${file}`);
        expect(await besideIn(config, { base: 'HEAD', services: [named] }), named).toEqual({ verdict: 'unknown', together: [named, loser], apart: [] });
      }
      // In the built graph they are not joined any more.
      expect(await besideIn(config, { services: [named] }), named).toEqual({ verdict: 'safe', together: [], apart: [] });
      for (const repo of [loser, named]) run(join(root, repo), 'checkout', '-q', '--', '.');
    }
  }, 480_000);

  it('with --base says that a service with no commit to read there may be joined', async () => {
    const { root, config } = await projectOf();
    for (const repo of ['storefront', 'catalog-api']) run(join(root, repo), 'tag', 'v1');
    touched(root, CLIENT);
    touched(root, ALERTS);
    const { because } = await answerOf(config, { base: 'v1', services: ['storefront'] });
    expect((because as string[]).filter((line) => line.includes('alerts-bot changed'))).toEqual([expect.stringContaining('alerts-bot changed, may be joined to storefront by ')]);
  }, 240_000);

  /** The services as folders of one repository, the storefront taking a class of the bot's once `imports` is called. */
  const inOneRepository = (): { root: string; config: string; imports: () => void } => {
    const root = copyOf('edit-breaks-other-repos');
    const config = join(root, 'flowatlas.config.json');
    writeFileSync(config, JSON.stringify({ ...(JSON.parse(readFileSync(config, 'utf8')) as object), sharedPackages: ['alerts-bot', '@shop/notes'] }));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', private: true, workspaces: ['catalog-api', 'storefront', 'alerts-bot', 'libs/notes'] }));
    mkdirSync(join(root, 'libs/notes/src'), { recursive: true });
    writeFileSync(join(root, 'libs/notes/package.json'), JSON.stringify({ name: '@shop/notes', version: '1.0.0', main: 'src/index.ts' }));
    writeFileSync(join(root, 'libs/notes/src/index.ts'), 'export class NoteDto {\n  text!: string;\n}\n');
    writeFileSync(join(root, NOTE), 'export class ItemNoteDto {\n  text!: string;\n}\n');
    // No call or channel leads from the one to the other and nobody calls the route, so only an import can join them.
    const alerts = join(root, ALERTS);
    writeFileSync(alerts, `import { Body, Controller, Post } from '@nestjs/common';\nimport { ItemNoteDto } from './note.dto';\n${readFileSync(alerts, 'utf8')}\n@Controller('notes')\nexport class NotesController {\n  @Post()\n  add(@Body() note: ItemNoteDto): string {\n    return note.text;\n  }\n}\n`);
    run(root, 'init', '-q', '-b', 'main');
    const imports = (): void => {
      swap(join(root, CLIENT), 'import { Injectable }', "import { ItemNoteDto } from '../../alerts-bot/src/note.dto';\nimport { Injectable }");
      swap(join(root, CLIENT), '  async item(', '  note(): ItemNoteDto {\n    return new ItemNoteDto();\n  }\n\n  async item(');
    };
    return { root, config, imports };
  };
  const fieldAdded = (root: string, file: string): void => swap(join(root, file), 'text!: string;', 'text!: string;\n  by!: string;');

  it.each([
    ['at the build', true],
    ['since it', false],
  ])('is not safe about a service whose class another one imports %s', async (_when, isBuilt) => {
    const { root, config, imports } = inOneRepository();
    if (isBuilt) imports();
    commit(root);
    await buildProject({ config });
    fieldAdded(root, NOTE);
    if (isBuilt) touched(root, CLIENT);
    else imports();
    const together = { verdict: 'unknown', together: ['alerts-bot', 'storefront'], apart: [] };
    for (const base of [{}, { base: 'HEAD' }]) expect(await besideIn(config, { ...base, services: ['alerts-bot'] })).toEqual(together);
    // Built since, so that the import is in the record of the reading and nothing moved after it.
    await buildProject({ config });
    expect(await besideIn(config, { base: 'HEAD', services: ['alerts-bot'] })).toEqual(together);
  }, 240_000);

  it.each([
    ['by its path', undefined],
    ['by the name its package had there', '@shop/old-bot'],
  ])('with --base knows an import that joined the two at the ref and is gone, %s', async (_how, was) => {
    const { root, config, imports } = inOneRepository();
    const without = readFileSync(join(root, CLIENT), 'utf8');
    imports();
    if (was !== undefined) {
      swap(join(root, CLIENT), '../../alerts-bot/src/note.dto', `${was}/src/note.dto`);
      swap(join(root, 'alerts-bot/package.json'), '"name": "alerts-bot"', `"name": "${was}"`);
      swap(join(root, 'storefront/package.json'), '"dependencies": {', `"dependencies": {\n    "${was}": "0.0.0",`);
    }
    commit(root);
    writeFileSync(join(root, CLIENT), without);
    if (was !== undefined) swap(join(root, 'alerts-bot/package.json'), `"name": "${was}"`, '"name": "alerts-bot"');
    await buildProject({ config });
    fieldAdded(root, NOTE);
    for (const [named, other] of [['alerts-bot', 'storefront'], ['storefront', 'alerts-bot']] as const) {
      expect(await besideIn(config, { base: 'HEAD', services: [named] })).toEqual({ verdict: 'unknown', together: [named, other], apart: [] });
    }
  }, 240_000);

  it('with --base takes a service that is new since the ref by what joins it now', async () => {
    const { root, config, imports } = inOneRepository();
    run(root, 'add', '-A');
    run(root, 'rm', '-rq', '--cached', 'alerts-bot');
    run(root, 'commit', '-qm', 'without the bot');
    run(root, 'tag', 'start');
    commit(root);
    await buildProject({ config });
    touched(root, CLIENT);
    const asked = { base: 'start', services: ['storefront'] };
    expect(await besideIn(config, asked)).toEqual({ verdict: 'safe', together: [], apart: ['alerts-bot'] });
    imports();
    expect(await besideIn(config, asked)).toMatchObject({ together: ['storefront', 'alerts-bot'], apart: [] });
  }, 240_000);

  it('is not safe about a service that takes what changed from a package another one takes it from', async () => {
    const { root, config } = inOneRepository();
    for (const [file, name] of [[ALERTS, 'alerts-bot'], [CLIENT, 'storefront']] as const) {
      swap(join(root, name, 'package.json'), '"dependencies": {', '"dependencies": {\n    "@shop/notes": "1.0.0",');
      writeFileSync(join(root, file), `import { NoteDto } from '@shop/notes';\n${readFileSync(join(root, file), 'utf8')}\nexport const noteOf = (note: NoteDto): string => note.text;\n`);
    }
    commit(root);
    await buildProject({ config });
    fieldAdded(root, 'libs/notes/src/index.ts');
    // With a ref the catalog is read again too, and nothing it takes from changed.
    for (const base of [{}, { base: 'HEAD' }]) {
      const answer = await besideIn(config, { ...base, services: ['storefront'] });
      expect([answer.verdict, answer.together]).toEqual(['unknown', ['storefront', 'alerts-bot']]);
    }
  }, 240_000);

  it('with --base does not take a file of the repository that no service has to do with for a change of them', async () => {
    const { root, config } = inOneRepository();
    const files = { '.github/workflows/ci.yml': 'name: ci\n', 'scripts/release.sh': 'echo one\n', '.prettierrc.json': '{}\n', 'docs/logo.svg': '<svg></svg>\n', 'package-lock.json': '{}\n', 'tsconfig.base.json': '{ "compilerOptions": { "target": "es2022" } }\n' };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    swap(join(root, 'catalog-api/tsconfig.json'), '{', '{\n  "extends": "../tsconfig.base.json",');
    commit(root);
    await buildProject({ config });
    const base = 'HEAD';
    const asked = async (file: string, change: (text: string) => string): Promise<unknown[]> => {
      const was = readFileSync(join(root, file), 'utf8');
      writeFileSync(join(root, file), change(was));
      const [some, all] = [await besideIn(config, { base, services: ['storefront'] }), await answerOf(config, { base })];
      writeFileSync(join(root, file), was);
      return [some.verdict, some.together, some.apart, all.verdict];
    };
    touched(root, CLIENT);
    const line = (text: string): string => `${text}\n`;
    for (const file of ['.github/workflows/ci.yml', 'scripts/release.sh', '.prettierrc.json', 'docs/logo.svg', 'package.json', 'package-lock.json', 'libs/notes/src/index.ts']) {
      expect(await asked(file, line), file).toEqual(['safe', [], [], 'safe']);
    }
    writeFileSync(join(root, 'package-lock.json'), '\n{}\n\n');
    expect(await besideIn(config, { services: ['storefront'] })).toEqual({ verdict: 'safe', together: [], apart: [] });
    writeFileSync(join(root, 'package-lock.json'), files['package-lock.json']);
    // These may change how a service is read: the manifest and the lockfile above it, and what its tsconfig extends.
    const catalog = ['storefront', 'catalog-api'];
    expect(await asked('package.json', (text) => text.replace('{', '{"devDependencies":{"typescript":"5.0.0"},'))).toEqual(['unknown', catalog, ['alerts-bot'], 'safe']);
    expect(await asked('package-lock.json', () => '{ "lockfileVersion": 3 }\n')).toEqual(['unknown', catalog, ['alerts-bot'], 'safe']);
    expect(await asked('tsconfig.base.json', line)).toEqual(['unknown', catalog, [], 'safe']);
    expect(await asked('flowatlas.config.json', line)).toEqual(['unknown', catalog, ['alerts-bot'], 'safe']);
  }, 240_000);

  it('follows an import by an alias that is new since the build, and takes one nothing resolves for one of the repository', async () => {
    const { root, config } = inOneRepository();
    swap(join(root, 'storefront/tsconfig.json'), '"compilerOptions": {', '"compilerOptions": {\n    "paths": { "@alerts/*": ["../alerts-bot/src/*"] },');
    commit(root);
    await buildProject({ config });
    fieldAdded(root, NOTE);
    const before = readFileSync(join(root, CLIENT), 'utf8');
    for (const [specifier, how] of [['@alerts/note.dto', 'is'], ['@nowhere/note.dto', 'may be'], ['@nestjs/common', undefined]] as const) {
      writeFileSync(join(root, CLIENT), `import type { ItemNoteDto } from '${specifier}';\n${before}\nexport type Note = ItemNoteDto;\n`);
      const { because } = await answerOf(config, { services: ['alerts-bot'] });
      expect((because as string[]).flatMap((line) => /^storefront changed, (.+) joined to alerts-bot by /.exec(line)?.[1] ?? []), specifier).toEqual(how === undefined ? [] : [how]);
    }
  }, 240_000);

  it('reads a class whose import is newer than the build in full at both ends, where its package is not listed (R256)', async () => {
    const { root, config, imports } = inOneRepository();
    writeFileSync(config, JSON.stringify({ ...(JSON.parse(readFileSync(config, 'utf8')) as object), sharedPackages: [] }));
    swap(config, '"repo":"./alerts-bot",', '"repo":"./alerts-bot","baseUrlEnv":["ALERTS_BOT_URL"],');
    swap(join(root, ALERTS), '@Body() note: ItemNoteDto', '@Body() note: ItemNoteDto & { text: string }');
    commit(root);
    await buildProject({ config });
    fieldAdded(root, NOTE);
    imports();
    const verdicts = async (): Promise<unknown[]> => [(await answerOf(config, {})).verdict, (await answerOf(config, { base: 'HEAD' })).verdict];
    // Nothing sends it, so one field more breaks nobody.
    expect(await verdicts()).toEqual(['safe', 'safe']);
    swap(join(root, CLIENT), '  async item(', "  async send(note: ItemNoteDto): Promise<void> {\n    await firstValueFrom(this.http.post(`${this.config.get('ALERTS_BOT_URL')}/notes`, note));\n  }\n\n  async item(");
    expect(await verdicts()).toEqual(['safe', 'safe']);
    // What is sent has no such field now, which only the class itself says.
    swap(join(root, NOTE), 'text!: string;', '');
    expect(await verdicts()).toEqual(['unsafe', 'unsafe']);
  }, 240_000);

  /**
   * What is said today, and is not right: without --base, asked about all, a class of another service whose import is
   * newer than the build is known by name alone where local packages are not read, and nothing says so. With --base the
   * answer is `unknown` (package-not-read).
   */
  it('TODAY: is safe without --base about a class whose import is newer than the build, where local packages are not read', async () => {
    const { root, config, imports } = inOneRepository();
    writeFileSync(config, JSON.stringify({ ...(JSON.parse(readFileSync(config, 'utf8')) as object), sharedPackages: [], types: { localPackages: false } }));
    commit(root);
    await buildProject({ config });
    fieldAdded(root, NOTE);
    imports();
    const { report } = await checkWorkingTree(loadConfig(config), {});
    expect(report.warnings.map(({ reason }) => reason)).not.toContain('package-not-read');
    expect((await answerOf(config, {})).verdict).toBe('safe');
    expect((await answerOf(config, { base: 'HEAD' })).verdict).toBe('unknown');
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
