import { verdictOf } from '@flowatlas/mcp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCheck } from './check.js';
import { runDiff } from './diff.js';
import { ALERTS, CLIENT, CONTROLLER, makeCrossings, SERVICE, type Crossings } from './test-crossings.js';

/**
 * A change far down in a type, and one behind the place where its reading
 * ends (R259): `diff` never says `safe` for it, nor `check --env`
 * `deployable`. What is said at each step of a line of types is in
 * `report/behind-ends.test.ts`.
 */
let project: Crossings;
const quiet = { out(): void {}, err(): void {}, tty: false };

const FAR = Array.from({ length: 12 }, (_, at) => `interface Far${at + 1} {\n  farAt${at + 1}: string;\n${at < 11 ? `  next: Far${at + 2};\n` : ''}}\n`).join('');
const NEAR = 'type Near = { a: { b: { c: { d: { nearAt5: string } } } } };\n';
/** Ends by itself, one step after what is followed of a generic that leads to itself. */
const COUNTED = "interface Last {\n  lastAt: string;\n}\ninterface Counted<T extends unknown[]> {\n  at: T['length'] extends 14 ? Last : null;\n  next: T['length'] extends 14 ? null : Counted<[...T, 0]>;\n}\n";
const TYPES = `${FAR}${NEAR}${COUNTED}interface All {\n  far: Far1;\n  near: Near;\n  counted: Counted<[]>;\n}\n`;

beforeAll(() => {
  project = makeCrossings('cut-behind');
  const { swap } = project;
  for (const [file, before] of [[CONTROLLER, "@Controller('items')"], [CLIENT, '@Injectable()']] as const) swap(file, before, `${TYPES}\n${before}`);
  swap(CONTROLLER, "  @Patch(':id/archive')", "  @Post(':id/all')\n  all(@Param('id') id: string, @Body() body: All): void {\n    this.items.take(id, body.far.farAt1.length);\n  }\n\n  @Patch(':id/archive')");
  swap(CLIENT, '  async item(', "  async all(id: string, body: All): Promise<void> {\n    await firstValueFrom(this.http.post(`${this.config.get('CATALOG_API_URL')}/items/${id}/all`, body));\n  }\n\n  async item(");
  swap(SERVICE, "{ type: 'STOCK_LOW', sku, remaining }", "{ type: 'STOCK_LOW', sku, remaining, at: { b: { c: { d: { shelfAt5: sku } } } } }");
  swap(ALERTS, '  remaining?: number;', '  remaining?: number;\n  at?: { b: { c: { d: { shelfAt5: string } } } };');
  for (const service of ['catalog-api', 'storefront', 'alerts-bot']) {
    project.git(service, 'commit', '-qam', 'deep types');
    project.git(service, 'tag', '-f', 'v1');
  }
}, 60_000);
beforeEach(() => project.reset());
afterAll(() => project.remove());

const answers = async () => {
  const { report } = await runDiff('HEAD', undefined, { config: project.config }, quiet);
  const { sections } = await runCheck({ config: project.config, env: ['prod'], environ: {} }, quiet);
  return { diff: verdictOf(report), check: sections[0]!.report.verdict };
};
const inFile = (file: string): string => file.slice(file.indexOf('/') + 1);

const NEAR_CHANGED = ['nearAt5: string', 'nearAt5: number'] as const;
const LAST_CHANGED = ['  lastAt: string;', '  lastAt: number;'] as const;

describe('a change far down in what crosses (R259)', { timeout: 240_000 }, () => {
  it.each([
    ['a new required field at the sixth step', CONTROLLER, '  farAt6: string;', '  farAt6: string;\n  more: string;'],
    ['a new required field at the eighth step', CONTROLLER, '  farAt8: string;', '  farAt8: string;\n  more: string;'],
    ['another type at the eleventh step', CONTROLLER, '  farAt11: string;', '  farAt11: number;'],
    ['another type at the eleventh step that is sent', CLIENT, '  farAt11: string;', '  farAt11: number;'],
    ['a field no longer sent at the twelfth step', CLIENT, '  farAt12: string;\n', ''],
  ])('breaks the other end, and is said to: %s', async (_what, file, from, to) => {
    project.swap(file, from, to);
    const { diff, check } = await answers();
    expect([diff.verdict, check.verdict]).toEqual(['unsafe', 'not deployable']);
    expect(diff.because[0]).toContain('far.next.next.next');
  });

  it.each([
    ['nested in place, at the end that takes it', CONTROLLER, ...NEAR_CHANGED, '/all body.near.a.b', 'All'],
    ['nested in place, at the end that sends it', CLIENT, ...NEAR_CHANGED, '/all body.near.a.b', 'All'],
    ['of a generic, at the end that takes it', CONTROLLER, ...LAST_CHANGED, '/all body.counted.next.next', 'Counted<'],
    ['of a generic, at the end that sends it', CLIENT, ...LAST_CHANGED, '/all body.counted.next.next', 'Counted<'],
    ['nested in an event that is sent', SERVICE, 'shelfAt5: sku', 'shelfAt5: 5', ' payload.at.b.c', 'a shape written in place'],
  ])('is not known behind the end of a reading, with the type and the place it ends at: %s', async (_what, file, from, to, place, type) => {
    project.swap(file, from, to);
    const { diff, check } = await answers();
    expect([diff.verdict, check.verdict]).toEqual(['unknown', 'undecided']);
    for (const said of [diff.because[0], check.undecided[0]?.message]) {
      expect(said).toContain(place);
      expect(said).toMatch(type.startsWith('a ') ? `the reading of ${type} ends` : `the reading of \`${type}`);
      expect(said).toContain(inFile(file));
    }
  });

  it('is safe where nothing in it changed but order and comments, and what moved', async () => {
    for (const file of [CONTROLLER, CLIENT]) {
      project.swap(file, '{ nearAt5: string }', '{ /* The fifth. */ nearAt5: string }');
      project.swap(file, '  far: Far1;\n  near: Near;\n', '  near: Near;\n  far: Far1;\n');
      project.swap(file, 'interface Last {\n  lastAt: string;\n}\n', '');
      project.swap(file, 'interface All {', 'interface Final {\n  /** Here now. */\n  lastAt: string;\n}\ninterface All {');
      project.swap(file, '14 ? Last', '14 ? Final');
    }
    const { diff, check } = await answers();
    expect([diff.verdict, diff.because, check.verdict, check.undecided]).toEqual(['safe', expect.anything(), 'deployable', []]);
  });

  it('is safe where both ends changed to the same', async () => {
    for (const file of [CONTROLLER, CLIENT]) project.swap(file, ...NEAR_CHANGED);
    expect((await answers()).diff.verdict).toBe('safe');
  });
});
