import { join, resolve } from 'node:path';
import { HINTS_DIFFER, HINTS_DIFFER_UNLISTED } from '@flowatlas/core';
import { DbHandle } from '@flowatlas/mcp';
import { describe, expect, it } from 'vitest';
import { cantFollowReport, renderCantFollowText } from '../doctor/cant-follow.js';
import { kindHint } from '../doctor/hints.js';
import { parseDoctorReport } from '../doctor/schema.js';
import { EACH_ITS_OWN, overviewOf } from '../overview/overview.js';
import { buildTestProject } from '../test-graph.js';
import { packCantFollow } from '../visualise/cant-follow.js';
import { runCantFollowCommand, runDoctorCommand } from './doctor.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
const CONFIG = join(ROOT, 'fixtures', 'cant-follow', 'flowatlas.config.json');

const quiet = { out(): void {}, err(): void {}, tty: false };

describe('doctor --unresolved', () => {
  it('accounts for every place the report counts, no more and no fewer', () => {
    const { report: doctor } = runDoctorCommand({ config: CONFIG }, quiet);
    const { report } = runCantFollowCommand({ config: CONFIG }, quiet);
    expect(report.total).toEqual({ rows: doctor.unresolved.rows, sites: doctor.unresolved.sites });
    expect(report.causes.reduce((sum, cause) => sum + cause.sites, 0)).toBe(report.total.sites);
    parseDoctorReport(doctor);
  });

  it('leads with the packages nobody installed, each with places to open', () => {
    const { report, text } = runCantFollowCommand({ config: CONFIG }, quiet);
    const [first] = report.causes;
    expect(first?.cause).toBe('module-not-installed');
    expect(first?.packages[0]).toMatchObject({ package: '@shopkit/mailer', sites: 7 });
    expect(first?.packages[0]?.samples[0]).toMatchObject({ service: 'storefront', file: 'src/notify/notify.service.ts' });
    expect(text).toContain('module-not-installed:@shopkit/mailer: 7 places');
    expect(text).toContain('storefront/src/notify/notify.service.ts:19');
  });

  it('names every cause the fixture was written to show', () => {
    const { report } = runCantFollowCommand({ config: CONFIG, top: '50' }, quiet);
    expect(report.causes.map((cause) => cause.cause).sort()).toEqual([
      'any-typed',
      'callback-param',
      'dynamic-member',
      'import-unresolved',
      'interface-type',
      'module-not-installed',
      're-export-missing',
      'untyped-parameter',
    ]);
  });

  it('says what it cut, and narrows to a package', () => {
    const cut = runCantFollowCommand({ config: CONFIG, top: '2' }, quiet);
    expect(cut.report.truncated?.causes).toBe(6);
    expect(cut.text).toMatch(/6 more causes and 3 more packages; --top 4 lists more/);
    const ledger = runCantFollowCommand({ config: CONFIG, package: '@shopkit/ledger', json: true }, quiet);
    expect(JSON.parse(ledger.text)).toMatchObject({ package: '@shopkit/ledger', total: { sites: 4 } });
  });
});

describe('a cause whose rows say what to do themselves', () => {
  const row = (line: number, hint: string) => ({ service: 'orders', file: 'app/models.py', line, reason: 'dynamic-table-name', level: 'action' as const, sites: 1, message: `m${line}`, hint });
  const same = [row(1, 'Name the table of Refund.'), row(5, 'Name the table of Refund.')];
  const differing = [row(1, 'Name the table of Refund.'), row(5, 'Name the table of Fee.')];

  it('is told at each place by doctor --unresolved where they differ, and once where they agree', () => {
    const linesOf = (rows: typeof same): string[] => renderCantFollowText(cantFollowReport(rows)).split('\n').filter((line) => /Name the table|differs/.test(line)).map((line) => line.trim());
    expect(linesOf(same)).toEqual(['Name the table of Refund.']);
    expect(linesOf(differing)).toEqual([HINTS_DIFFER, '↳ Name the table of Refund.', '↳ Name the table of Fee.']);
  });

  it('is told by no place where doctor --unresolved --samples 0 lists none', () => {
    const text = renderCantFollowText(cantFollowReport(differing, { samples: 0 }));
    expect(text).toContain(HINTS_DIFFER_UNLISTED);
    expect(text).not.toContain(HINTS_DIFFER);
    expect(text).not.toContain('Name the table');
  });

  it('is told at each place on the page, and by none where the rows kept no place', () => {
    const causeOf = (rows: ReadonlyArray<(typeof same)[number] & { meta?: Record<string, unknown> }>) => packCantFollow(rows.map((each) => ({ ...each, node: null })), new Map()).cantFollow!.causes[0]!;
    const placesOf = (rows: typeof same) => causeOf(rows).p[0]!.x.map((place) => place[5]);
    expect(placesOf(same)).toEqual([undefined, undefined]);
    expect(placesOf(differing)).toEqual(['Name the table of Refund.', 'Name the table of Fee.']);
    expect(causeOf(differing).h).toBe(HINTS_DIFFER);
    expect(causeOf(differing.map((each) => ({ ...each, meta: { causes: [{ cause: each.reason, sites: 4, samples: [] }] } }))).h).toBe(HINTS_DIFFER_UNLISTED);
  });

  it('is told by the report only where it is true of every row, since it lists no place', () => {
    const hintOf = (name: string, unresolved: typeof same): string | undefined => {
      const { db, dbPath } = buildTestProject(name, { unresolved });
      const handle = new DbHandle({ dbPath });
      try {
        return overviewOf(db, handle).notRead.causes.find(({ cause }) => cause === 'dynamic-table-name')?.hint;
      } finally {
        handle.close();
        db.close();
      }
    };
    expect(hintOf('hints-same', same)).toBe('Name the table of Refund.');
    const typescript = differing.map((each) => ({ ...each, service: 'pay', file: 'src/models.ts' }));
    expect(hintOf('hints-typescript', typescript)).toBe(kindHint('dynamic-table-name'));
    // What the reason says in general names forms of TypeScript, which a Python service has none of.
    expect(hintOf('hints-python', differing)).toBe(EACH_ITS_OWN);
    expect(hintOf('hints-both', [...typescript, ...differing])).toBe(EACH_ITS_OWN);
    // A Python row of another cause says nothing about this one.
    expect(hintOf('hints-beside', [...typescript, { ...differing[0]!, reason: 'sql-parse-failed' }])).toBe(kindHint('dynamic-table-name'));
  });
});
