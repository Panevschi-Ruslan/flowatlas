/**
 * Whether a service's checkout is behind its upstream branch, as of the last
 * fetch (P414).
 *
 * P230 says when a checkout moved since the build. A checkout that never moved
 * and is behind what the team merged says nothing there: the graph matches the
 * disk, the disk is old. Git already knows by how much, from the
 * remote-tracking ref the last fetch wrote, and this asks it that and only
 * that: never a fetch, never the network (D1). How old that knowledge is, is
 * said beside it, so the count is not over-trusted.
 *
 * Bounded (D2): two git calls per checkout at most, each with a timeout, and
 * none while the checkout's HEAD, its fetch and its refs are as they were
 * last asked. No git, no checkout, a detached HEAD, no upstream or a shallow
 * clone says nothing and never fails.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gitDirsOf, headOf, type Freshness } from './freshness.js';

/** A branch against its upstream, from the remote-tracking ref this checkout holds. */
export interface Upstream {
  /** The upstream as git names it short: `origin/main`. */
  ref: string;
  /** Commits on the upstream that HEAD does not have. */
  behind: number;
  /** Commits on HEAD that the upstream does not have. */
  ahead: number;
  /**
   * When the last fetch wrote: `FETCH_HEAD`'s time, or the upstream ref's own
   * when there is no `FETCH_HEAD`; null when neither says (a clone never
   * fetched since, whose refs are packed).
   */
  fetchedMs: number | null;
}

/**
 * `off` says nothing of any upstream: for a run whose output must not depend
 * on what a checkout last fetched, as the snapshot gates of this repository,
 * whose fixtures sit in its own checkout, or a CI job that keeps a report.
 */
export const UPSTREAM_ENV = 'FLOWATLAS_UPSTREAM';

/** Runs git in a directory and hands back what it printed, or undefined when it failed, was missing or took too long. */
export type GitRunner = (args: readonly string[], cwd: string) => string | undefined;

/** How long one git call may take before nothing is said. */
const GIT_TIMEOUT_MS = 3000;

const runGit: GitRunner = (args, cwd) => {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: GIT_TIMEOUT_MS }).trim();
  } catch {
    return undefined;
  }
};

const mtimeOf = (path: string): number | null => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
};

/** What was asked of each checkout, kept while nothing it depends on moved. */
const named = new Map<string, { key: string; full: string | undefined }>();
const counted = new Map<string, { key: string; upstream: Upstream | undefined }>();

/**
 * The current branch of the checkout `dir` is in, against its upstream (P414);
 * undefined when nothing can say: not a checkout, no git, a detached HEAD, no
 * upstream, a shallow clone, a count git would not give.
 */
export const upstreamOf = (dir: string, git: GitRunner = runGit): Upstream | undefined => {
  if (process.env[UPSTREAM_ENV] === 'off') return undefined;
  const dirs = gitDirsOf(dir);
  if (dirs === undefined) return undefined;
  const head = headOf(dir);
  if (head.branch === null || head.commit === null) return undefined;
  // A shallow clone's history stops short, so a count from it is not one.
  if (existsSync(join(dirs.commonDir, 'shallow'))) return undefined;
  // Which ref the branch follows moves only with the branch or the configuration.
  const nameKey = JSON.stringify([head.branch, mtimeOf(join(dirs.commonDir, 'config'))]);
  let name = named.get(dirs.gitDir);
  if (name === undefined || name.key !== nameKey) {
    const said = git(['rev-parse', '--symbolic-full-name', '@{upstream}'], dir);
    name = { key: nameKey, full: said !== undefined && said.startsWith('refs/') ? said : undefined };
    named.set(dirs.gitDir, name);
  }
  const full = name.full;
  if (full === undefined) return undefined;
  const fetchHead = mtimeOf(join(dirs.gitDir, 'FETCH_HEAD')) ?? mtimeOf(join(dirs.commonDir, 'FETCH_HEAD'));
  const loose = mtimeOf(join(dirs.commonDir, full));
  const countKey = JSON.stringify([head.commit, full, fetchHead, loose, mtimeOf(join(dirs.commonDir, 'packed-refs'))]);
  const known = counted.get(dirs.gitDir);
  if (known !== undefined && known.key === countKey) return known.upstream;
  const counts = /^(\d+)\s+(\d+)$/.exec(git(['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], dir) ?? '');
  const upstream =
    counts === null
      ? undefined
      : {
          ref: full.replace(/^refs\/(?:remotes|heads)\//, ''),
          ahead: Number(counts[1]),
          behind: Number(counts[2]),
          fetchedMs: fetchHead ?? loose,
        };
  counted.set(dirs.gitDir, { key: countKey, upstream });
  return upstream;
};

/** Services of one checkout that is behind its upstream. */
export interface CheckoutBehind {
  services: string[];
  upstream: Upstream;
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The checkouts of the services the build read that are behind their
 * upstream (P414), one entry per checkout with every service in it. A
 * checkout only ahead, or level, says nothing; nor does one not here.
 */
export const checkoutsBehind = (
  freshness: Freshness | undefined,
  upstream: (dir: string) => Upstream | undefined = (dir) => upstreamOf(dir),
): CheckoutBehind[] => {
  if (freshness === undefined) return [];
  const byCheckout = new Map<string, CheckoutBehind>();
  for (const [service, known] of Object.entries(freshness.services).sort(([a], [b]) => byName(a, b))) {
    if (!existsSync(known.dir)) continue;
    const checkout = gitDirsOf(known.dir)?.gitDir;
    if (checkout === undefined) continue;
    const already = byCheckout.get(checkout);
    if (already !== undefined) {
      already.services.push(service);
      continue;
    }
    const found = upstream(known.dir);
    if (found !== undefined && found.behind > 0) byCheckout.set(checkout, { services: [service], upstream: found });
  }
  return [...byCheckout.values()].sort((a, b) => byName(a.services[0] as string, b.services[0] as string));
};

/** How long ago a time was, as a person says it. */
export const agoOf = (thenMs: number, nowMs: number): string => {
  const minutes = Math.floor(Math.max(0, nowMs - thenMs) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `${Math.floor(hours / 24)} days ago`;
};

/** `orders, payments: 12 commits behind origin/main (last fetch 2 days ago)`; with `and 3 ahead of` when diverged. */
export const behindLine = (item: CheckoutBehind, nowMs: number = Date.now()): string => {
  const { behind, ahead, ref, fetchedMs } = item.upstream;
  const commits = `${behind} commit${behind === 1 ? '' : 's'} behind`;
  const where = ahead > 0 ? `${commits} and ${ahead} ahead of ${ref}` : `${commits} ${ref}`;
  const when = fetchedMs === null ? 'never fetched' : `last fetch ${agoOf(fetchedMs, nowMs)}`;
  return `${item.services.join(', ')}: ${where} (${when})`;
};
