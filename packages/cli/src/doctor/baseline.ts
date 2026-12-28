/**
 * What the project has already agreed to live with.
 *
 * A tool that fails a build the first time it is run in a project with history
 * is a tool that gets switched off that afternoon. The baseline is the number
 * that was true when somebody looked, committed beside the configuration, and
 * `--strict` asks one question of it: did the count of things a person could
 * act on go up.
 *
 * Two decisions make that question answerable. A key does not carry a line, so
 * reformatting a file cannot grow the baseline; and only actionable rows are
 * counted, because an informational row records a limit of static reading that
 * no edit to the repository would remove — failing a build on one is asking for
 * the impossible.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { userInfo } from 'node:os';
import { idWithoutCredentials, namesKey, rowKindOf, tally, type Unresolved } from '@flowatlas/core';
import { z } from 'zod';
import { BASELINE_FORMAT_VERSION, type BaselineDelta } from './schema.js';

export { BASELINE_FORMAT_VERSION };

/** One key, and how many places it stands for. */
export interface KeyCount {
  key: string;
  count: number;
}

export interface UnresolvedSnapshot {
  /** Places a person can act on: what `--strict` compares. */
  total: number;
  /** Actionable places, by reason. */
  byReason: Record<string, number>;
  /** Actionable places, by service. */
  byService: Record<string, number>;
  /** Every actionable key with its count, in key order. */
  keys: KeyCount[];
  /**
   * The informational side - gap rows at `info` - recorded and never compared.
   *
   * Kept so a reader can see it move — 731 places folded into 17 rows is a
   * number worth watching — without a build ever failing on it.
   */
  info: { rows: number; sites: number };
  /**
   * Places where nothing joins, which is not the same as places it could not
   * read.
   *
   * Recorded and never compared, like `info`, and kept out of every total: a
   * template binding that assigns to a field has no other end in any project,
   * so counting it as something the tool missed would make every figure beside
   * it worth less.
   */
  nothing: { rows: number; sites: number };
}

export interface Baseline {
  baselineFormatVersion: number;
  schemaVersion: number;
  flowatlasVersion: string;
  /** ISO-8601. */
  acceptedAt: string;
  /** Git identity, or the account name; informational only. */
  acceptedBy: string;
  graph: {
    builtAt: string;
    services: Record<string, { sha: string | null }>;
  };
  unresolved: UnresolvedSnapshot;
  /** Errors are never baselined; a marker that lies is never acceptable. */
  markers: { warnings: number };
  /** The same for contracts: recorded for a reader, never compared. */
  contracts: { warnings: number; infos: number; ignored: number };
  /**
   * The rule violations accepted, by key (`rule|<name>|<from>|<to>`, or
   * `rule|<name>|unchecked|<side>`), version 2 (P114). Keys carry no line
   * (D5). A version-1 baseline reads as `{}`: nothing accepted.
   */
  rules?: Record<string, 1>;
}

const counts = z.record(z.string(), z.number().int().nonnegative());

export const baselineSchema = z.object({
  baselineFormatVersion: z.number().int().positive(),
  schemaVersion: z.number().int().nonnegative(),
  flowatlasVersion: z.string(),
  acceptedAt: z.string(),
  acceptedBy: z.string(),
  graph: z.object({
    builtAt: z.string(),
    services: z.record(z.string(), z.object({ sha: z.string().nullable() })),
  }),
  unresolved: z.object({
    total: z.number().int().nonnegative(),
    byReason: counts,
    byService: counts,
    keys: z.array(z.object({ key: z.string(), count: z.number().int().positive() })),
    info: z.object({
      rows: z.number().int().nonnegative(),
      sites: z.number().int().nonnegative(),
    }),
    // Written since the third level existed; a baseline accepted before it is
    // still a baseline, and reads as having none.
    nothing: z
      .object({
        rows: z.number().int().nonnegative(),
        sites: z.number().int().nonnegative(),
      })
      .default({ rows: 0, sites: 0 }),
  }),
  markers: z.object({ warnings: z.number().int().nonnegative() }),
  contracts: z.object({
    warnings: z.number().int().nonnegative(),
    infos: z.number().int().nonnegative(),
    ignored: z.number().int().nonnegative(),
  }),
  rules: z.record(z.string(), z.literal(1)).default({}),
});

/** The rule keys a run would accept: every violation nothing excused, and every rule that could not be checked. */
export const rulesSnapshotOf = (report: { violations: ReadonlyArray<{ key: string }>; unchecked: ReadonlyArray<{ key: string }> }): Record<string, 1> =>
  Object.fromEntries([...report.violations, ...report.unchecked].map((item) => item.key).sort().map((key) => [key, 1 as const]));

/**
 * The symbol as a key can hold it: one line, and not an essay.
 *
 * A row names the expression it gave up on as it is written, which can be four
 * lines of a call. Collapsing the whitespace makes the key survive a reformat
 * of that very expression — the thing D3 is for — and keeps the baseline a file
 * a person can read a line at a time.
 */
const flatten = (symbol: string): string => {
  const flat = symbol.replace(/\s+/g, ' ').trim();
  return flat.length > 120 ? `${flat.slice(0, 119)}…` : flat;
};

/**
 * What identifies a row across two builds.
 *
 * No line: a row that moved down a file when an import was added is the same
 * row, and a baseline that disagreed would fail every reformat. The symbol is
 * in, because two methods in one file failing for the same reason are two
 * things to fix and one of them being fixed should show.
 */
export const unresolvedKey = (row: Unresolved, service?: string): string =>
  `${row.service ?? service ?? ''}|${row.file}|${row.symbol === undefined ? '' : flatten(row.symbol)}|${row.reason}`;

/** Whether a row names something a person could change. */
export const isActionable = (row: Unresolved): boolean => (row.level ?? 'action') === 'action';

const sitesOf = (row: Unresolved): number => row.sites ?? 1;

const sorted = (counted: Map<string, number>): Record<string, number> =>
  Object.fromEntries([...counted.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));

/**
 * The project as it stands, counted the way the baseline counts it.
 *
 * `ignoreReasons` takes a reason out of the totals and out of the keys, so a
 * project can put its known noise aside without hiding it: the rows are still
 * printed, and the reasons that were set aside are named in the report.
 */
export const snapshotOf = (
  rows: readonly Unresolved[],
  options: { ignoreReasons?: readonly string[] } = {},
): UnresolvedSnapshot => {
  const ignored = new Set(options.ignoreReasons ?? []);
  const byReason = new Map<string, number>();
  const byService = new Map<string, number>();
  const keys = new Map<string, number>();
  let total = 0;
  // Gaps only (P81): a note or a finding at `info` is neither a place static
  // reading cannot see nor a place with nothing to join. `total` and `keys`
  // below still count every actionable row, findings included, exactly as
  // they did before kinds existed, so no baseline changes verdict on upgrade.
  const gaps = rows.filter((row) => rowKindOf(row) === 'gap');
  const info = tally(gaps.filter((row) => row.level === 'info'));
  const nothing = tally(gaps.filter((row) => row.level === 'nothing'));

  for (const row of rows) {
    const sites = sitesOf(row);
    if (!isActionable(row)) continue;
    if (ignored.has(row.reason)) continue;
    const service = row.service ?? '';
    total += sites;
    byReason.set(row.reason, (byReason.get(row.reason) ?? 0) + sites);
    byService.set(service, (byService.get(service) ?? 0) + sites);
    const key = unresolvedKey(row);
    keys.set(key, (keys.get(key) ?? 0) + sites);
  }

  return {
    total,
    byReason: sorted(byReason),
    byService: sorted(byService),
    keys: [...keys.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([key, count]) => ({ key, count })),
    info,
    nothing,
  };
};

/** Why a baseline could not be used, when it could not. */
export type BaselineProblem = { status: 'missing' | 'invalid'; note: string };

/**
 * The keys an earlier version accepted with a secret in them, each as it reads
 * now and as it is written in the file: a key of today is one of them by
 * either. Never printed, never written.
 */
export type CleanedKeys = ReadonlyMap<string, readonly string[]>;

export type BaselineRead = { baseline: Baseline; cleaned?: CleanedKeys } | BaselineProblem;

export const isProblem = (read: BaselineRead): read is BaselineProblem => 'status' in read;

/**
 * A baseline whose keys hold no secret (R249). They quote code, and the file is
 * committed: what an earlier version accepted has in it what is taken out of
 * the graph since, and would be printed as gone. Keys that become one are one,
 * with the places of both, as the rows they stand for became one.
 */
const withoutCredentialsInKeys = (baseline: Baseline): { baseline: Baseline; cleaned: CleanedKeys } => {
  const cleaned = new Map<string, string[]>();
  const clean = (key: string): string => {
    const now = idWithoutCredentials(key);
    if (now !== key) cleaned.set(now, [...(cleaned.get(now) ?? []), key]);
    return now;
  };
  const places = new Map<string, number>();
  for (const { key, count } of baseline.unresolved.keys) {
    const now = clean(key);
    places.set(now, (places.get(now) ?? 0) + count);
  }
  const rules = Object.keys(baseline.rules ?? {}).map((key) => [clean(key), 1 as const]);
  if (cleaned.size === 0) return { baseline, cleaned };
  const keys = [...places].map(([key, count]) => ({ key, count }));
  return { baseline: { ...baseline, unresolved: { ...baseline.unresolved, keys }, rules: Object.fromEntries(rules) as Record<string, 1> }, cleaned };
};

/**
 * Whether a cleaned key of a gap is the start of one of today. A row quotes so
 * much of the code; with a long secret in it that was less of the rest than
 * it is without.
 */
const startsGapKey = (kept: string, key: string): boolean => {
  const end = kept.lastIndexOf('|');
  return key.startsWith(kept.slice(0, end).replace(/…$/, '')) && key.slice(key.lastIndexOf('|')) === kept.slice(end) && key.split('|', 2).join('|') === kept.split('|', 2).join('|');
};

/**
 * The keys of today that were not accepted, and the accepted ones that are no
 * longer there. A key an earlier version wrote with a secret in it stands for
 * the one it is now, and each for one: an accepted key excuses no second.
 */
const compareKeys = (then: Iterable<string>, now: Iterable<string>, cleaned: CleanedKeys, isSame: (kept: string, key: string) => boolean): { fresh: Set<string>; gone: string[] } => {
  const today = new Set(now);
  const fresh = new Set(today);
  const unmatched = [...then].filter((key) => {
    const isThere = today.has(key);
    fresh.delete(key);
    return !isThere;
  });
  const gone = unmatched.filter((key) => {
    let found = false;
    for (const written of cleaned.get(key) ?? []) {
      const same = fresh.has(written) ? written : [...fresh].find((each) => isSame(key, each));
      if (same === undefined) continue;
      fresh.delete(same);
      found = true;
    }
    return !found;
  });
  return { fresh, gone };
};

/** Which of the rule keys of today no baseline accepted. */
export const freshRuleKeys = (keys: readonly string[], read: BaselineRead | undefined): ReadonlySet<string> =>
  read === undefined || isProblem(read) ? new Set(keys) : compareKeys(Object.keys(read.baseline.rules ?? {}), keys, read.cleaned ?? new Map(), namesKey).fresh;

/**
 * Reads the accepted numbers, or says exactly why it could not.
 *
 * A baseline written by a newer tool is refused rather than guessed at: the
 * fields it holds may not mean what this version thinks they mean, and a check
 * that silently reinterprets its own history is worse than one that stops.
 */
export const readBaseline = (path: string): BaselineRead => {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return { status: 'missing', note: `no baseline at ${path}; run flowatlas doctor --accept to write one` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    return {
      status: 'invalid',
      note: `${path} is not valid JSON (${cause instanceof Error ? cause.message : String(cause)}); regenerate it with flowatlas doctor --accept`,
    };
  }
  const version = (parsed as { baselineFormatVersion?: unknown }).baselineFormatVersion;
  if (typeof version === 'number' && version > BASELINE_FORMAT_VERSION) {
    return {
      status: 'invalid',
      note: `${path} is version ${version} and this tool understands ${BASELINE_FORMAT_VERSION}; regenerate it with --accept (an older CLI cannot read a newer baseline)`,
    };
  }
  const result = baselineSchema.safeParse(parsed);
  if (!result.success) {
    const [first] = result.error.issues;
    const where = first === undefined ? '(root)' : first.path.join('.') || '(root)';
    return {
      status: 'invalid',
      note: `${path} does not match the baseline format at ${where}: ${first?.message ?? 'unknown'}; regenerate it with flowatlas doctor --accept`,
    };
  }
  return withoutCredentialsInKeys(result.data as Baseline);
};

/** Writes the baseline, creating the directory if it is not there. */
export const writeBaseline = (path: string, baseline: Baseline): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
};

/**
 * Who accepted it: informational, and never worth failing over.
 *
 * Git first, because a baseline is a commit and the person who made it is the
 * person the next reader will ask about it.
 */
export const acceptedBy = (cwd: string = process.cwd()): string => {
  try {
    const email = execFileSync('git', ['config', 'user.email'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (email !== '') return email;
  } catch {
    // Not a repository, or git is not installed. The account name will do.
  }
  try {
    return userInfo().username;
  } catch {
    return 'unknown';
  }
};

const deltaRows = (
  current: Readonly<Record<string, number>>,
  before: Readonly<Record<string, number>>,
): BaselineDelta['byReason'] =>
  [...new Set([...Object.keys(current), ...Object.keys(before)])]
    .sort()
    .map((reason) => ({
      reason,
      baseline: before[reason] ?? 0,
      current: current[reason] ?? 0,
      delta: (current[reason] ?? 0) - (before[reason] ?? 0),
    }))
    .filter((row) => row.delta !== 0 || row.current !== 0);

/**
 * The project against what was accepted.
 *
 * Only the total decides: per-reason and per-key movement is reported because a
 * reader wants to see it, and does not fail on its own because a refactor that
 * moves three rows from one reason to another has broken nothing. Equal totals
 * with different keys is `ok`, and the two lists say what moved.
 */
export const compareBaseline = (
  current: UnresolvedSnapshot,
  read: BaselineRead | undefined,
  options: { schemaVersion?: number } = {},
): BaselineDelta => {
  if (read === undefined) {
    return {
      status: 'skipped',
      note: 'the growth check was not run',
      total: { baseline: 0, current: current.total, delta: 0 },
      byReason: [],
      newKeys: [],
      goneKeys: [],
    };
  }
  if (isProblem(read)) {
    return {
      status: read.status,
      note: read.note,
      total: { baseline: 0, current: current.total, delta: current.total },
      byReason: deltaRows(current.byReason, {}),
      newKeys: current.keys.map((entry) => entry.key),
      goneKeys: [],
    };
  }

  const before = read.baseline.unresolved;
  const keys = compareKeys(
    before.keys.map((entry) => entry.key),
    current.keys.map((entry) => entry.key),
    read.cleaned ?? new Map(),
    startsGapKey,
  );
  const delta = current.total - before.total;

  // A baseline taken under an older graph schema is still compared: what it
  // holds is a count of places, and a place is a place whatever version wrote
  // it down. Worth saying, since a schema change can move the count on its own.
  const stale =
    options.schemaVersion !== undefined && options.schemaVersion !== read.baseline.schemaVersion
      ? `accepted against graph schema ${read.baseline.schemaVersion}, and this graph is ${options.schemaVersion}; the counts are still comparable, but a schema change can move them on its own`
      : null;

  return {
    status: delta > 0 ? 'grew' : 'ok',
    note: stale,
    total: { baseline: before.total, current: current.total, delta },
    byReason: deltaRows(current.byReason, before.byReason),
    newKeys: [...keys.fresh].sort(),
    goneKeys: keys.gone.sort(),
  };
};
