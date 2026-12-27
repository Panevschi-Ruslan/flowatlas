/**
 * The action as a repository of its own (P433): what action-mirror.mjs writes,
 * and what it refuses to.
 *
 *   node --test scripts/action-mirror.test.mjs
 *
 * Each test runs a copy of the script in a small repository made for it in a
 * temporary directory, with the real `action/`, so the tag, the commit and the
 * uncommitted changes are the test's own and this checkout is only read.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

const ROOT = join(import.meta.dirname, '..');
const VERSION = '9.8.7';
const FILES = ['LICENSE', 'README.md', 'action.yml', 'src/bases.mjs', 'src/lib.mjs', 'src/prepare.mjs', 'src/publish.mjs', 'src/release.json', 'src/run.mjs'];

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-mirror-'));
// Only files for git, and nobody's configuration or passwords: a mistake in a test cannot reach github.com.
writeFileSync(join(scratch, 'gitconfig'), `[url "${pathToFileURL(join(scratch, 'no-hub')).href}/"]\n\tinsteadOf = https://github.com/\n[credential]\n\thelper =\n`);
Object.assign(process.env, { GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(scratch, 'gitconfig') });
const template = join(scratch, 'template');
let source;
let out;
let count = 0;

const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
const mirror = (...args) => {
  const run = spawnSync(process.execPath, [join(source, 'scripts', 'action-mirror.mjs'), '--out', out, ...args], { encoding: 'utf8' });
  return { status: run.status, log: `${run.stdout}${run.stderr}` };
};
const filesOf = (dir) =>
  readdirSync(dir, { recursive: true })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => !path.startsWith('.git') && !statSync(join(dir, path)).isDirectory())
    .sort();
const contentsOf = (dir) => Object.fromEntries(filesOf(dir).map((path) => [path, readFileSync(join(dir, path), 'utf8')]));
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

before(() => {
  for (const path of ['action', 'LICENSE', 'scripts/action-mirror.mjs']) cpSync(join(ROOT, path), join(template, path), { recursive: true });
  write(join(template, 'packages/cli/package.json'), JSON.stringify({ version: VERSION }));
  git(template, 'init', '-q', '-b', 'main');
  git(template, 'add', '-A');
  git(template, 'commit', '-q', '-m', 'release');
  git(template, 'tag', '-a', `v${VERSION}`, '-m', VERSION);
});
beforeEach(() => {
  count += 1;
  source = join(scratch, `source-${count}`);
  out = join(scratch, `out-${count}`);
  cpSync(template, source, { recursive: true });
});
after(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** Refused, for this reason, and the folder is as it was. */
const refused = (reason, ...args) => {
  const was = existsSync(out) ? contentsOf(out) : undefined;
  const run = mirror(...args);
  assert.equal(run.status, 2, run.log);
  assert.match(run.log, /^refused, nothing written: /);
  assert.match(run.log, reason);
  assert.deepEqual(existsSync(out) ? contentsOf(out) : undefined, was);
};

describe('the action as a repository of its own (P433)', () => {
  it('holds the listed files and no other, action.yml at its root as it is here', () => {
    const run = mirror();
    assert.equal(run.status, 0, run.log);
    assert.deepEqual(filesOf(out), FILES);
    for (const [to, from] of [['action.yml', 'action/action.yml'], ['LICENSE', 'LICENSE'], ['src/lib.mjs', 'action/src/lib.mjs']]) {
      assert.ok(readFileSync(join(out, to)).equals(readFileSync(join(ROOT, from))), to);
    }
  });

  it('holds every file action.yml runs and every file those import', () => {
    mirror();
    const runs = [...readFileSync(join(out, 'action.yml'), 'utf8').matchAll(/\$GITHUB_ACTION_PATH\/([\w./-]+)/g)].map(([, path]) => path);
    assert.ok(runs.length >= 3, 'action.yml runs nothing');
    for (const path of runs) assert.ok(existsSync(join(out, path)), path);
    for (const path of FILES.filter((name) => name.endsWith('.mjs'))) {
      const text = readFileSync(join(out, path), 'utf8');
      for (const [, to] of text.matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) assert.ok(existsSync(join(out, dirname(path), to)), `${path} imports ${to}`);
    }
  });

  it('says the version in every uses: line and the version and commit in release.json', () => {
    mirror();
    const used = [...readFileSync(join(out, 'README.md'), 'utf8').matchAll(/uses: Panevschi-Ruslan\/flowatlas-action@(\S+)/g)].map(([, ref]) => ref);
    assert.deepEqual([...new Set(used)], [`v${VERSION}`]);
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'src/release.json'), 'utf8')), { version: VERSION, commit: git(source, 'rev-parse', 'HEAD') });
  });

  it('installs its own version at a commit, where the folder it is written from installs the newest', { skip: process.platform === 'win32' }, () => {
    mirror();
    const bin = join(scratch, 'bin');
    write(join(bin, 'npm'), '#!/bin/sh\necho "npm $*"\n');
    chmodSync(join(bin, 'npm'), 0o755);
    const project = join(scratch, 'project');
    write(join(project, 'flowatlas.config.json'), '{"services":[]}');
    const installedBy = (dir, ref) => {
      const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, INPUT_BASE: 'HEAD', INPUT_VERSION: '', GITHUB_ACTION_REF: ref, GITHUB_EVENT_PATH: '', GITHUB_OUTPUT: join(scratch, 'output'), GITHUB_WORKSPACE: project };
      const run = spawnSync(process.execPath, [join(dir, 'src/prepare.mjs')], { cwd: project, encoding: 'utf8', env });
      assert.equal(run.status, 0, run.stderr);
      return /^npm install .*@flowatlas\/cli@(\S+)$/m.exec(run.stdout)?.[1];
    };
    const commit = '4f1c2a9d0b7e6c5a4f3e2d1c0b9a8f7e6d5c4b3a';
    assert.equal(installedBy(out, commit), VERSION);
    assert.equal(installedBy(out, 'v1.2.3'), '1.2.3');
    assert.equal(installedBy(join(source, 'action'), commit), 'latest');
    assert.equal(installedBy(join(source, 'action'), 'v1.2.3'), '1.2.3');
  });

  it('changes nothing the second time, and --check passes until the folder is edited', () => {
    mirror();
    const was = contentsOf(out);
    assert.equal(mirror().status, 0);
    assert.deepEqual(contentsOf(out), was);
    assert.equal(mirror('--check').status, 0);

    writeFileSync(join(out, 'src/run.mjs'), 'edited');
    write(join(out, 'extra.txt'), 'x');
    rmSync(join(out, 'LICENSE'));
    const edited = contentsOf(out);
    const run = mirror('--check');
    assert.equal(run.status, 1, run.log);
    for (const said of [/^src\/run\.mjs: differs$/m, /^LICENSE: missing$/m, /^extra\.txt: not the action's$/m]) assert.match(run.log, said);
    assert.deepEqual(contentsOf(out), edited);
  });

  it('checks a folder that is not there without making it', () => {
    assert.equal(mirror('--check').status, 1);
    assert.equal(existsSync(out), false);
  });

  it('leaves .git alone, and prints the commands that publish only where there is one', () => {
    assert.doesNotMatch(mirror().log, /push origin/);
    git(out, 'init', '-q', '-b', 'main');
    const head = readFileSync(join(out, '.git/HEAD'), 'utf8');
    const entries = readdirSync(join(out, '.git'), { recursive: true }).sort();
    const run = mirror();
    assert.equal(run.status, 0, run.log);
    assert.match(run.log, new RegExp(`tag -a v${VERSION} -m "${VERSION}"`));
    assert.match(run.log, new RegExp(`push origin main v${VERSION}`));
    assert.equal(readFileSync(join(out, '.git/HEAD'), 'utf8'), head);
    assert.deepEqual(readdirSync(join(out, '.git'), { recursive: true }).sort(), entries);
    assert.doesNotMatch(mirror('--preview').log, /push origin/);
  });

  it('refuses a folder with a file that is not the action\'s, and names it', () => {
    write(join(out, 'src/notes.txt'), 'mine');
    refused(/src\/notes\.txt/);
    refused(/src\/notes\.txt/, '--preview');
  });

  it('refuses files with the right names that it did not write, and starts in an empty clone', () => {
    write(join(out, 'README.md'), 'mine');
    write(join(out, 'LICENSE'), 'mine');
    refused(/no src\/release\.json/);
    write(join(out, 'src/release.json'), '{}');
    refused(/no src\/release\.json/);
    rmSync(out, { recursive: true });
    mkdirSync(out);
    git(out, 'init', '-q', '-b', 'main');
    assert.equal(mirror().status, 0);
    assert.deepEqual(filesOf(out), FILES);
  });

  it('refuses a link where a file would be, rather than write through it', { skip: process.platform === 'win32' }, () => {
    const elsewhere = join(scratch, 'elsewhere.md');
    writeFileSync(elsewhere, 'mine');
    mkdirSync(out);
    symlinkSync(elsewhere, join(out, 'README.md'));
    refused(/README\.md/);
    assert.equal(readFileSync(elsewhere, 'utf8'), 'mine');
  });

  it('refuses a file of the action it does not list, and lets a test be', () => {
    write(join(source, 'action/src/new.test.mjs'), '');
    assert.equal(mirror('--preview').status, 0);
    write(join(source, 'action/src/new.mjs'), '');
    refused(/action\/src\/new\.mjs/, '--preview');
  });

  it('refuses a release.json beside the source, which would change the version today\'s address picks', () => {
    write(join(source, 'action/src/release.json'), '{}');
    refused(/action\/src\/release\.json/, '--preview');
  });

  it('refuses a commit that is not the tag, which a preview does not ask for', () => {
    git(source, 'commit', '-q', '--allow-empty', '-m', 'after');
    refused(new RegExp(`HEAD is not the tag v${VERSION}`));
    assert.equal(mirror('--preview').status, 0);
  });

  it('refuses a changed action/, which a preview does not', () => {
    write(join(source, 'action/action.yml'), `${readFileSync(join(source, 'action/action.yml'), 'utf8')}# changed\n`);
    refused(/uncommitted changes[^]*action\/action\.yml/);
    assert.equal(mirror('--preview').status, 0);
  });

  it('refuses a README that uses the action at anything but an exact version', () => {
    write(join(source, 'action/README.md'), 'uses: Panevschi-Ruslan/flowatlas-action@main\n');
    refused(/exact version/, '--preview');
  });

  it('refuses to run without a folder', () => {
    const run = spawnSync(process.execPath, [join(source, 'scripts/action-mirror.mjs')], { encoding: 'utf8' });
    assert.equal(run.status, 2);
    assert.match(run.stderr, /--out <folder> is required/);
  });
});
