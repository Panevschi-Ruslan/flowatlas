import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FRESHNESS_FORMAT_VERSION, type Freshness } from './freshness.js';
import { agoOf, behindLine, checkoutsBehind, upstreamOf, type GitRunner } from './upstream.js';

/**
 * A repository with a bare remote beside it on disk, its "remote" a path:
 * nothing here reaches the network. Git is run with no global or system
 * configuration, so a hook or a signing setting of whoever runs the tests
 * plays no part.
 */
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-upstream-'));
const saved = { global: process.env['GIT_CONFIG_GLOBAL'], system: process.env['GIT_CONFIG_NOSYSTEM'], upstream: process.env['FLOWATLAS_UPSTREAM'] };
const remote = join(scratch, 'remote.git');
const work = join(scratch, 'work');
const other = join(scratch, 'other');

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const commit = (cwd: string, message: string): void => {
  git(cwd, 'commit', '-q', '--allow-empty', '-m', message);
};

beforeAll(() => {
  const config = join(scratch, 'empty.gitconfig');
  writeFileSync(config, '');
  process.env['GIT_CONFIG_GLOBAL'] = config;
  process.env['GIT_CONFIG_NOSYSTEM'] = '1';
  delete process.env['FLOWATLAS_UPSTREAM'];
  git(scratch, 'init', '-q', '--bare', '-b', 'main', remote);
  git(scratch, 'init', '-q', '-b', 'main', work);
  commit(work, 'one');
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-q', '-u', 'origin', 'main');
  git(scratch, 'clone', '-q', remote, other);
  commit(other, 'two');
  commit(other, 'three');
  git(other, 'push', '-q', 'origin', 'main');
});

afterAll(() => {
  for (const [key, value] of [['GIT_CONFIG_GLOBAL', saved.global], ['GIT_CONFIG_NOSYSTEM', saved.system], ['FLOWATLAS_UPSTREAM', saved.upstream]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(scratch, { recursive: true, force: true });
});

describe('a checkout behind its upstream, as of the last fetch (P414)', () => {
  it('counts nothing behind before a fetch has brought the remote commits in', () => {
    expect(upstreamOf(work)).toMatchObject({ ref: 'origin/main', behind: 0, ahead: 0 });
  });

  it('counts the commits behind after a fetch, with when the fetch was', () => {
    git(work, 'fetch', '-q');
    const upstream = upstreamOf(work);
    expect(upstream).toMatchObject({ ref: 'origin/main', behind: 2, ahead: 0 });
    expect(upstream?.fetchedMs).toBeTypeOf('number');
  });

  it('says ahead beside behind when the two diverged', () => {
    commit(work, 'mine');
    expect(upstreamOf(work)).toMatchObject({ behind: 2, ahead: 1 });
  });

  it('asks git again only when HEAD, the fetch or the refs moved', () => {
    const fresh = join(scratch, 'counted');
    git(scratch, 'clone', '-q', remote, fresh);
    let calls = 0;
    const counting: GitRunner = (args, cwd) => {
      calls += 1;
      try {
        return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch {
        return undefined;
      }
    };
    upstreamOf(fresh, counting);
    upstreamOf(fresh, counting);
    expect(calls).toBe(2);
    commit(fresh, 'moved');
    upstreamOf(fresh, counting);
    expect(calls).toBe(3);
  });

  it('says never fetched for a clone whose remote refs are only packed', () => {
    const cloned = join(scratch, 'cloned');
    git(scratch, 'clone', '-q', remote, cloned);
    git(cloned, 'reset', '-q', '--hard', 'HEAD~1');
    const upstream = upstreamOf(cloned);
    expect(upstream).toEqual({ ref: 'origin/main', behind: 1, ahead: 0, fetchedMs: null });
    expect(behindLine({ services: ['orders'], upstream: upstream! })).toBe('orders: 1 commit behind origin/main (never fetched)');
  });

  it('says nothing with no upstream, a detached HEAD, a shallow clone or no checkout', () => {
    const lonely = join(scratch, 'lonely');
    git(scratch, 'clone', '-q', remote, lonely);
    git(lonely, 'switch', '-q', '-c', 'lonely');
    expect(upstreamOf(lonely)).toBeUndefined();
    git(lonely, 'switch', '-q', '--detach', 'main');
    expect(upstreamOf(lonely)).toBeUndefined();
    const shallow = join(scratch, 'shallow');
    git(scratch, 'clone', '-q', '--depth', '1', `file://${remote}`, shallow);
    git(shallow, 'reset', '-q', '--hard', 'HEAD');
    expect(upstreamOf(shallow)).toBeUndefined();
    expect(upstreamOf(join(scratch))).toBeUndefined();
  });

  it('says nothing, and never fails, when git cannot run', () => {
    const missing: GitRunner = () => undefined;
    const elsewhere = join(scratch, 'elsewhere');
    git(scratch, 'clone', '-q', remote, elsewhere);
    expect(upstreamOf(elsewhere, missing)).toBeUndefined();
  });

  it('gives one line per checkout that is behind, naming every service in it', () => {
    const freshness: Freshness = {
      freshnessFormatVersion: FRESHNESS_FORMAT_VERSION,
      builtAt: 'then',
      services: {
        orders: { dir: work, commit: null, branch: null, dirty: false, files: {} },
        payments: { dir: work, commit: null, branch: null, dirty: false, files: {} },
        shop: { dir: other, commit: null, branch: null, dirty: false, files: {} },
      },
    };
    const behind = checkoutsBehind(freshness);
    expect(behind.map((item) => item.services)).toEqual([['orders', 'payments']]);
    expect(behindLine(behind[0]!, behind[0]!.upstream.fetchedMs! + 2 * 86_400_000)).toBe('orders, payments: 2 commits behind and 1 ahead of origin/main (last fetch 2 days ago)');
  });

  it('says nothing of any upstream with FLOWATLAS_UPSTREAM=off', () => {
    process.env['FLOWATLAS_UPSTREAM'] = 'off';
    try {
      expect(upstreamOf(work)).toBeUndefined();
    } finally {
      delete process.env['FLOWATLAS_UPSTREAM'];
    }
    expect(upstreamOf(work)).toMatchObject({ behind: 2 });
  });

  it('says an age as a person does', () => {
    expect(agoOf(0, 30_000)).toBe('just now');
    expect(agoOf(0, 60_000)).toBe('1 minute ago');
    expect(agoOf(0, 3 * 3_600_000)).toBe('3 hours ago');
    expect(agoOf(0, 3 * 86_400_000)).toBe('3 days ago');
  });
});
