import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckReport } from '@flowatlas/linker';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCheck, type CheckCommandOptions } from './check.js';
import { ALERTS, CLIENT, CONTROLLER, GIVER_EDITS, HARMLESS_EDITS, makeCrossings, SERVICE, TAKER_EDITS, UNREAD_EDITS, type Crossings } from './test-crossings.js';

/** `check --env` weighs the fields too (R241): what runs on the other side keeps reading and sending the old ones. */
let project: Crossings;
const quiet = { out(): void {}, err(): void {}, tty: false };

const check = async (options: Partial<CheckCommandOptions> = {}): Promise<{ report: CheckReport; exit: number; text: string }> => {
  const run = await runCheck({ config: project.config, env: ['prod'], environ: {}, ...options }, quiet);
  return { report: run.sections[0]!.report, exit: run.exitCode, text: run.text };
};
const inFile = (file: string): string => file.slice(file.indexOf('/') + 1);

beforeAll(() => {
  project = makeCrossings('check-fields');
}, 60_000);
beforeEach(() => project.reset());
afterAll(() => project.remove());

describe('check --env and the fields between two services', { timeout: 120_000 }, () => {
  const GIVER_NEEDS: Record<keyof typeof GIVER_EDITS, readonly [first: string, one: string, other: string]> = {
    'an event field renamed': ['consumers first', SERVICE, ALERTS],
    'an event field removed': ['consumers first', SERVICE, ALERTS],
    'a body field renamed': ['storefront first', CLIENT, CONTROLLER],
    'a body field newly required': ['storefront first', CLIENT, CONTROLLER],
    'an answer field renamed': ['storefront first', CONTROLLER, CLIENT],
    'an answer field removed': ['storefront first', CONTROLLER, CLIENT],
  };
  it.each(Object.entries(GIVER_EDITS))('is not deployable where %s and the other end runs as it was', async (name, edit) => {
    edit(project.swap);
    const { report, exit, text } = await check();
    expect([report.verdict.verdict, exit, report.verdict.reasons.length]).toEqual(['not deployable', 1, 1]);
    const [first, one, other] = GIVER_NEEDS[name as keyof typeof GIVER_EDITS];
    const reason = report.verdict.reasons[0]!;
    expect(reason.order).toMatch(new RegExp(`^${first}: .*, then catalog-api$`));
    expect([reason.at?.file, reason.other?.file]).toEqual([inFile(one), inFile(other)]);
    expect([reason.at?.line, reason.other?.line].every((line) => (line ?? 0) > 0)).toBe(true);
    expect(text).toContain(`(${reason.at!.service} ${reason.at!.file}:${reason.at!.line} ↔ ${reason.other!.service} ${reason.other!.file}:${reason.other!.line})\n    deploy ${reason.order}`);
  });

  const TAKER_NEEDS: Record<keyof typeof TAKER_EDITS, readonly [taker: string, file: string]> = {
    'an event field read by a new name': ['alerts-bot', ALERTS],
    'an event field newly required': ['alerts-bot', ALERTS],
    'a body field sent by a new name': ['storefront', CLIENT],
    'an answer field read by a new name': ['storefront', CLIENT],
  };
  it.each(Object.entries(TAKER_EDITS))('is not deployable where %s and what runs does not have it', async (name, edit) => {
    edit(project.swap);
    const { report, exit } = await check();
    expect([report.verdict.verdict, exit, report.verdict.reasons.length]).toEqual(['not deployable', 1, 1]);
    const [taker, file] = TAKER_NEEDS[name as keyof typeof TAKER_EDITS];
    const reason = report.verdict.reasons[0]!;
    expect(reason.order).toMatch(new RegExp(`^catalog-api first: .*, then ${taker}$`));
    expect([reason.at?.file, reason.other?.file]).toContain(inFile(file));
    expect(reason.at !== undefined && reason.other !== undefined).toBe(true);
  });

  it.each(Object.entries(HARMLESS_EDITS))('is deployable where %s', async (_name, edit) => {
    edit(project.swap);
    const { report, exit } = await check();
    expect([report.verdict.verdict, exit, report.verdict.undecided]).toEqual(['deployable', 0, []]);
  });

  it('is deployable where both ends ship, and not where only one of them does', async () => {
    GIVER_EDITS['an event field renamed'](project.swap);
    TAKER_EDITS['an event field read by a new name'](project.swap);
    expect((await check()).report.verdict.verdict).toBe('deployable');
    expect((await check({ service: ['catalog-api'] })).report.verdict.reasons.map((reason) => reason.code)).toEqual(['message-property-removed']);
    expect((await check({ service: ['alerts-bot'] })).report.verdict.reasons.map((reason) => reason.code)).toEqual(['message-property-read-unsent']);
  });

  it('is a finding of the SARIF log too, at both ends', async () => {
    GIVER_EDITS['an event field renamed'](project.swap);
    const { text } = await check({ format: 'sarif' });
    const results = (JSON.parse(text) as { runs: Array<{ results: Array<{ ruleId: string; level: string; message: { text: string }; relatedLocations?: unknown[] }> }> }).runs[0]!.results;
    expect(results.map((result) => [result.ruleId, result.level, result.relatedLocations?.length])).toEqual([['spec/message-property-removed', 'error', 1]]);
    expect(results[0]!.message.text).toContain('Deploy consumers first');
  });
});

describe('check --env where a field could not be compared', { timeout: 120_000 }, () => {
  it.each(Object.entries(UNREAD_EDITS))('is undecided for %s', async (_name, [edit, crossing]) => {
    edit(project.swap);
    const { report, exit, text } = await check();
    expect([report.verdict.verdict, exit, report.verdict.reasons]).toEqual(['undecided', 2, []]);
    expect(report.verdict.undecided.map((refusal) => refusal.reason)).toContain('not-compared');
    expect(text).toContain(crossing);
    // What was compared is there all the same.
    expect(report.diff?.spec).not.toBeNull();
    expect(text).toContain('moving: ');
  });

  it('is deployable, with a note, where the consumer handed the event on whole before too', async () => {
    project.swap(ALERTS, 'evt.sku', 'JSON.stringify(evt)');
    project.git('alerts-bot', 'commit', '-qam', 'whole');
    try {
      GIVER_EDITS['an event field removed'](project.swap);
      const { report } = await check({ pin: ['alerts-bot=HEAD'] });
      expect(report.verdict.verdict).toBe('deployable');
      expect(report.verdict.notes.join('\n')).toMatch(/is not known, now or before this deploy: .*sku` in alerts-bot src\/stock\.alerts\.ts:\d+/);
    } finally {
      project.git('alerts-bot', 'reset', '-q', '--hard', 'v1');
    }
  });

  it('never asks about a type nothing read before either, whatever changed beside it', async () => {
    UNREAD_EDITS['a body taken as any'][0](project.swap);
    project.git('catalog-api', 'commit', '-qam', 'any');
    const pin = { pin: ['catalog-api=HEAD'] };
    try {
      HARMLESS_EDITS['a line that touches no crossing'](project.swap);
      const far = await check(pin);
      expect(far.report.verdict.verdict).toBe('deployable');
      expect(far.report.verdict.notes.join('\n')).toMatch(/the fields of 1 crossing were not compared.*PATCH \/items\/\{id\}\/archive body/);
      project.swap(CONTROLLER, 'body.reason', 'body.why');
      expect((await check(pin)).report.verdict.verdict).toBe('deployable');
      project.reset();
      TAKER_EDITS['a body field sent by a new name'](project.swap);
      expect((await check(pin)).report.verdict.verdict).toBe('deployable');
    } finally {
      project.git('catalog-api', 'reset', '-q', '--hard', 'v1');
    }
  });

  it('says beside a reason what it could not compare', async () => {
    GIVER_EDITS['an event field renamed'](project.swap);
    UNREAD_EDITS['a body taken as any'][0](project.swap);
    const { report } = await check();
    expect([report.verdict.verdict, report.verdict.undecided]).toEqual(['not deployable', []]);
    expect(report.verdict.notes.join('\n')).toContain('not compared: ');
  });
});

describe('check --env and what is deployed', { timeout: 120_000 }, () => {
  it('compares with what runs, however old, and not with what came after', async () => {
    // The new name is on main of both; prod still runs the consumer of before.
    GIVER_EDITS['an event field renamed'](project.swap);
    TAKER_EDITS['an event field read by a new name'](project.swap);
    for (const service of ['catalog-api', 'alerts-bot']) project.git(service, 'commit', '-qam', 'renamed');
    try {
      expect((await check({ service: ['catalog-api'] })).report.verdict.verdict).toBe('not deployable');
      expect((await check({ service: ['catalog-api'], pin: ['alerts-bot=main'] })).report.verdict.verdict).toBe('deployable');
    } finally {
      for (const service of ['catalog-api', 'alerts-bot']) project.git(service, 'reset', '-q', '--hard', 'v1');
    }
  });

  it('is undecided for a commit that is not here, and names a consumer that runs nowhere', async () => {
    GIVER_EDITS['an event field renamed'](project.swap);
    const gone = await check({ pin: ['alerts-bot=v0'] });
    expect([gone.report.verdict.verdict, gone.report.verdict.undecided[0]?.reason]).toEqual(['undecided', 'ref-not-found']);
    const elsewhere = await check({ env: ['stage'], pin: ['catalog-api=v1', 'storefront=v1'] });
    expect([elsewhere.report.verdict.verdict, elsewhere.report.notDeployed]).toEqual(['deployable', ['alerts-bot']]);
    expect(elsewhere.text).toContain('not deployed in stage: alerts-bot');
  });

  it('is undecided for a --head no service has, and never "nothing to deploy"', async () => {
    const { report } = await check({ head: 'no-such-branch' });
    expect([report.verdict.verdict, report.verdict.undecided[0]?.reason]).toEqual(['undecided', 'head-not-found']);
  });

  it('reads what runs again where the kept graph of it is of an earlier version', async () => {
    await check();
    const kept = join(project.root, '.flowatlas/cache');
    // As an earlier one left it: another version, and the consumer reading another field.
    for (const sha of readdirSync(kept)) {
      const meta = JSON.parse(readFileSync(join(kept, sha, 'meta.json'), 'utf8')) as Record<string, unknown>;
      writeFileSync(join(kept, sha, 'meta.json'), JSON.stringify({ ...meta, flowatlasVersion: '0.8.1' }));
      if (meta['service'] !== 'alerts-bot') continue;
      const graph = join(kept, sha, 'graph.json');
      writeFileSync(graph, readFileSync(graph, 'utf8').replaceAll('sku', 'old'));
    }
    GIVER_EDITS['an event field renamed'](project.swap);
    expect((await check()).report.verdict.verdict).toBe('not deployable');
  });
});
