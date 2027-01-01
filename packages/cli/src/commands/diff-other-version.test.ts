import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '@flowatlas/core';
import { graphDiffSchema, type DiffReport } from '@flowatlas/linker';
import { checkChangeAnswer, readDiff, summariseChanges, verdictOf } from '@flowatlas/mcp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { classifyContracts } from '../report/contract-delta.js';
import { classifyRules } from '../report/rule-delta.js';
import { otherVersionOf } from '../report/other-version.js';
import type { SarifLog } from '../sarif/types.js';
import { pulledBuilder } from '../team/stand-in.js';
import { VERSION } from '../version.js';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { runDiff, type DiffOptions, type DiffRun } from './diff.js';
import { runPublish, runPull } from './team.js';
import { CLIENT, makeCrossings, type Crossings } from './test-crossings.js';

/**
 * R242: a base another version of flowatlas built. The base here has a
 * finding and a flow the head does not have, which is what an upgrade leaves
 * on code nobody touched, and only the version it names differs from run to run.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const FIXED = '2026-01-01T00:00:00.000Z';
let project: Crossings;
let source: string;

const diff = (options: DiffOptions = {}): Promise<DiffRun> => runDiff(undefined, undefined, { config: project.config, pulled: true, generatedAt: FIXED, ...options }, quiet);
/** What the pulled graph says built it: in the manifest it came with, and in its database. */
const builtBy = (manifest: string | undefined, database: string): void => {
  const record = JSON.parse(source) as { manifest: Record<string, unknown> };
  record.manifest['flowatlasVersion'] = manifest;
  writeFileSync(join(project.root, '.flowatlas/pulled/source.json'), JSON.stringify(record));
  stamp('.flowatlas/pulled/graph.db', database);
};
const stamp = (path: string, version: string): void => {
  const db = new DatabaseSync(join(project.root, path));
  try {
    db.prepare("UPDATE meta SET value = ? WHERE key = 'flowatlas_version'").run(version);
  } finally {
    db.close();
  }
};
/** A document less how long each part took. */
const timeless = (text: string): string => text.replace(/\d+ms/g, 'Nms').replace(/"(base|head|diff|total)Ms": \d+/g, '"$1Ms": 0');

beforeAll(async () => {
  project = makeCrossings('other-version');
  const bundle = join(project.root, 'team.tgz');
  writeFileSync(project.config, JSON.stringify({ ...(JSON.parse(readFileSync(project.config, 'utf8')) as object), remote: { url: bundle } }));
  // The client sends the field by a name the route does not take, and asks nothing for the shelf.
  project.swap(CLIENT, 'archive`, { reason }', 'archive`, { why: reason }');
  project.swap(CLIENT, 'return response.data.left;', "console.log('read'); return 0;");
  await buildProject({ config: project.config });
  runPublish({ config: project.config, output: bundle }, quiet);
  await runPull(undefined, { config: project.config }, quiet);
  source = readFileSync(join(project.root, '.flowatlas/pulled/source.json'), 'utf8');
  project.reset();
}, 180_000);
beforeEach(() => builtBy(VERSION, VERSION));
afterAll(() => project.remove());

const LINE = `the base was built by flowatlas 0.8.0 and this is ${VERSION}, so what differs may be what each version reads and not the code, and what the base alone has is not compared rather than fixed; to compare without that, build the base again: flowatlas build and flowatlas publish with ${VERSION} where the team's graph is built, then flowatlas pull here`;

describe('diff --pulled against a base of another version (R242)', { timeout: 180_000 }, () => {
  it('lists what went away as not compared, never as fixed, and is not safe', async () => {
    const same = await diff();
    expect(same.report.contracts.fixed.length).toBeGreaterThan(0);
    expect(verdictOf(same.report).verdict).toBe('safe');

    builtBy('0.8.0', '0.8.0');
    const { report, text } = await diff();
    expect(report.contracts.fixed).toEqual([]);
    expect(report.contracts.notCompared).toEqual(same.report.contracts.fixed);
    expect(report.contracts.new).toEqual(same.report.contracts.new);
    expect(report.flows).toEqual(same.report.flows);
    expect([report.base.flowatlasVersion, report.head.flowatlasVersion]).toEqual(['0.8.0', VERSION]);
    expect(report.warnings.filter(({ reason }) => reason === 'base-of-another-version').map(({ message }) => message)).toEqual([LINE]);
    expect(verdictOf(report)).toMatchObject({ verdict: 'unknown', because: [LINE] });

    const count = report.contracts.notCompared!.length;
    expect(text.split('\n').filter((line) => line.includes(LINE))).toHaveLength(1);
    expect(text).toContain(`0 fixed, ${count} not compared, `);
    expect(text).toContain('### Not compared\n');
    expect(text).not.toContain('### Fixed');
    // One section alone says it too.
    expect((await diff({ section: ['contracts'] })).text).toContain(LINE);
  });

  it('says it in the comment, above the report, in the JSON, in SARIF and in what_changed', async () => {
    builtBy('0.8.0', '0.8.0');
    const comment = (await diff({ format: 'comment' })).text;
    expect(comment.slice(0, comment.indexOf('<details>'))).toContain(`Verdict: **unknown** (\`what_changed({verdict: true})\` says why).  \nNote: ${LINE}.`);
    expect(JSON.parse(readFileSync(join(project.root, '.flowatlas/diff-comment.json'), 'utf8'))).toMatchObject({ verdict: 'unknown', otherVersion: LINE });

    const json = JSON.parse((await diff({ format: 'json' })).text) as DiffReport;
    expect(graphDiffSchema.parse(json)).toEqual(json);
    expect(json.warnings.map(({ message }) => message)).toContain(LINE);

    let log = '';
    await runDiff(undefined, undefined, { config: project.config, pulled: true, format: 'sarif' }, { ...quiet, out: (text) => void (log += text) });
    const [run] = (JSON.parse(log) as SarifLog).runs;
    expect(run!.results.filter((result) => result.baselineState === 'absent')).toEqual([]);
    expect(JSON.stringify(run!.invocations)).toContain(LINE);

    const read = readDiff(join(project.root, '.flowatlas/graph.db'));
    if ('error' in read) throw new Error(read.error);
    const said = summariseChanges(read.report, { maxNodes: 50, verdict: {} });
    expect(said).toMatchObject({ verdict: 'unknown', because: [LINE], counts: { contracts: { fixed: 0, notCompared: json.contracts.notCompared!.length } } });
    expect(said.warnings).toContain(LINE);
  });

  it('takes a bundle that names no version, or was packed by this version and built by another, for one of another', async () => {
    builtBy(undefined, VERSION);
    const unnamed = (await diff()).report;
    expect(unnamed.base.flowatlasVersion).toBeNull();
    expect(unnamed.contracts.fixed).toEqual([]);
    expect(verdictOf(unnamed).because[0]).toMatch(/^the base was built by a flowatlas that did not say its version and this is /);
    builtBy(VERSION, '0.8.0');
    expect((await diff()).report.base.flowatlasVersion).toBe('0.8.0');
    // Its database is not there to ask, so the manifest does not answer for it.
    expect(pulledBuilder(join(project.root, 'nowhere'), { flowatlasVersion: VERSION } as never)).toBeNull();
    expect([otherVersionOf(), otherVersionOf(undefined), otherVersionOf(VERSION), otherVersionOf(VERSION, undefined), otherVersionOf('0.8.0', VERSION)]).toEqual([null, null, undefined, undefined, '0.8.0']);
  });

  it('does not call an architecture rule kept again that the base alone breaks', async () => {
    const config = readFileSync(project.config, 'utf8');
    const rules = [{ name: 'storefront-asks-nobody', forbid: { from: { service: 'storefront' }, to: { service: 'catalog-api' } } }];
    writeFileSync(project.config, JSON.stringify({ ...(JSON.parse(config) as object), rules }));
    project.swap(CLIENT, "const response = await firstValueFrom(this.http.get<Shelf>(`${this.config.get('CATALOG_API_URL')}/items/${id}/shelf`));\n    return response.data.left;", 'return id.length;');
    try {
      const same = (await diff()).report.rules;
      expect([same.fixed.length, same.notCompared]).toEqual([1, undefined]);
      builtBy('0.8.0', '0.8.0');
      const other = (await diff()).report.rules;
      expect([other.fixed, other.notCompared]).toEqual([[], same.fixed]);
    } finally {
      writeFileSync(project.config, config);
      project.reset();
    }
  });

  it('is unsafe all the same where the change breaks something', async () => {
    builtBy('0.8.0', '0.8.0');
    project.swap(CLIENT, '/shelf`', '/shelves`');
    try {
      expect(verdictOf((await diff()).report).verdict).toBe('unsafe');
    } finally {
      project.reset();
    }
  });

  it('writes nothing of it with the same version on both sides', async () => {
    const { report, text } = await diff();
    const comment = (await diff({ format: 'comment' })).text;
    expect(`${timeless(text)}${comment}${JSON.stringify(report)}`).not.toMatch(/another version|not compared|notCompared|flowatlasVersion|Not compared/);
    expect(text).toContain(`${report.contracts.fixed.length} fixed, ${report.contracts.preexisting.length} already there`);
  });
});

describe('the built graph of another version (R242)', { timeout: 180_000 }, () => {
  it('is said once in check-change, with both versions and the build', async () => {
    stamp('.flowatlas/graph.db', '0.8.0');
    // As an upgrade leaves it: the freshness record beside the graph is of that version too.
    const cache = join(project.root, '.flowatlas/cache.json');
    writeFileSync(cache, JSON.stringify({ ...(JSON.parse(readFileSync(cache, 'utf8')) as object), flowatlasVersion: '0.8.0' }));
    const check = await checkWorkingTree(loadConfig(project.config), {});
    expect(check.report.contracts.fixed).toEqual([]);
    expect(check.report.contracts.notCompared!.length).toBeGreaterThan(0);
    const answer = checkChangeAnswer(check, { maxNodes: 50 }) as { verdict: string; because: string[]; left: string[] };
    expect(answer.verdict).toBe('unknown');
    expect(answer.because.filter((each) => /version/.test(each))).toEqual([expect.stringMatching(/^the base was built by flowatlas 0\.8\.0 and this is .*; to compare without that, run flowatlas check-change --base <ref>, .*; or build the base again: flowatlas build\. A build takes in /)]);
    expect(answer.left.filter((each) => /version/.test(each))).toHaveLength(1);
    // A ref is read by this version on both sides.
    const against = await checkWorkingTree(loadConfig(project.config), { base: 'v1' });
    expect(against.report.warnings.filter(({ reason }) => reason === 'base-of-another-version')).toEqual([]);
  });
});

describe('what a base alone has', () => {
  it('is fixed, or not compared, for rules as for contracts', () => {
    const violation = { key: 'rule|web-to-db|a|b' } as never;
    const none = { violations: [], excused: [] };
    expect(classifyRules({ violations: [violation], excused: [] }, none)).toEqual({ new: [], fixed: [violation], existing: [], excused: [] });
    expect(classifyRules({ violations: [violation], excused: [] }, none, true)).toEqual({ new: [], fixed: [], existing: [], excused: [], notCompared: [violation] });
    const empty = { findings: [], ignored: [] } as never;
    expect(Object.keys(classifyContracts(empty, empty))).not.toContain('notCompared');
  });
});
