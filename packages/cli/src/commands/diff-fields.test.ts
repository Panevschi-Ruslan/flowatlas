import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDiff, verdictOf } from '@flowatlas/mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SarifLog } from '../sarif/types.js';
import { buildProject } from './build.js';
import { runDiff, type DiffOptions, type DiffRun } from './diff.js';
import { CONTROLLER, GIVER_EDITS, HARMLESS_EDITS, makeCrossings, TAKER_EDITS, UNREAD_EDITS, type Crossings } from './test-crossings.js';

/**
 * A renamed field breaks who reads it as a renamed route does, so a diff
 * compares the fields whether or not they were asked for, and its verdict
 * weighs them wherever it is said (R240).
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
let project: Crossings;

beforeAll(async () => {
  project = makeCrossings('diff-fields');
  await buildProject({ config: project.config });
}, 120_000);
afterAll(() => project.remove());

type Edit = (swap: Crossings['swap']) => void;

const diffed = async (edit: Edit, options: DiffOptions = {}): Promise<DiffRun> => {
  project.reset();
  edit(project.swap);
  return runDiff('HEAD', undefined, { config: project.config, ...options }, quiet);
};
/** What `what_changed` says of the document the diff left. */
const said = (): string => {
  const read = readDiff(join(project.root, '.flowatlas/graph.db'));
  if ('error' in read) throw new Error(read.error);
  return verdictOf(read.report).verdict;
};
/** The rules of a SARIF log's results, but for its notes. */
const rulesIn = (text: string): string[] => {
  const [run] = (JSON.parse(text) as SarifLog).runs;
  return [...new Set((run?.results ?? []).filter(({ level }) => level !== 'note').map(({ ruleId, level }) => `${level} ${ruleId}`))].sort();
};

/** For each edit: what the SARIF holds with --spec, and which of the two gates fails on it. */
const FELT: Record<keyof typeof GIVER_EDITS | keyof typeof TAKER_EDITS, { sarif: string[]; contractBreak: number; apiBreak: number }> = {
  'an event field renamed': { sarif: ['error spec/message-property-removed'], contractBreak: 0, apiBreak: 1 },
  'an event field removed': { sarif: ['error spec/message-property-removed'], contractBreak: 0, apiBreak: 1 },
  'a body field renamed': { sarif: ['error missing_required', 'error spec/request-property-added-required', 'warning spec/request-property-removed'], contractBreak: 1, apiBreak: 1 },
  'a body field newly required': { sarif: ['error missing_required', 'error spec/request-property-added-required'], contractBreak: 1, apiBreak: 1 },
  'an answer field renamed': { sarif: ['error missing_required', 'warning spec/response-property-removed'], contractBreak: 1, apiBreak: 0 },
  'an answer field removed': { sarif: ['error missing_required', 'warning spec/response-property-removed'], contractBreak: 1, apiBreak: 0 },
  'an event field read by a new name': { sarif: ['error spec/message-property-read-unsent'], contractBreak: 0, apiBreak: 1 },
  'an event field newly required': { sarif: ['error spec/message-property-read-unsent'], contractBreak: 0, apiBreak: 1 },
  'a body field sent by a new name': { sarif: ['error missing_required'], contractBreak: 1, apiBreak: 0 },
  'an answer field read by a new name': { sarif: ['error missing_required', 'warning spec/response-property-read-unsent'], contractBreak: 1, apiBreak: 0 },
};

describe('a diff nobody asked for fields', { timeout: 240_000 }, () => {
  it.each(Object.entries({ ...GIVER_EDITS, ...TAKER_EDITS }))('is not safe of %s, in each place that says so', async (_what, edit) => {
    const plain = await diffed(edit);
    expect([verdictOf(plain.report).verdict, said()]).toEqual(['unsafe', 'unsafe']);
    // What a client reads of an answer is not always read here: such a change is one to check, and the contract is what breaks.
    const { errors = -1, warnings = -1 } = plain.report.spec?.summary ?? {};
    expect(plain.text).toContain(`## API changes\n\nFields of bodies, answers and events compared: ${errors} breaking, ${warnings} to check.`);
    expect(plain.text.includes('lists each.')).toBe(errors + warnings > 0);
    const comment = await diffed(edit, { format: 'comment' });
    expect(comment.text).toContain('Verdict: **unsafe**');
    expect(comment.text).toContain(errors > 0 ? 'a consumer here feel' : warnings > 0 ? `${warnings} to check` : 'none to check');
    // Asked for, each is listed; what was found is the same.
    const listed = await diffed(edit, { spec: true });
    expect(listed.report.spec).toEqual(plain.report.spec);
    expect(listed.text).toContain('Fields of bodies, answers and events compared:');
    expect(listed.text.includes('| level | change | operation |')).toBe((plain.report.spec?.changes.length ?? 0) > 0);
  });

  it.each(Object.entries({ ...GIVER_EDITS, ...TAKER_EDITS }))('gates and marks %s', async (what, edit) => {
    const { sarif, contractBreak, apiBreak } = FELT[what as keyof typeof FELT];
    const contract = await diffed(edit, { failOnContractBreak: true, format: 'sarif' });
    expect(contract.exitCode).toBe(contractBreak);
    // Without --spec the log holds the contracts alone.
    expect(rulesIn(contract.text)).toEqual(sarif.filter((rule) => !rule.includes('spec/')));
    const api = await diffed(edit, { failOnApiBreak: true, format: 'sarif' });
    expect(api.exitCode).toBe(apiBreak);
    expect(rulesIn(api.text)).toEqual(sarif);
  });

  it.each(Object.entries(HARMLESS_EDITS))('stays safe of %s, and says the fields were compared', async (_what, edit) => {
    const { report, text, exitCode } = await diffed(edit, { failOnContractBreak: true, failOnApiBreak: false });
    expect([verdictOf(report).verdict, said(), exitCode]).toEqual(['safe', 'safe', 0]);
    expect(text).toContain('## API changes\n\nFields of bodies, answers and events compared: 0 breaking, 0 to check.\n');
  });

  it('says of a removed body field that callers still send it, and does not call it a break', async () => {
    const { report, text, exitCode } = await diffed(
      (swap) => {
        swap(CONTROLLER, '  reason: string;', '  note?: string;');
        swap(CONTROLLER, 'body.reason', "body.note ?? ''");
      },
      { failOnContractBreak: true },
    );
    expect([verdictOf(report).verdict, exitCode]).toEqual(['safe', 0]);
    expect(verdictOf(report).because.join(' ')).toContain('1 API change to check');
    expect(text).toContain('compared: 0 breaking, 1 to check.');
    expect(report.spec?.changes[0]?.use?.verdict).toContain('it lands nowhere, or is refused');
  });

  it.each(Object.entries(UNREAD_EDITS))('is unknown of %s, and names what was not compared', async (_what, [edit, crossing]) => {
    const { report, text } = await diffed(edit);
    const { verdict, because } = verdictOf(report);
    expect([verdict, said()]).toEqual(['unknown', 'unknown']);
    expect(because.join(' ')).toContain(`could not be compared, since a type is no longer read: \`${crossing}\``);
    expect(text).toContain(`Not compared: \`${crossing}\`, not read in head.`);
  });

  it('reads the document 0.8.1 wrote without --spec: unknown where a crossing changed, safe where none did', async () => {
    // As 0.8.1 wrote it: no `config`, and `spec` null.
    const older = ({ config: _config, ...report }: DiffRun['report']): object => ({ ...report, spec: null });
    const renamed = await diffed(GIVER_EDITS['an event field renamed']);
    writeFileSync(renamed.file, JSON.stringify(older(renamed.report)));
    expect(said()).toBe('unknown');
    const untouched = await diffed(HARMLESS_EDITS['a line that touches no crossing']);
    writeFileSync(untouched.file, JSON.stringify(older(untouched.report)));
    expect(said()).toBe('safe');
  });
});
