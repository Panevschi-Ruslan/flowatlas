import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inPlaceName, SCHEMA_VERSION, type ProjectGraph, type TypeEntry } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { diffGraphs } from '../diff/diff-graphs.js';
import type { LinkReport } from '../report.js';
import { openGraphDb } from './reader.js';
import { writeGraphDb } from './writer.js';

/**
 * What is known of a type written in place is kept beside the types, under a
 * name nobody declared (R259): it is read by its name, and is in no list of
 * the types of a project and in no number of them.
 */
const dir = mkdtempSync(join(tmpdir(), 'flowatlas-declared-types-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const FIXED = '2026-01-01T00:00:00.000Z';
const report = { schemaVersion: SCHEMA_VERSION, builtAt: FIXED, configHash: 'abc', services: [] } as unknown as LinkReport;

const [name, other] = [inPlaceName('object'), inPlaceName('{a:object}')];
const [declared, inPlace, later] = ['type:shop#Order', `type:shop#${name}`, `type:shop#${other}`];
const entry = (named: string, structuralHash = 'h'): TypeEntry => ({ name: named, kind: 'object', declaredIn: 'shop#src/dto.ts', structuralHash, fields: [] });

const graph = (types: Record<string, TypeEntry>): ProjectGraph => ({ schemaVersion: SCHEMA_VERSION, builtAt: FIXED, services: [], nodes: [], edges: [], types, unresolved: [] });

describe('the types a project declares', () => {
  it('are what a database lists, counts and finds by a word, and every entry is read by its id', () => {
    const path = join(dir, 'graph.db');
    writeGraphDb(graph({ [declared]: entry('Order'), [inPlace]: entry(name) }), report, path);
    const db = openGraphDb(path);
    try {
      expect(db.allTypes().map(({ id }) => id)).toEqual([declared]);
      expect(db.counts().types).toBe(1);
      expect(db.searchWords('place').hits).toEqual([]);
      expect(db.searchWords('order').hits.map(({ id }) => id)).toEqual([declared]);
      expect(db.type(inPlace)?.name).toBe(name);
    } finally {
      db.close();
    }
  });

  it('are what a comparison of two graphs counts, and says to be new, gone or changed', () => {
    const { types, counts } = diffGraphs(graph({ [declared]: entry('Order'), [inPlace]: entry(name) }), graph({ [declared]: entry('Order'), [inPlace]: entry(name, 'other'), [later]: entry(other) }));
    expect([types.added, types.removed, types.changed]).toEqual([[], [], []]);
    expect([counts.base.types, counts.head.types]).toEqual([1, 1]);
    expect(diffGraphs(graph({ [declared]: entry('Order'), [later]: entry(other) }), graph({})).types.removed).toEqual([declared]);
  });
});
