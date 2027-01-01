import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Project } from 'ts-morph';
import { afterAll, describe, expect, it } from 'vitest';
import { declaredFiles, type FileState } from './declared-files.js';

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-declared-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const contracts = join(scratch, 'packages/contracts');
const write = (files: Record<string, string>): void => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(scratch, path)), { recursive: true });
    writeFileSync(join(scratch, path), text);
  }
};
const manifest = (name: string, version = '1.0.0'): string => JSON.stringify({ name, version, types: './index.d.ts' });
const files = {
  'packages/contracts/order.ts': "import { Line } from './line';\nimport { Page } from '@shop/page';\nexport interface Order extends Page { line: Line; total: import('@shop/money').Money }\n",
  'packages/contracts/line.ts': "export * from './deep';\n",
  'packages/contracts/deep.ts': 'export interface Line { id: string }\n',
  'packages/contracts/beside.ts': 'export interface Beside { id: string }\n',
  'node_modules/@shop/money/package.json': manifest('@shop/money'),
  'node_modules/@shop/money/index.d.ts': "export * from './money';\n",
  'node_modules/@shop/money/money.d.ts': 'export interface Money { amount: string }\n',
  'node_modules/@shop/page/package.json': manifest('@shop/page'),
  'node_modules/@shop/page/index.d.ts': "import type { Money } from '@shop/money';\nexport interface Page { page: number; price?: Money }\n",
};

const read = (top = scratch): { place: string | undefined; states: Record<string, FileState> } => {
  const project = new Project({ compilerOptions: { moduleResolution: 2, module: 1 } });
  const order = project.addSourceFileAtPath(join(contracts, 'order.ts'));
  const { placeOf, statesOf } = declaredFiles({
    repoDir: join(top, 'apps/orders'),
    top,
    packageOf: (path) => {
      const [dir, name] = /^.*\/node_modules\/(@shop\/[^/]+)/.exec(path) ?? [];
      return dir === undefined || name === undefined ? undefined : { dir, name };
    },
    isListed: (name) => name === '@shop/money',
    isLib: (path) => /\/lib\.[^/]*\.d\.ts$/.test(path),
  });
  return { place: placeOf(order), states: statesOf([order]) };
};
const moved = (was: Record<string, FileState>, is: Record<string, FileState>): string[] =>
  [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((place) => JSON.stringify(was[place]) !== JSON.stringify(is[place])).map((place) => place.replace(/^(?:\.\.\/)+/, ''));

describe('the state a declaration was read in (R235)', () => {
  it('is that of its file and of every one it leads to: imported, exported again, or named in place', () => {
    write(files);
    const { place, states } = read();
    expect(Object.keys(states)).toContain(place);
    const at = (path: string): string => path.replace(/^(?:\.\.\/)+/, '');
    expect(Object.keys(states).map(at).sort()).toEqual([
      'node_modules/@shop/money/index.d.ts',
      'node_modules/@shop/money/money.d.ts',
      'packages/contracts/deep.ts',
      'packages/contracts/line.ts',
      'packages/contracts/order.ts',
    ]);
    const hash = expect.stringMatching(/^[0-9a-f]{16}$/);
    // A listed package is entered, and one that is not listed is its manifest alone.
    expect(states[place as string]).toEqual([
      hash,
      { './line': expect.stringMatching(/packages\/contracts\/line\.ts$/), '@shop/money': [hash, expect.stringMatching(/@shop\/money\/index\.d\.ts$/)], '@shop/page': [hash] },
    ]);
    expect(read().states).toEqual(states);
    const changes: Array<[string, string, string[]]> = [
      ['packages/contracts/deep.ts', 'export interface Line { id: number }\n', ['packages/contracts/deep.ts']],
      ['node_modules/@shop/money/money.d.ts', 'export interface Money { amount: number }\n', ['node_modules/@shop/money/money.d.ts']],
      // One that is not listed is told by its version.
      ['node_modules/@shop/page/package.json', manifest('@shop/page', '2.0.0'), ['packages/contracts/order.ts']],
      ['packages/contracts/line.ts', "export * from './beside';\n", ['packages/contracts/deep.ts', 'packages/contracts/line.ts', 'packages/contracts/beside.ts']],
      ['packages/contracts/beside.ts', 'export {};\n', []],
    ];
    for (const [path, text, expected] of changes) {
      write({ ...files, [path]: text });
      expect([path, moved(states, read().states)]).toEqual([path, expected]);
    }
  });

  it('names a file outside the repository by no path of this machine', () => {
    write(files);
    mkdirSync(join(scratch, 'tree/apps/orders'), { recursive: true });
    const { place, states } = read(join(scratch, 'tree'));
    expect(place).toMatch(/^#[0-9a-f]{16}$/);
    expect(Object.keys(states)).toContain(place);
    expect(Object.keys(states).every((each) => /^#[0-9a-f]{16}$/.test(each))).toBe(true);
    expect(JSON.stringify(states)).not.toContain('contracts/');
  });

  it('says of each import, by its name, what it led to, and nothing of one that led nowhere', () => {
    const text = "import './beside';\nimport money = require('@shop/money');\nimport { Gone } from './gone';\nexport interface Order { total: money.Money; gone: Gone }\n";
    write({ ...files, 'packages/contracts/order.ts': text });
    const { place, states } = read();
    expect(Object.keys(states[place as string]?.[1] ?? {})).toEqual(['./beside', '@shop/money']);
  });
});
