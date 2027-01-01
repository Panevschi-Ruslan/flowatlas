import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { commitAll, gitIn, newRepository } from '../git/test-submodules.js';
import { BLOCK_END, BLOCK_START, hookBlock, hookStatus, installHooks, registerHook, removeHooks, withBlock, withoutBlock } from './hook.js';

// Real, as git names it: a temporary directory is often behind a link (macOS's /var), or on
// Windows under a short name (RUNNER~1) only the native call spells out long.
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-hook-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** A project of two services, `api` and `web`, each its own checkout. */
const project = (name: string): { config: string; hooks: (service: string) => string; dir: (service: string) => string } => {
  const root = join(scratch, name);
  for (const service of ['api', 'web']) {
    mkdirSync(join(root, service), { recursive: true });
    git(join(root, service), 'init', '-q');
  }
  const config = join(root, 'flowatlas.config.json');
  writeFileSync(
    config,
    JSON.stringify({
      services: [
        { name: 'api', repo: './api', type: 'nestjs' },
        { name: 'web', repo: './web', type: 'angular' },
      ],
    }),
  );
  return { config, dir: (service) => join(root, service), hooks: (service) => join(root, service, '.git', 'hooks') };
};

describe('the block a hook holds (P230)', () => {
  const block = hookBlock('merge', 'flowatlas', '/p/flowatlas.config.json');

  it('starts a background build and never fails the git command', () => {
    expect(block).toBe(
      [BLOCK_START, '# Rebuilds the flowatlas graph in the background; `flowatlas hook remove` takes this out.', "flowatlas build --background --config '/p/flowatlas.config.json' >/dev/null 2>&1 || true", BLOCK_END].join('\n'),
    );
  });

  it('acts on a branch checkout only, not on checking out files', () => {
    expect(hookBlock('checkout', 'flowatlas', '/c')).toContain('if [ "$3" = "1" ]; then flowatlas build --background');
  });

  it('is added to a hook a team already has, and taken out leaving it as it was, byte for byte', () => {
    const theirs = '#!/bin/sh\nnpm run lint-staged\n';
    const ours = withBlock(theirs, block);
    expect(ours.startsWith(theirs)).toBe(true);
    expect(withBlock(ours, block)).toBe(ours);
    expect(withoutBlock(ours)).toBe(theirs);
    expect(withoutBlock(withBlock(undefined, block))).toBeUndefined();
  });
});

describe('installing, checking and removing the hooks', () => {
  it('writes three hooks per repository, executable, a second time nothing, and removes them again', () => {
    const { config, hooks } = project('plain');
    writeFileSync(join(hooks('api'), 'post-merge'), '#!/bin/sh\necho theirs\n');
    const first = installHooks({ config });
    expect(first.changes.map((change) => change.state)).toEqual(['installed', 'installed', 'installed', 'installed', 'installed', 'installed']);
    // Windows has no executable bit; Git for Windows runs a hook by its `#!` line.
    if (process.platform !== 'win32') expect(statSync(join(hooks('web'), 'post-checkout')).mode & 0o111).not.toBe(0);
    expect(readFileSync(join(hooks('web'), 'post-checkout'), 'utf8')).toMatch(/^#!\/bin\/sh\n/);
    expect(readFileSync(join(hooks('api'), 'post-merge'), 'utf8')).toMatch(/^#!\/bin\/sh\necho theirs\n# flowatlas:hook\n/);
    expect(installHooks({ config }).changes.every((change) => change.state === 'unchanged')).toBe(true);
    expect(hookStatus({ config }).changes.every((change) => change.state === 'installed')).toBe(true);

    expect(removeHooks({ config }).changes).toHaveLength(6);
    expect(readFileSync(join(hooks('api'), 'post-merge'), 'utf8')).toBe('#!/bin/sh\necho theirs\n');
    expect(existsSync(join(hooks('web'), 'post-checkout'))).toBe(false);
    expect(hookStatus({ config }).changes.every((change) => change.state === 'missing')).toBe(true);
  });

  it('writes nothing with --dry-run, and only the hooks asked for with --on', () => {
    const { config, hooks } = project('dry');
    expect(installHooks({ config, dryRun: true }).changes).toHaveLength(6);
    expect(existsSync(join(hooks('api'), 'post-checkout'))).toBe(false);
    expect(installHooks({ config, on: 'commit', repo: 'api' }).changes.map((change) => change.file)).toEqual([join(hooks('api'), 'post-commit')]);
  });

  it('names each hook as git does, whatever name the configuration reaches the repository by', () => {
    // A link stands in for a second name of one directory: a Windows short name, a link in a temporary path.
    const { hooks } = project('linked');
    const alias = join(scratch, 'linked-alias');
    symlinkSync(join(scratch, 'linked'), alias, 'junction');
    const files = installHooks({ config: join(alias, 'flowatlas.config.json'), dryRun: true }).changes.map((change) => change.file);
    expect(files).toHaveLength(6);
    expect(files.every((file) => file.startsWith(join(hooks('api'), '')) || file.startsWith(join(hooks('web'), '')))).toBe(true);
  });

  it('writes nothing where another tool keeps the hooks, and says the line to add', () => {
    const { config, dir } = project('managed');
    git(dir('api'), 'config', 'core.hooksPath', '.husky');
    const run = installHooks({ config });
    expect(run.managed).toHaveLength(1);
    expect(run.managed[0]).toMatchObject({ services: ['api'], hooksPath: '.husky' });
    expect(run.managed[0]!.lines[0]).toMatch(/^post-checkout: if \[ "\$3" = "1" \]; then .*build --background/);
    expect(existsSync(join(dir('api'), '.husky'))).toBe(false);
    expect(run.changes.every((change) => change.services[0] === 'web')).toBe(true);
  });

  it('names a hook that is not UTF-8 and never writes it, with our block in it or without (R238)', async () => {
    const { config, hooks } = project('latin1');
    const [plain, ours] = ['post-merge', 'post-checkout'].map((name) => join(hooks('api'), name)) as [string, string];
    const theirs = '#!/bin/sh\necho "caf\u00e9"\n';
    writeFileSync(plain, Buffer.from(theirs, 'latin1'));
    writeFileSync(ours, Buffer.from(withBlock(theirs, hookBlock('checkout', 'flowatlas', config)), 'latin1'));
    const before = [plain, ours].map((file) => readFileSync(file));
    const stateOf = (run: ReturnType<typeof installHooks>) => Object.fromEntries(run.changes.map((change) => [change.file, change.state]));

    for (const dryRun of [true, false]) expect(stateOf(installHooks({ config, repo: 'api', dryRun }))).toEqual({ [plain]: 'not UTF-8', [ours]: 'not UTF-8', [join(hooks('api'), 'post-rewrite')]: 'installed' });
    expect(stateOf(hookStatus({ config, repo: 'api' }))).toMatchObject({ [plain]: 'not UTF-8', [ours]: 'not UTF-8' });
    // One with nothing of ours in it is no business of `remove`.
    const said: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((text) => said.push(String(text)) > 0);
    try {
      const program = new Command();
      registerHook(program);
      await program.parseAsync(['hook', 'remove', '--dry-run', '--config', config, '--repo', 'api'], { from: 'user' });
    } finally {
      write.mockRestore();
    }
    expect(said).toContain(`not UTF-8: ${ours} (api); not changed: save it as UTF-8 and run this again\n`);
    expect(stateOf(removeHooks({ config, repo: 'api' }))).toEqual({ [ours]: 'not UTF-8', [join(hooks('api'), 'post-rewrite')]: 'removed' });
    expect([plain, ours].map((file, index) => readFileSync(file).equals(before[index]!))).toEqual([true, true]);

    // Saved as UTF-8, it is written and given back like any other.
    writeFileSync(plain, theirs);
    installHooks({ config, repo: 'api' });
    removeHooks({ config, repo: 'api' });
    expect(readFileSync(plain, 'utf8')).toBe(theirs);
  });

  it('leaves a hook that is not a shell script alone', () => {
    const { config, hooks } = project('node-hook');
    writeFileSync(join(hooks('api'), 'post-merge'), '#!/usr/bin/env node\nconsole.log(1);\n');
    const run = installHooks({ config, repo: 'api' });
    expect(run.changes.find((change) => change.file.endsWith('post-merge'))?.state).toBe('not a shell script');
    expect(readFileSync(join(hooks('api'), 'post-merge'), 'utf8')).toBe('#!/usr/bin/env node\nconsole.log(1);\n');
  });
});

describe('services that are submodules of one superproject (R233)', () => {
  /** `api` and `web` as submodules of a superproject that is no service; `mail` a repository of its own. */
  const platform = (name: string) => {
    const top = join(scratch, name);
    const root = join(top, 'platform');
    for (const repo of ['api', 'web']) newRepository(join(top, 'upstream', repo));
    newRepository(join(top, 'mail'));
    mkdirSync(root);
    gitIn(root, 'init', '-q', '-b', 'main');
    for (const repo of ['api', 'web']) gitIn(root, 'submodule', '--quiet', 'add', join(top, 'upstream', repo), `services/${repo}`);
    const config = join(root, 'flowatlas.config.json');
    const write = (services: Array<{ name: string; repo: string; type: string }>): void => writeFileSync(config, JSON.stringify({ services }));
    const services = [
      { name: 'api', repo: './services/api', type: 'nestjs' },
      { name: 'web', repo: './services/web', type: 'angular' },
      { name: 'mail', repo: join(top, 'mail'), type: 'nestjs' },
    ];
    write(services);
    commitAll(root, 'first');
    const git = join(root, '.git');
    return { root, config, services, write, own: join(git, 'hooks'), of: (repo: string) => join(git, 'modules', 'services', repo, 'hooks'), mail: join(top, 'mail', '.git', 'hooks') };
  };
  const dirsOf = (files: string[]): string[] => [...new Set(files.map((file) => join(file, '..')))];

  it('writes each submodule\'s own hooks and the superproject\'s once, and removes exactly those', () => {
    const { config, own, of, mail } = platform('modules');
    writeFileSync(join(own, 'post-merge'), '#!/bin/sh\necho theirs\n');
    const run = installHooks({ config });
    expect(dirsOf(run.changes.map((change) => change.file))).toEqual([of('api'), of('web'), mail, own]);
    expect(run.changes).toHaveLength(12);
    expect(run.changes.filter((change) => change.superproject === true).map((change) => change.services)).toEqual([['api', 'web'], ['api', 'web'], ['api', 'web']]);
    expect(hookStatus({ config }).changes.every((change) => change.state === 'installed')).toBe(true);

    expect(removeHooks({ config }).changes).toHaveLength(12);
    expect(readFileSync(join(own, 'post-merge'), 'utf8')).toBe('#!/bin/sh\necho theirs\n');
    for (const dir of [own, of('api'), of('web'), mail]) expect(existsSync(join(dir, 'post-checkout'))).toBe(false);
  });

  it('writes the superproject\'s once when it is a service too', () => {
    const { config, own, services, write } = platform('root-service');
    write([{ name: 'tools', repo: '.', type: 'nestjs' }, ...services]);
    const mine = installHooks({ config }).changes.filter((change) => change.file.startsWith(join(own, '')));
    expect(mine).toHaveLength(3);
    expect(mine[0]?.services).toEqual(['tools', 'api', 'web']);
    expect(mine[0]?.superproject).toBeUndefined();
  });

  it('leaves the superproject\'s alone with --repo, and where another tool keeps them', () => {
    const { root, config, own, of } = platform('one-of-them');
    expect(dirsOf(installHooks({ config, repo: 'api' }).changes.map((change) => change.file))).toEqual([of('api')]);
    git(root, 'config', 'core.hooksPath', '.husky');
    const run = installHooks({ config });
    expect(run.managed).toMatchObject([{ services: ['api', 'web'], superproject: true, hooksPath: '.husky' }]);
    expect(existsSync(join(own, 'post-checkout'))).toBe(false);
    expect(existsSync(join(of('web'), 'post-checkout'))).toBe(true);
  });

  it('writes nothing in the superproject for a project wholly inside one submodule', () => {
    const { root, own, of } = platform('inside');
    const inside = join(root, 'services', 'api', 'flowatlas.config.json');
    const write = (services: object[]): void => writeFileSync(inside, JSON.stringify({ services }));
    write([{ name: 'api', repo: '.', type: 'nestjs' }]);
    expect(dirsOf(installHooks({ config: inside }).changes.map((change) => change.file))).toEqual([of('api')]);
    expect(existsSync(join(own, 'post-checkout'))).toBe(false);
    expect(dirsOf(hookStatus({ config: inside }).changes.map((change) => change.file))).toEqual([of('api')]);
    // Reaching the submodule beside it, the same configuration is the superproject's business again.
    write([{ name: 'api', repo: '.', type: 'nestjs' }, { name: 'web', repo: '../web', type: 'angular' }]);
    expect(dirsOf(installHooks({ config: inside }).changes.map((change) => change.file))).toEqual([of('api'), of('web'), own]);
  });

  // The hook is a shell script, and the recorder beside it is one as well.
  it.skipIf(process.platform === 'win32')('runs from the superproject with the configuration it was installed for, when that moves a submodule', () => {
    const { root, config, own } = platform('moved');
    gitIn(root, 'checkout', '-q', '-b', 'next');
    commitAll(join(root, 'services', 'api'), 'second');
    commitAll(root, 'second');
    const said = join(root, '.git', 'said');
    // What the hook would start, in place of a build: it says its arguments and where it was run.
    const recorder = join(root, '.git', 'recorder');
    writeFileSync(recorder, `#!/bin/sh\necho "$PWD $*" >> '${said}'\n`, { mode: 0o755 });
    installHooks({ config, on: 'checkout' });
    const hook = join(own, 'post-checkout');
    writeFileSync(hook, readFileSync(hook, 'utf8').replace(/then .* build --background/, `then '${recorder}' build --background`));
    gitIn(root, 'checkout', '-q', '--recurse-submodules', 'main');
    expect(readFileSync(said, 'utf8').trim().split('\n')).toEqual([`${root} build --background --config ${config}`]);
  });
});
