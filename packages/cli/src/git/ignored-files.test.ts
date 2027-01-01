import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { forgetCheckouts } from '@flowatlas/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { filesInCommit, notComparedAmong, type NotCompared } from './ignored-files.js';
import { commitAll, gitIn, makeSubmoduleProject, newRepository, type SubmoduleProject } from './test-submodules.js';

/** How often git is asked what it ignores, and with what it ends in place of an answer. */
const git = vi.hoisted(() => ({ asked: 0, fails: undefined as { status: number | null } | undefined, refuses: undefined as string | undefined }));
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  const execFileSync = ((...[file, args, options]: Parameters<typeof actual.execFileSync>) => {
    if (args?.includes('check-ignore') === true) {
      git.asked += 1;
      if (git.fails !== undefined) throw Object.assign(new Error('git'), git.fails);
      if (git.refuses !== undefined && String(options?.input).split('\0').includes(`./${git.refuses}`)) throw Object.assign(new Error('git'), { status: 128 });
    }
    return actual.execFileSync(file, args, options);
  }) as typeof actual.execFileSync;
  return { ...actual, execFileSync };
});

/** Which of a service's files no commit can have, asked of the repository each is in (R261). */
let project: SubmoduleProject;
const write = (path: string, text = 'export {};\n'): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};
const NONE: NotCompared = { ignored: [], elsewhere: [], linked: [], unknown: [] };
const ignoredAmong = (dir: string, files: readonly string[]): string[] => {
  const { ignored, ...others } = notComparedAmong(dir, files);
  expect(others).toEqual({ elsewhere: [], linked: [], unknown: [] });
  return ignored;
};

beforeAll(() => {
  project = makeSubmoduleProject();
  write(join(project.root, '.gitignore'), '.flowatlas/\nmade/\n');
  write(join(project.root, 'src/made/client.ts'));
  write(join(project.root, 'src/main.ts'));
}, 60_000);
beforeEach(() => Object.assign(git, { asked: 0, fails: undefined, refuses: undefined }));
afterAll(() => project.remove());

describe('the files git ignores among those of a service (R261)', { timeout: 60_000 }, () => {
  it('are those a rule names, one that is gone among them, and none that git tracks', () => {
    expect(ignoredAmong(project.root, ['src/main.ts', 'src/made/client.ts', 'src/made/gone.ts'])).toEqual(['src/made/client.ts', 'src/made/gone.ts']);
    expect(ignoredAmong(project.root, ['src/main.ts'])).toEqual([]);
    gitIn(project.root, 'add', '-f', 'src/made/client.ts');
    commitAll(project.root, 'kept all the same');
    expect(ignoredAmong(project.root, ['src/made/client.ts'])).toEqual([]);
  });

  it('are asked of the submodule a file is in, by its own rules', () => {
    write(join(project.dir('orders'), '.git-rules'), 'local.ts\n');
    gitIn(project.dir('orders'), 'config', 'core.excludesFile', join(project.dir('orders'), '.git-rules'));
    const files = ['src/main.ts', 'src/local.ts', 'services/orders/src/local.ts', 'services/orders/src/made/client.ts'];
    expect(ignoredAmong(project.root, files)).toEqual(['services/orders/src/local.ts']);
    expect(ignoredAmong(project.dir('orders'), ['src/local.ts', 'src/main.ts'])).toEqual(['src/local.ts']);
  });

  it('are said of a file beside the folder in the same repository, and in a submodule of it', () => {
    expect(ignoredAmong(join(project.root, 'src'), ['../made/shared.ts', 'main.ts', '../services/orders/src/local.ts'])).toEqual(['../made/shared.ts', '../services/orders/src/local.ts']);
  });

  it('are apart from the files of no repository of the service, tracked there or not', () => {
    const beside = join(project.root, '..', 'beside');
    write(join(beside, 'kept.ts'));
    write(join(beside, 'made/client.ts'));
    const files = ['../beside/kept.ts', '../beside/made/client.ts', '../beside/gone.ts', 'src/main.ts'];
    const alone = files.slice(0, 3);
    expect(notComparedAmong(project.root, files)).toEqual({ ...NONE, elsewhere: alone });
    write(join(beside, '.gitignore'), 'made/\n');
    newRepository(beside);
    forgetCheckouts();
    expect(notComparedAmong(project.root, files)).toEqual({ ...NONE, elsewhere: alone });
  });

  it('are in a commit or not, each asked of the repository it is in', () => {
    const files = ['src/main.ts', 'src/none.ts', 'services/orders/src/main.ts'];
    commitAll(project.root, 'all');
    expect([...filesInCommit(project.root, files, () => 'HEAD')]).toEqual(['src/main.ts', 'services/orders/src/main.ts']);
    expect([...filesInCommit(project.root, files, (top) => (realpathSync.native(top) === realpathSync.native(project.root) ? 'HEAD' : undefined))]).toEqual(['src/main.ts']);
    expect([...filesInCommit(project.root, files, () => undefined)]).toEqual([]);
  });

  // A full path to a folder is the one link Windows makes for anybody.
  it('are asked beyond a link by where the file is, and spoil no answer for the others', () => {
    write(join(project.root, '..', 'kit/note.ts'));
    write(join(project.root, 'src/shared/note.ts'));
    symlinkSync(join(project.root, '..', 'kit'), join(project.root, 'src/away'), 'junction');
    symlinkSync(join(project.root, 'src/shared'), join(project.root, 'src/around'), 'junction');
    const files = ['src/away/note.ts', 'src/away/gone.ts', 'src/around/note.ts', 'src/other/made/client.ts', 'src/main.ts'];
    expect(notComparedAmong(project.root, files)).toEqual({ ...NONE, ignored: ['src/other/made/client.ts'], elsewhere: ['src/away/note.ts', 'src/away/gone.ts'], linked: ['src/around/note.ts'] });
  });

  it.skipIf(process.platform === 'win32')('are asked of every link on the way as well, and not known of one that leads to itself', () => {
    const link = (to: string, path: string): void => symlinkSync(to, join(project.root, 'src', path));
    write(join(project.root, 'src/made/deep/note.ts'));
    link('shared', 'inside');
    link('shared/note.ts', 'note.ts');
    link('made/deep', 'to-made');
    link('../shared', 'made/link');
    link('../../kit/note.ts', 'away.ts');
    link(`../../${realpathSync.native(project.root).split('/').at(-1)}/src/shared`, 'out-and-back');
    link('nowhere', 'broken');
    link('../../nowhere', 'broken-away');
    link('loop', 'loop');
    link(join(project.root, 'src/full-loop'), 'full-loop');
    const said = {
      ignored: ['src/to-made/note.ts', 'src/made/link/note.ts'],
      elsewhere: ['src/away.ts', 'src/broken-away/note.ts'],
      linked: ['src/out-and-back/note.ts'],
      unknown: ['src/loop/note.ts', 'src/full-loop'],
    };
    const compared = ['src/inside/note.ts', 'src/note.ts', 'src/broken/note.ts', 'src/main.ts'];
    expect(notComparedAmong(project.root, [...Object.values(said).flat(), ...compared])).toEqual(said);
    expect(notComparedAmong(join(project.root, 'src'), ['../src/to-made/note.ts', 'inside/note.ts'])).toEqual({ ...NONE, ignored: ['../src/to-made/note.ts'] });
    // The commit has the file, and not the link to it that git ignores.
    commitAll(project.root, 'links');
    expect([...filesInCommit(project.root, ['src/inside/note.ts', 'src/made/link/note.ts', 'src/shared/note.ts', 'src/loop/note.ts'], () => 'HEAD')]).toEqual(['src/inside/note.ts', 'src/shared/note.ts']);
  });

  it.skipIf(process.platform === 'win32')('are asked of by their path where it begins with a colon, which no name on Windows has', () => {
    const files = [':made.ts', ':x/take.ts', '::made.ts', ':(top)made.ts', ':!made.ts'];
    for (const dir of [project.root, project.dir('orders')]) {
      const rules = join(dir, '.git-colon');
      writeFileSync(rules, ':made.ts\n:x/\n::made.ts\n:(top)made.ts\n:!made.ts\n');
      gitIn(dir, 'config', 'core.excludesFile', rules);
      for (const file of [...files, ':kept.ts']) write(join(dir, file));
      expect(notComparedAmong(dir, [...files, ':kept.ts'])).toEqual({ ...NONE, ignored: files });
    }
    // In a submodule it is the first of its path there, and not of the one it is asked by.
    expect(notComparedAmong(project.root, ['services/orders/:made.ts', 'services/orders/:kept.ts'])).toEqual({ ...NONE, ignored: ['services/orders/:made.ts'] });
  });

  it('are known of the others where git refuses one, without asking for each', () => {
    const refused = 'src/refused.ts';
    git.refuses = refused;
    const files = Array.from({ length: 2000 }, (_, at) => `src/${at % 2 === 0 ? 'made' : 'kept'}/f${at}.ts`);
    const { ignored, unknown } = notComparedAmong(project.root, [...files.slice(0, 700), refused, ...files.slice(700)]);
    expect([ignored.length, unknown]).toEqual([1000, [refused]]);
    expect(git.asked).toBeLessThan(40);
  });

  it.each([
    ['is not there', { status: null }, 1],
    ['fails', { status: 128 }, 61],
  ])('are not known where git %s, and it is not asked without end', (_how, fails, most) => {
    git.fails = fails;
    const files = Array.from({ length: 500 }, (_, at) => `src/f${at}.ts`);
    expect(notComparedAmong(project.root, files)).toEqual({ ...NONE, unknown: files });
    expect(git.asked).toBeLessThanOrEqual(most);
  });

  it('are not known where there is no repository to ask', () => {
    const at = join(project.dir('gateway'), '.git');
    rmSync(at, { recursive: true, force: true });
    write(at, 'gitdir: nowhere\n');
    forgetCheckouts();
    expect(notComparedAmong(project.dir('gateway'), ['src/main.ts'])).toEqual({ ...NONE, unknown: ['src/main.ts'] });
  });
});
