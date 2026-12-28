import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isUntouchedSince } from './untouched.js';

describe('isUntouchedSince', () => {
  let top: string;
  let since: number;

  beforeEach(async () => {
    top = mkdtempSync(join(tmpdir(), 'flowatlas-untouched-'));
    for (const dir of ['src/items', 'assets', 'node_modules/left', '.git', '.flowatlas']) mkdirSync(join(top, dir), { recursive: true });
    writeFileSync(join(top, 'src/items/items.ts'), 'export const items = [];\n');
    writeFileSync(join(top, 'node_modules/left/index.js'), '');
    await wait(1100);
    since = Date.now();
    await wait(20);
  });
  afterEach(() => rmSync(top, { recursive: true, force: true }));

  const still = (): boolean => isUntouchedSince(top, since, [join(top, '.flowatlas')]);

  it('leaves out git, the installed packages and the output', () => {
    writeFileSync(join(top, 'node_modules/left/index.js'), 'changed');
    writeFileSync(join(top, '.git/index'), 'changed');
    writeFileSync(join(top, '.flowatlas/graph.json'), '{}');
    expect(still()).toBe(true);
  });

  it.each<[string, (dir: string) => void]>([
    ['a file written', (dir) => writeFileSync(join(dir, 'src/items/items.ts'), 'export const items = [1];\n')],
    ['a file added where no source was', (dir) => writeFileSync(join(dir, 'assets/late.ts'), '')],
    ['a file taken away', (dir) => rmSync(join(dir, 'src/items/items.ts'))],
    ['a file moved', (dir) => renameSync(join(dir, 'src/items/items.ts'), join(dir, 'src/items/list.ts'))],
    ['a link', (dir) => symlinkSync(join(dir, 'src'), join(dir, 'assets/linked'))],
    [
      'a file dated back',
      (dir) => {
        writeFileSync(join(dir, 'src/items/items.ts'), 'export const items = [1];\n');
        utimesSync(join(dir, 'src/items/items.ts'), new Date(0), new Date(0));
      },
    ],
  ])('sees %s', (_what, change) => {
    expect(still()).toBe(true);
    change(top);
    expect(still()).toBe(false);
  });

  it('is no for a directory that is not there', () => {
    expect(isUntouchedSince(join(top, 'gone'), since)).toBe(false);
  });
});
