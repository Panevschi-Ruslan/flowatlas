import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ignoredOf } from './folder-at-ref.js';
import { composed, namesInGit } from './git-names.js';
import { filesInCommit, notComparedAmong, type NotCompared } from './ignored-files.js';
import { commitAll, gitIn, newRepository } from './test-submodules.js';
import { Trees } from './trees.js';

/** How often git is asked for the setting, and with what it ends in place of an answer. */
const git = vi.hoisted(() => ({ asked: 0, fails: undefined as { status: number | null } | undefined }));
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  const execFileSync = ((...[file, args, options]: Parameters<typeof actual.execFileSync>) => {
    if (args?.includes('core.precomposeunicode') === true) {
      git.asked += 1;
      if (git.fails !== undefined) throw Object.assign(new Error('git'), git.fails);
    }
    return actual.execFileSync(file, args, options);
  }) as typeof actual.execFileSync;
  return { ...actual, execFileSync };
});

/** The two ways to write one name: a letter with its accent, and a letter and a mark, as a disk of macOS may keep it. */
const ONE = 'caf\u00e9';
const TWO = 'cafe\u0301';
const NONE: NotCompared = { ignored: [], elsewhere: [], linked: [], unknown: [] };

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-git-names-')));
const SYSTEM = Object.getOwnPropertyDescriptor(process, 'platform')!;
/**
 * Git composes names on macOS alone, so elsewhere the code asks by the name as
 * it is. What git answers to a name it is given on its standard input is the
 * same on every system, so the tests say which system it is and run on all.
 */
const on = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { ...SYSTEM, value: platform });

let made = 0;
/** A repository with `rules`, that says whether names are composed, or nothing of it. */
const repository = (rules: string, composing: boolean | 'not there' = true): { dir: string; write: (file: string) => void } => {
  const dir = join(scratch, String((made += 1)));
  mkdirSync(dir);
  newRepository(dir);
  // A repository made on macOS has the setting from the start.
  gitIn(dir, 'config', 'core.precomposeunicode', String(composing === true));
  if (composing === 'not there') gitIn(dir, 'config', '--unset', 'core.precomposeunicode');
  git.asked = 0;
  writeFileSync(join(dir, '.gitignore'), rules);
  const write = (file: string): void => {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), 'export {};\n');
  };
  return { dir, write };
};
/** Puts a file in the index under a name as it is spelled, which no `git add` of macOS does. */
const track = (dir: string, name: string): void => {
  const blob = gitIn(dir, 'hash-object', '-w', '.gitignore');
  gitIn(dir, '-c', 'core.precomposeunicode=false', 'update-index', '--add', '--cacheinfo', `100644,${blob},${name}`);
};

beforeEach(() => {
  Object.assign(git, { asked: 0, fails: undefined });
  on('darwin');
});
afterEach(() => void Object.defineProperty(process, 'platform', SYSTEM));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('a name as git composes it (R261)', () => {
  it('is each letter with the mark after it', () => {
    expect([composed(TWO), composed(ONE), composed('e\u0302\u0301'), composed('\u1112\u1161\u11ab')]).toEqual([ONE, ONE, '\u1ebf', '\ud55c']);
  });

  it('keeps what git keeps and NFC does not: a character that stands alone, and marks in another order', () => {
    for (const kept of ['\uf900', '\u212b', '\u0958', 'a\u0327\u0301', '\u00e2\u0323', '\u1b05\u1b35', '\u{11099}\u{110ba}', 'e\u0340', 'e\u0341', '\u03b9\u0344']) {
      expect(kept.normalize('NFC')).not.toBe(kept);
      expect(composed(kept)).toBe(kept);
    }
  });

  it('is as it was where one character of it is beyond U+FFFF, and that says nothing of the folder it is in', () => {
    expect(composed(`${TWO}/${TWO}\u{1f600}.ts`)).toBe(`${ONE}/${TWO}\u{1f600}.ts`);
  });
});

/** What `ignoredOf` is asked for a comparison of commits: a service's folder, a build, an environment file. */
describe('the paths of a repository git ignores (R235)', { timeout: 60_000 }, () => {
  it('are asked of by the name git has, and said as they were spelled', () => {
    const { dir } = repository(`${ONE}/\n`);
    const asked = [`${TWO}/main.ts`, 'main.ts', `${ONE}/main.ts`, `${TWO}x/main.ts`];
    expect(ignoredOf(dir, asked)).toEqual([asked[0], asked[2]]);
    on('linux');
    expect(ignoredOf(dir, asked)).toEqual([asked[2]]);
    expect(ignoredOf(dir, [])).toEqual([]);
  });
});

describe('what of a repository only its checkout has (R235)', { timeout: 60_000 }, () => {
  // What git lists it composes on macOS alone.
  it.runIf(SYSTEM.value === 'darwin')('is by the name on disk, without what is in the folder of the service or laid over a commit', () => {
    const { dir, write } = repository('.env\ndist/\nto-*\n');
    const [own, kit] = [`${TWO}/api`, `kit-${TWO}`];
    for (const file of [`${own}/src/main.ts`, `${own}/dist/main.ts`, `${TWO}/.env`, `${kit}/index.ts`, `${kit}/dist/index.ts`]) write(file);
    symlinkSync('dist', join(dir, kit, `to-${TWO}`));
    writeFileSync(join(dir, 'flowatlas.config.json'), JSON.stringify({ services: [{ name: 'api', repo: `./${own}`, type: 'nestjs' }], output: '.flowatlas' }));
    commitAll(dir, 'all');
    const trees = new Trees(loadConfig(join(dir, 'flowatlas.config.json')), { keep: false, alone: false });
    expect(trees.onlyHere({ top: dir, folder: own }).sort()).toEqual([join(dir, kit, 'dist'), join(dir, kit, `to-${TWO}`)]);
  });
});

describe('the files git ignores, by a name that disk and git spell in two ways (R261)', { timeout: 60_000 }, () => {
  it.each([
    ['a file', `src/${TWO}.client.ts`, `src/${ONE}.client.ts\n`],
    ['a folder', `src/${TWO}/take.client.ts`, `${ONE}/\n`],
  ])('are asked of by the name git has: %s', (_what, file, rules) => {
    const { dir, write } = repository(rules);
    write(file);
    write('src/main.ts');
    expect(notComparedAmong(dir, [file, 'src/main.ts'])).toEqual({ ...NONE, ignored: [file] });
  });

  it('are both of two that have one name in git', () => {
    const { dir } = repository(`${ONE}.ts\n`);
    const files = [`src/${TWO}.ts`, `src/${ONE}.ts`];
    expect(notComparedAmong(dir, files)).toEqual({ ...NONE, ignored: files });
  });

  // The rule takes both spellings: asked of by the name on disk, which the index has not, it would be ignored.
  it.each(['*.ts\n', `${ONE}.ts\n`])('are none that git tracks, whatever a rule says of it: %j', (rules) => {
    const { dir, write } = repository(rules);
    write(`src/${TWO}.ts`);
    track(dir, `src/${ONE}.ts`);
    expect(notComparedAmong(dir, [`src/${TWO}.ts`])).toEqual(NONE);
  });

  it('are none by a rule that is itself spelled with a mark, which git does not compose', () => {
    const { dir } = repository(`${TWO}.ts\n`);
    expect(notComparedAmong(dir, [`src/${TWO}.ts`])).toEqual(NONE);
  });

  it.each<[how: string, system: NodeJS.Platform, composing: boolean | 'not there']>([
    ['the setting is off', 'darwin', false],
    ['the setting is not there', 'darwin', 'not there'],
    ['the system is one where git reads it and does not compose', 'linux', true],
  ])('are asked of by the name on disk where %s', (_how, system, composing) => {
    on(system);
    const file = `src/${TWO}.ts`;
    expect(notComparedAmong(repository(`${ONE}.ts\n`, composing).dir, [file])).toEqual(NONE);
    expect(notComparedAmong(repository(`${TWO}.ts\n`, composing).dir, [file])).toEqual({ ...NONE, ignored: [file] });
  });

  it.runIf(SYSTEM.value === 'darwin')('are those git status says, on the one system where git composes what it reads from a folder', () => {
    for (const rule of [ONE, TWO]) {
      for (const composing of [true, false]) {
        const { dir, write } = repository(`${rule}.ts\n`, composing);
        const file = `src/${TWO}.ts`;
        write(file);
        const isIgnored = gitIn(dir, 'status', '--short', '--ignored', '-z').includes('!! src/');
        expect(notComparedAmong(dir, [file]).ignored).toEqual(isIgnored ? [file] : []);
        expect(isIgnored).toBe(composing === (rule === ONE));
      }
    }
  });

  it('are not known where git does not say whether it composes, and a plain name does not ask', () => {
    const { dir } = repository(`${ONE}.ts\nmade.ts\n`);
    git.fails = { status: null };
    expect(notComparedAmong(dir, ['src/made.ts', 'src/main.ts'])).toEqual({ ...NONE, ignored: ['src/made.ts'] });
    expect(git.asked).toBe(0);
    expect(notComparedAmong(dir, [`src/${TWO}.ts`, 'src/main.ts'])).toEqual({ ...NONE, unknown: [`src/${TWO}.ts`] });
  });

  it('read the setting once for a repository', () => {
    const { dir } = repository('');
    const nameOf = namesInGit();
    expect([nameOf(dir, `a/${TWO}`), nameOf(dir, `b/${TWO}`)]).toEqual([`a/${ONE}`, `b/${ONE}`]);
    expect(git.asked).toBe(1);
  });
});

describe('the files of a commit, by a name that disk and git spell in two ways (R261)', { timeout: 60_000 }, () => {
  it.each([
    ['composed, as git on macOS commits it', ONE],
    ['with a mark, as it was committed where git does not compose', TWO],
  ])('has the file by a name that is %s', (_how, name) => {
    const { dir } = repository('');
    track(dir, `src/${name}.ts`);
    gitIn(dir, 'commit', '-qm', 'kept');
    const files = [`src/${TWO}.ts`, `src/${ONE}.ts`, `src/${TWO}x.ts`];
    expect([...filesInCommit(dir, files, () => 'HEAD')]).toEqual(files.slice(0, 2));
    on('linux');
    expect([...filesInCommit(dir, files, () => 'HEAD')]).toEqual([`src/${name}.ts`]);
  });

  it('is not said where git does not say whether it composes', () => {
    const { dir } = repository('');
    track(dir, `src/${ONE}.ts`);
    gitIn(dir, 'commit', '-qm', 'kept');
    git.fails = { status: 128 };
    expect([...filesInCommit(dir, [`src/${TWO}.ts`, `src/${ONE}.ts`], () => 'HEAD')]).toEqual([]);
    commitAll(dir, 'more');
    expect([...filesInCommit(dir, ['.gitignore'], () => 'HEAD')]).toEqual(['.gitignore']);
  });
});
