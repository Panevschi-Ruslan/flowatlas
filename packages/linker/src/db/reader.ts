import Database from 'better-sqlite3';
import {
  IN_PLACE,
  NOT_REACHED_META,
  PERHAPS_REACHED_META,
  rowKindOf,
  rowRiskOf,
  type GraphEdge,
  type GraphNode,
  type Risk,
  type RowKind,
  type ServiceSummary,
  type SettingNames,
  type TypeEntry,
  type UnresolvedLevel,
  sharedWaysOf,
} from '@flowatlas/core';
import type { LinkReport } from '../report.js';
import { cleanedDatabase, type StoredWhole } from './cleaned.js';
import { insertWordsOf, nodeWordsRow, queryWordsOf, searchWordsIn, typeWordsRow, WORDS_SQL, type WordHit } from './words.js';

/** The first layout whose writer leaves every password, token and secret default out (R249). */
const CLEAN_SINCE = 4;

/** Which rows are types somebody declared: what is known of one written in place is kept there too, and is no type of the project (R259). */
const IS_DECLARED = `name NOT LIKE '${IN_PLACE}%'`;

export interface TraverseOptions {
  from: string | readonly string[];
  direction?: 'out' | 'in';
  edgeTypes?: readonly string[];
  maxDepth?: number;
  maxNodes?: number;
}

export interface TraverseRow {
  id: string;
  depth: number;
  /** How this node was reached, `>` separated. */
  path: string;
  type: string;
  kind: string | null;
  label: string;
  service: string | null;
  file: string | null;
  line: number | null;
  /** Edge that led here, absent for the starting nodes. */
  edgeType: string | null;
  confidence: string | null;
  meta: Record<string, unknown>;
}

export interface TraverseResult {
  rows: TraverseRow[];
  /** True when the walk stopped at the limit rather than at the end. */
  truncated: boolean;
}

/** One row of the findings table, as stored. */
export interface UnresolvedRow {
  service: string | null;
  file: string | null;
  line: number | null;
  reason: string;
  /** `action` for something to fix, `info` for a limit of static reading. */
  level: UnresolvedLevel;
  /** Places this row stands for. More than one only for an informational row. */
  sites: number;
  message: string;
  hint: string | null;
}

/**
 * A row with the node it is about, when it is about one.
 *
 * The symbol a finding names is stored as `node_id`; most rows name source text
 * rather than a node, so the field is often a string that is no node's id, and
 * a reader checks it against the nodes rather than trusting it.
 */
export interface AnchoredUnresolvedRow extends UnresolvedRow, Partial<KindOfStoredRow> {
  node: string | null;
  /** What the row recorded beside its reason - why its step could not be followed (P75). Absent when nothing. */
  meta?: Record<string, unknown>;
}

/**
 * What a row is, as the database stored it when the graph was written (P208):
 * core's `kindOfRow`, and a finding's risk. Read from a database written
 * before they were stored, both are decided again, the same way. Every row
 * the database reads has them; a row built elsewhere may not, and core's
 * `rowKindOf` decides it then.
 */
export interface KindOfStoredRow {
  kind: RowKind;
  /** Only on a finding, and only when its reason has one. */
  risk?: Risk;
}

export interface SearchOptions {
  types?: readonly string[];
  limit?: number;
}

const parse = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'string') return {};
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
};

interface NodeRow {
  id: string;
  type: string;
  kind: string | null;
  label: string;
  service: string | null;
  repo: string | null;
  file: string | null;
  line: number | null;
  meta: string;
}

interface EdgeRow {
  from_id: string;
  to_id: string;
  type: string;
  confidence: string;
  params: string | null;
  returns: string | null;
  file: string | null;
  line: number | null;
  meta: string;
}

const toNode = (row: NodeRow): GraphNode => ({
  id: row.id,
  type: row.type as GraphNode['type'],
  label: row.label,
  repo: row.repo ?? '',
  ...(row.kind === null ? {} : { kind: row.kind }),
  ...(row.file === null ? {} : { file: row.file }),
  ...(row.line === null ? {} : { line: row.line }),
  meta: parse(row.meta),
});

interface TypeRow {
  id: string;
  name: string;
  kind: string;
  declared_in: string;
  structural_hash: string;
  fields: string;
  /** Absent from a database written before the column existed. */
  members?: string;
  /** The same, before R244. */
  type_params?: string;
  meta: string;
}

const toType = (row: TypeRow): TypeEntry & { id: string } => {
  // Absent rather than empty for a shape, which has no members and never had
  // the key. Only a set of values carries one.
  const members = JSON.parse(row.members ?? '[]') as string[];
  const typeParams = JSON.parse(row.type_params ?? '[]') as string[];
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as TypeEntry['kind'],
    declaredIn: row.declared_in,
    structuralHash: row.structural_hash,
    fields: JSON.parse(row.fields) as TypeEntry['fields'],
    ...(members.length === 0 ? {} : { members }),
    ...(typeParams.length === 0 ? {} : { typeParams }),
    meta: parse(row.meta),
  };
};

const toEdge = (row: EdgeRow): GraphEdge => ({
  from: row.from_id,
  to: row.to_id,
  type: row.type as GraphEdge['type'],
  confidence: row.confidence as GraphEdge['confidence'],
  ...(row.params === null ? {} : { params: JSON.parse(row.params) as string[] }),
  ...(row.returns === null ? {} : { returns: row.returns }),
  ...(row.file === null ? {} : { file: row.file }),
  ...(row.line === null ? {} : { line: row.line }),
  meta: parse(row.meta),
});

/** A row's stored extras as they come out of SQLite: JSON text, and a kind and a risk or nulls. */
interface StoredExtras {
  meta: string;
  kind: string | null;
  risk: string | null;
}

/**
 * A row with its meta parsed and its kind and risk read back (P208): the
 * stored ones, through core's `rowKindOf` and `rowRiskOf`, which decide them
 * again for a database that stored none.
 */
type StoredRow = UnresolvedRow & KindOfStoredRow & { meta?: Record<string, unknown> };

const withStored = <R extends { reason: string }>({ meta, kind, risk, ...row }: R & StoredExtras): Omit<R, keyof StoredExtras> & KindOfStoredRow & { meta?: Record<string, unknown> } => {
  const parsed = parse(meta);
  const recorded = { reason: row.reason, ...(Object.keys(parsed).length === 0 ? {} : { meta: parsed }) };
  const stored = { ...recorded, kind: kind as RowKind | null, risk: risk as Risk | null };
  const found = rowRiskOf(stored);
  return {
    ...(row as Omit<R, keyof StoredExtras>),
    ...(recorded.meta === undefined ? {} : { meta: recorded.meta }),
    kind: rowKindOf(stored),
    ...(found === undefined ? {} : { risk: found }),
  };
};

/** Keeps the shallowest sighting of each node; rows arrive depth-ordered. */
const once = (result: TraverseResult): TraverseResult => {
  const seen = new Set<string>();
  const rows = result.rows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
  return { rows, truncated: result.truncated };
};

/**
 * Read access to a built graph.
 *
 * Everything a caller might ask is bounded: a walk stops at a depth and at a
 * number of nodes and says which it was, because the point of this layer is to
 * answer a question without handing back the entire graph.
 */
export class GraphDb {
  readonly #file: Database.Database;
  /** What questions are answered from: the file, or one in memory where an earlier version left a password in it (R249). */
  #data: Database.Database | undefined;
  readonly #tables = new Map<string, ReadonlySet<string>>();
  #shared: ReadonlyMap<string, StoredRow[]> | undefined;
  /** Where the words of every name are: this database, or one in memory for a database written before P383. */
  #words: Database.Database | undefined;

  constructor(path: string, options: { readonly?: boolean } = {}) {
    this.#file = new Database(path, { readonly: options.readonly ?? true, fileMustExist: true });
  }

  get #db(): Database.Database {
    return (this.#data ??= (this.formatVersion() < CLEAN_SINCE ? cleanedDatabase(this.#whole()) : undefined) ?? this.#file);
  }

  /** All the file holds, as it is stored. */
  #whole(): StoredWhole {
    const all = <Row>(table: string, order: string): Row[] => this.#file.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all() as Row[];
    return {
      graph: {
        nodes: all<NodeRow>('nodes', 'id').map(toNode),
        edges: all<EdgeRow>('edges', 'id').map(toEdge),
        types: Object.fromEntries(all<TypeRow>('types', 'id').map((row) => [row.id, toType(row)])),
        unresolved: all<UnresolvedRow & Partial<StoredExtras> & { node_id: string | null }>('unresolved', 'id').map(({ meta, node_id: symbol, ...row }) => {
          const parsed = parse(meta);
          return { ...row, symbol, ...(Object.keys(parsed).length === 0 ? {} : { meta: parsed }) } as StoredWhole['graph']['unresolved'][number];
        }),
      },
      meta: all('meta', 'key'),
    };
  }

  schemaVersion(): number {
    const row = this.#file.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version') as
      | { value: string }
      | undefined;
    return row === undefined ? 0 : Number(row.value);
  }

  report(): LinkReport | undefined {
    const row = this.#db.prepare('SELECT value FROM meta WHERE key = ?').get('link_report') as
      | { value: string }
      | undefined;
    return row === undefined ? undefined : (JSON.parse(row.value) as LinkReport);
  }

  /** The version of flowatlas that wrote the graph; undefined where it is not said. */
  flowatlasVersion(): string | undefined {
    return (this.#file.prepare('SELECT value FROM meta WHERE key = ?').get('flowatlas_version') as { value: string } | undefined)?.value;
  }

  services(): ServiceSummary[] {
    const row = this.#db.prepare('SELECT value FROM meta WHERE key = ?').get('services') as
      | { value: string }
      | undefined;
    return row === undefined ? [] : (JSON.parse(row.value) as ServiceSummary[]);
  }

  /**
   * The names each service's deployment files set (P388), where the build
   * recorded them; undefined for a database written before, or where the
   * configuration turns reading those files off.
   */
  settingNames(): Record<string, SettingNames> | undefined {
    const row = this.#db.prepare('SELECT value FROM meta WHERE key = ?').get('setting_names') as { value: string } | undefined;
    return row === undefined ? undefined : (JSON.parse(row.value) as Record<string, SettingNames>);
  }

  node(id: string): GraphNode | undefined {
    const row = this.#db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as NodeRow | undefined;
    return row === undefined ? undefined : toNode(row);
  }

  nodesByType(type: string, kind?: string): GraphNode[] {
    const rows =
      kind === undefined
        ? (this.#db.prepare('SELECT * FROM nodes WHERE type = ? ORDER BY id').all(type) as NodeRow[])
        : (this.#db
            .prepare('SELECT * FROM nodes WHERE type = ? AND kind = ? ORDER BY id')
            .all(type, kind) as NodeRow[]);
    return rows.map(toNode);
  }

  edgesFrom(id: string, types?: readonly string[]): GraphEdge[] {
    return this.#edges('from_id', id, types);
  }

  edgesTo(id: string, types?: readonly string[]): GraphEdge[] {
    return this.#edges('to_id', id, types);
  }

  /** Reads the same way round as `edgesTo`; kept for callers that prefer it. */
  edgesInto(id: string, types?: readonly string[]): GraphEdge[] {
    return this.edgesTo(id, types);
  }

  #edges(column: 'from_id' | 'to_id', id: string, types?: readonly string[]): GraphEdge[] {
    const filter = types === undefined || types.length === 0 ? null : JSON.stringify(types);
    const rows = this.#db
      .prepare(
        `SELECT * FROM edges WHERE ${column} = ?
           AND (? IS NULL OR type IN (SELECT value FROM json_each(?)))
         ORDER BY to_id, type`,
      )
      .all(id, filter, filter) as EdgeRow[];
    return rows.map(toEdge);
  }

  type(id: string): (TypeEntry & { id: string }) | undefined {
    const row = this.#db.prepare('SELECT * FROM types WHERE id = ?').get(id) as TypeRow | undefined;
    return row === undefined ? undefined : toType(row);
  }

  /** Every type registered under a bare name, since one name can mean several. */
  typesByName(name: string): Array<TypeEntry & { id: string }> {
    const rows = this.#db
      .prepare('SELECT * FROM types WHERE name = ? ORDER BY id')
      .all(name) as TypeRow[];
    return rows.map(toType);
  }

  /**
   * The registry itself, for a caller listing types rather than following one.
   *
   * Comparing two declarations of the same name across repositories means
   * seeing all of them, which no lookup by id or by name can give.
   */
  allTypes(options: { repo?: string; limit?: number } = {}): Array<TypeEntry & { id: string }> {
    const rows = this.#db
      .prepare(
        `SELECT * FROM types WHERE (? IS NULL OR repo = ?) AND ${IS_DECLARED} ORDER BY name, id LIMIT ?`,
      )
      .all(options.repo ?? null, options.repo ?? null, options.limit ?? 100_000) as TypeRow[];
    return rows.map(toType);
  }

  /**
   * Every node, in id order.
   *
   * For the callers whose question is about the graph rather than about a node
   * in it: a whole-project count, a rendering, a diff. Anything asking about
   * one node should ask about one node.
   */
  allNodes(): GraphNode[] {
    return (this.#db.prepare('SELECT * FROM nodes ORDER BY id').all() as NodeRow[]).map(toNode);
  }

  /** Every edge, in the order the graph was written. */
  allEdges(): GraphEdge[] {
    return (
      this.#db.prepare('SELECT * FROM edges ORDER BY from_id, to_id, type').all() as EdgeRow[]
    ).map(toEdge);
  }

  /** The columns a table has, asked once: an older database lacks some, and is still read. */
  #columns(table: string): ReadonlySet<string> {
    let found = this.#tables.get(table);
    if (found === undefined) {
      found = new Set((this.#db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((column) => column.name));
      this.#tables.set(table, found);
    }
    return found;
  }

  /**
   * What a row is stored as beside its place, as a select list: its meta
   * (P75) and its kind and risk (P208), each a constant where a database
   * written before the column existed has none.
   */
  #rowExtras(): string {
    const has = this.#columns('unresolved');
    return [
      has.has('meta') ? 'meta' : "'{}' AS meta",
      has.has('kind') ? 'kind' : 'NULL AS kind',
      has.has('risk') ? 'risk' : 'NULL AS risk',
    ].join(', ');
  }

  /** The layout version the database was written with: 1 when it says none (P208). */
  formatVersion(): number {
    const row = this.#file.prepare('SELECT value FROM meta WHERE key = ?').get('db_format_version') as { value: string } | undefined;
    return row === undefined ? 1 : Number(row.value);
  }

  /** Every finding, in the order a reader would walk them, with the symbol it names. */
  allUnresolved(): Array<AnchoredUnresolvedRow & KindOfStoredRow> {
    const rows = this.#db
      .prepare(
        `SELECT service, file, line, reason, level, sites, message, hint, node_id AS node, ${this.#rowExtras()}
           FROM unresolved ORDER BY service, file, line`,
      )
      .all() as Array<Omit<AnchoredUnresolvedRow, 'meta' | 'kind' | 'risk'> & StoredExtras>;
    return rows.map(withStored);
  }

  search(text: string, options: SearchOptions = {}): GraphNode[] {
    const types = options.types === undefined || options.types.length === 0 ? null : JSON.stringify(options.types);
    const rows = this.#db
      .prepare(
        `SELECT * FROM nodes
          WHERE (label LIKE ? OR id LIKE ?)
            AND (? IS NULL OR type IN (SELECT value FROM json_each(?)))
          ORDER BY length(label), id
          LIMIT ?`,
      )
      .all(`%${text}%`, `%${text}%`, types, types, options.limit ?? 50) as NodeRow[];
    return rows.map(toNode);
  }

  /**
   * Nodes and types by the words of a query (P383): "where is the order
   * cancelled" finds `POST /orders/:id/cancel` and `OrdersClient.cancel`. Each
   * hit says which of the query's words it holds; the most words in the name
   * first, then in all, then BM25. `words` is what was asked for, stop words
   * dropped, empty when nothing was.
   */
  searchWords(text: string, options: { limit?: number } = {}): { words: string[]; hits: WordHit[] } {
    const words = queryWordsOf(text);
    return { words, hits: searchWordsIn(this.#wordIndex(), words, options.limit ?? 50) };
  }

  /** Whether the words were stored with the graph, rather than indexed in memory on the first search. */
  wordsStored(): boolean {
    return this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'words'").get() !== undefined;
  }

  /** The words table: this database's, or, for one written before it was stored, built in memory once by the same code. */
  #wordIndex(): Database.Database {
    if (this.#words !== undefined) return this.#words;
    if (this.wordsStored()) return (this.#words = this.#db);
    const memory = new Database(':memory:');
    memory.exec(WORDS_SQL);
    const insert = insertWordsOf(memory);
    memory.transaction(() => {
      for (const node of this.#db.prepare('SELECT * FROM nodes').all() as NodeRow[]) insert(nodeWordsRow(toNode(node), node.service));
      for (const type of this.#db.prepare(`SELECT id, name, repo, declared_in FROM types WHERE ${IS_DECLARED}`).all() as Array<{ id: string; name: string; repo: string | null; declared_in: string | null }>) {
        insert(typeWordsRow(type.id, { name: type.name, declaredIn: type.declared_in ?? '' }, type.repo));
      }
    })();
    return (this.#words = memory);
  }

  /**
   * Walks the graph outward or backward from one or more nodes.
   *
   * The path each row was reached by is carried along, which is what stops a
   * cycle without a visited set and lets a caller rebuild the shape of the walk.
   * A node is on the path when it is one of the path's `>`-separated ids, not
   * when its id is part of one: `Auth.refresh` is not on a path through
   * `Auth.refreshToken`, and was once left out of every walk that came
   * through it.
   *
   * A walk comes off a channel only at the ends the one it came from reaches,
   * and as a guess at those only something not read may join it to (R254).
   */
  traverse(options: TraverseOptions): TraverseResult {
    const roots = typeof options.from === 'string' ? [options.from] : [...options.from];
    const direction = options.direction ?? 'out';
    const maxDepth = options.maxDepth ?? 6;
    const maxNodes = options.maxNodes ?? 150;
    const filter =
      options.edgeTypes === undefined || options.edgeTypes.length === 0
        ? null
        : JSON.stringify(options.edgeTypes);
    const [near, far] = direction === 'out' ? ['from_id', 'to_id'] : ['to_id', 'from_id'];

    const sql = `
      WITH RECURSIVE walk(node_id, depth, path, edge_id, is_guess) AS (
        SELECT value, 0, value, NULL, 0 FROM json_each(?)
        UNION ALL
        SELECT e.${far}, w.depth + 1, w.path || '>' || e.${far}, e.id,
               EXISTS (
                 SELECT 1 FROM edges came, json_each(came.meta, '$.${PERHAPS_REACHED_META}') perhaps
                  WHERE came.id = w.edge_id AND perhaps.value = e.${far})
          FROM walk w JOIN edges e ON e.${near} = w.node_id
         WHERE w.depth < ?
           AND instr('>' || w.path || '>', '>' || e.${far} || '>') = 0
           AND (? IS NULL OR e.type IN (SELECT value FROM json_each(?)))
           AND NOT EXISTS (
             SELECT 1 FROM edges came, json_each(came.meta, '$.${NOT_REACHED_META}') apart
              WHERE came.id = w.edge_id AND apart.value = e.${far})
      )
      SELECT w.node_id AS id, w.depth, w.path,
             n.type, n.kind, n.label, n.service, n.file, n.line, n.meta,
             e.type AS edge_type, CASE WHEN w.is_guess THEN 'heuristic' ELSE e.confidence END AS confidence
        FROM walk w
        JOIN nodes n ON n.id = w.node_id
        LEFT JOIN edges e ON e.id = w.edge_id
       ORDER BY w.depth, w.path
       LIMIT ?`;

    const rows = this.#db
      .prepare(sql)
      .all(JSON.stringify(roots), maxDepth, filter, filter, maxNodes + 1) as Array<
      NodeRow & { depth: number; path: string; edge_type: string | null; confidence: string | null }
    >;

    const truncated = rows.length > maxNodes;
    return {
      truncated,
      rows: rows.slice(0, maxNodes).map((row) => ({
        id: row.id,
        depth: row.depth,
        path: row.path,
        type: row.type,
        kind: row.kind,
        label: row.label,
        service: row.service,
        file: row.file,
        line: row.line,
        edgeType: row.edge_type,
        confidence: row.confidence,
        meta: parse(row.meta),
      })),
    };
  }

  /**
   * Everything reachable from these nodes, each named once.
   *
   * A node two paths lead to is one node, which is what a blast radius or a
   * reachability question is asking for. `traverse` keeps every path instead,
   * for a caller drawing the shape of the walk.
   */
  forwardReach(
    from: string | readonly string[],
    options: Omit<TraverseOptions, 'from' | 'direction'> = {},
  ): TraverseResult {
    return once(this.traverse({ ...options, from, direction: 'out' }));
  }

  /** Everything that reaches these nodes, each named once. */
  reverseReach(
    from: string | readonly string[],
    options: Omit<TraverseOptions, 'from' | 'direction'> = {},
  ): TraverseResult {
    return once(this.traverse({ ...options, from, direction: 'in' }));
  }

  /** Everything recorded against one node, for saying why a walk stops there. */
  /** The rows recorded against one node, each with its meta when it has one (P89: a loop's reach). */
  unresolvedFor(id: string): StoredRow[] {
    // As `allUnresolved` reads them: a database older than a column still answers.
    const rows = this.#db
      .prepare(`SELECT service, file, line, reason, level, sites, message, hint, ${this.#rowExtras()} FROM unresolved WHERE node_id = ?`)
      .all(id) as Array<UnresolvedRow & StoredExtras>;
    return rows.map(withStored);
  }

  /**
   * The rows recorded against one node, and after them those that are about several ways in, this one
   * among them (P436). For what is said of a node; what is counted counts `unresolvedFor`.
   */
  rowsAbout(id: string): StoredRow[] {
    return [...this.unresolvedFor(id), ...(this.#sharedRows().get(id) ?? [])];
  }

  /** The rows that name the ways in they are about in `meta.ways`, by each of those. */
  #sharedRows(): ReadonlyMap<string, StoredRow[]> {
    if (this.#shared !== undefined) return this.#shared;
    const shared = new Map<string, StoredRow[]>();
    this.#shared = shared;
    if (!this.#columns('unresolved').has('meta')) return shared;
    const rows = this.#db
      .prepare(
        `SELECT service, file, line, reason, level, sites, message, hint, ${this.#rowExtras()} FROM unresolved
          WHERE meta LIKE '%"ways":[%' ORDER BY service, file, line`,
      )
      .all() as Array<UnresolvedRow & StoredExtras>;
    for (const row of rows.map(withStored)) {
      for (const way of sharedWaysOf(row)) shared.set(way, [...(shared.get(way) ?? []), row]);
    }
    return shared;
  }

  /** Findings across the project, newest first is meaningless here, so by place. */
  unresolved(options: { reason?: string; service?: string; limit?: number } = {}): UnresolvedRow[] {
    return this.#db
      .prepare(
        `SELECT service, file, line, reason, level, sites, message, hint FROM unresolved
          WHERE (? IS NULL OR reason = ?) AND (? IS NULL OR service = ?)
          ORDER BY service, file, line LIMIT ?`,
      )
      .all(
        options.reason ?? null,
        options.reason ?? null,
        options.service ?? null,
        options.service ?? null,
        options.limit ?? 200,
      ) as UnresolvedRow[];
  }

  counts(): { nodes: number; edges: number; types: number; unresolved: number } {
    const one = (from: string): number =>
      (this.#db.prepare(`SELECT count(*) AS n FROM ${from}`).get() as { n: number }).n;
    return { nodes: one('nodes'), edges: one('edges'), types: one(`types WHERE ${IS_DECLARED}`), unresolved: one('unresolved') };
  }

  /** Whether any type is declared: what is known of one written in place is an entry too, and has nothing to compare by itself (R259). */
  hasDeclaredTypes(): boolean {
    return this.#db.prepare(`SELECT 1 FROM types WHERE ${IS_DECLARED} LIMIT 1`).get() !== undefined;
  }

  /**
   * The node types, entry kinds and edge types the graph holds at least one
   * of, read off the type indexes: what the MCP server decides its tool list
   * by (P201) without reading a row it does not need.
   */
  held(): { nodes: string[]; entryKinds: string[]; edges: string[] } {
    const column = (sql: string): string[] => (this.#db.prepare(sql).all() as Array<{ value: string | null }>).flatMap((row) => (row.value === null ? [] : [row.value]));
    return {
      nodes: column('SELECT DISTINCT type AS value FROM nodes ORDER BY value'),
      entryKinds: column("SELECT DISTINCT kind AS value FROM nodes WHERE type = 'entry' ORDER BY value"),
      edges: column('SELECT DISTINCT type AS value FROM edges ORDER BY value'),
    };
  }

  /**
   * The database whole, as one file at `path` (P236): its write-ahead log
   * folded in, which a copy of the file alone can miss. What a team's bundle
   * carries.
   */
  copyTo(path: string): void {
    this.#db.prepare('VACUUM INTO ?').run(path);
  }

  close(): void {
    for (const db of new Set([this.#words, this.#data, this.#file])) db?.close();
  }
}

export const openGraphDb = (path: string, options: { readonly?: boolean } = {}): GraphDb =>
  new GraphDb(path, options);

/** The name some callers prefer for the same thing. */
export const GraphStore = GraphDb;
