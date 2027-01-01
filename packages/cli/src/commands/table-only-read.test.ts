import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ProjectGraph } from '@flowatlas/core';
import {
  diffGraphs,
  evaluateRules,
  exportModelOf,
  openGraphDb,
  routeInventory,
  ruleGraphOf,
  writeGraphDb,
  type GraphDb,
  type LinkReport,
} from '@flowatlas/linker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sharedStoreRows } from '../doctor/shared-store.js';
import { overviewOf } from '../overview/overview.js';

/**
 * R253: `INSERT INTO archive … SELECT … FROM orders` writes one table and reads
 * the other. The fixture says it in every form; `reports` never writes `orders`,
 * and here every place that asks who writes a table is asked about it.
 */
const FIXTURE = resolve(import.meta.dirname, '../../../../fixtures/multi-repo-tables-read-by-writes');
const ORDERS = 'table:orders#orders';

/** The fixture's graph, with the one database the two services share as one table. */
const shared = (): ProjectGraph => {
  const text = readFileSync(join(FIXTURE, 'expected.project-graph.json'), 'utf8').replaceAll('table:reports#orders', ORDERS);
  const graph = JSON.parse(text) as ProjectGraph;
  const nodes = [...new Map(graph.nodes.map((node) => [node.id, node])).values()];
  return { ...graph, nodes };
};

/** The graph as it was read before: one query for each statement, with every table on it. */
const before = (graph: ProjectGraph): ProjectGraph => {
  const first = (id: string): string => id.replace(/@\d+$/, '');
  const edges = graph.edges.filter((edge) => first(edge.to) === edge.to).map((edge) => ({ ...edge, from: first(edge.from) }));
  return { ...graph, nodes: graph.nodes.filter((node) => first(node.id) === node.id), edges };
};

const report = JSON.parse(readFileSync(join(FIXTURE, 'expected.link-report.json'), 'utf8')) as LinkReport;
const RULE = [{ name: 'only-orders-writes-orders', severity: 'error' as const, only: { from: { service: 'orders' }, to: { table: 'orders' }, op: 'write' as const } }];
const SERVICES = ['orders', 'reports'].map((name) => ({ name, type: 'nestjs' }));

describe('a table a write only reads is not said to be written (R253)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'flowatlas-r253-'));
  let now: GraphDb;
  let old: GraphDb;
  beforeAll(() => {
    writeGraphDb(shared(), report, join(directory, 'now.db'));
    writeGraphDb(before(shared()), report, join(directory, 'old.db'));
    now = openGraphDb(join(directory, 'now.db'));
    old = openGraphDb(join(directory, 'old.db'));
  });
  afterAll(() => {
    now.close();
    old.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('doctor names no store two services write', () => {
    expect(sharedStoreRows(now)).toEqual([]);
    expect(sharedStoreRows(old).map((row) => row.message)).toContain('reports writes orders, which orders writes too');
  });

  it('the overview counts the one service that writes it, and has no second look at it', () => {
    const servicesOf = (db: GraphDb) => overviewOf(db, undefined).load.tables.find((row) => row.id === ORDERS)?.services;
    const looks = (db: GraphDb) => overviewOf(db, undefined).secondLook.filter((item) => item.kind === 'shared-store');
    expect(servicesOf(now)).toEqual(['orders']);
    expect(looks(now)).toEqual([]);
    expect(servicesOf(old)).toEqual(['orders', 'reports']);
    expect(looks(old)).toHaveLength(1);
  });

  it('the inventory lists a route by the tables it changes', () => {
    const tables = Object.fromEntries(routeInventory(now, ['reports']).map((row) => [`${row.verb} ${row.path}`, row.tables]));
    expect(tables).toEqual({
      'GET /archive': [],
      'POST /archive': ['archive'],
      'POST /archive/each': ['archive'],
      'PUT /archive': ['archive'],
      'DELETE /archive': ['archive'],
      'POST /archive/built': ['archive'],
    });
  });

  it('the joins of an export say reads of the one and writes of the other', () => {
    const opsOn = (graph: ProjectGraph): string[] =>
      exportModelOf(graph, SERVICES)
        .joins.filter((join) => join.kind === 'query' && join.from === 'reports')
        .map((join) => `${join.op} ${join.label}`);
    expect(opsOn(shared())).toContain('read orders');
    expect(opsOn(shared())).not.toContain('write orders');
    expect(opsOn(before(shared()))).toContain('write orders');
  });

  it('a rule with op write holds', () => {
    const broken = (db: GraphDb) => evaluateRules(ruleGraphOf(db, {}), RULE, {}).violations.map((violation) => violation.fromService);
    expect(broken(now)).toEqual([]);
    expect(new Set(broken(old))).toEqual(new Set(['reports']));
  });

  it('a diff against an older graph adds the second query, and removes or renames none', () => {
    const diff = diffGraphs(before(shared()), shared());
    expect(diff.nodes.removed).toEqual([]);
    expect(diff.nodes.added.length).toBeGreaterThan(0);
    for (const node of diff.nodes.added) expect(node).toMatch(/:\d+:\d+@\d+$/);
  });
});
