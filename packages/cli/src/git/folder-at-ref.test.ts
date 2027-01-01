import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { textAt, textsAt } from './folder-at-ref.js';

const root = mkdtempSync(join(tmpdir(), 'flowatlas-folder-at-ref-'));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const git = (...args: string[]): void => {
  execFileSync('git', ['-C', root, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { stdio: 'pipe' });
};

it('reads several files of a commit in one call, each as it is there', () => {
  const texts = { 'a.ts': "import '\u00fcber';\n", 'empty.ts': '', 'with space.ts': 'one\n\ntwo', 'z.ts': 'last\n' };
  for (const [file, text] of Object.entries(texts)) writeFileSync(join(root, file), text);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'one');
  for (const file of Object.keys(texts)) writeFileSync(join(root, file), 'changed\n');
  const files = ['a.ts', 'gone.ts', 'empty.ts', 'with space.ts', 'z.ts'];
  expect(Object.fromEntries(textsAt(root, 'HEAD', files))).toEqual(texts);
  expect(files.map((file) => textsAt(root, 'HEAD', files).get(file))).toEqual(files.map((file) => textAt(root, 'HEAD', file)));
  expect(textsAt(root, 'HEAD', []).size).toBe(0);
});
