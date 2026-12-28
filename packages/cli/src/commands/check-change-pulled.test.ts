import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { parseGraphDiff, type DiffReport } from '@flowatlas/linker';
import { checkChangeAnswer, verdictOf } from '@flowatlas/mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pulledWarning, wasTakenOut } from '../team/stand-in.js';
import { buildProject } from './build.js';
import { changeCheckerFor, checkWorkingTree, runCheckChange } from './check-change.js';
import { runDiff } from './diff.js';
import { runPublish, runPull } from './team.js';
import { changesAgainst } from './visualise.js';

/**
 * R236: a service that is not checked out here and comes from the team's
 * pulled graph is that graph on both sides of a comparison. Left out of one,
 * everything in it reads as removed; left out of both, a change that breaks it
 * reads as safe. So each edit is judged twice: with every service checked out,
 * and with one or two of them pulled, and the two have to say the same.
 */
const FIXTURES = resolve(import.meta.dirname, '../../../../fixtures');
const FIXTURE = join(FIXTURES, 'edit-breaks-other-repos');
const SERVICES = ['catalog-api', 'storefront', 'alerts-bot'];
// Beside the fixtures, so a copy still resolves the type stubs hoisted there.
const scratch = mkdtempSync(join(FIXTURES, '.scratch-check-pulled-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const quiet = { out(): void {}, err(): void {}, tty: false };
const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' });
};
const replace = (file: string, from: string, to: string): void => {
  const text = readFileSync(file, 'utf8');
  expect(text).toContain(from);
  writeFileSync(file, text.replace(from, to));
};

const EDITS: Readonly<Record<string, { in: string; safe: boolean; make: (root: string) => void }>> = {
  'no edit': { in: '', safe: true, make: () => undefined },
  'a note in the provider': { in: 'catalog-api', safe: true, make: (root) => replace(join(root, 'catalog-api/src/items/items.service.ts'), 'return id;', "console.log('found');\n    return id;") },
  'a route renamed and a message key with it': { in: 'catalog-api', safe: false, make: (root) => cpSync(join(FIXTURE, 'edits'), root, { recursive: true }) },
  'a route renamed': { in: 'catalog-api', safe: false, make: (root) => replace(join(root, 'catalog-api/src/items/items.controller.ts'), "':id/archive'", "':id/retire'") },
  'a message key renamed': { in: 'catalog-api', safe: false, make: (root) => replace(join(root, 'catalog-api/src/items/items.service.ts'), "'STOCK_LOW', sku,", "'STOCK_LOW', itemCode: sku,") },
  'a note in the consumer': { in: 'storefront', safe: true, make: (root) => replace(join(root, 'storefront/src/catalog.client.ts'), 'return response.data;', "console.log('got');\n    return response.data;") },
  'a note in the listener': { in: 'alerts-bot', safe: true, make: (root) => replace(join(root, 'alerts-bot/src/stock.alerts.ts'), 'this.page(evt.sku', "console.log('low'); this.page(evt.sku") },
  'a channel nobody writes to': { in: 'alerts-bot', safe: false, make: (root) => replace(join(root, 'alerts-bot/src/stock.alerts.ts'), "'stock_events'", "'stock_moves'") },
  'a call to a route there is none of': { in: 'storefront', safe: false, make: (root) => replace(join(root, 'storefront/src/catalog.client.ts'), '/archive`', '/retire`') },
};

interface Project {
  root: string;
  config: string;
  absent: readonly string[];
  edit: (name: string) => void;
}

let made = 0;
/** The project with `absent` taken from a pulled graph; every other service a repository of its own. */
const projectWithout = async (absent: readonly string[]): Promise<Project> => {
  const root = join(scratch, `p${(made += 1)}`);
  const config = join(root, 'flowatlas.config.json');
  cpSync(FIXTURE, root, { recursive: true, filter: (source) => !/[\\/](?:\.flowatlas|edits|expected\.[^\\/]+)$/.test(source) });
  for (const repo of SERVICES) {
    git(join(root, repo), 'init', '-q', '-b', 'main');
    git(join(root, repo), 'add', '-A');
    git(join(root, repo), 'commit', '-qm', 'base');
  }
  const team = join(root, 'team.tgz');
  writeFileSync(config, JSON.stringify({ ...(JSON.parse(readFileSync(config, 'utf8')) as object), remote: { url: team } }));
  await buildProject({ config });
  if (absent.length > 0) {
    runPublish({ config, output: team }, quiet);
    await runPull(undefined, { config }, quiet);
    // As on a machine that never had them.
    rmSync(join(root, '.flowatlas/services'), { recursive: true });
    rmSync(join(root, '.flowatlas/cache.json'));
    for (const name of absent) rmSync(join(root, name), { recursive: true });
    await buildProject({ config, onPulled: true });
  }
  return {
    root,
    config,
    absent,
    edit: (name) => {
      for (const repo of SERVICES) if (existsSync(join(root, repo, '.git'))) git(join(root, repo), 'checkout', '-q', '--', '.');
      EDITS[name]!.make(root);
    },
  };
};

/** What a comparison found, less what tells two runs apart: when, how long, and which commit. */
const foundIn = ({ nodes, edges, types, unresolved, joins, impact, contracts, spec }: DiffReport): object => ({ nodes, edges, types, unresolved, joins, impact, contracts, spec });

/** The nodes of one service that a comparison calls added or removed. */
const movedIn = (service: string, { nodes }: DiffReport): string[] => [...nodes.added, ...nodes.removed].filter((id) => id.includes(service));

const WAYS: ReadonlyArray<readonly [string, (config: string) => Promise<DiffReport>]> = [
  ['check-change', async (config) => (await checkWorkingTree(loadConfig(config), {})).report],
  ['check-change --base', async (config) => (await checkWorkingTree(loadConfig(config), { base: 'HEAD' })).report],
  ['diff', async (config) => (await runDiff('HEAD', undefined, { config, spec: true }, quiet)).report],
  ['diff --pulled', async (config) => (await runDiff(undefined, undefined, { config, pulled: true, spec: true }, quiet)).report],
];

const reports = new Map<string, DiffReport>();
let whole: Project;
beforeAll(async () => {
  whole = await projectWithout([]);
  for (const name of Object.keys(EDITS)) {
    whole.edit(name);
    reports.set(name, await WAYS[0]![1](whole.config));
  }
}, 300_000);

describe('a comparison with a service taken from the pulled graph', { timeout: 600_000 }, () => {
  it.each([
    [['catalog-api'], 'the provider'],
    [['storefront', 'alerts-bot'], 'the consumers'],
    [['catalog-api', 'storefront'], 'both ends'],
  ])('says what it says with everything checked out: %s (%s)', async (absent) => {
    const project = await projectWithout(absent);
    const seen: Record<string, string> = {};
    for (const [name, edit] of Object.entries(EDITS)) {
      if (absent.includes(edit.in)) continue;
      project.edit(name);
      for (const [way, run] of WAYS) {
        const report = await run(project.config);
        expect(foundIn(report), `${name}: ${way}`).toEqual(foundIn(reports.get(name)!));
        // `diff.json` as the graph server reads it back for `what_changed`.
        const { verdict } = verdictOf(parseGraphDiff(JSON.parse(JSON.stringify(report))));
        expect(verdict, `${name}: ${way}`).toBe(edit.safe ? 'safe' : 'unsafe');
        const said = report.warnings.filter(({ reason }) => reason === 'pulled-graph-used');
        expect(said.map(({ service }) => service)).toEqual(absent);
        for (const { message } of said) expect(message).toMatch(/ is not checked out here, so the team's graph stands for it on both sides: built \d{4}-\d\d-\d\d \d\d:\d\d \(less than a day ago\) at commit [0-9a-f]{8}, pulled \d{4}-/);
        seen[`${name}: ${way}`] = verdict;
      }
    }
    expect(Object.keys(seen).length).toBeGreaterThanOrEqual(4);
  });

  it('names the place in the pulled service that breaks, and the graph it was read from', async () => {
    const { config, root, edit } = await projectWithout(['storefront']);
    edit('a route renamed and a message key with it');
    let text = '';
    await runCheckChange({ config }, { out: (part) => void (text += part), err: () => undefined });
    expect(text).toMatch(/^unsafe: /);
    expect(text).toContain('lost what they joined (1):\n  http_out:storefront#src/catalog.client.ts:25:26 -> entry:catalog-api:http:PATCH:/items/:param/archive');
    expect(text).toMatch(/unchecked: storefront: .* the team's graph stands for it on both sides: .* For a newer one: flowatlas pull, then flowatlas build --on-pulled\./);
    // The graph server's `check_change`, in a process of its own, and the page's Changes tab.
    const served = await changeCheckerFor(() => config)({ timeoutMs: 120_000 });
    if ('error' in served) throw new Error(served.error);
    expect(checkChangeAnswer(served, { maxNodes: 5 })).toMatchObject({ verdict: 'unsafe', left: [expect.stringContaining("the team's graph stands for it")] });
    const printed: string[] = [];
    const page = await changesAgainst('HEAD', { config }, (line) => void printed.push(line));
    expect([page.stillCalled.length, page.notCompared, printed.filter((line) => line.includes("the team's graph stands for it")).length]).toEqual([1, undefined, 1]);

    // Named outright it is not read either: there is nothing to read.
    edit('a note in the provider');
    const named = await checkWorkingTree(loadConfig(config), { services: ['storefront', 'catalog-api'] });
    expect([named.read, movedIn('storefront', named.report), checkChangeAnswer(named, { maxNodes: 5 })]).toMatchObject([['catalog-api'], [], { verdict: 'safe' }]);

    // What an earlier build read of it, and a graph pulled after the build, are not what the build linked.
    const empty = (path: string): void => {
      const held = JSON.parse(readFileSync(path, 'utf8')) as object;
      writeFileSync(path, JSON.stringify({ ...held, nodes: [], edges: [] }));
    };
    const kept = join(root, '.flowatlas/services/storefront/pulled.json');
    const pulled = join(root, '.flowatlas/pulled/services/storefront.graph.json');
    const whole = readFileSync(pulled, 'utf8');
    cpSync(kept, join(root, '.flowatlas/services/storefront/graph.json'));
    empty(join(root, '.flowatlas/services/storefront/graph.json'));
    empty(pulled);
    const linked = await checkWorkingTree(loadConfig(config), {});
    expect([linked.read, movedIn('storefront', linked.report), linked.report.joins.lost]).toEqual([['catalog-api'], [], []]);

    // A build of an earlier flowatlas said nothing of it: the pulled graph is taken, unless it came after the build.
    writeFileSync(pulled, whole);
    rmSync(kept);
    const freshnessPath = join(root, '.flowatlas/freshness.json');
    const { pulled: _pulled, ...earlier } = JSON.parse(readFileSync(freshnessPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(freshnessPath, JSON.stringify(earlier));
    const legacy = await checkWorkingTree(loadConfig(config), {});
    expect([legacy.read, movedIn('storefront', legacy.report), legacy.report.joins.lost]).toEqual([['catalog-api'], [], []]);
    expect(legacy.report.warnings).toMatchObject([{ reason: 'pulled-graph-used', service: 'storefront' }]);
    const sourcePath = join(root, '.flowatlas/pulled/source.json');
    writeFileSync(sourcePath, JSON.stringify({ ...(JSON.parse(readFileSync(sourcePath, 'utf8')) as object), pulledAt: '2999-01-01T00:00:00.000Z' }));
    await expect(checkWorkingTree(loadConfig(config), {})).rejects.toThrow(/storefront was taken from the team's graph, and that graph is no longer here: run flowatlas build --on-pulled first/);
  });

  it('never says safe of a service nothing stands for, or tells a gate so', async () => {
    const { config, root, edit } = await projectWithout(['storefront']);
    const unknown = async (): Promise<void> => {
      for (const input of [{}, { base: 'HEAD' }]) {
        const check = await checkWorkingTree(loadConfig(config), input);
        expect(checkChangeAnswer(check, { maxNodes: 5 })).toMatchObject({ verdict: 'unknown', because: [expect.stringMatching(/^storefront was not read in the working tree/)] });
        expect(check.report.warnings).toContainEqual(expect.objectContaining({ service: 'storefront', message: expect.stringContaining('is not on disk and no graph of the team\'s stands for it') }));
      }
    };
    // Built without the team's graph: the route that goes may be called from it.
    await buildProject({ config });
    edit('a route renamed');
    await unknown();
    rmSync(join(root, '.flowatlas/pulled'), { recursive: true });
    const { report, exitCode } = await runDiff('HEAD', undefined, { config, failOnBrokenCall: true }, quiet);
    expect([verdictOf(report).verdict, exitCode]).toEqual(['unknown', 1]);
  });

  it('knows a directory a change took out from one that is somewhere else', () => {
    const root = join(scratch, 'one-repository');
    cpSync(join(FIXTURE, 'storefront/src'), join(root, 'apps/web'), { recursive: true });
    cpSync(join(FIXTURE, 'storefront/src'), join(root, 'apps/api'), { recursive: true });
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'base');
    git(root, 'tag', 'v1');
    const web = join(root, 'apps/web');
    expect([wasTakenOut(web), wasTakenOut(join(root, 'apps/other'))]).toEqual([false, false]);
    rmSync(web, { recursive: true });
    expect(wasTakenOut(web)).toBe(true);
    git(root, 'rm', '-rq', '--cached', 'apps/web');
    expect(wasTakenOut(web)).toBe(true);
    git(root, 'commit', '-qm', 'gone');
    expect([wasTakenOut(web), wasTakenOut(web, ['v1'])]).toEqual([false, true]);
    // A sparse checkout leaves it out, and it is as it was.
    git(root, 'sparse-checkout', 'set', 'apps/web');
    expect(wasTakenOut(join(root, 'apps/api'))).toBe(false);
  });

  it('says how old the graph is', () => {
    const service = { name: 'web', repo: './web', type: 'nestjs' } as Parameters<typeof pulledWarning>[0];
    const record = { commit: null, builtAt: '2026-11-05T10:00:00.000Z', pulledAt: '2026-11-06T09:30:00.000Z' };
    expect(pulledWarning(service, record, Date.parse('2026-11-08T11:00:00.000Z')).message).toBe(
      "web: ./web is not checked out here, so the team's graph stands for it on both sides: built 2026-11-05 10:00 (3 days ago), pulled 2026-11-06 09:30",
    );
  });
});

describe('a service in the repository of the others, deleted', { timeout: 300_000 }, () => {
  it('is a change, though a pulled graph has it', async () => {
    const root = join(scratch, 'deleted');
    const config = join(root, 'flowatlas.config.json');
    cpSync(FIXTURE, root, { recursive: true, filter: (source) => !/[\\/](?:\.flowatlas|edits|expected\.[^\\/]+)$/.test(source) });
    const team = join(root, 'team.tgz');
    writeFileSync(config, JSON.stringify({ ...(JSON.parse(readFileSync(config, 'utf8')) as object), remote: { url: team } }));
    writeFileSync(join(root, '.gitignore'), '.flowatlas/\nteam.tgz\n');
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'base');
    await buildProject({ config });
    runPublish({ config, output: team }, quiet);
    await runPull(undefined, { config }, quiet);
    rmSync(join(root, 'catalog-api'), { recursive: true });
    const found = [
      (await checkWorkingTree(loadConfig(config), {})).report,
      (await checkWorkingTree(loadConfig(config), { base: 'HEAD' })).report,
      (await runDiff('HEAD', undefined, { config }, quiet)).report,
      (await runDiff(undefined, undefined, { config, pulled: true }, quiet)).report,
    ];
    // Git has the folder and the disk does not: a removed service, whose callers are broken, whatever it is compared with (R235).
    expect(found.map((report) => verdictOf(report).verdict)).toEqual(['unsafe', 'unsafe', 'unsafe', 'unsafe']);
    // Its folder left behind, empty: still a change, and nothing of the team's stands for it.
    mkdirSync(join(root, 'catalog-api'));
    const left = [await checkWorkingTree(loadConfig(config), {}), await checkWorkingTree(loadConfig(config), { base: 'HEAD' })].map(({ report }) => report);
    left.push((await runDiff('HEAD', undefined, { config }, quiet)).report);
    expect(left.map((report) => verdictOf(report).verdict), JSON.stringify(left.map((report) => verdictOf(report).because))).toEqual(['unsafe', 'unsafe', 'unsafe']);
    expect(left.flatMap((report) => report.warnings).filter(({ reason }) => reason === 'pulled-graph-used')).toEqual([]);
  });
});

describe('a directory with nothing of the service in it', { timeout: 600_000 }, () => {
  it('is no checkout: the pulled graph stands for it, and unknown where there is none', async () => {
    const { root, config, edit } = await projectWithout(['storefront', 'alerts-bot']);
    mkdirSync(join(root, 'storefront'));
    // As an install leaves it behind.
    mkdirSync(join(root, 'alerts-bot/node_modules/left'), { recursive: true });
    writeFileSync(join(root, 'alerts-bot/node_modules/left/index.js'), 'module.exports = {};\n');
    await buildProject({ config, onPulled: true });
    const verdicts = async (): Promise<string[]> => {
      const found: string[] = [];
      for (const [, run] of WAYS) found.push(verdictOf(await run(config)).verdict);
      return found;
    };
    expect(await verdicts()).toEqual(['safe', 'safe', 'safe', 'safe']);
    edit('a route renamed');
    expect(await verdicts()).toEqual(['unsafe', 'unsafe', 'unsafe', 'unsafe']);
    expect((await changesAgainst('HEAD', { config }, () => undefined)).fromTeam?.map(({ service }) => service)).toEqual(['storefront', 'alerts-bot']);

    // A graph of the team's that is damaged is named, with what puts it right.
    const graph = join(root, '.flowatlas/pulled/services/storefront.graph.json');
    writeFileSync(graph, '{ "repo":');
    await expect(runDiff('HEAD', undefined, { config }, quiet)).rejects.toThrow(`${graph} is damaged`);
    await expect(buildProject({ config, onPulled: true })).rejects.toThrow(`${graph} is damaged`);

    // Doing what it says repairs it, though the source has nothing new; a whole copy is left as it is.
    expect((await runPull(undefined, { config }, quiet)).state).toBe('installed');
    expect((await runPull(undefined, { config }, quiet)).state).toBe('unchanged');
    expect(await verdicts()).toEqual(['unsafe', 'unsafe', 'unsafe', 'unsafe']);
    // The copy a build keeps is named the same way, and its advice puts that right too.
    const copy = join(root, '.flowatlas/services/storefront/pulled.json');
    writeFileSync(copy, '{ "repo":');
    await expect(checkWorkingTree(loadConfig(config), {})).rejects.toThrow(`${copy} is damaged`);
    await runPull(undefined, { config }, quiet);
    await buildProject({ config, onPulled: true });
    expect(verdictOf((await checkWorkingTree(loadConfig(config), {})).report).verdict).toBe('safe');
    for (const file of ['graph.db', 'project-graph.json', 'freshness.json']) {
      writeFileSync(join(root, '.flowatlas/pulled', file), 'damaged');
      expect((await runPull(undefined, { config }, quiet)).state, file).toBe('installed');
    }

    // With none, a build reads an empty service, and nothing is said to be safe.
    rmSync(join(root, '.flowatlas/pulled'), { recursive: true });
    await buildProject({ config });
    edit('a note in the provider');
    for (const [way, run] of WAYS.slice(0, 3)) expect(verdictOf(await run(config)).verdict, way).toBe('unknown');
  });
});
