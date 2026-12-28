import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { oneLine, shellPath } from './shell-path.js';

/** What a command flowatlas prints does when it is pasted, whatever a path in it holds (R233). */
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-shell-path-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const SHELLS = ['/bin/bash', '/bin/zsh'].filter((shell) => existsSync(shell));

describe('a path in a printed command (R233)', () => {
  const paths = [
    'services/a;touch X',
    "it's $(touch X) `touch X` \"q\" \\ * !x",
    '~/orders',
    '-x',
    'two\nlines;touch X',
    "tab\tquote ' back \\ slash\r\u001b[31m \u00e9 \u202e",
  ];

  it.skipIf(SHELLS.length === 0)('is one word on one line, and nothing in it runs', () => {
    for (const path of paths) {
      const written = shellPath(path);
      expect(written).not.toMatch(/[\p{C}\p{Zl}\p{Zp}]/u);
      for (const shell of SHELLS) {
        expect(execFileSync(shell, ['-c', `printf '<%s>' ${written}`], { cwd: scratch, encoding: 'utf8' })).toBe(`<${path}>`);
      }
    }
    expect(readdirSync(scratch)).toEqual([]);
  });

  it('is written as it is when a shell reads nothing more in it, and in a sentence when it is one line', () => {
    expect(shellPath('./services/orders')).toBe('./services/orders');
    expect(shellPath("it's")).toBe(`'it'\\''s'`);
    expect(oneLine('back office')).toBe('back office');
    expect(oneLine('a\nb')).toBe(String.raw`$'a\012b'`);
  });
});
