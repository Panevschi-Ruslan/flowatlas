import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { checkChangeAnswer, verdictOf, type ChangeCheck } from '@flowatlas/mcp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EXIT } from '../exit.js';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { runCheck } from './check.js';
import { runDiff } from './diff.js';
import { CLIENT, CONTROLLER, makeCrossings, type Crossings } from './test-crossings.js';

/** Several requests of one service to one route, some with a body that is read and some without: each is held against itself (R243). */
const quiet = { out(): void {}, err(): void {}, tty: false };
let project: Crossings;

const URL = "`${this.config.get('CATALOG_API_URL')}/items/${id}/archive`";
const request = (name: string, body: string): string => `  async ${name}(id: string, any: string): Promise<void> {\n    await firstValueFrom(this.http.patch(${URL}, ${body}));\n  }\n`;
const READ = '{ reason: any }';
const EMPTY = '{}';
const UNREAD = 'JSON.parse(any)';
const [WITH_READ, WITH_EMPTY, WITH_UNREAD, ALSO_UNREAD] = [request('one', READ), request('two', EMPTY), request('three', UNREAD), request('four', UNREAD)];

beforeAll(async () => {
  project = makeCrossings('same-callers');
  project.swap(CLIENT, '  async archive(', `${WITH_READ}${WITH_EMPTY}${WITH_UNREAD}${ALSO_UNREAD}  async archive(`);
  project.git('storefront', 'commit', '-qam', 'more callers');
  project.git('storefront', 'tag', '-f', 'v1');
  await buildProject({ config: project.config });
}, 120_000);
beforeEach(() => project.reset());
afterAll(() => project.remove());

/** The verdict, and each body the change is blamed for not reading, by the function that sends it. */
const judged = async (): Promise<{ verdict: string; lost: string[]; isNew: boolean[] }> => {
  const { report } = await runDiff('HEAD', undefined, { config: project.config }, quiet);
  const lost = (report.spec?.uncompared ?? []).filter(({ side, field }) => side === 'head' && field === 'body');
  return { verdict: verdictOf(report).verdict, lost: lost.map(({ line }) => String(line)), isNew: lost.map(({ isNew }) => isNew === true) };
};

describe('a diff of callers of which some send what is not read', { timeout: 240_000 }, () => {
  it('is safe where nothing changed', async () => {
    expect(await judged()).toEqual({ verdict: 'safe', lost: [], isNew: [] });
  });

  it.each([
    ['moved to other lines', (swap: Crossings['swap']) => swap(CLIENT, WITH_READ, `  // One.\n  // Two.\n  // Three.\n${WITH_READ}`)],
    ['in another order', (swap: Crossings['swap']) => {
      swap(CLIENT, WITH_READ, '');
      swap(CLIENT, ALSO_UNREAD, `${ALSO_UNREAD}${WITH_READ}`);
    }],
    ['of another name', (swap: Crossings['swap']) => swap(CLIENT, 'async three(', 'async third(')],
    ['all of another name', (swap: Crossings['swap']) => ['one', 'two', 'three', 'four'].forEach((name) => swap(CLIENT, `async ${name}(`, `async ${name}Now(`))],
    ['of which one that was not read is gone', (swap: Crossings['swap']) => swap(CLIENT, WITH_UNREAD, '')],
    ['of which one that was read is gone', (swap: Crossings['swap']) => swap(CLIENT, WITH_READ, '')],
  ])('blames no caller for callers %s', async (_name, edit) => {
    edit(project.swap);
    expect((await judged()).lost).toEqual([]);
  });

  it.each([
    ['was read', WITH_READ, 'one'],
    ['was empty', WITH_EMPTY, 'two'],
  ])('names the one whose body %s and is not now', async (_name, was, name) => {
    project.swap(CLIENT, was, request(name, UNREAD));
    const { verdict, lost, isNew } = await judged();
    expect([verdict, lost.length, isNew]).toEqual(['unknown', 1, [false]]);
    const { sections } = await runCheck({ config: project.config, env: ['prod'], environ: {} }, quiet);
    expect(sections[0]!.report.verdict.undecided.map(({ reason }) => reason)).toEqual(['not-compared']);
  });

  it('names it where the others moved too', async () => {
    project.swap(CLIENT, WITH_READ, `  // One.\n  // Two.\n${request('one', UNREAD)}`);
    expect((await judged()).lost).toHaveLength(1);
  });

  it('names one that is new and not read, as new', async () => {
    project.swap(CLIENT, WITH_READ, `${request('five', UNREAD)}${WITH_READ}`);
    const { lost, isNew } = await judged();
    expect([lost.length, isNew]).toEqual([1, [true]]);
  });
});

describe('a diff of calls whose finding was there before', { timeout: 240_000 }, () => {
  const TWO_EMPTY = `  async twice(id: string): Promise<void> {\n${`    await firstValueFrom(this.http.patch(${URL}, {}));\n`.repeat(2)}  }\n`;
  const ONE_EMPTY = request('twice', EMPTY).replace(', any: string', '');

  beforeAll(() => {
    project.reset();
    project.swap(CLIENT, WITH_EMPTY, `${WITH_EMPTY}${TWO_EMPTY}`);
    project.git('storefront', 'commit', '-qam', 'two calls that send nothing');
    project.git('storefront', 'tag', '-f', 'v1');
  });
  afterAll(() => {
    project.git('storefront', 'reset', '-q', '--hard', 'HEAD~1');
    project.git('storefront', 'tag', '-f', 'v1');
  });

  const counted = async (): Promise<{ verdict: string; new: number; fixed: number; preexisting: number }> => {
    const { report } = await runDiff('HEAD', undefined, { config: project.config }, quiet);
    const { contracts } = report;
    return { verdict: verdictOf(report).verdict, new: contracts.new.length, fixed: contracts.fixed.length, preexisting: contracts.preexisting.length };
  };

  it('is safe where they only moved, and says so to who deploys', async () => {
    project.swap(CLIENT, WITH_READ, `  // One.\n  // Two.\n${WITH_READ}`);
    expect(await counted()).toEqual({ verdict: 'safe', new: 0, fixed: 0, preexisting: 3 });
    const { sections } = await runCheck({ config: project.config, env: ['prod'], environ: {} }, quiet);
    expect(sections[0]!.report.verdict.reasons).toEqual([]);
  });

  it('has one that is gone, and one that is new, though the others moved', async () => {
    project.swap(CLIENT, TWO_EMPTY, `  // One.\n${ONE_EMPTY}`);
    expect(await counted()).toMatchObject({ new: 0, fixed: 1, preexisting: 2 });
    project.reset();
    project.swap(CLIENT, WITH_READ, `${request('zero', EMPTY)}${WITH_READ}`);
    expect(await counted()).toEqual({ verdict: 'unsafe', new: 1, fixed: 0, preexisting: 3 });
  });

  it('takes a function that was there and sent nothing for no other name of the one that is gone', async () => {
    const still = `  async archive(id: string, reason: string): Promise<void> {\n    await this.items();\n  }\n`;
    const text = readFileSync(join(project.root, CLIENT), 'utf8');
    const archive = text.slice(text.indexOf('  async archive('), text.lastIndexOf('}'));
    project.swap(CLIENT, archive, still);
    project.git('storefront', 'commit', '-qam', 'one that sends nothing');
    try {
      project.swap(CLIENT, still, '');
      project.swap(CLIENT, WITH_EMPTY, request('archive', EMPTY));
      expect(await counted()).toEqual({ verdict: 'unsafe', new: 1, fixed: 1, preexisting: 2 });
    } finally {
      project.reset();
      project.git('storefront', 'reset', '-q', '--hard', 'HEAD~1');
    }
  });

  it('is safe where the method that serves the route has another name and the calls moved by a line', async () => {
    project.swap(CONTROLLER, '  archive(', '  putAway(');
    project.swap(CLIENT, WITH_READ, `  // One.\n${WITH_READ}`);
    expect(await counted()).toEqual({ verdict: 'safe', new: 0, fixed: 0, preexisting: 3 });
  });

  it.each([
    ['was fixed', `${request('one', EMPTY)}${request('two', READ)}`],
    ['is gone', `${request('five', EMPTY)}${WITH_READ}`],
    ['was fixed, in the other order', `${request('two', READ)}${request('one', EMPTY)}`],
  ])('takes a break in one function for no break in another that %s', async (_name, now) => {
    project.swap(CLIENT, `${WITH_READ}${WITH_EMPTY}`, now);
    expect(await counted()).toEqual({ verdict: 'unsafe', new: 1, fixed: 1, preexisting: 2 });
    for (const options of [{}, { base: 'HEAD' }]) {
      const checked = (await checkWorkingTree(loadConfig(project.config), options)) as ChangeCheck;
      expect((checkChangeAnswer(checked, { maxNodes: 20 }) as { verdict?: string }).verdict).toBe('unsafe');
    }
    const { exitCode } = await runDiff('HEAD', undefined, { config: project.config, failOnContractBreak: true }, quiet);
    expect(exitCode).toBe(EXIT.failed);
  });
});

describe('a diff of callers that are easily taken for one another', { timeout: 240_000 }, () => {
  const both = (...bodies: string[]): string =>
    `  async both(id: string, any: string): Promise<void> {\n${bodies.map((body) => `    await firstValueFrom(this.http.patch(${URL}, ${body}));\n`).join('')}  }\n`;
  const dated = (name: string): string => request(name, UNREAD).replace('any: string', 'any: string, at: Date');
  const [TWO_IN_ONE, READ_FIRST, DATED] = [both(UNREAD, READ), request('sixth', READ), dated('seventh')];

  beforeAll(() => {
    project.reset();
    project.swap(CLIENT, '  async archive(', `${TWO_IN_ONE}${READ_FIRST}${DATED}  async archive(`);
    project.git('storefront', 'commit', '-qam', 'callers that are alike');
    project.git('storefront', 'tag', '-f', 'v1');
  });

  it.each([
    ['nothing changed', TWO_IN_ONE, { verdict: 'safe', lost: 0 }],
    ['the one that was not read is gone', both(READ), { verdict: 'safe', lost: 0 }],
    // Which of the two is left is not known: the one that was read may be the one that is not now.
    ['only one that is not read is left', both(UNREAD), { verdict: 'unknown', lost: 1 }],
    ['neither is read', both(UNREAD, UNREAD), { verdict: 'unknown', lost: 1 }],
  ])('says what is known of two in one function where %s', async (_name, now, expected) => {
    project.swap(CLIENT, TWO_IN_ONE, now);
    const { verdict, lost } = await judged();
    expect({ verdict, lost: lost.length }).toEqual(expected);
  });

  it.each([
    ['where the one that was read was', dated('eighth')],
    ['where the other was', `  // One.\n  // Two.\n  // Three.\n${dated('eighth')}`],
  ])('does not say which of two is left under another name, %s', async (_name, left) => {
    // It takes what the one that was not read took, and may be the other with one more parameter.
    project.swap(CLIENT, `${READ_FIRST}${DATED}`, left);
    const { verdict, lost } = await judged();
    expect({ verdict, lost: lost.length }).toEqual({ verdict: 'unknown', lost: 1 });
  });

  it('blames none of another name for being where another was, where what it takes tells it', async () => {
    project.swap(CLIENT, `${READ_FIRST}${DATED}`, `${dated('later')}${request('sooner', READ)}`);
    expect(await judged()).toEqual({ verdict: 'safe', lost: [], isNew: [] });
  });
});
