import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { checkChangeAnswer } from '@flowatlas/mcp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from '../commands/build.js';
import { checkWorkingTree } from '../commands/check-change.js';
import { runCheck } from '../commands/check.js';
import { runDiff } from '../commands/diff.js';
import { runSpecDiff } from '../commands/spec.js';
import { changesAgainst } from '../commands/visualise.js';
import { EXIT } from '../exit.js';
import { hookBlock } from '../commands/hook.js';
import { git, makeRepository, nestApp, writeFiles } from '../commands/test-superproject.js';
import { run } from '../index.js';
import { ownBin } from '../own-path.js';
import { shellPath } from '../shell-path.js';
import { withLibraries } from './libraries-at-ref.js';
import { withWorktree } from './worktree.js';

/**
 * What a comparison may do to the machine it runs on (R233): the commands it
 * prints, the hook it may be started from, the hooks it may start, and what it
 * leaves when it is ended half-way.
 *
 * `shop` is a superproject with the service `orders`, which keeps the library
 * `money` as a submodule of its own.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const NOWHERE = '1234567890abcdef1234567890abcdef12345678';
const BIN = ownBin(import.meta.url);
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-safety-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const sources = join(scratch, '.sources');
const shop = join(scratch, 'shop');
const orders = join(shop, 'services', 'orders');
const money = join(orders, 'libs', 'money');
const config = join(shop, 'flowatlas.config.json');
const configOf = (repo: string, name = 'orders') => ({ services: [{ name, repo, type: 'nestjs' }], output: '.flowatlas' });
const posixOnly = process.platform === 'win32';

/** The records of worktrees each repository keeps, but its own checkout's. */
const records = (): string[] => [shop, orders, money].flatMap((repo) => git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).slice(1));

/** A commit of `repo` recording `path` at a commit nobody has, tagged `gone`. */
const recordGone = (repo: string, path: string): void => {
  git(repo, 'update-index', '--cacheinfo', '160000', NOWHERE, path);
  git(repo, 'tag', 'gone', git(repo, 'commit-tree', git(repo, 'write-tree').trim(), '-m', 'gone').trim());
  git(repo, 'reset', '-q');
};

beforeAll(async () => {
  const moneySource = makeRepository(join(sources, 'money'), { 'round.ts': 'export const round = (value: number): number => value;\n' });
  const ordersSource = makeRepository(join(sources, 'orders'), nestApp('orders', 'orders'), { 'libs/money': moneySource });
  makeRepository(shop, { 'flowatlas.config.json': configOf('./services/orders'), '.gitignore': '.flowatlas/\n' }, { 'services/orders': ordersSource });
  git(shop, 'submodule', '--quiet', 'update', '--init', '--recursive');
  git(shop, 'tag', 'v1');
  writeFileSync(join(orders, 'src', 'more.controller.ts'), "import { Controller, Get } from '@nestjs/common';\n@Controller('more')\nexport class More {\n  @Get()\n  all(): string[] {\n    return [];\n  }\n}\n");
  await buildProject({ config });
}, 60_000);

describe.skipIf(posixOnly)('a command it prints', () => {
  /** What git was asked when the command was pasted into a shell in `cwd`, and that nothing else ran. */
  const pasted = (hint: string | undefined, cwd: string): string[] => {
    const command = /first: (.+)$/s.exec(hint ?? '')?.[1] ?? '';
    expect(command).toMatch(/^git [^\n]+$/);
    const bin = join(scratch, 'bin');
    writeFiles(bin, { git: `#!${process.execPath}\nprocess.stdout.write(JSON.stringify(process.argv.slice(2)));\n` });
    chmodSync(join(bin, 'git'), 0o755);
    const before = readdirSync(cwd);
    const said = execFileSync('/bin/bash', ['-c', command], { cwd, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` } });
    expect(readdirSync(cwd)).toEqual(before);
    return JSON.parse(said) as string[];
  };
  const hintOf = async (at: string): Promise<string | undefined> => (await runDiff('gone', undefined, { config: at }, quiet)).report.warnings.find((warning) => warning.reason === 'ref-not-found')?.hint;

  it('is one line and one command, whatever the service\'s path holds', async () => {
    for (const [index, path] of ['services/a;touch X', "services/it's $(touch X)", 'services/two\nlines;touch X', 'services/-dash'].entries()) {
      const root = join(scratch, `named-${index}`);
      makeRepository(root, { 'flowatlas.config.json': configOf(`./${path}`), '.gitignore': '.flowatlas/\n' });
      git(root, 'submodule', '--quiet', 'add', '--name', 'orders', '--', join(sources, 'orders'), path);
      git(root, 'submodule', '--quiet', 'update', '--init', '--recursive');
      git(root, 'commit', '-qam', 'orders');
      recordGone(root, path);
      expect(pasted(await hintOf(join(root, 'flowatlas.config.json')), root)).toEqual(['-C', path, 'fetch', 'origin', NOWHERE]);
    }
  }, 120_000);

  it('is so for a library, not here at that commit or not checked out', async () => {
    for (const [index, name] of ['a;touch X', '-two\nlines;touch X'].entries()) {
      const root = join(scratch, `library-${index}`);
      const path = `libs/${name}`;
      const app = nestApp('orders', 'orders');
      makeRepository(root, { ...app, 'package.json': { ...(app['package.json'] as object), workspaces: ['libs/*'] }, 'flowatlas.config.json': configOf('.'), '.gitignore': '.flowatlas/\n' });
      git(root, 'submodule', '--quiet', 'add', '--name', 'money', '--', join(sources, 'money'), path);
      git(root, 'commit', '-qam', 'money');
      recordGone(root, path);
      const at = join(root, 'flowatlas.config.json');
      expect(pasted(await hintOf(at), root)).toEqual(['-C', path, 'fetch', 'origin', NOWHERE]);
      rmSync(join(root, path), { recursive: true });
      mkdirSync(join(root, path));
      expect(pasted(await hintOf(at), root)).toEqual(['-C', '.', 'submodule', 'update', '--init', '--', path]);
    }
  }, 120_000);
});

describe.skipIf(posixOnly)('a command it prints, run', () => {
  /** `<name>`, its library `src/kit` and that one's own `deep`; `upstream` gives a new commit nobody has fetched, and its sha. */
  const made = (name: string) => {
    const from = join(sources, name);
    const upstream = (path: string): string => {
      writeFileSync(join(from, path, 'later.ts'), `export const later = '${name}';\n`);
      git(join(from, path), 'add', '-A');
      git(join(from, path), 'commit', '-qm', 'later');
      return git(join(from, path), 'rev-parse', 'HEAD').trim();
    };
    makeRepository(join(from, 'deep'), { 'deep.ts': 'export {};\n' });
    makeRepository(join(from, 'kit'), { 'kit.ts': 'export {};\n' }, { deep: '../deep' });
    const app = nestApp('orders', 'orders');
    const files = { ...app, 'src/app.controller.ts': `import '../src/kit/kit';\nimport '../src/kit/deep/deep';\n${String(app['src/app.controller.ts'])}`, 'flowatlas.config.json': configOf('.'), '.gitignore': '.flowatlas/\n' };
    const root = makeRepository(join(scratch, name), files, { 'src/kit': join(from, 'kit') });
    git(root, 'submodule', '--quiet', 'update', '--init', '--recursive');
    git(root, 'tag', 'v1');
    return { root, upstream, kit: join(root, 'src', 'kit') };
  };
  const recordAt = (repo: string, path: string, sha: string, tag: string): void => {
    git(repo, 'update-index', '--cacheinfo', '160000', sha, path);
    git(repo, 'tag', tag, git(repo, 'commit-tree', git(repo, 'write-tree').trim(), '-m', tag).trim());
    git(repo, 'reset', '-q');
  };
  const hintOf = async (root: string, ref: string): Promise<string | undefined> =>
    (await runDiff(ref, undefined, { config: join(root, 'flowatlas.config.json'), cache: false }, quiet)).report.warnings.find((warning) => warning.reason === 'ref-not-found')?.hint;
  const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'protocol.file.allow', GIT_CONFIG_VALUE_0: 'always' };
  /** Runs what the hint says where the configuration is, until nothing is asked for; says each command. */
  const followed = async (root: string, ref: string): Promise<string[]> => {
    const ran: string[] = [];
    for (let hint = await hintOf(root, ref); hint !== undefined && ran.length < 4; hint = await hintOf(root, ref)) {
      const command = hint.slice(hint.indexOf('first: ') + 'first: '.length);
      execFileSync('/bin/bash', ['-c', command], { cwd: root, env, stdio: 'pipe' });
      ran.push(command);
    }
    return ran;
  };

  it('fetches a commit of a library, checked out or taken out since', async () => {
    const { root, upstream } = made('fetched');
    const sha = upstream('kit');
    recordAt(root, 'src/kit', sha, 'v2');
    git(root, 'rm', '-q', '-f', 'src/kit');
    git(root, 'commit', '-qam', 'no kit');
    expect(await followed(root, 'v2')).toEqual([`git --git-dir=.git/modules/src/kit --work-tree=. fetch origin ${sha}`]);
    git(root, 'reset', '-q', '--hard', 'v1');
    git(root, 'submodule', '--quiet', 'update', '--init', '--recursive');
    writeFileSync(join(sources, 'fetched', 'kit', 'later.ts'), 'export const later = 3;\n');
    git(join(sources, 'fetched', 'kit'), 'commit', '-qam', 'third');
    const third = git(join(sources, 'fetched', 'kit'), 'rev-parse', 'HEAD').trim();
    recordAt(root, 'src/kit', third, 'v3');
    expect(await followed(root, 'v3')).toEqual([`git -C src/kit fetch origin ${third}`]);
  }, 120_000);

  it('checks out one that is not, a nested one from inside the one it is in', async () => {
    const { root } = made('unchecked');
    const clone = join(scratch, 'unchecked-clone');
    git(scratch, 'clone', '-q', root, clone);
    expect(await followed(clone, 'v1')).toEqual(['git -C . submodule update --init -- src/kit', 'git -C src/kit submodule update --init -- deep']);
  }, 120_000);

  it('clones one the checkout does not name and git never had, so that git can use it later', async () => {
    const { root } = made('never');
    git(root, 'rm', '-q', '-f', 'src/kit');
    git(root, 'commit', '-qam', 'no kit');
    const clone = join(scratch, 'never-clone');
    git(scratch, 'clone', '-q', root, clone);
    const status = git(clone, 'status', '--porcelain');
    const from = join(sources, 'never');
    const cloned = (address: string, dir: string): string => `git clone --bare -- ${address} ${dir} && git --git-dir=${dir} config core.bare false`;
    // The nested one's address is written relative to the one it is in.
    expect(await followed(clone, 'v1')).toEqual([cloned(join(from, 'kit'), '.git/modules/src/kit'), cloned(join(from, 'deep'), '.git/modules/src/kit/modules/deep')]);
    expect(git(clone, 'status', '--porcelain')).toBe(status);
    git(clone, 'checkout', '-q', 'v1');
    git(clone, 'submodule', '--quiet', 'update', '--init', '--recursive');
    expect(existsSync(join(clone, 'src', 'kit', 'deep', 'deep.ts'))).toBe(true);
  }, 120_000);

  it('prints no secret of an http address\'s query or fragment, and a path of the disk whole', async () => {
    const { root } = made('query');
    const written: Array<[string, string]> = [
      ['https://git.example.com/o/kit.git?access_token=X1#part', 'https://git.example.com/o/kit.git'],
      ['https://me:X1@git.example.com/o/kit.git#X1', 'https://git.example.com/o/kit.git'],
      ['../kit.git?access_token=X1', 'https://git.example.com/o/kit.git'],
      ['/srv/o/kit?a#b', "'/srv/o/kit?a#b'"],
    ];
    git(root, 'config', 'remote.origin.url', 'https://git.example.com/o/app.git?access_token=X1/2');
    for (const [index, [url]] of written.entries()) {
      git(root, 'config', '--file', '.gitmodules', 'submodule.src/kit.url', url);
      git(root, 'commit', '-qam', 'address');
      git(root, 'tag', `address-${index}`);
    }
    git(root, 'rm', '-q', '-f', 'src/kit');
    git(root, 'commit', '-qam', 'no kit');
    rmSync(join(root, '.git', 'modules'), { recursive: true });
    for (const [index, [, address]] of written.entries()) {
      const hint = await hintOf(root, `address-${index}`);
      expect(hint).toContain(`git clone --bare -- ${address} .git/modules/src/kit `);
      expect(hint).not.toContain('X1');
    }
  }, 120_000);

  it('prints no password an address holds', async () => {
    const { root } = made('address');
    git(root, 'config', '--file', '.gitmodules', 'submodule.src/kit.url', '../kit.git');
    git(root, 'commit', '-qam', 'relative');
    git(root, 'tag', 'v2');
    git(root, 'rm', '-q', '-f', 'src/kit');
    git(root, 'commit', '-qam', 'no kit');
    rmSync(join(root, '.git', 'modules'), { recursive: true });
    for (const [origin, address] of [['https://me:secret@git.example.com/team/shop.git', 'https://git.example.com/team/kit.git'], ['https://sometoken@git.example.com/team/shop.git', 'https://git.example.com/team/kit.git'], ['ssh://git@git.example.com/team/shop.git', 'ssh://git@git.example.com/team/kit.git'],['git@git.example.com:shop.git', 'git@git.example.com:kit.git']]) {
      git(root, 'config', 'remote.origin.url', origin as string);
      expect(await hintOf(root, 'v2')).toContain(`git clone --bare -- ${address} .git/modules/src/kit `);
    }
  }, 120_000);

  it('fetches a service\'s commit, and a pin\'s tag', async () => {
    const root = join(scratch, 'served');
    const from = makeRepository(join(sources, 'served'), nestApp('orders', 'orders'));
    makeRepository(root, { 'flowatlas.config.json': configOf('./services/orders'), '.gitignore': '.flowatlas/\n' }, { 'services/orders': from });
    writeFileSync(join(from, 'later.ts'), 'export {};\n');
    git(from, 'add', '-A');
    git(from, 'commit', '-qm', 'later');
    git(from, 'tag', 'released');
    const sha = git(from, 'rev-parse', 'HEAD').trim();
    recordAt(root, 'services/orders', sha, 'v2');
    const pinned = () => runDiff(undefined, undefined, { config: join(root, 'flowatlas.config.json'), env: 'prod', pin: ['orders=released'] }, quiet);
    const refused = await pinned().then(() => '', (error: { message: string; details?: string[] }) => [error.message, ...(error.details ?? [])].join('\n'));
    const command = /git -C \S+ fetch --tags/.exec(refused)?.[0] ?? 'false';
    expect(await followed(root, 'v2')).toEqual([`git -C services/orders fetch origin ${sha}`]);
    git(join(root, 'services', 'orders'), 'tag', '-l').split('\n').filter((tag) => tag !== '').forEach((tag) => git(join(root, 'services', 'orders'), 'tag', '-d', tag));
    execFileSync('/bin/bash', ['-c', command], { cwd: root, env, stdio: 'pipe' });
    await expect(pinned()).resolves.toBeDefined();
  }, 120_000);
});

describe('started by a hook of one of the repositories', () => {
  const kept = { ...process.env };
  afterEach(() => {
    for (const name of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_PREFIX']) delete process.env[name];
    Object.assign(process.env, kept);
  });
  /** As git sets them for a hook of `repo`: the index by a path that means something in that repository alone. */
  const asHookOf = (repo: string): void => {
    process.env['GIT_DIR'] = git(repo, 'rev-parse', '--absolute-git-dir').trim();
    process.env['GIT_INDEX_FILE'] = '.git/index';
    process.env['GIT_PREFIX'] = '';
  };

  it('reads every repository as itself, called as a library too', async () => {
    const added = ['orders#src/more.controller.ts:More.all'];
    asHookOf(money);
    const { report } = await runDiff('v1', undefined, { config }, quiet);
    expect(report.warnings.filter((warning) => !warning.reason.startsWith('node-modules'))).toEqual([]);
    expect(report.nodes.added).toEqual(expect.arrayContaining(added));
    asHookOf(shop);
    const check = await checkWorkingTree(loadConfig(config), { base: 'v1' });
    expect(check.read).toEqual(['orders']);
    expect(check.report.nodes.added).toEqual(expect.arrayContaining(added));
  }, 120_000);

  it('forgets the repository of the hook before any command runs', async () => {
    asHookOf(money);
    process.env['GIT_CONFIG_COUNT'] = '0';
    await run(['node', 'flowatlas', 'hook', 'status', '--config', config]);
    expect([process.env['GIT_DIR'], process.env['GIT_INDEX_FILE'], process.env['GIT_CONFIG_COUNT']]).toEqual([undefined, undefined, '0']);
    delete process.env['GIT_CONFIG_COUNT'];
  });

  it.skipIf(posixOnly)('answers in a pre-commit and a pre-push, of a submodule and of a project with none', async () => {
    const plain = join(scratch, 'plain');
    makeRepository(plain, { ...nestApp('orders', 'orders'), 'flowatlas.config.json': configOf('.'), '.gitignore': '.flowatlas/\nnode_modules\n' });
    await buildProject({ config: join(plain, 'flowatlas.config.json') });
    const hook = (repo: string, name: string, args: string[], out: string): string => {
      const file = join(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim(), 'hooks', name);
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, `#!/bin/sh\n${[process.execPath, BIN, ...args].map(shellPath).join(' ')} > ${shellPath(out)} 2>&1\n`);
      chmodSync(file, 0o755);
      return file;
    };
    const answer = join(scratch, 'answer.txt');

    const commit = hook(plain, 'pre-commit', ['check-change', '--base', 'HEAD', '--config', join(plain, 'flowatlas.config.json')], answer);
    writeFileSync(join(plain, 'src', 'more.controller.ts'), readFileSync(join(orders, 'src', 'more.controller.ts'), 'utf8'));
    git(plain, 'add', '-A');
    expect(() => git(plain, 'commit', '-qm', 'more')).not.toThrow();
    expect(readFileSync(answer, 'utf8')).toContain('read again: orders');
    // Named files are committed from an index of git's own making.
    appendFileSync(join(plain, 'src', 'more.controller.ts'), '// said\n');
    expect(() => git(plain, 'commit', '-qm', 'said', 'src/more.controller.ts')).not.toThrow();
    expect(readFileSync(answer, 'utf8')).toContain('read again: orders');
    rmSync(commit);

    const push = hook(orders, 'pre-push', ['diff', 'v1', '--config', config, '--fail-on-contract-break'], answer);
    try {
      git(orders, 'push', '-q', '--dry-run', 'origin', 'HEAD:refs/heads/pushed');
      expect(readFileSync(answer, 'utf8')).toContain('GET /more');
      expect(readFileSync(answer, 'utf8')).not.toContain('is not a git repository');
    } finally {
      rmSync(push);
    }
  }, 120_000);
});

describe.skipIf(posixOnly)('a hook of a repository it reads', () => {
  it('is not run for the worktrees it makes, flowatlas\'s own among them', async () => {
    const calls = join(scratch, 'calls.txt');
    const stub = join(scratch, 'stub.sh');
    writeFileSync(stub, `#!/bin/sh\necho "$1 $2" >> ${shellPath(calls)}\n`);
    chmodSync(stub, 0o755);
    const hooks = [orders, money].map((repo) => join(git(repo, 'rev-parse', '--absolute-git-dir').trim(), 'hooks', 'post-checkout'));
    for (const file of hooks) {
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, `#!/bin/sh\n${hookBlock('checkout', shellPath(stub), config)}\n`);
      chmodSync(file, 0o755);
    }
    try {
      await runDiff('v1', undefined, { config, cache: false }, quiet);
      expect(existsSync(calls) ? readFileSync(calls, 'utf8') : '').toBe('');
      // The hook works: a checkout by hand starts it.
      git(orders, 'worktree', 'add', '-q', '--detach', join(scratch, 'by-hand'));
      expect(readFileSync(calls, 'utf8')).toBe('build --background\n');
      git(orders, 'worktree', 'remove', '--force', join(scratch, 'by-hand'));
    } finally {
      for (const file of hooks) rmSync(file);
    }
  }, 60_000);
});

describe.skipIf(posixOnly)('a hook on the index of a repository it compares', () => {
  it('is not run by any comparison, though a file there was touched', async () => {
    const ran = join(scratch, 'index-hook-ran');
    const hooks = [shop, orders, money].map((repo) => join(git(repo, 'rev-parse', '--absolute-git-dir').trim(), 'hooks', 'post-index-change'));
    for (const file of hooks) {
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, `#!/bin/sh\npwd >> ${shellPath(ran)}\n`);
      chmodSync(file, 0o755);
    }
    let hour = 1;
    // Its time alone moves, so git has something to write back to the index each time it looks.
    const touch = (): void => {
      hour += 1;
      for (const file of [join(orders, 'src', 'main.ts'), join(money, 'round.ts'), join(shop, '.gitignore')]) utimesSync(file, hour * 3600, hour * 3600);
    };
    try {
      const loaded = loadConfig(config);
      const comparisons: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
        ['check-change', () => checkWorkingTree(loaded, {})],
        ['check-change --base', () => checkWorkingTree(loaded, { base: 'v1' })],
        ['diff', () => runDiff('v1', undefined, { config, cache: false }, quiet)],
        ['spec diff', () => runSpecDiff('v1', undefined, { config }, quiet)],
        ['visualise --diff', () => changesAgainst('v1', { config }, () => {})],
      ];
      for (const [name, compare] of comparisons) {
        touch();
        await compare();
        expect(existsSync(ran) ? `${name}: ${readFileSync(ran, 'utf8')}` : '').toBe('');
      }
      // The hook works: git asked by hand, with its locks, starts it.
      touch();
      execFileSync('git', ['-C', orders, 'status'], { stdio: 'ignore', env: { ...process.env, GIT_OPTIONAL_LOCKS: '1' } });
      expect(existsSync(ran)).toBe(true);
    } finally {
      for (const file of hooks) rmSync(file);
    }
  }, 180_000);

  it('does not take a file whose time alone moved for a change', async () => {
    const clean = join(scratch, 'clean');
    makeRepository(clean, { ...nestApp('orders', 'orders'), 'flowatlas.config.json': configOf('.'), '.gitignore': '.flowatlas/\n' });
    git(clean, 'tag', 'v1');
    const at = join(clean, 'flowatlas.config.json');
    await buildProject({ config: at });
    utimesSync(join(clean, 'src', 'main.ts'), 7200, 7200);
    expect((await checkWorkingTree(loadConfig(at), { base: 'v1' })).read).toEqual([]);
    chmodSync(join(clean, 'src', 'main.ts'), 0o755);
    expect((await checkWorkingTree(loadConfig(at), { base: 'v1' })).read).toEqual(['orders']);
  }, 60_000);
});

describe.skipIf(posixOnly)('a run ended half-way', () => {
  /** Starts a diff with a temporary directory of its own, and hands over once it holds something `ready` waits for. */
  const started = async (name: string, ready: (temporary: string) => boolean, args: string[] = ['diff', 'v1', '--no-cache']) => {
    const temporary = join(scratch, name);
    mkdirSync(temporary);
    const child = spawn(process.execPath, [BIN, ...args, '--config', config, ...(args[0] === 'diff' ? ['--out', join(scratch, `${name}-out`)] : [])], { env: { ...process.env, TMPDIR: temporary }, stdio: 'ignore' });
    const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) => child.on('exit', (code, signal) => done({ code, signal })));
    while (!ready(temporary) && child.exitCode === null) await new Promise((done) => setTimeout(done, 2));
    return { child, ended, temporary };
  };
  const worktreeIn = (temporary: string): string | undefined => {
    const parent = readdirSync(temporary).find((entry) => entry.startsWith('flowatlas-wt-'));
    const tree = parent === undefined ? undefined : readdirSync(join(temporary, parent))[0];
    return parent === undefined || tree === undefined ? undefined : join(temporary, parent, tree);
  };
  const left = (temporary: string): string[] => readdirSync(temporary).filter((entry) => entry.startsWith('flowatlas-'));

  it('takes away what it made at either signal, being made or being read, and ends as the signal ends it', async () => {
    const moments: Array<[string, NodeJS.Signals, (temporary: string) => boolean]> = [
      ['making', 'SIGTERM', (temporary) => worktreeIn(temporary) !== undefined],
      ['library', 'SIGINT', (temporary) => existsSync(join(worktreeIn(temporary) ?? temporary, 'libs', 'money', '.git'))],
      ['reading', 'SIGTERM', (temporary) => existsSync(join(worktreeIn(temporary) ?? temporary, 'libs', 'money', 'round.ts')) && left(temporary).some((entry) => existsSync(join(temporary, entry, 'base', 'orders')))],
    ];
    for (const [name, signal, ready] of moments) {
      const { child, ended, temporary } = await started(name, ready);
      child.kill(signal);
      expect(await ended).toEqual({ code: null, signal });
      expect(left(temporary)).toEqual([]);
      expect(records()).toEqual([]);
    }
  }, 120_000);

  it('leaves another run\'s and the user\'s alone', async () => {
    const mine = join(scratch, 'flowatlas-wt-mine');
    git(orders, 'worktree', 'add', '-q', '--detach', mine);
    try {
      const other = await started('other', (temporary) => worktreeIn(temporary) !== undefined);
      const { child, ended, temporary } = await started('ended', (at) => worktreeIn(at) !== undefined);
      child.kill('SIGTERM');
      await ended;
      expect(left(temporary)).toEqual([]);
      expect(await other.ended).toEqual({ code: 0, signal: null });
      expect(records()).toEqual([`worktree ${mine}`]);
    } finally {
      git(orders, 'worktree', 'remove', '--force', mine);
    }
  }, 120_000);

  it('takes it away at a timeout of its own', async () => {
    const { ended, temporary } = await started('timeout', () => true, ['check-change', '--base', 'v1', '--timeout', '0.4']);
    expect((await ended).code).toBe(2);
    expect(left(temporary)).toEqual([]);
    expect(records()).toEqual([]);
  }, 60_000);
});

describe('a path in .gitmodules that is no submodule\'s', () => {
  const app = join(scratch, 'app');
  const library = join(app, 'libs', 'money');
  const beside = join(scratch, 'beside');
  const recordsOf = (repo: string): number => git(repo, 'worktree', 'list').trim().split('\n').length;
  const during = (ref: string) =>
    withWorktree(app, git(app, 'rev-parse', ref).trim(), (tree) =>
      withLibraries(app, tree, [], ({ whole }) => Promise.resolve({ whole, there: existsSync(join(tree.dir, 'libs/money/round.ts')), beside: recordsOf(beside), outside: readdirSync(join(tree.dir, '..')).length })),
    );

  beforeAll(() => {
    makeRepository(app, { 'index.ts': 'export {};\n' }, { 'libs/money': join(sources, 'money') });
    git(app, 'tag', 'v1');
    git(scratch, 'clone', '-q', join(sources, 'money'), beside);
  });
  afterEach(() => {
    git(app, 'reset', '-q', '--hard', 'v1');
  });

  it('never has another repository keep the worktree', async () => {
    for (const path of ['../beside', beside, '.git/modules/libs/money']) {
      git(app, 'config', '--file', '.gitmodules', 'submodule.libs/money.path', path);
      // Read from what git keeps of the submodule under its name.
      expect(await during('v1')).toEqual({ whole: true, there: true, beside: 1, outside: 1 });
    }
  });

  it.skipIf(posixOnly)('nor one that a link leads to', async () => {
    renameSync(library, `${library}-aside`);
    symlinkSync(beside, library, 'dir');
    try {
      expect(await during('v1')).toEqual({ whole: true, there: true, beside: 1, outside: 1 });
    } finally {
      unlinkSync(library);
      renameSync(`${library}-aside`, library);
    }
  });

  it.skipIf(posixOnly)('is never passed over in silence by a comparison of a service that reads it', async () => {
    const MOVE = 'Move the submodule to a path inside the repository, with no backslash and no symbolic link in it.';
    const make = (name: string, path: string, from: string): { root: string; at: string } => {
      const root = join(scratch, name);
      const nest = nestApp('orders', 'orders');
      const controller = String(nest['src/app.controller.ts']);
      makeRepository(root, { ...nest, 'src/app.controller.ts': `import { round } from '${from}';\nround(1);\n${controller}`, 'flowatlas.config.json': configOf('.'), '.gitignore': '.flowatlas/\n' });
      git(root, 'submodule', '--quiet', 'add', '--name', 'money', '--', join(sources, 'money'), path);
      git(root, 'commit', '-qam', 'money');
      git(root, 'tag', 'v1');
      return { root, at: join(root, 'flowatlas.config.json') };
    };
    const said = async (at: string, path: string, why: string): Promise<void> => {
      const expected = {
        reason: 'ref-not-found',
        service: 'orders',
        message: `orders: it reads ${path}, and flowatlas does not read a submodule there: ${why}, so it was not compared and is assumed unchanged`,
        hint: MOVE,
      };
      const run = await runDiff('v1', undefined, { config: at, failOnContractBreak: true }, quiet);
      expect(run.report.warnings).toContainEqual(expected);
      expect(run.report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
      expect(run.exitCode).toBe(EXIT.failed);
      expect((await runSpecDiff('v1', undefined, { config: at }, quiet)).exitCode).toBe(EXIT.failed);
      const printed: string[] = [];
      expect((await changesAgainst('v1', { config: at }, (line) => printed.push(line))).notCompared).toEqual([{ service: 'orders', message: expected.message, hint: MOVE }]);
      expect(printed).toContain(`warning: ${expected.message}. ${MOVE}`);
      for (const base of [{ base: 'v1' }, {}]) {
        const check = await checkWorkingTree(loadConfig(at), base);
        expect(check.report.warnings, JSON.stringify(base)).toContainEqual(expected);
        expect(check.report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
        expect(checkChangeAnswer(check, { maxNodes: 10 })).toMatchObject({ verdict: 'unknown' });
      }
    };

    const slashed = make('slashed', 'libs\\money', '../libs\\\\money/round');
    await buildProject({ config: slashed.at });
    const inside = join(slashed.root, 'libs\\money');
    writeFileSync(join(inside, 'round.ts'), 'export const round = (value: string): string => value;\n');
    git(inside, 'commit', '-qam', 'words');
    await said(slashed.at, 'libs\\money', 'its path holds a backslash');
    // Both sides at a commit, and an environment, which refuses it outright.
    git(slashed.root, 'commit', '-qam', 'words');
    git(slashed.root, 'tag', 'v2');
    expect((await runDiff('v1', 'v2', { config: slashed.at, failOnContractBreak: true }, quiet)).exitCode).toBe(EXIT.failed);
    const checked = await runCheck({ config: slashed.at, env: ['prod'], pin: ['orders=v1'] }, quiet);
    expect(checked.exitCode).toBe(EXIT.cannotRun);
    expect(checked.text).toContain('does not read a submodule there: its path holds a backslash');
    expect(git(inside, 'worktree', 'list').trim().split('\n')).toHaveLength(1);

    const linked = make('linked', 'libs/money', '../libs/money/round');
    await buildProject({ config: linked.at });
    renameSync(join(linked.root, 'libs/money'), join(scratch, 'linked-money'));
    symlinkSync(join(scratch, 'linked-money'), join(linked.root, 'libs/money'), 'dir');
    writeFileSync(join(linked.root, 'src', 'more.ts'), 'export const more = 1;\n');
    await said(linked.at, 'libs/money', 'its path goes through a symbolic link');
  }, 120_000);

  it('does not stand in the way of a comparison when no code names it', async () => {
    const root = join(scratch, 'hostile');
    const nest = nestApp('orders', 'orders');
    const entries = ['../elsewhere', '..', '.', '/srv/kit', '.git', '.git/modules/kit', 'vendor\\\\kit'].map((path, index) => `[submodule "h${index}"]\n\tpath = ${path}\n\turl = https://git.example.com/h.git\n`).join('');
    // Words the code of an ordinary service holds.
    const words = "export const parts = ['.', '..', '.git', './', '../'];\n";
    makeRepository(root, { ...nest, 'src/words.ts': words, '.gitmodules': entries, 'flowatlas.config.json': configOf('.'), '.gitignore': '.flowatlas/\n' });
    git(root, 'tag', 'v1');
    writeFileSync(join(root, 'src', 'more.controller.ts'), readFileSync(join(orders, 'src', 'more.controller.ts'), 'utf8'));
    const run = await runDiff('v1', undefined, { config: join(root, 'flowatlas.config.json'), failOnContractBreak: true }, quiet);
    expect(run.report.warnings.filter(({ reason }) => reason === 'ref-not-found')).toEqual([]);
    expect(run.report.nodes.added).toEqual(expect.arrayContaining(['orders#src/more.controller.ts:More.all']));
    expect(run.exitCode).toBe(EXIT.ok);
  }, 60_000);

  it('is not where one is made in the tree read', async () => {
    for (const [index, path] of ['../out', join(scratch, 'out'), '.git/out'].entries()) {
      git(app, 'config', '--file', '.gitmodules', 'submodule.libs/money.path', path);
      git(app, 'commit', '-qam', `path ${index}`);
      git(app, 'tag', `path-${index}`);
      git(app, 'reset', '-q', '--hard', 'v1');
      // The library the tree records is then named nowhere, and so not there.
      expect(await during(`path-${index}`)).toEqual({ whole: false, there: false, beside: 1, outside: 1 });
      expect(existsSync(join(scratch, 'out'))).toBe(false);
    }
  });
});
