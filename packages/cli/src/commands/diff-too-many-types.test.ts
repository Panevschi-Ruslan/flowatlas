import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verdictOf } from '@flowatlas/mcp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runCheck } from './check.js';
import { runDiff } from './diff.js';
import { CLIENT, CONTROLLER, makeCrossings, type Crossings } from './test-crossings.js';

/**
 * An answer that is one of so many shapes, alike down to the last type in
 * them, that no comparison gets to its end (R259). Nothing is known of whether
 * the two ends fit, which is news where one of them changed, and none where
 * both are what they were.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const SHAPES = 100;
const DEEP = 3;
let project: Crossings;

const LAST = `Leaf7x${DEEP - 1} { p7: string }`;
const CHOICE = [
  ...Array.from({ length: SHAPES }, (_, at) => at).flatMap((at) =>
    Array.from({ length: DEEP }, (_, step) => `interface Leaf${at}x${step} { ${step === DEEP - 1 ? `p${at}: string` : `next: Leaf${at}x${step + 1}`} }`),
  ),
  `type Leaves = ${Array.from({ length: SHAPES }, (_, at) => `Leaf${at}x0`).join(' | ')};`,
  '',
].join('\n');

beforeAll(async () => {
  project = makeCrossings('too-many-types');
  for (const [file, service] of [[CONTROLLER, 'catalog-api'], [CLIENT, 'storefront']] as const) {
    project.swap(file, 'interface Shelf {', `${CHOICE}\ninterface Shelf {\n  leaves: Leaves[];`);
    if (file === CONTROLLER) project.swap(file, 'left: 1 }', 'left: 1, leaves: [] }');
    project.git(service, 'commit', '-qam', 'many shapes');
    project.git(service, 'tag', '-f', 'v1');
  }
  await buildProject({ config: project.config });
}, 240_000);
beforeEach(() => project.reset());
afterAll(() => project.remove());

interface Judged {
  diff: string;
  large: string[];
  news: number;
  env: string;
  /** What is said of a crossing that was not compared, though both ends are what runs. */
  notes: string[];
}

const SAME: Judged = { diff: 'safe', large: [], news: 0, env: 'deployable', notes: [expect.stringMatching(/^1 crossing was not compared.*both ends are what runs now: `GET \/items\/\{?:?\w+\}?\/shelf response`/) as string] };

const judged = async (): Promise<Judged> => {
  const { report } = await runDiff('HEAD', undefined, { config: project.config }, quiet);
  const { sections } = await runCheck({ config: project.config, env: ['prod'], environ: {} }, quiet);
  const large = (report.spec?.uncompared ?? []).filter(({ behind }) => behind === 'large').map(({ field }) => field);
  const { verdict: env, notes } = sections[0]!.report.verdict;
  return { diff: verdictOf(report).verdict, large, news: report.contracts.new.length, env, notes: notes.filter((note) => note.includes('not compared')) };
};

describe('an answer with more types than are compared', { timeout: 240_000 }, () => {
  it('decides nothing where neither end is another than it was', async () => {
    expect(await judged()).toEqual(SAME);
    // Nor where only a line above it moved.
    project.swap(CLIENT, 'interface Shelf {', '// One.\n// Two.\ninterface Shelf {');
    expect(await judged()).toEqual(SAME);
  });

  it.each([
    ['two fields of a shape', ['interface Shelf {\n', '  row: string;\n  left: number;\n'], ['interface Shelf {\n', '  left: number;\n  row: string;\n']],
    ['two of the shapes', ['type Leaves = Leaf0x0 | Leaf1x0'], ['type Leaves = Leaf1x0 | Leaf0x0']],
  ])('decides nothing where %s are written the other way round', async (_name, from, to) => {
    for (const file of [CONTROLLER, CLIENT]) from.forEach((text, at) => project.swap(file, text, to[at]!));
    expect(await judged()).toEqual(SAME);
  });

  it.each([
    ['the types', (dir: string) => {
      const types = readFileSync(join(dir, CLIENT), 'utf8').split('\n').filter((line) => /^(?:interface Leaf\d|type Leaves)/.test(line));
      for (const line of types) project.swap(CLIENT, `${line}\n`, '');
      project.swap(CLIENT, 'interface Shelf {', "import type { Leaves } from './shapes.js';\ninterface Shelf {");
      writeFileSync(join(dir, 'storefront/src/shapes.ts'), `${types.map((line) => `export ${line}`).join('\n')}\n`);
    }],
    ['the call', (dir: string) => {
      renameSync(join(dir, CLIENT), join(dir, 'storefront/src/items.client.ts'));
      for (const name of readdirSync(join(dir, 'storefront/src'))) {
        const path = join(dir, 'storefront/src', name);
        writeFileSync(path, readFileSync(path, 'utf8').replaceAll('catalog.client', 'items.client'));
      }
    }],
  ] as const)('decides nothing where the file of %s is another', async (_name, move) => {
    try {
      move(project.root);
      expect(await judged()).toMatchObject({ diff: 'safe', large: [], env: 'deployable', notes: SAME.notes });
    } finally {
      for (const name of ['shapes.ts', 'items.client.ts']) rmSync(join(project.root, 'storefront/src', name), { force: true });
    }
  });

  it.each([
    ['the end that gives it', CONTROLLER],
    ['the end that reads it', CLIENT],
  ])('is not known where the last type in one shape is another at %s', async (_name, file) => {
    project.swap(file, LAST, LAST.replace('string', 'number'));
    expect(await judged()).toMatchObject({ diff: 'unknown', large: ['response'], news: 0, env: 'undecided', notes: [] });
  });
});
