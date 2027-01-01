import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, type ProjectGraph } from '@flowatlas/core';
import { DIFF_FORMAT_VERSION, openGraphDb, writeGraphDb, type DiffReport, type LinkReport } from '@flowatlas/linker';
import { afterAll, describe, expect, it } from 'vitest';
import { edge, entry, node } from '../test-graph.js';
import { verdictOf } from './changes.js';

/**
 * A new gap counts where it is on a path from a change to a way in. In a
 * project whose services each call several later ones the paths double with
 * every service; the methods on them do not (R246).
 */
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-paths-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const WAY = 'entry:shop:http:GET:/orders';
const step = (layer: number, side: 'a' | 'b'): string => `shop#src/step${layer}.ts:${side}${layer}`;
const SIDES = ['a', 'b'] as const;

/** `layers` of two methods, each calling both of the next layer: a method of the last changed, and a new gap in one of the first. */
const verdictOver = (layers: number) => {
  const all = Array.from({ length: layers }, (_, layer) => layer);
  const calls = all.slice(1).flatMap((layer) => SIDES.flatMap((from) => SIDES.map((to) => edge(step(layer - 1, from), step(layer, to), { type: 'calls' }))));
  const graph = {
    schemaVersion: SCHEMA_VERSION,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: [{ name: 'shop', type: 'nestjs', repo: './shop' }],
    nodes: [entry(WAY, { repo: 'shop' }), ...all.flatMap((layer) => SIDES.map((side) => node(step(layer, side), { type: 'method', repo: 'shop' })))],
    edges: [edge(WAY, step(0, 'a'), { type: 'handles' }), ...calls],
    types: {},
    unresolved: [],
  } as never as ProjectGraph;
  const path = join(scratch, `${layers}.db`);
  writeGraphDb(graph, { schemaVersion: SCHEMA_VERSION, builtAt: '2026-01-01T00:00:00.000Z', configHash: 'test', services: [], unresolved: [] } as never as LinkReport, path);
  const diff = {
    diffFormatVersion: DIFF_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    generatedAt: '2026-01-01T00:00:00.000Z',
    base: { ref: 'main', services: {} },
    head: { ref: null, services: {} },
    nodes: { added: [], removed: [], changed: [{ id: step(layers - 1, 'a'), service: 'shop', changes: [] }], moved: [] },
    edges: { added: [], removed: [], changed: [] },
    types: { added: [], removed: [], changed: [] },
    unresolved: { added: [{ id: 'gap:shop|src/step0.ts|call-dynamic', kind: 'gap', reason: 'call-dynamic', service: 'shop', file: 'src/step0.ts', node: step(0, 'a'), sites: 1 }], removed: [] },
    joins: { lost: [] },
    flows: [],
    counts: {},
    impact: [],
    contracts: { new: [], fixed: [], preexisting: [], ignored: [] },
    rules: { new: [], fixed: [], existing: [], excused: [] },
    spec: { changes: [], uncompared: [] },
    warnings: [],
  } as never as DiffReport;
  const db = openGraphDb(path);
  let asked = 0;
  const counted = new Proxy(db, {
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        asked += 1;
        return (value as (...all: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  try {
    return { verdict: verdictOf(diff, { db: counted }), asked };
  } finally {
    db.close();
  }
};

describe('the way back from a change (R246)', () => {
  it('finds a gap past more paths than anyone could list, reading each method once', () => {
    const asked: number[] = [];
    // Eight thousand paths, and then a hundred million and a chain longer than any limit there was.
    for (const layers of [14, 28]) {
      const { verdict, asked: reads } = verdictOver(layers);
      expect(verdict).toMatchObject({ verdict: 'unknown', because: [expect.stringMatching(/^1 new gap on a path from a change to a way in/)] });
      asked.push(reads);
    }
    expect(asked[1]).toBeLessThan(asked[0]! * 3);
  });
});
