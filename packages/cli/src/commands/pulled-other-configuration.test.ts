import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_NOTE_TAGS, hashReading, loadConfig, parseConfig, readFreshness } from '@flowatlas/core';
import { graphDiffSchema } from '@flowatlas/linker';
import { checkChangeAnswer, verdictOf } from '@flowatlas/mcp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SarifLog } from '../sarif/types.js';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { runDiff } from './diff.js';
import { runPublish, runPull } from './team.js';
import { CLIENT, GIVER_EDITS, makeCrossings, SERVICE, TAKER_EDITS, type Crossings } from './test-crossings.js';

/**
 * R261: the team's graph read under another configuration than the one here,
 * whole or in a part, and a build that failed and left the graph of an earlier one.
 */
let project: Crossings;
let configured: Record<string, unknown>;
const at = (path: string): string => join(project.root, path);
const jsonAt = (path: string): Record<string, unknown> => JSON.parse(readFileSync(at(path), 'utf8')) as Record<string, unknown>;

type Services = Array<Record<string, unknown>>;
/** Every setting that no reader of code and no link reads, each set to something. */
const beside = (): Record<string, unknown> => ({
  ...configured,
  services: (configured['services'] as Services).map((service) => ({ ...service, tags: ['shop'], catalog: { owner: 'stores', description: 'The shop' }, apiDocuments: [{ kind: 'openapi', path: 'openapi.json' }] })),
  contracts: { depth: 3, rules: { disable: [] }, ignoreEdges: ['a|http|b'] },
  dead: { infrastructure: { paths: ['GET /health'] } },
  deployed: { file: 'flowatlas.deployed.json' },
  docs: { files: ['docs/*.md'] },
  doctor: { baseline: 'baseline.json', ignoreReasons: ['channel-dynamic'], markers: { warnAsError: true } },
  log: { questions: false },
  mcp: { tools: 'all' },
  remote: { url: 'team.tgz' },
  rules: [{ name: 'alerts-calls-nobody', forbid: { from: { service: 'alerts-bot' }, to: { service: 'storefront' } } }],
  rulesSettings: { failOnHeuristic: true },
});
const configure = (config: Record<string, unknown>): void => writeFileSync(project.config, JSON.stringify(config));
const withoutBus = (): Record<string, unknown> => {
  const { adapters: _bus, ...rest } = configured;
  return rest;
};

const build = (options: Parameters<typeof buildProject>[0] = {}): ReturnType<typeof buildProject> => buildProject({ config: project.config, ...options });
const publish = (): string => {
  const said: string[] = [];
  runPublish({ config: project.config, output: at('team.tgz') }, { out(): void {}, err: (line) => said.push(line), tty: false });
  return said.filter((line) => line.startsWith('warning')).join('');
};
const quiet = { out(): void {}, err(): void {}, tty: false };
const pull = (): ReturnType<typeof runPull> => runPull(at('team.tgz'), { config: project.config, force: true }, quiet);
interface Compared {
  verdict: string;
  said: string[];
  fixed: number;
  isNotCompared: boolean;
}
const pulledDiff = async (): Promise<Compared> => {
  const { report } = await runDiff(undefined, undefined, { config: project.config, pulled: true }, quiet);
  const { verdict, because } = verdictOf(report);
  expect(graphDiffSchema.parse(report)).toEqual(report);
  return { verdict, said: because.filter((each) => each.includes('configuration')), fixed: report.contracts.fixed.length, isNotCompared: report.contracts.notCompared !== undefined };
};
const check = async (base?: string): Promise<{ verdict: string; said: string[] }> => {
  const answer = checkChangeAnswer(await checkWorkingTree(loadConfig(project.config), base === undefined ? {} : { base }), { maxNodes: 50 }) as { verdict: string; because?: string[] };
  return { verdict: answer.verdict, said: (answer.because ?? []).filter((each) => /configuration|failed/.test(each)) };
};

const TEAM = "flowatlas build and flowatlas publish with this configuration where the team's graph is built, then flowatlas pull";
const DIFF = `flowatlas diff <base-ref>, which reads both sides here with this configuration; or, where the team's configuration is to be this one, ${TEAM} here`;
const line = (who: string, again = DIFF): string =>
  `in the base, ${who}, so what differs may be what each configuration has read and not the code, and what the base alone has is not compared rather than fixed; to compare without that: ${again}`;
const TAKES_IN = '. A build takes in what is in the working tree now, so changes not yet checked are no longer seen as changes after it';
const AGAIN = `flowatlas check-change --base <ref>, with the commit the change starts from; or flowatlas build${TAKES_IN}`;
/** Runs the first command a line prints, against the last commit. */
const asPrinted = (said: readonly string[]): ReturnType<typeof check> => {
  expect(/flowatlas [a-z-]+(?: --[a-z]+ <\w+>)?/.exec(said.join('\n'))?.[0]).toBe('flowatlas check-change --base <ref>');
  return check('HEAD');
};
const ANOTHER = 'read under another configuration than the one here';
const ALL = 'catalog-api, storefront and alerts-bot';

beforeAll(async () => {
  project = makeCrossings('pulled-configuration');
  // With a source of the team's graph, a repository that is not here is no mistake.
  configured = { ...jsonAt('flowatlas.config.json'), remote: { url: at('team.tgz') } };
  configure(configured);
  await build();
  cpSync(at('.flowatlas'), at('with-bus'), { recursive: true });
  configure(withoutBus());
  rmSync(at('.flowatlas'), { recursive: true });
  await build();
  cpSync(at('.flowatlas'), at('without-bus'), { recursive: true });
}, 180_000);
const start = (from: 'with-bus' | 'without-bus'): void => {
  rmSync(at('.flowatlas'), { recursive: true, force: true });
  cpSync(at(from), at('.flowatlas'), { recursive: true });
  configure(from === 'with-bus' ? configured : withoutBus());
};
beforeEach(() => start('with-bus'));
afterEach(() => {
  if (existsSync(at('storefront-away'))) renameSync(at('storefront-away'), at('storefront'));
  project.reset();
});
afterAll(() => project.remove());

describe('a comparison with a pulled graph of another configuration (R261)', { timeout: 240_000 }, () => {
  it('is unknown and calls nothing fixed where all of it was read under another, whatever changed', async () => {
    start('without-bus');
    publish();
    configure(configured);
    await pull();
    expect(await pulledDiff()).toEqual({ verdict: 'unknown', said: [line(`${ALL} were ${ANOTHER}`)], fixed: 0, isNotCompared: true });
    GIVER_EDITS['an event field renamed'](project.swap);
    expect(await pulledDiff()).toMatchObject({ verdict: 'unknown', said: [line(`${ALL} were ${ANOTHER}`)] });
  });

  it('is unknown with nothing changed where the configuration here reads less', async () => {
    publish();
    configure(withoutBus());
    await pull();
    expect(await pulledDiff()).toMatchObject({ verdict: 'unknown', said: [line(`${ALL} were ${ANOTHER}`)] });
  });

  it('says so in the report, above it in the comment, in the JSON beside that and in SARIF, and lists what went away as not compared', async () => {
    // The team's graph has a finding that is gone here: the client named the field as the route does not.
    configure(withoutBus());
    project.swap(CLIENT, 'archive`, { reason }', 'archive`, { why: reason }');
    await build();
    publish();
    project.reset();
    configure(configured);
    await pull();
    const said = line(`${ALL} were ${ANOTHER}`);
    const { report, text } = await runDiff(undefined, undefined, { config: project.config, pulled: true }, quiet);
    expect(report.contracts).toMatchObject({ fixed: [] });
    expect(report.contracts.notCompared?.length).toBeGreaterThan(0);
    expect(text).toContain(said);
    expect(text).toContain('### Not compared\n');
    expect(text).not.toContain('### Fixed');

    const comment = (await runDiff(undefined, undefined, { config: project.config, pulled: true, format: 'comment' }, quiet)).text;
    expect(comment.slice(0, comment.indexOf('<details>'))).toContain(`Note: ${said}.`);
    expect(jsonAt('.flowatlas/diff-comment.json')).toMatchObject({ verdict: 'unknown', otherConfiguration: said });

    let log = '';
    await runDiff(undefined, undefined, { config: project.config, pulled: true, format: 'sarif' }, { ...quiet, out: (part) => void (log += part) });
    const [run] = (JSON.parse(log) as SarifLog).runs;
    expect(run?.results.filter(({ baselineState }) => baselineState === 'absent')).toEqual([]);
    expect(JSON.stringify(run?.invocations)).toContain(said);
  });

  it('names the services where a part of it was, and publish says so', async () => {
    start('without-bus');
    configure(configured);
    await build({ service: ['alerts-bot'] });
    expect(publish()).toBe('warning: catalog-api and storefront were read under another configuration than this one, and no comparison with this graph is safe: run flowatlas build, then publish again\n');
    await pull();
    expect(readFreshness(at('.flowatlas/pulled/graph.db'))?.services['storefront']?.readUnder).toBe(hashReading(parseConfig(withoutBus())));
    expect(await pulledDiff()).toMatchObject({ verdict: 'unknown', said: [line(`catalog-api and storefront were ${ANOTHER}`)], fixed: 0 });

    // As where that configuration found nothing in it.
    const graph = jsonAt('.flowatlas/pulled/project-graph.json') as unknown as { nodes: Array<{ id: string; repo: string }>; edges: Array<{ from: string; to: string }> };
    const kept = graph.nodes.filter(({ repo }) => repo !== 'storefront');
    const ids = new Set(kept.map(({ id }) => id));
    writeFileSync(at('.flowatlas/pulled/project-graph.json'), JSON.stringify({ ...graph, nodes: kept, edges: graph.edges.filter(({ from, to }) => ids.has(from) && ids.has(to)) }));
    expect((await pulledDiff()).said).toEqual([line(`catalog-api and storefront were ${ANOTHER}`)]);
  });

  it('knows what a graph was read under where the configuration was edited before publish', async () => {
    start('without-bus');
    configure(configured);
    expect(publish()).toContain(`warning: ${ALL} were read under another configuration`);
    await pull();
    expect(await pulledDiff()).toMatchObject({ verdict: 'unknown', said: [line(`${ALL} were ${ANOTHER}`)] });
  });

  it('is as it was under one configuration, and under one that differs in what no reading asks', async () => {
    expect(publish()).toBe('');
    await pull();
    expect(await pulledDiff()).toEqual({ verdict: 'safe', said: [], fixed: 0, isNotCompared: false });
    configure(beside());
    expect(await pulledDiff()).toEqual({ verdict: 'safe', said: [], fixed: 0, isNotCompared: false });
    GIVER_EDITS['an event field renamed'](project.swap);
    expect(await pulledDiff()).toMatchObject({ verdict: 'unsafe', said: [] });
  });

  it('is not known where the bundle does not say', async () => {
    publish();
    await pull();
    const source = jsonAt('.flowatlas/pulled/source.json');
    const { readHash: _read, configHash: _whole, ...manifest } = source['manifest'] as Record<string, unknown>;
    writeFileSync(at('.flowatlas/pulled/source.json'), JSON.stringify({ ...source, manifest }));
    expect(await pulledDiff()).toMatchObject({ verdict: 'unknown', said: [line(`nothing says under which configuration ${ALL} were read`)] });
  });

  it('goes with a service taken from it, for check-change as well', async () => {
    start('without-bus');
    publish();
    configure(configured);
    await pull();
    renameSync(at('storefront'), at('storefront-away'));
    await build({ onPulled: true });
    const way = `check out storefront, then ask again; or ${TEAM} and flowatlas build --on-pulled here`;
    expect(await check()).toEqual({ verdict: 'unknown', said: [line(`storefront was ${ANOTHER}`, `${way}${TAKES_IN}`)] });
    // Against a ref a build takes nothing away.
    const said = [line(`storefront was ${ANOTHER}`, way)];
    project.swap(SERVICE, 'return id;', "console.log('found'); return id;");
    expect(await check('v1')).toEqual({ verdict: 'unknown', said });
    // Pulled again since, from a graph read as this one is: the build alone takes it.
    const source = jsonAt('.flowatlas/pulled/source.json');
    writeFileSync(at('.flowatlas/pulled/source.json'), JSON.stringify({ ...source, manifest: { ...(source['manifest'] as object), readHash: hashReading(loadConfig(project.config).config) } }));
    expect((await check()).said).toEqual([line(`storefront was ${ANOTHER}`, `flowatlas build --on-pulled${TAKES_IN}`)]);
  });

  it('offers the comparison with a commit once what it names is checked out, and that finds the break', async () => {
    start('without-bus');
    publish();
    configure(configured);
    await pull();
    renameSync(at('storefront'), at('storefront-away'));
    await build({ onPulled: true });
    GIVER_EDITS['a body field renamed'](project.swap);
    expect((await check()).verdict).toBe('unknown');
    renameSync(at('storefront-away'), at('storefront'));
    const { verdict, said } = await check();
    expect(verdict).toBe('unknown');
    expect(said).toEqual([line(`storefront was ${ANOTHER}`, AGAIN)]);
    expect(await asPrinted(said)).toEqual({ verdict: 'unsafe', said: [] });
  });

  it('says to ask again after the checkout where no graph of the team\'s stands for it', async () => {
    start('without-bus');
    configure(configured);
    GIVER_EDITS['a body field renamed'](project.swap);
    renameSync(at('storefront'), at('storefront-away'));
    expect((await check()).said).toEqual([line(`${ALL} were ${ANOTHER}`, 'check out storefront, then ask again')]);
    renameSync(at('storefront-away'), at('storefront'));
    expect(await asPrinted((await check()).said)).toEqual({ verdict: 'unsafe', said: [] });
  });

  it('offers the comparison with a commit where a service of this configuration is still the team\'s, and that finds the break', async () => {
    start('without-bus');
    configure(configured);
    await build({ service: ['alerts-bot'] });
    publish();
    await pull();
    renameSync(at('storefront'), at('storefront-away'));
    renameSync(at('alerts-bot'), at('alerts-away'));
    try {
      await build({ onPulled: true });
      GIVER_EDITS['a body field renamed'](project.swap);
      const who = `storefront was ${ANOTHER}`;
      expect((await check()).said).toEqual([line(who, `check out storefront, then ask again; or ${TEAM} and flowatlas build --on-pulled here${TAKES_IN}`)]);
      renameSync(at('storefront-away'), at('storefront'));
      const { verdict, said } = await check();
      expect({ verdict, said }).toEqual({ verdict: 'unknown', said: [line(who, AGAIN.replace('flowatlas build.', 'flowatlas build --on-pulled.'))] });
      expect(await asPrinted(said)).toEqual({ verdict: 'unsafe', said: [] });
      // With nothing broken the way it prints is no false alarm.
      project.git('catalog-api', 'checkout', '-q', '--', '.');
      expect(await check('HEAD')).toEqual({ verdict: 'safe', said: [] });
    } finally {
      renameSync(at('alerts-away'), at('alerts-bot'));
    }
  });

  it('names what has to be checked out first, so that the command it gives ends it', async () => {
    start('without-bus');
    publish();
    configure(configured);
    await pull();
    renameSync(at('storefront'), at('storefront-away'));
    expect((await pulledDiff()).said).toEqual([line(`${ALL} were ${ANOTHER}`, `check out storefront, then ${DIFF}`)]);
    const ofRef = async (): Promise<{ verdict: string; said: string[] }> => {
      const { report } = await runDiff('v1', undefined, { config: project.config }, quiet);
      const { verdict, because } = verdictOf(report);
      return { verdict, said: because.filter((each) => each.includes('configuration')) };
    };
    expect(await ofRef()).toEqual({ verdict: 'unknown', said: [line(`storefront was ${ANOTHER}`, `check out storefront, then ask again; or ${TEAM} here`)] });
    renameSync(at('storefront-away'), at('storefront'));
    expect(await ofRef()).toEqual({ verdict: 'safe', said: [] });
  });
});

describe('check-change against a graph built under another configuration (R261)', { timeout: 240_000 }, () => {
  it('is unknown right after the edit as after a build of one service, with the configuration first and what looks broken after it', async () => {
    configure(withoutBus());
    const answer = checkChangeAnswer(await checkWorkingTree(loadConfig(project.config), {}), { maxNodes: 50 }) as { verdict: string; because: string[] };
    expect(answer.verdict).toBe('unknown');
    expect(answer.because[0]).toBe(line(`${ALL} were ${ANOTHER}`, AGAIN));
    expect(answer.because.length).toBeGreaterThan(1);
    // Put back, the graph is of this configuration again.
    configure(configured);
    expect(await check()).toEqual({ verdict: 'safe', said: [] });
  });

  it('is not known where the cache is of another build than the graph beside it', async () => {
    writeFileSync(at('.flowatlas/cache.json'), JSON.stringify({ ...jsonAt('.flowatlas/cache.json'), builtAt: '2026-01-01T00:00:00.000Z' }));
    expect(await check()).toEqual({ verdict: 'unknown', said: [line(`nothing says under which configuration ${ALL} were read`, AGAIN)] });
  });

  it('finds what a change breaks where the setting edited is one no reading asks', async () => {
    configure(beside());
    GIVER_EDITS['an event field renamed'](project.swap);
    const { verdict, said } = await check();
    expect(verdict).toBe('unsafe');
    expect(said).toEqual([`the configuration changed since the build, so the built graph is not what it reads now: run ${AGAIN.replace('. ', ', then ask again. ')}`]);
    expect((await asPrinted(said)).verdict).toBe('unsafe');
  });

  it.each([
    ['after the edit', async () => undefined],
    ['after a build of one service', async () => void (await build({ service: ['alerts-bot'] }))],
    ['after a build that failed', async () => void (await build({ heap: '8' }))],
  ])('prints a way that finds a break not committed yet, %s, which a build would take in', async (_when, then) => {
    start('without-bus');
    configure(configured);
    await then();
    // Nothing changed: the way it prints is no false alarm.
    expect((await asPrinted((await check()).said)).verdict).toBe('safe');
    GIVER_EDITS['an event field renamed'](project.swap);
    const { verdict, said } = await check();
    expect(verdict).toBe('unknown');
    expect(await asPrinted(said)).toEqual({ verdict: 'unsafe', said: [] });
    await build();
    expect(await check()).toEqual({ verdict: 'safe', said: [] });
  });

  it('reads the services a build of one left as another configuration had them, where that one alone changed since the commit', async () => {
    // A build has no other reason to read them again: for adapters, or with the package sources, it has.
    configure({ ...configured, packageSources: false, types: { maxDepth: 2 } });
    await build({ cache: false });
    configure({ ...configured, packageSources: false });
    await build({ service: ['alerts-bot'] });
    TAKER_EDITS['an event field newly required'](project.swap);
    expect(await check('HEAD')).toEqual({ verdict: 'unsafe', said: [] });
  });

  it('prints it for a failed build under the same configuration as well', async () => {
    await build({ heap: '8', cache: false });
    GIVER_EDITS['an event field renamed'](project.swap);
    expect(await asPrinted((await check()).said)).toEqual({ verdict: 'unsafe', said: [] });
  });

  it('prints only the build where a comparison with a commit would not see every change', async () => {
    configure(withoutBus());
    const alone = [line(`${ALL} were ${ANOTHER}`, `flowatlas build${TAKES_IN}`)];
    // A repository with no commit to compare with.
    renameSync(at('alerts-bot/.git'), at('alerts-git-away'));
    try {
      expect((await check()).said).toEqual(alone);
      // Nor in one around it, which this checkout is: git opens none from here.
      writeFileSync(at('alerts-bot/.git'), 'gitdir: nowhere\n');
      expect((await check()).said).toEqual(alone);
    } finally {
      rmSync(at('alerts-bot/.git'), { force: true });
      renameSync(at('alerts-git-away'), at('alerts-bot/.git'));
    }
    expect((await check()).said).toEqual([line(`${ALL} were ${ANOTHER}`, AGAIN)]);
    // A compose file changed beside the services, in none of their repositories.
    writeFileSync(at('docker-compose.yml'), 'services:\n  storefront:\n    build: ./storefront\n    environment:\n      CATALOG_API_URL: http://catalog-api:3000\n');
    try {
      expect((await check()).said).toEqual(alone);
    } finally {
      rmSync(at('docker-compose.yml'));
    }
    // A service read from a document that is in no commit.
    writeFileSync(at('billing.json'), JSON.stringify({ openapi: '3.0.0', info: { title: 'billing', version: '1' }, paths: { '/invoices': { get: { responses: { 200: { description: 'ok' } } } } } }));
    configure({ ...withoutBus(), services: [...(configured['services'] as Services), { name: 'billing', openapi: './billing.json' }] });
    try {
      expect((await check()).said).toEqual(alone);
    } finally {
      rmSync(at('billing.json'));
    }
  });
});

describe('the settings a reading asks (R261)', { timeout: 120_000 }, () => {
  it('leaves the graph as it is where only the others changed', async () => {
    const graph = (path: string): unknown => ({ ...jsonAt(path), builtAt: '' });
    configure(beside());
    await build({ cache: false });
    expect(graph('.flowatlas/project-graph.json')).toEqual(graph('with-bus/project-graph.json'));
  });

  it.each<[name: string, more: Record<string, unknown>]>([
    ['the package sources', { packageSources: false }],
    ['the shapes', { shapes: ['shapes/*.d.ts'] }],
    ['the tags of a kept comment', { docs: { commentTags: ['WHY'] } }],
    ['the public routes', { doctor: { publicRoutes: ['GET /health'] } }],
    ['the settings files', { settingFiles: { read: false } }],
    ['a call that has no batch form', { callShape: { conditionalWrites: ['advance'] } }],
    ['the depth of a type', { types: { maxDepth: 2 } }],
    ['another service', { services: [{ name: 'stores', repo: './stores', type: 'nestjs' }] }],
  ])('is another with %s', (_name, more) => {
    const services = [...(configured['services'] as Services), ...((more['services'] as Services | undefined) ?? [])];
    expect(hashReading(parseConfig({ ...configured, ...more, services }))).not.toBe(hashReading(parseConfig(configured)));
  });

  const hashOf = (more: Record<string, unknown>, ofEach: (service: Record<string, unknown>) => Record<string, unknown> = () => ({})): string =>
    hashReading(parseConfig({ ...configured, ...more, services: (configured['services'] as Services).map((service) => ({ ...service, ...ofEach(service) })) }));

  it('is the same however a folder is spelled, and with a default written out', () => {
    const bare = (service: Record<string, unknown>): string => (service['repo'] as string).replace(/^\.\//, '');
    for (const repo of [bare, (each: Record<string, unknown>) => `./${bare(each)}/`, (each: Record<string, unknown>) => `.//x/../${bare(each)}`]) {
      expect(hashOf({}, (service) => ({ repo: repo(service) }))).toBe(hashOf({}));
    }
    expect(hashOf({ packageSources: true, builtInShapes: true })).toBe(hashOf({}));
    expect(hashOf({}, () => ({ packageSources: true, builtInShapes: true }))).toBe(hashOf({}));
    expect(hashOf({ packageSources: 'services' }, () => ({ packageSources: 'services' }))).toBe(hashOf({ packageSources: 'services' }));
  });

  it.each<[name: string, more: Record<string, unknown>, other: Record<string, unknown>]>([
    ['the packages of the repository read (R256)', { types: { localPackages: true } }, { types: { localPackages: false } }],
    ['shapes', { shapes: [] }, { shapes: ['shapes/*.d.ts'] }],
    ['patterns', { patterns: [] }, { patterns: ['patterns/*.json'] }],
    ['the overlays', { settingFiles: { overlays: [] } }, { settingFiles: { overlays: ['deploy/dev'] } }],
    ['the values of a chart', { settingFiles: { chartValues: {} } }, { settingFiles: { chartValues: { chart: ['values.yaml'] } } }],
    // An empty list of tags keeps no comment, which is not what holds without it.
    ['the tags of a kept comment', { docs: { commentTags: [...DEFAULT_NOTE_TAGS] } }, { docs: { commentTags: [] } }],
  ])('is the same with %s written out as what holds without it, and another with something else', (_name, more, other) => {
    expect(hashOf(more)).toBe(hashOf({}));
    expect(hashOf(other)).not.toBe(hashOf({}));
  });

  it.each<[setting: string, none: unknown, other: unknown]>([
    ['aliases', [], ['orders-api']],
    ['apiBaseEnv', [], ['apiUrl']],
    ['apiTarget', {}, { apiUrl: 'catalog-api' }],
    ['baseUrlAt', [], [{ service: 'storefront', variable: 'base' }]],
    ['baseUrlEnv', [], ['ORDERS_URL']],
    ['hosts', [], ['orders.example.com']],
    ['patterns', [], ['patterns/*.json']],
    ['readTestDirectories', [], ['src/testing']],
    ['shapes', [], ['shapes/*.d.ts']],
    ['submodules', {}, { 'libs/kit': 'apart' }],
  ])('is the same with no %s of a service written out, and another with some', (setting, none, other) => {
    const ofFirst = (value: unknown) => (service: Record<string, unknown>) => (service['name'] === 'alerts-bot' ? { [setting]: value } : {});
    expect(hashOf({}, ofFirst(none))).toBe(hashOf({}));
    expect(hashOf({}, ofFirst(other))).not.toBe(hashOf({}));
  });

  it('takes a setting that is there and undefined for one that is not', () => {
    const config = parseConfig(configured);
    const names = ['aliases', 'apiBaseEnv', 'apiTarget', 'baseUrlAt', 'baseUrlEnv', 'hosts', 'patterns', 'readTestDirectories', 'shapes', 'submodules', 'overlays', 'chartValues'];
    /** With each of these, whatever it was, undefined, or not there at all. */
    const of = (isThere: boolean): typeof config => {
      const none = <T extends object>(settings: T): T => ({ ...Object.fromEntries(Object.entries(settings).filter(([name]) => !names.includes(name))), ...(isThere ? Object.fromEntries(names.map((name) => [name, undefined])) : {}) }) as T;
      return { ...none(config), settingFiles: none(config.settingFiles), services: config.services.map(none) };
    };
    expect(hashReading(of(true))).toBe(hashReading(of(false)));
  });

  it('is another where a service says otherwise than the whole, or its folder is another', () => {
    expect(hashOf({ builtInShapes: false }, () => ({ builtInShapes: true }))).not.toBe(hashOf({ builtInShapes: false }));
    expect(hashOf({}, () => ({ packageSources: false }))).not.toBe(hashOf({}));
    expect(hashOf({}, ({ repo }) => ({ repo: `.${String(repo)}` }))).not.toBe(hashOf({}));
  });

  it('counts a setting it does not know', () => {
    const config = parseConfig(configured);
    expect(hashReading({ ...config, readsMore: true } as typeof config)).not.toBe(hashReading(config));
  });
});

describe('a build that failed and left the graph of an earlier one (R261)', { timeout: 240_000 }, () => {
  it('leaves no verdict safe until one works, under another configuration and under the same', async () => {
    const REASON = 'the last build failed and left the graph of an earlier one, so the built graph is not what it reads now';
    const FAILED = REASON + ': run flowatlas check-change --base <ref>, with the commit the change starts from; or flowatlas build, and once it works ask again. A build takes in what is in the working tree now, so changes not yet checked are no longer seen as changes after it';
    start('without-bus');
    configure(configured);
    expect((await build({ heap: '8' })).report.services.some(({ skipped }) => skipped === 'extract-failed')).toBe(true);
    GIVER_EDITS['an event field renamed'](project.swap);
    // What to do is said once, with the configuration.
    const left = { verdict: 'unknown', said: [line(`${ALL} were ${ANOTHER}`, AGAIN), REASON] };
    expect(await check()).toEqual(left);
    // A second one leaves the same graph.
    await build({ heap: '8' });
    expect(await check()).toEqual(left);
    // Nor does a graph packed after that pass for one of this configuration.
    expect(publish()).toContain(`warning: ${ALL} were read under another configuration than this one`);
    // A build of one service after it leaves the others as that earlier build had them.
    await build({ service: ['alerts-bot'] });
    expect(await check()).toEqual({ verdict: 'unknown', said: [line('nothing says under which configuration catalog-api and storefront were read', AGAIN)] });
    project.reset();
    await build();
    expect(await check()).toEqual({ verdict: 'safe', said: [] });
    await build({ heap: '8', cache: false });
    expect(await check()).toEqual({ verdict: 'unknown', said: [FAILED] });
    // The graph left is of this configuration, so a break found against it is one.
    GIVER_EDITS['an event field renamed'](project.swap);
    expect(await check()).toEqual({ verdict: 'unsafe', said: [FAILED] });
  });

  it('says the build that keeps the service taken from the team\'s graph, after a comparison with a commit that finds the break', async () => {
    publish();
    await pull();
    renameSync(at('storefront'), at('storefront-away'));
    await build({ onPulled: true });
    await build({ onPulled: true, heap: '8', cache: false });
    GIVER_EDITS['a body field renamed'](project.swap);
    const { said } = await check();
    expect(said).toEqual([expect.stringContaining('; or flowatlas build --on-pulled, and once it works ask again. A build takes in ')]);
    expect(await asPrinted(said)).toEqual({ verdict: 'unsafe', said: [] });
  });
});
