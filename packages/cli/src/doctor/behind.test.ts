import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from '../commands/build.js';
import { runDoctorCommand } from '../commands/doctor.js';

/**
 * doctor on a checkout behind its upstream (P414): a project in a repository
 * with a bare remote beside it on disk, so nothing reaches the network, and
 * git run with no global or system configuration.
 */
const FIXED = '2026-01-01T00:00:00.000Z';
const quiet = { out(): void {}, err(): void {}, tty: false };
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-behind-cli-'));
const saved = { global: process.env['GIT_CONFIG_GLOBAL'], system: process.env['GIT_CONFIG_NOSYSTEM'], upstream: process.env['FLOWATLAS_UPSTREAM'] };
const remote = join(scratch, 'remote.git');
const project = join(scratch, 'shop');
const team = join(scratch, 'team');
const config = join(project, 'flowatlas.config.json');

const write = (path: string, text: string): void => {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd, stdio: 'ignore' });
};

beforeAll(async () => {
  const empty = join(scratch, 'empty.gitconfig');
  writeFileSync(empty, '');
  process.env['GIT_CONFIG_GLOBAL'] = empty;
  process.env['GIT_CONFIG_NOSYSTEM'] = '1';
  delete process.env['FLOWATLAS_UPSTREAM'];
  write(config, '{ "services": [{ "name": "payments", "repo": "./payments", "type": "nestjs" }, { "name": "orders", "repo": "./orders", "type": "nestjs" }] }\n');
  write(join(project, '.gitignore'), '.flowatlas/\n');
  for (const name of ['payments', 'orders']) {
    write(join(project, name, 'package.json'), `{ "name": "${name}" }\n`);
    write(join(project, name, 'src', `${name}.service.ts`), 'export class Service {}\n');
  }
  git(scratch, 'init', '-q', '--bare', '-b', 'main', remote);
  git(project, 'init', '-q', '-b', 'main');
  git(project, 'add', '.');
  git(project, 'commit', '-q', '-m', 'one');
  git(project, 'remote', 'add', 'origin', remote);
  git(project, 'push', '-q', '-u', 'origin', 'main');
  await buildProject({ config, builtAt: FIXED, cache: false });
}, 180_000);

afterAll(() => {
  for (const [key, value] of [['GIT_CONFIG_GLOBAL', saved.global], ['GIT_CONFIG_NOSYSTEM', saved.system], ['FLOWATLAS_UPSTREAM', saved.upstream]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(scratch, { recursive: true, force: true });
});

describe('doctor says when a checkout is behind its upstream (P414)', () => {
  it('says nothing while the checkout is level with what it last fetched', () => {
    expect(JSON.stringify(runDoctorCommand({ config, contracts: false }, quiet).complete)).not.toContain('checkout-behind');
  });

  it('says one row for the checkout, naming both services in it, with the hint to pull', () => {
    git(scratch, 'clone', '-q', remote, team);
    git(team, 'commit', '-q', '--allow-empty', '-m', 'two');
    git(team, 'commit', '-q', '--allow-empty', '-m', 'three');
    git(team, 'push', '-q', 'origin', 'main');
    git(project, 'fetch', '-q');
    const said = JSON.stringify(runDoctorCommand({ config, contracts: false }, quiet).complete);
    expect(said.match(/"checkout-behind"/g)?.length).toBe(1);
    expect(said).toContain('orders, payments: 2 commits behind origin/main (last fetch just now)');
  });
});
