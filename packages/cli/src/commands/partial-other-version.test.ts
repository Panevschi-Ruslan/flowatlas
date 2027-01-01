import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig, readFreshness } from '@flowatlas/core';
import { graphDiffSchema } from '@flowatlas/linker';
import { checkChangeAnswer, verdictOf } from '@flowatlas/mcp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { VERSION } from '../version.js';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { runDiff } from './diff.js';
import { runPublish, runPull } from './team.js';
import { CLIENT, GIVER_EDITS, makeCrossings, SERVICE, type Crossings } from './test-crossings.js';

/**
 * R242: a graph that more than one version of flowatlas read. The last build
 * is this version's, and some services in it are as an older one read them.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const OLD = '0.8.0';
let project: Crossings;
let bundle: string;
const at = (path: string): string => join(project.root, path);
const storefront = { away: () => renameSync(at('storefront'), at('storefront-away')), back: () => renameSync(at('storefront-away'), at('storefront')) };

const json = (path: string): Record<string, unknown> => JSON.parse(readFileSync(at(path), 'utf8')) as Record<string, unknown>;
const stamp = (path: string, version: string): void => {
  const db = new DatabaseSync(at(path));
  try {
    db.prepare("UPDATE meta SET value = ? WHERE key = 'flowatlas_version'").run(version);
  } finally {
    db.close();
  }
};
/** What an older version leaves behind: its number in the database and in the cache, and nothing per service. */
const asBuiltBy = (version: string): void => {
  stamp('.flowatlas/graph.db', version);
  writeFileSync(at('.flowatlas/cache.json'), JSON.stringify({ ...json('.flowatlas/cache.json'), flowatlasVersion: version }));
};
const asPackedBy = (version: string): void => {
  stamp('.flowatlas/pulled/graph.db', version);
  const source = json('.flowatlas/pulled/source.json');
  writeFileSync(at('.flowatlas/pulled/source.json'), JSON.stringify({ ...source, manifest: { ...(source['manifest'] as object), flowatlasVersion: version } }));
};
const build = (options: Parameters<typeof buildProject>[0] = {}): ReturnType<typeof buildProject> => buildProject({ config: project.config, ...options });
const check = async (base?: string): Promise<{ verdict: string; said: string[]; fixed: number; notCompared: number | undefined }> => {
  const change = await checkWorkingTree(loadConfig(project.config), base === undefined ? {} : { base });
  const answer = checkChangeAnswer(change, { maxNodes: 50 }) as { verdict: string; because?: string[] };
  const { fixed, notCompared } = change.report.contracts;
  expect(graphDiffSchema.parse(change.report)).toEqual(change.report);
  return { verdict: answer.verdict, said: (answer.because ?? []).filter((each) => /version|flowatlas/.test(each)), fixed: fixed.length, notCompared: notCompared?.length };
};
const pulledDiff = async (): Promise<{ report: Awaited<ReturnType<typeof runDiff>>['report']; said: string[] }> => {
  const { report } = await runDiff(undefined, undefined, { config: project.config, pulled: true }, quiet);
  return { report, said: report.warnings.filter(({ reason }) => reason === 'base-of-another-version').map(({ message }) => message) };
};
const line = (who: string, again: string): string =>
  `${who} and this is ${VERSION}, so what differs may be what each version reads and not the code, and what the base alone has is not compared rather than fixed; to compare without that, ${again.startsWith('run ') ? '' : 'build the base again: '}${again}`;
const TAKES_IN = '. A build takes in what is in the working tree now, so changes not yet checked are no longer seen as changes after it';
const AGAIN = `run flowatlas check-change --base <ref>, with the commit the change starts from; or build the base again: flowatlas build${TAKES_IN}`;
const TEAM = `flowatlas build and flowatlas publish with ${VERSION} where the team's graph is built, then flowatlas pull`;

beforeAll(async () => {
  project = makeCrossings('partial-version');
  bundle = at('team.tgz');
  writeFileSync(project.config, JSON.stringify({ ...json('flowatlas.config.json'), remote: { url: bundle } }));
  // The client sends the field by a name the route does not take; put right before anything is asked.
  project.swap(CLIENT, 'archive`, { reason }', 'archive`, { why: reason }');
  await build();
  runPublish({ config: project.config, output: bundle }, quiet);
  await runPull(undefined, { config: project.config }, quiet);
  project.reset();
  cpSync(at('.flowatlas'), at('kept'), { recursive: true });
}, 180_000);
beforeEach(() => cpSync(at('kept'), at('.flowatlas'), { recursive: true, force: true }));
afterEach(() => {
  if (existsSync(at('storefront-away'))) storefront.back();
  project.reset();
});
afterAll(() => project.remove());

describe('a build of some services over what another version read (R242)', { timeout: 240_000 }, () => {
  it('compares nothing as fixed, names who read what, and the build it asks for reads them again', async () => {
    expect(await check()).toMatchObject({ verdict: 'safe', fixed: 2, said: [] });
    asBuiltBy(OLD);
    await build({ service: ['alerts-bot'] });
    const LINE = line(`in the base, catalog-api and storefront were read by flowatlas ${OLD}`, AGAIN);
    expect(await check()).toEqual({ verdict: 'unknown', said: [LINE], fixed: 0, notCompared: 2 });

    // Another such build changes nothing in that: what it did not read is as it was.
    await build({ service: ['catalog-api'] });
    expect((await check()).said).toEqual([line(`in the base, storefront was read by flowatlas ${OLD}`, AGAIN)]);

    const { plan } = await build();
    expect(Object.entries(plan).filter(([, { mode }]) => mode !== 'skip')).toEqual([['storefront', { mode: 'full', reason: 'read by another version of flowatlas' }]]);
    expect(await check()).toMatchObject({ verdict: 'safe', fixed: 0, said: [], notCompared: undefined });
  });

  it('goes with the bundle, and with the graph of a service taken from it', async () => {
    asBuiltBy(OLD);
    await build({ service: ['alerts-bot'] });
    const other = at('mixed.tgz');
    runPublish({ config: project.config, output: other }, quiet);
    await runPull(other, { config: project.config }, quiet);
    const { report, said } = await pulledDiff();
    expect(report.contracts.fixed).toEqual([]);
    expect(report.contracts.notCompared).toHaveLength(2);
    expect(said).toEqual([line(`in the base, catalog-api and storefront were read by flowatlas ${OLD}`, `${TEAM} here`)]);
    expect([report.base.flowatlasVersion, report.head.flowatlasVersion]).toEqual([VERSION, VERSION]);
    expect(Object.entries(report.base.services).map(([name, each]) => [name, each.flowatlasVersion])).toEqual([['catalog-api', OLD], ['storefront', OLD], ['alerts-bot', undefined]]);

    storefront.away();
    await build({ onPulled: true });
    expect(readFreshness(at('.flowatlas/graph.db'))?.pulled?.['storefront']?.readBy).toBe(OLD);
  });

  it('is as it was where nothing says who read a service', async () => {
    asBuiltBy(OLD);
    writeFileSync(at('.flowatlas/cache.json'), '{}');
    await build({ service: ['alerts-bot'] });
    // Nor under which configuration (R261).
    const unconfigured = 'in the base, nothing says under which configuration catalog-api and storefront were read, so what differs may be what each configuration has read and not the code, and what the base alone has is not compared rather than fixed; to compare without that: flowatlas check-change --base <ref>, with the commit the change starts from; or flowatlas build' + TAKES_IN;
    const answer = await check();
    expect(answer).toMatchObject({ verdict: 'unknown', fixed: 0, notCompared: 2 });
    expect([...answer.said].sort()).toEqual([line('in the base, catalog-api and storefront were read by a flowatlas that did not say its version', AGAIN), unconfigured].sort());
  });

  it('prints a way that finds a break not committed yet, which a build would take in, where another version built all of it', async () => {
    asBuiltBy(OLD);
    expect(await check('HEAD')).toMatchObject({ verdict: 'safe', said: [] });
    GIVER_EDITS['an event field renamed'](project.swap);
    const { said } = await check();
    expect(said).toEqual([line(`the base was built by flowatlas ${OLD}`, AGAIN)]);
    expect(await check('HEAD')).toMatchObject({ verdict: 'unsafe', said: [] });
    await build();
    expect(await check()).toMatchObject({ verdict: 'safe', said: [] });
  });

  it('says to ask again after the checkout where a service is not here, and gives the reason of a failed build without the way twice', async () => {
    asBuiltBy(OLD);
    storefront.away();
    expect((await check()).said).toEqual([`${line(`the base was built by flowatlas ${OLD}`, AGAIN).split(', run flowatlas ')[0] as string}, check out storefront, then ask again`]);
    storefront.back();
    await build({ heap: '8', cache: false });
    const { because } = checkChangeAnswer(await checkWorkingTree(loadConfig(project.config), {}), { maxNodes: 50 }) as { because: string[] };
    expect(because).toContain('the last build failed and left the graph of an earlier one, so the built graph is not what it reads now');
    expect(because.filter((each) => each.includes('--base <ref>') && !each.includes('configuration'))).toHaveLength(1);
  });

  it('writes nothing of it where this version read everything', async () => {
    await build({ service: ['alerts-bot'] });
    expect(readFileSync(at('.flowatlas/freshness.json'), 'utf8') + readFileSync(at('.flowatlas/cache.json'), 'utf8')).not.toContain('readBy');
    expect(await check()).toMatchObject({ verdict: 'safe', fixed: 2, said: [] });
  });
});

/** The two findings the kept graph has, which are gone from the code here: by one version fixed, by two not compared. */
const gone = async (from: 'built' | 'pulled'): Promise<{ verdict: string; fixed: number; notCompared: number | undefined }> => {
  if (from === 'built') {
    const { verdict, fixed, notCompared } = await check();
    return { verdict, fixed, notCompared };
  }
  const { report } = await pulledDiff();
  const { fixed, notCompared } = report.contracts;
  return { verdict: verdictOf(report).verdict, fixed: fixed.length, notCompared: notCompared?.length };
};
const publishAndPull = async (): Promise<void> => {
  runPublish({ config: project.config, output: at('again.tgz') }, quiet);
  await runPull(at('again.tgz'), { config: project.config, force: true }, quiet);
};
const onPulled = async (options: Parameters<typeof build>[0] = {}): Promise<void> => {
  storefront.away();
  await build({ onPulled: true, ...options });
  storefront.back();
};
const some = (): ReturnType<typeof build> => build({ service: ['alerts-bot'] });

describe('a finding that is gone, by how the graph came to be (R242)', { timeout: 240_000 }, () => {
  it.each<[how: string, from: 'built' | 'pulled', make: (before: (version: string) => void) => Promise<unknown>, older: (version: string) => void]>([
    ['a whole build', 'built', async (older) => older(OLD), asBuiltBy],
    ['a build of some services over it', 'built', async (older) => (older(OLD), some()), asBuiltBy],
    ['a build with a pulled service', 'built', async (older) => (older(OLD), onPulled()), asPackedBy],
    ['a build of some services with a pulled one', 'built', async (older) => (older(OLD), onPulled({ service: ['alerts-bot'] })), (version) => (asPackedBy(version), asBuiltBy(version))],
    ['a build of some services over one with a pulled service', 'built', async (older) => (older(OLD), await onPulled(), storefront.away(), await build({ onPulled: true, service: ['alerts-bot'] }), storefront.back()), asPackedBy],
    ['a pulled bundle', 'pulled', async (older) => older(OLD), asPackedBy],
    ['a bundle this version packed of a whole build', 'pulled', async (older) => (older(OLD), publishAndPull()), asBuiltBy],
    ['a bundle of a build of some services', 'pulled', async (older) => (older(OLD), await some(), publishAndPull()), asBuiltBy],
    ['a bundle of a build with a pulled service', 'pulled', async (older) => (older(OLD), await onPulled(), publishAndPull()), asPackedBy],
    ['a service pulled from a bundle of a build of some', 'built', async (older) => (older(OLD), await some(), await publishAndPull(), onPulled()), asBuiltBy],
  ])('%s', async (_how, from, make, older) => {
    // The same with one version all along.
    await make(() => undefined);
    expect(await gone(from)).toEqual({ verdict: 'safe', fixed: 2, notCompared: undefined });
    rmSync(at('.flowatlas'), { recursive: true });
    cpSync(at('kept'), at('.flowatlas'), { recursive: true });
    await make(older);
    expect(await gone(from)).toEqual({ verdict: 'unknown', fixed: 0, notCompared: 2 });
  });

  it('is not compared where nothing beside the graph says who read it, or the graph of a service is not the one the build wrote', async () => {
    rmSync(at('.flowatlas/pulled/freshness.json'));
    expect(await gone('pulled')).toEqual({ verdict: 'unknown', fixed: 0, notCompared: 2 });
    // As another flowatlas run beside this one leaves it: its rows, in another order.
    const graph = '.flowatlas/services/catalog-api/graph.json';
    writeFileSync(at(graph), JSON.stringify({ ...json(graph), nodes: (json(graph)['nodes'] as unknown[]).toReversed() }));
    await some();
    expect(readFreshness(at('.flowatlas/graph.db'))?.services['catalog-api']?.readBy).toBe(null);
    expect((await check()).said).toContain(line('in the base, catalog-api was read by a flowatlas that did not say its version', AGAIN));
    expect(await gone('built')).toEqual({ verdict: 'unknown', fixed: 0, notCompared: 2 });
  });
});

describe('a service taken from a pulled graph of another version (R242)', { timeout: 240_000 }, () => {
  it('is not compared while it is elsewhere, nor when it is checked out after that', async () => {
    asPackedBy(OLD);
    storefront.away();
    await build({ onPulled: true });
    const again = `${TEAM} and flowatlas build --on-pulled here`;
    project.swap(SERVICE, 'return id;', "console.log('found'); return id;");
    const who = `in the base, storefront was read by flowatlas ${OLD}`;
    expect(await check()).toMatchObject({ verdict: 'unknown', said: [line(who, `${again}${TAKES_IN}`)] });
    // Against a ref as well: that service is not read at one.
    expect(await check('v1')).toMatchObject({ verdict: 'unknown', said: [line(who, again)] });
    const { report } = await runDiff('v1', undefined, { config: project.config }, quiet);
    expect(report.warnings.filter(({ reason }) => reason === 'base-of-another-version').map(({ message }) => message)).toEqual([line(who, `${TEAM} here`)]);

    // Pulled again since, from a graph this version built: the build alone takes it.
    asPackedBy(VERSION);
    expect((await check()).said).toEqual([line(who, `flowatlas build --on-pulled${TAKES_IN}`)]);

    storefront.back();
    project.reset();
    expect(await check()).toEqual({ verdict: 'unknown', said: [line(who, AGAIN)], fixed: 0, notCompared: 2 });
    GIVER_EDITS['a body field renamed'](project.swap);
    expect(await check('HEAD')).toMatchObject({ verdict: 'unsafe', said: [] });
    project.reset();
    await build();
    expect(await check()).toMatchObject({ verdict: 'safe', fixed: 0, said: [] });
  });

  it('is read again on both sides of a comparison with a ref where it is here', async () => {
    // Built of what is here first, so only the version says that it is to be read again.
    await build();
    asBuiltBy(OLD);
    await build({ service: ['alerts-bot'] });
    project.swap(SERVICE, 'return id;', "console.log('found'); return id;");
    expect(await check('v1')).toMatchObject({ verdict: 'safe', said: [] });
  });
});
