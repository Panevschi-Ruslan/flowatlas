import { renameSync, rmSync } from 'node:fs';
import Database from 'better-sqlite3';
import {
  declaredTypesIn,
  rowClassOf,
  SCHEMA_VERSION,
  type GraphEdge,
  type GraphNode,
  type ProjectGraph,
  type RepoGraph,
  type Risk,
  type RowKind,
  type SettingNames,
  type TypeEntry,
  type Unresolved,
  whenFree,
  writtenWithoutCredentials,
} from '@flowatlas/core';
import type { LinkReport } from '../report.js';
import { GRAPH_DB_FORMAT_VERSION, SCHEMA_SQL } from './schema.js';
import { insertWordsOf, nodeWordsRow, typeWordsRow } from './words.js';

/** A channel or a third party belongs to the project, not to any one service. */
const serviceOf = (node: GraphNode): string | null =>
  node.type === 'channel' || node.type === 'external_api' ? null : node.repo;

export interface WriteOptions {
  /** Version string recorded alongside the graph. */
  flowatlasVersion?: string;
  /** The names each service's deployment files set (P388), kept beside the graph. */
  settingNames?: Readonly<Record<string, SettingNames>>;
}

/** Whether the database keeps the parameters of a generic: one written before R244 has no place for them. */
const holdsTypeParams = (db: Database.Database): boolean =>
  db.prepare("SELECT 1 FROM pragma_table_info('types') WHERE name = 'type_params'").get() !== undefined;

/** The four statements every writer needs, prepared once per connection. */
const statementsOf = (db: Database.Database) => ({
  node: db.prepare(
    'INSERT INTO nodes (id, type, kind, label, service, repo, file, line, col, meta) VALUES (?,?,?,?,?,?,?,?,?,?)',
  ),
  edge: db.prepare(
    'INSERT OR IGNORE INTO edges (from_id, to_id, type, confidence, params, returns, file, line, meta) VALUES (?,?,?,?,?,?,?,?,?)',
  ),
  type: db.prepare(
    // A database written before R244 has no place for the parameters of a generic, and is left without it.
    holdsTypeParams(db)
      ? 'INSERT INTO types (id, name, kind, repo, declared_in, structural_hash, fields, members, meta, type_params) VALUES (@id, @name, @kind, @repo, @declaredIn, @structuralHash, @fields, @members, @meta, @typeParams)'
      : 'INSERT INTO types (id, name, kind, repo, declared_in, structural_hash, fields, members, meta) VALUES (@id, @name, @kind, @repo, @declaredIn, @structuralHash, @fields, @members, @meta)',
  ),
  row: db.prepare(
    'INSERT INTO unresolved (service, file, line, reason, level, sites, message, hint, node_id, meta, kind, risk) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  ),
});

type Statements = ReturnType<typeof statementsOf>;

/** The repository a type id names, `type:<repo>#...`. */
const typeRepoOf = (id: string): string | null => /^type:([^#]+)#/.exec(id)?.[1] ?? null;

/** Each node's and type's words, for the search that takes a sentence (P383). */
const insertWords = (db: Database.Database, nodes: readonly GraphNode[], types: Readonly<Record<string, TypeEntry>>): void => {
  const insert = insertWordsOf(db);
  for (const item of nodes) insert(nodeWordsRow(item, serviceOf(item)));
  for (const id of declaredTypesIn(types)) insert(typeWordsRow(id, types[id] as TypeEntry, typeRepoOf(id)));
};

/** Whether the database holds the words table: one written before P383 does not, and is left without it. */
const holdsWords = (db: Database.Database): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'words'").get() !== undefined;

const insertNode = (statements: Statements, item: GraphNode): void => {
  statements.node.run(
    item.id,
    item.type,
    item.kind ?? null,
    item.label,
    serviceOf(item),
    item.repo,
    item.file ?? null,
    item.line ?? null,
    null,
    JSON.stringify(item.meta ?? {}),
  );
};

const insertEdge = (statements: Statements, item: GraphEdge): void => {
  statements.edge.run(
    item.from,
    item.to,
    item.type,
    item.confidence,
    item.params === undefined ? null : JSON.stringify(item.params),
    item.returns ?? null,
    item.file ?? null,
    item.line ?? null,
    JSON.stringify(item.meta ?? {}),
  );
};

const insertType = (statements: Statements, id: string, entry: TypeEntry): void => {
  statements.type.run({
    id,
    name: entry.name,
    kind: entry.kind,
    repo: typeRepoOf(id),
    declaredIn: entry.declaredIn,
    structuralHash: entry.structuralHash,
    fields: JSON.stringify(entry.fields ?? []),
    members: JSON.stringify(entry.members ?? []),
    meta: JSON.stringify(entry.meta ?? {}),
    typeParams: JSON.stringify(entry.typeParams ?? []),
  });
};

/** What a row is, where a database already says it. */
type StoredClass = { kind?: RowKind | null; risk?: Risk | null };

const insertRow = (statements: Statements, item: Unresolved & StoredClass, service?: string): void => {
  // Decided once, by the one place that decides it, and read back by every reader (P208).
  const { kind, risk } = item.kind === undefined || item.kind === null ? rowClassOf(item) : { kind: item.kind, risk: item.risk };
  statements.row.run(
    item.service ?? service ?? null,
    item.file,
    item.line,
    item.reason,
    item.level ?? 'action',
    item.sites ?? 1,
    item.message ?? item.symbol ?? item.reason,
    item.hint ?? null,
    // The symbol is the node the finding is about, when the finding is about
    // one. Anchoring it lets a reader ask what is wrong with a node rather than
    // reading the whole list.
    item.symbol ?? null,
    JSON.stringify(item.meta ?? {}),
    kind,
    risk ?? null,
  );
};

/** What a database holds of a graph, with each row's class where one was stored. */
export type StoredGraph = Pick<ProjectGraph, 'nodes' | 'edges' | 'types'> & { unresolved: Array<Unresolved & StoredClass> };

const insertGraph = (db: Database.Database, statements: Statements, graph: StoredGraph): void => {
  for (const item of graph.nodes) insertNode(statements, item);
  for (const item of graph.edges) insertEdge(statements, item);
  for (const [id, entry] of Object.entries(graph.types)) insertType(statements, id, entry);
  for (const item of graph.unresolved) insertRow(statements, item);
  insertWords(db, graph.nodes, graph.types);
};

/** A graph as a database in memory, with what the `meta` table is to say (R249). */
export const graphInMemory = (graph: StoredGraph, meta: ReadonlyArray<{ key: string; value: string }>): Database.Database => {
  const db = new Database(':memory:');
  db.exec(SCHEMA_SQL);
  const said = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  const statements = statementsOf(db);
  db.transaction(() => {
    for (const { key, value } of meta) said.run(key, value);
    insertGraph(db, statements, graph);
  })();
  return db;
};

/**
 * Renames over the target, waiting briefly for a reader that holds it.
 *
 * On Windows a file open for reading cannot be replaced, and the reader here is
 * the server, which reopens the database whenever its timestamp changes. Giving
 * up immediately would fail a rebuild for a race that lasts milliseconds.
 */
const renameOver = (from: string, to: string, attempts = 20): void => {
  whenFree(() => renameSync(from, to), attempts);
};

/**
 * Writes the graph to a database file.
 *
 * Built into a temporary file and renamed into place, so a reader either sees
 * the previous build or the new one and never a half-written mixture.
 */
let built = 0;

export const writeGraphDb = (
  given: ProjectGraph,
  givenReport: LinkReport,
  dbPath: string,
  options: WriteOptions = {},
): void => {
  // Without the password of any address in it, whoever made the graph (R247).
  const project = writtenWithoutCredentials(given);
  const report = writtenWithoutCredentials(givenReport);
  // Named after the process building it. Two runs over one project each used to
  // take `<db>.building`, and the second would find the first had renamed it
  // away underneath.
  const temporary = `${dbPath}.${process.pid}.${(built += 1)}.building`;
  rmSync(temporary, { force: true });

  const db = new Database(temporary);
  try {
    db.pragma('journal_mode = WAL');
    db.exec(SCHEMA_SQL);

    const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    const statements = statementsOf(db);

    db.transaction(() => {
      meta.run('schema_version', String(SCHEMA_VERSION));
      meta.run('db_format_version', String(GRAPH_DB_FORMAT_VERSION));
      meta.run('built_at', project.builtAt);
      meta.run('config_hash', report.configHash);
      meta.run('flowatlas_version', options.flowatlasVersion ?? '0.0.0');
      meta.run('services', JSON.stringify(project.services));
      meta.run('link_report', JSON.stringify(report));
      // The names each service's deployment files set (P388), beside the graph rather than in it.
      if (options.settingNames !== undefined) meta.run('setting_names', JSON.stringify(options.settingNames));

      insertGraph(db, statements, project);
    })();
  } finally {
    db.close();
  }

  for (const suffix of ['-wal', '-shm']) rmSync(`${temporary}${suffix}`, { force: true });
  // Removing the old database waits too (P199): on Windows it failed at once on
  // a reader's handle, before the rename's own wait was ever reached.
  whenFree(() => rmSync(dbPath, { force: true }));
  for (const suffix of ['-wal', '-shm']) whenFree(() => rmSync(`${dbPath}${suffix}`, { force: true }));
  renameOver(temporary, dbPath);
};

/**
 * Replaces everything one repository owns, in a single transaction.
 *
 * A repository owns its own nodes, the edges that leave them, the types it
 * declares and the findings recorded against it. What crosses a boundary, a
 * channel or a third-party host, is owned by the project and left alone, which
 * is why the delete goes by `service` and not by `repo`.
 *
 * `build` does not use this: linking always runs in full and produces a whole
 * project graph, which is cheaper to write from scratch than to patch. It
 * exists for a reader that holds a database open and wants one repository
 * brought up to date under it.
 */
export const replaceService = (
  db: Database.Database,
  service: string,
  given: RepoGraph,
): void => {
  const graph = writtenWithoutCredentials(given);
  const statements = statementsOf(db);
  db.transaction(() => {
    db.prepare('DELETE FROM edges WHERE from_id IN (SELECT id FROM nodes WHERE service = ?)').run(
      service,
    );
    db.prepare('DELETE FROM nodes WHERE service = ?').run(service);
    db.prepare('DELETE FROM types WHERE repo = ?').run(service);
    db.prepare('DELETE FROM unresolved WHERE service = ?').run(service);
    const words = holdsWords(db);
    if (words) db.prepare('DELETE FROM words WHERE service = ?').run(service);

    for (const item of graph.nodes) insertNode(statements, item);
    for (const item of graph.edges) insertEdge(statements, item);
    for (const [id, entry] of Object.entries(graph.types)) insertType(statements, id, entry);
    for (const item of graph.unresolved) insertRow(statements, item, service);
    if (words) insertWords(db, graph.nodes, graph.types);
  })();
};
