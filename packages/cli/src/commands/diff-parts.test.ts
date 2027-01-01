import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verdictOf } from '@flowatlas/mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runDiff } from './diff.js';
import { CONTROLLER, makeCrossings, type Crossings } from './test-crossings.js';

/** An answer whose type is made of two parts is compared as one written out is (R257). */
const quiet = { out(): void {}, err(): void {}, tty: false };
let project: Crossings;

beforeAll(async () => {
  project = makeCrossings('diff-parts');
  const kit = join(project.root, 'catalog-api/node_modules/shelf-kit');
  mkdirSync(kit, { recursive: true });
  writeFileSync(join(kit, 'package.json'), '{"name":"shelf-kit","version":"1.0.0","types":"index.d.ts"}');
  writeFileSync(join(kit, 'index.d.ts'), 'export interface Row { row: string }\nexport interface Case { row: string }\n');
  project.swap(CONTROLLER, 'interface Shelf {\n  row: string;\n  left: number;\n}\n', "import type { Case, Row } from 'shelf-kit';\n\ninterface Own {\n  row: string;\n}\ntype Shelf = Own & { left: number };\n");
  project.git('catalog-api', 'add', 'src');
  project.git('catalog-api', 'commit', '-qm', 'an answer of two parts');
  await buildProject({ config: project.config });
}, 120_000);
afterAll(() => project.remove());

const diffed = async (edit: (swap: Crossings['swap']) => void) => {
  project.reset();
  edit(project.swap);
  const { report } = await runDiff('HEAD', undefined, { config: project.config }, quiet);
  const { verdict, because } = verdictOf(report);
  return { verdict, because: because.join(' '), changes: (report.spec?.changes ?? []).map(({ kind, field }) => `${kind} ${field}`) };
};

describe('a diff of a type made of two parts', { timeout: 240_000 }, () => {
  it('is safe with nothing changed in it', async () => {
    expect(await diffed((swap) => swap(CONTROLLER, 'left: 1 }', 'left: 1 };'))).toMatchObject({ verdict: 'safe', changes: [] });
  });

  it('names a field that is gone from the part written in place', async () => {
    const found = await diffed((swap) => {
      swap(CONTROLLER, 'Own & { left: number }', 'Own & { rest: number }');
      swap(CONTROLLER, 'left: 1', 'rest: 1');
    });
    expect(found.verdict).toBe('unsafe');
    expect(found.changes).toEqual(expect.arrayContaining(['response-property-removed response.left']));
  });

  it('names a field that changed in the part with a name', async () => {
    const found = await diffed((swap) => {
      swap(CONTROLLER, 'interface Own {\n  row: string;', 'interface Own {\n  row: number;');
      swap(CONTROLLER, 'row: id', 'row: 1');
    });
    expect(found.verdict).toBe('unsafe');
  });

  it('is unknown where a part is of a package that is not read, and was not before', async () => {
    const found = await diffed((swap) => swap(CONTROLLER, 'Own & { left', 'Row & { left'));
    expect(found.verdict).toBe('unknown');
    expect(found.because).toContain('GET /items/{id}/shelf response');
  });
});
