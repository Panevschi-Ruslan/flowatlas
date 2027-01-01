import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { SCHEMA_VERSION, type GraphNode, type ProjectGraph, type TypeEntry } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import type { LinkReport } from '../report.js';
import { openGraphDb, type GraphDb } from './reader.js';
import { replaceService, writeGraphDb } from './writer.js';

/** What a database an earlier version wrote lacks (R244), and what it has too much of (R249). */
const FIXED = '2026-01-01T00:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'flowatlas-older-'));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const report = { schemaVersion: SCHEMA_VERSION, builtAt: FIXED, configHash: 'abc', services: [], note: 'http://orders.example.test/report' } as unknown as LinkReport;
const page: TypeEntry = { name: 'Page', kind: 'generic', declaredIn: 'shop#src/page.ts', structuralHash: 'h', fields: [{ name: 'item', type: 'T', optional: false }], typeParams: ['T'], meta: {} };
const plain: TypeEntry = { name: 'Order', kind: 'object', declaredIn: 'shop#src/order.ts', structuralHash: 'i', fields: [{ name: 'id', type: 'string', optional: false }], meta: {} };
const LOAD = 'shop#src/orders.ts:Orders.load';

const project = (extra: GraphNode[] = []): ProjectGraph => ({
  schemaVersion: SCHEMA_VERSION,
  builtAt: FIXED,
  services: [{ name: 'shop', repo: './shop', type: 'nestjs', extractor: '@flowatlas/extractor-nestjs' }],
  nodes: [
    { id: LOAD, type: 'method', label: 'Orders.load', repo: 'shop', file: 'src/orders.ts', line: 3 },
    { id: 'shop#src/orders.ts:3:http', type: 'http_out', label: 'GET /orders', repo: 'shop', file: 'src/orders.ts', line: 4, meta: { url: 'http://orders.example.test/orders', host: 'orders.example.test', path: '/orders' } },
    { id: 'channel:http://orders.example.test/hook', type: 'channel', label: 'http://orders.example.test/hook', repo: 'shop' },
    ...extra,
  ],
  edges: [
    { from: LOAD, to: 'shop#src/orders.ts:3:http', type: 'calls', confidence: 'static' },
    { from: LOAD, to: 'channel:http://orders.example.test/hook', type: 'emits', confidence: 'static', params: ['type:shop#Order'] },
  ],
  types: { 'type:shop#Page': page, 'type:shop#Order': plain },
  unresolved: [{ service: 'shop', file: 'src/orders.ts', line: 3, reason: 'channel-dynamic', message: 'read http://orders.example.test/hook', symbol: LOAD }],
});

let count = 0;
/** The graph as the third layout keeps it, which has no column for the parameters; with a password in every address when asked. */
const older = ({ withSecret, graph = project() }: { withSecret: boolean; graph?: ProjectGraph }): string => {
  const path = join(dir, `older-${(count += 1)}.db`);
  writeGraphDb(graph, report, path);
  const raw = new Database(path);
  raw.exec("ALTER TABLE types DROP COLUMN type_params; UPDATE meta SET value = '3' WHERE key = 'db_format_version'; UPDATE unresolved SET kind = 'note'");
  if (withSecret) {
    const columns = { nodes: ['id', 'label', 'meta'], edges: ['from_id', 'to_id'], unresolved: ['message'], meta: ['value'], words: ['id', 'label'] };
    for (const [table, names] of Object.entries(columns)) {
      const has = new Set((raw.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(({ name }) => name));
      for (const name of names.filter((each) => has.has(each))) raw.exec(`UPDATE ${table} SET ${name} = replace(${name}, 'http://orders', 'http://user-old:secret-old@orders')`);
    }
  }
  raw.close();
  return path;
};

const reading = <Answer>(path: string, ask: (db: GraphDb) => Answer): Answer => {
  const db = openGraphDb(path);
  try {
    return ask(db);
  } finally {
    db.close();
  }
};

/** Every answer the reader has. */
const everything = (db: GraphDb): unknown => ({
  report: db.report(),
  services: db.services(),
  nodes: db.allNodes(),
  edges: db.allEdges(),
  types: db.allTypes(),
  rows: db.allUnresolved(),
  listed: db.unresolved(),
  about: db.rowsAbout(LOAD),
  found: db.search('orders'),
  words: db.searchWords('orders hook'),
  walk: db.traverse({ from: LOAD }),
  counts: db.counts(),
  held: db.held(),
});

describe('the parameters of a generic in the database (R244)', () => {
  it('are read back as they were written, and are none where there are none', () => {
    const path = join(dir, 'params.db');
    writeGraphDb(project(), report, path);
    reading(path, (db) => {
      expect(db.type('type:shop#Page')).toEqual({ id: 'type:shop#Page', ...page });
      expect(db.type('type:shop#Order')).toEqual({ id: 'type:shop#Order', ...plain });
    });
  });

  it('are not known to a database written before, which is read as it was', () => {
    const { typeParams: _none, ...rest } = page;
    expect(reading(older({ withSecret: false }), (db) => db.type('type:shop#Page'))).toEqual({ id: 'type:shop#Page', ...rest });
  });

  it('are left out where one repository is replaced in such a database', () => {
    const path = older({ withSecret: false });
    const raw = new Database(path);
    const { nodes, edges, types, unresolved } = project();
    replaceService(raw, 'shop', { schemaVersion: SCHEMA_VERSION, repo: 'shop', generatedAt: FIXED, nodes: nodes.filter(({ type }) => type !== 'channel'), edges, types, unresolved } as Parameters<typeof replaceService>[2]);
    raw.close();
    expect(reading(path, (db) => db.type('type:shop#Page')?.fields)).toEqual(page.fields);
  });
});

describe('a password an earlier version left in the database (R249)', () => {
  it('is in no answer, and the answers are those of the database without it', () => {
    const path = older({ withSecret: true });
    expect(readFileSync(path, 'latin1')).toContain('secret-old');
    const said = reading(path, everything);
    expect(JSON.stringify(said)).not.toContain('secret-old');
    expect(said).toEqual(reading(older({ withSecret: false }), everything));
  });

  it('is not in an id either, which can be asked for as it is shown', () => {
    reading(older({ withSecret: true }), (db) => {
      const [channel] = db.nodesByType('channel');
      expect(db.node(channel!.id)).toEqual(channel);
      expect(db.edgesTo(channel!.id).map(({ from }) => from)).toEqual([LOAD]);
    });
  });

  it('is not in a copy of the database', () => {
    const copy = join(dir, 'copy.db');
    reading(older({ withSecret: true }), (db) => db.copyTo(copy));
    expect(readFileSync(copy, 'latin1')).not.toContain('secret-old');
  });

  it('leaves what a row was said to be, and which version wrote it', () => {
    reading(older({ withSecret: true }), (db) => {
      expect(db.allUnresolved().map(({ kind }) => kind)).toEqual(['note']);
      expect(db.formatVersion()).toBe(3);
    });
  });

  it('is looked for only in a database that may hold one', () => {
    const path = older({ withSecret: true });
    const raw = new Database(path);
    raw.exec("UPDATE meta SET value = '4' WHERE key = 'db_format_version'");
    raw.close();
    // The writer of this layout leaves none, so the reader does not read all of it to find out.
    expect(JSON.stringify(reading(path, (db) => db.allNodes()))).toContain('secret-old');
  });
});
