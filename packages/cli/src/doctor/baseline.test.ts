import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Unresolved } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { compareBaseline, freshRuleKeys, readBaseline, snapshotOf, unresolvedKey, type Baseline } from './baseline.js';
import { BASELINE_FORMAT_VERSION } from './schema.js';

const row = (over: Partial<Unresolved> = {}): Unresolved => ({
  service: 'orders',
  file: 'src/orders.service.ts',
  line: 12,
  reason: 'dynamic-http-url',
  ...over,
});

const baselineOf = (rows: readonly Unresolved[], ignoreReasons: string[] = []): Baseline => ({
  baselineFormatVersion: BASELINE_FORMAT_VERSION,
  schemaVersion: 3,
  acceptedAt: '2026-01-01T00:00:00.000Z',
  acceptedBy: 'test',
  flowatlasVersion: '0.1.0',
  graph: { builtAt: '2026-01-01T00:00:00.000Z', services: {} },
  unresolved: snapshotOf(rows, { ignoreReasons }),
  markers: { warnings: 0 },
  contracts: { warnings: 0, infos: 0, ignored: 0 },
});

describe('what a baseline counts', () => {
  it('names a row by where it is and what it is, never by which line it sits on', () => {
    // A row that moves down a file is the same row. Keying on the line would
    // make every edit above it look like a new finding and an old one gone.
    expect(unresolvedKey(row({ line: 12 }))).toBe(unresolvedKey(row({ line: 400 })));
  });

  it('counts places rather than rows, so a folded row stands for all of them', () => {
    const snapshot = snapshotOf([row({ sites: 40 }), row({ file: 'b.ts', sites: 2 })]);
    expect(snapshot.total).toBe(42);
  });

  it('leaves the informational rows out of the total and says how many there were', () => {
    // They describe the tool's own limits, so no edit to the repository removes
    // them and growing on them would fail a build nobody could fix.
    const snapshot = snapshotOf([row(), row({ level: 'info', sites: 333, file: 'x.ts' })]);
    expect(snapshot.total).toBe(1);
    expect(snapshot.info).toEqual({ rows: 1, sites: 333 });
  });

  it('counts a place where nothing joins apart from the places it could not read', () => {
    // A template binding that assigns to a field has no other end in any
    // project. Counting it beside a receiver whose class could not be resolved
    // would make both numbers mean less than either does alone.
    const snapshot = snapshotOf([
      row(),
      row({ level: 'info', sites: 192, file: 'x.ts' }),
      row({ level: 'nothing', sites: 397, file: 'y.ts', reason: 'handler-not-a-method' }),
    ]);
    expect(snapshot.total).toBe(1);
    expect(snapshot.info).toEqual({ rows: 1, sites: 192 });
    expect(snapshot.nothing).toEqual({ rows: 1, sites: 397 });
  });

  // P81, D3: kinds are for people reading the numbers. A CI gate counts what it
  // counted before - every actionable row, findings included - so a baseline
  // accepted before kinds existed gives the same verdict after.
  it('keeps counting every actionable row, findings included, whatever its kind', () => {
    const rows = [
      row(),
      row({ reason: 'route-unguarded', file: 'routes.ts' }),
      row({ reason: 'query-in-loop', level: 'info', sites: 1, file: 'loop.ts' }),
      row({ reason: 'base-url-from-files', level: 'info', sites: 3, file: 'client.ts' }),
    ];
    const snapshot = snapshotOf(rows);
    // What the total was before kinds: the sites of every row at `action`.
    const before = rows.filter((item) => (item.level ?? 'action') === 'action').reduce((sum, item) => sum + (item.sites ?? 1), 0);
    expect(snapshot.total).toBe(before);
    expect(snapshot.keys.map((key) => key.key)).toEqual([
      unresolvedKey(row()),
      unresolvedKey(row({ reason: 'route-unguarded', file: 'routes.ts' })),
    ].sort());
    // A note or a finding at `info` is no limit of static reading.
    expect(snapshot.info).toEqual({ rows: 0, sites: 0 });
    expect(snapshot.nothing).toEqual({ rows: 0, sites: 0 });
    expect(compareBaseline(snapshot, { baseline: baselineOf(rows) }).status).toBe('ok');
  });

  it('takes an ignored reason out of the total and out of the keys', () => {
    const rows = [row(), row({ reason: 'known-noise', file: 'b.ts' })];
    const snapshot = snapshotOf(rows, { ignoreReasons: ['known-noise'] });
    expect(snapshot.total).toBe(1);
    expect(snapshot.keys.map((entry) => entry.key)).toEqual([unresolvedKey(row())]);
  });
});

/** A row as 0.8.0 wrote it, with the secret in the code it quotes, and as it is written now. */
const SAID: ReadonlyArray<readonly [what: string, before: string, now: string]> = [
  ['a header', "fetch(url, { headers: { 'x-api-key': 'hush' } })", "fetch(url, { headers: { 'x-api-key': '…' } })"],
  ['an address', "fetch('http://shop:hush@orders.example.test' + path)", "fetch('http://orders.example.test' + path)"],
  ['a `|` in the code', "fetch(url || 'http://shop:hush@orders.example.test' + path)", "fetch(url || 'http://orders.example.test' + path)"],
  // Quoted to a length: with the secret out, more of what follows it is in.
  ['code cut after the secret', "fetch(url, { headers: { 'x-api-key': 'hush-and-hush-again-and-again' }, body", "fetch(url, { headers: { 'x-api-key': '…' }, body: JSON.stringify(order), signal: "],
  ['an address cut in its password', "fetch(this.base + '/orders', 'http://shop:hush-and-hush", "fetch(this.base + '/orders', 'http://orders.example.test/items', { method: 'POST' })"],
  ['code cut in the secret',"fetch(url, { method: 'POST', headers: { 'x-api-key': 'hush-and-hush-aga", "fetch(url, { method: 'POST', headers: { 'x-api-key': '…' }, body: JSON.stringify"],
];

describe('a baseline an earlier version wrote (R249)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'flowatlas-baseline-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const read = (baseline: Baseline) => {
    const path = join(dir, 'flowatlas.baseline.json');
    writeFileSync(path, JSON.stringify(baseline));
    return readBaseline(path);
  };

  it.each(SAID)('holds the row it held, and no secret: %s', (_what, before, now) => {
    const delta = compareBaseline(snapshotOf([row({ symbol: now })]), read(baselineOf([row({ symbol: before })])));
    expect(delta).toMatchObject({ status: 'ok', newKeys: [], goneKeys: [] });
  });

  it.each(SAID)('names one that is gone without the secret, and one that is new: %s', (_what, before) => {
    const delta = compareBaseline(snapshotOf([row({ file: 'src/other.ts' })]), read(baselineOf([row({ symbol: before })])));
    expect(delta.goneKeys).toHaveLength(1);
    expect(delta.newKeys).toEqual([unresolvedKey(row({ file: 'src/other.ts' }))]);
    expect(JSON.stringify(delta)).not.toContain('hush');
  });

  it('counts two rows that differed in the secret alone as the one they are now', () => {
    const rows = ['hush-a', 'hush-b'].map((secret) => row({ symbol: `fetch(path || '/items?token=${secret}')` }));
    const held = read(baselineOf(rows));
    const delta = compareBaseline(snapshotOf(rows.map((each) => ({ ...each, symbol: "fetch(path || '/items?token=…')" }))), held);
    expect(delta).toMatchObject({ status: 'ok', newKeys: [], goneKeys: [], total: { baseline: 2, current: 2 } });
    expect('baseline' in held && held.baseline.unresolved.keys).toEqual([{ key: unresolvedKey(row({ symbol: "fetch(path || '/items?token=…')" })), count: 2 }]);
  });

  it('takes one row for one: a second that starts the same is new', () => {
    const [, before, now] = SAID[3] as readonly [string, string, string];
    const delta = compareBaseline(snapshotOf([row({ symbol: now }), row({ symbol: `${now.slice(0, 60)} other` })]), read(baselineOf([row({ symbol: before })])));
    expect(delta.newKeys).toHaveLength(1);
  });

  it('leaves the keys of one with no secret as they are', () => {
    const baseline = { ...baselineOf([row({ symbol: 'fetch(url)' })]), rules: { 'rule|a|b|c': 1 as const } };
    const held = read(baseline);
    expect('baseline' in held && held.baseline).toEqual(baseline);
  });

  it('accepts the violations it accepted, one for one, and no other', () => {
    const accepted = {
      'rule|bus|shop#a|channel:redis://shop:hush@bus.example.test/orders': 1,
      'rule|bus|shop#a|channel:redis://shop:hu/sh@bus.example.test/orders': 1,
      'rule|bus|shop#a|unchanged': 1,
    } as const;
    const held = read({ ...baselineOf([]), rules: accepted });
    const now = ['rule|bus|shop#a|channel:redis://bus.example.test/orders', 'rule|bus|shop#a|channel:… of shop#a', 'rule|bus|shop#a|unchanged'];
    expect([...freshRuleKeys(now, held)]).toEqual([]);
    expect([...freshRuleKeys([...now, 'rule|bus|shop#a|channel:… of shop#b', 'rule|bus|shop#b|channel:… of shop#a'], held)]).toHaveLength(2);
    // A graph not built again since has the key as it was written.
    expect([...freshRuleKeys(Object.keys(accepted), held)]).toEqual([]);
    expect([...freshRuleKeys(now, undefined)]).toEqual(now);
  });
});

describe('comparing a project against its baseline', () => {
  it('is unmoved by a row that only changed line', () => {
    const before = baselineOf([row({ line: 12 })]);
    const delta = compareBaseline(snapshotOf([row({ line: 400 })]), { baseline: before });
    expect(delta).toMatchObject({ status: 'ok', newKeys: [], goneKeys: [] });
    expect(delta.total.delta).toBe(0);
  });

  it('names both ends when a row moves to another file, and still passes', () => {
    // The count did not change, so nothing got worse. A reader still wants to
    // know which one went and which one arrived.
    const before = baselineOf([row({ file: 'a.ts' })]);
    const delta = compareBaseline(snapshotOf([row({ file: 'b.ts' })]), { baseline: before });
    expect(delta.status).toBe('ok');
    expect(delta.newKeys).toHaveLength(1);
    expect(delta.goneKeys).toHaveLength(1);
  });

  it('fails on one row more than was accepted', () => {
    const before = baselineOf([row()]);
    const delta = compareBaseline(snapshotOf([row(), row({ file: 'b.ts' })]), { baseline: before });
    expect(delta.status).toBe('grew');
    expect(delta.total.delta).toBe(1);
  });

  it('passes on one row fewer, and says so', () => {
    const before = baselineOf([row(), row({ file: 'b.ts' })]);
    const delta = compareBaseline(snapshotOf([row()]), { baseline: before });
    expect(delta.status).toBe('ok');
    expect(delta.total.delta).toBe(-1);
  });

  it('treats a baseline that is not there as everything being new', () => {
    const delta = compareBaseline(snapshotOf([row()]), {
      status: 'missing',
      note: 'no baseline has been accepted',
    });
    expect(delta.status).toBe('missing');
    expect(delta.newKeys).toHaveLength(1);
  });

  it('says nothing at all when no baseline was asked for', () => {
    expect(compareBaseline(snapshotOf([row()]), undefined)).toMatchObject({ status: 'skipped' });
  });

  it('compares across a schema change, and warns that the count can move on its own', () => {
    const before = baselineOf([row()]);
    const delta = compareBaseline(snapshotOf([row()]), { baseline: before }, { schemaVersion: 4 });
    expect(delta.status).toBe('ok');
    expect(delta.note).toContain('schema');
  });
});
