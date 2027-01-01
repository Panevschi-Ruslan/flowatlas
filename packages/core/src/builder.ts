import { CAUSE_META, CAUSES_META, CauseTally, HINTS_DIFFER_UNLISTED, PACKAGE_META } from './cant-follow.js';
import { writtenWithoutCredentials } from './address-credentials.js';
import { attachNotes, type SourceText } from './notes.js';
import { DanglingEdgeError, DuplicateTypeError } from './errors.js';
import { MessageCalls } from './message-calls.js';
import type { GraphEdge } from './model/edges.js';
import { strongerConfidence } from './model/edges.js';
import type { RepoGraph, Unresolved } from './model/graph.js';
import type { GraphNode } from './model/nodes.js';
import type { TypeEntry, TypeRegistry } from './model/types.js';
import { SCHEMA_VERSION } from './schema/version.js';
import { VALUES_LEFT_OUT } from './values-kept-before.js';
import { declaredTypesIn } from './types/behind.js';

export interface GraphBuilderOptions {
  /** Owning repository, equal to `services[].name`. */
  repo: string;
  /** Fixed timestamp, for reproducible output. Defaults to now at `build()`. */
  generatedAt?: string;
  meta?: Record<string, unknown>;
  /**
   * Where each file's text is, for the notes a tagged comment above a
   * declaration keeps (P234): read once per file, at `build()`.
   */
  notesFrom?: { text: SourceText; tags?: readonly string[] };
  /**
   * What `build()` does with an edge whose end was never added: leave it out
   * and say so in a row (`row`, the default), or refuse the graph (`throw`).
   * See {@link GraphBuilder.build} for why each.
   */
  dangling?: 'row' | 'throw';
}

/** The reason of the row a dangling edge leaves in its place (R180). */
export const EDGE_END_MISSING_REASON = 'edge-end-missing';

export interface GraphCounts {
  nodes: number;
  edges: number;
  types: number;
  unresolved: number;
}

/** Cannot occur inside an id, so composite keys stay unambiguous. */
const SEP = '\u0000';

/** Byte-wise, locale-independent, so snapshots are stable everywhere. */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const edgeKey = (edge: GraphEdge): string => `${edge.from}${SEP}${edge.type}${SEP}${edge.to}`;

/**
 * One row per thing to fix at one site. The message is in because a row about a
 * node names the node and says in its message what about it was not read: two
 * names of one call refused for the same reason are two rows on one producer
 * (R177).
 */
const unresolvedKey = (row: Unresolved): string =>
  `${row.file}${SEP}${row.line}${SEP}${row.reason}${SEP}${row.symbol ?? ''}${SEP}${row.message ?? ''}`;

/**
 * Folds every row below `action` to one per reason, counting the rest.
 *
 * An actionable row is a place, and a reader needs every one of them. A row
 * below it is a statement about the repository — receivers are typed as unions,
 * templates bind expressions that are not calls — and repeating it once per
 * site buries everything worth acting on. The row kept is the first by file and
 * line, so it still points at somewhere real, and `sites` says how many there
 * were. A row that already says how many sites it stands for is not folded.
 *
 * What to do about it is said where every row folded says the same; one row's
 * sentence may name what only that row is about, so where they differ none of
 * them stands for the others (R255).
 */
const foldBelowAction = (rows: readonly Unresolved[]): Unresolved[] => {
  const out: Unresolved[] = [];
  const folded = new Map<string, Unresolved>();
  // Why each folded place could not be followed, so the one row left still
  // says it cause by cause (P75).
  const tallies = new Map<Unresolved, CauseTally>();
  for (const row of rows) {
    // A row that counts its own sites is already one row per thing it
    // describes - one per skipped test directory, one per service's anonymous
    // handlers - and folding it would lose which thing, and add a row's count
    // to a count of places.
    if (row.level === undefined || row.level === 'action' || row.sites !== undefined) {
      out.push(row);
      continue;
    }
    // Keyed by level as well as reason. Two levels mean two different things —
    // an edge that could not be read, and no edge at all — so a reason that
    // ever raised both would otherwise fold them into one row carrying one
    // level and both counts, and every figure downstream would believe it.
    const key = `${row.reason}\u0000${row.level}`;
    const first = folded.get(key);
    if (first === undefined) {
      const stored: Unresolved = { ...row };
      folded.set(key, stored);
      out.push(stored);
      const tally = new CauseTally();
      tally.add(row);
      tallies.set(stored, tally);
      continue;
    }
    first.sites = (first.sites ?? 1) + 1;
    if (row.hint !== first.hint) first.hint = HINTS_DIFFER_UNLISTED;
    tallies.get(first)?.add(row);
    disagreeing(first, row);
  }
  for (const [stored, tally] of tallies) {
    if (stored.sites === undefined) continue;
    // A fold's own meta says only what every row folded into it says (P338): a key the rows write differently - two
    // navigations' prefixes - is each row's, said by the place it is listed at (its sample's own meta), not the first row's
    // said for all.
    const differ = DISAGREE.get(stored);
    if (differ !== undefined && stored.meta !== undefined) {
      const agreed = Object.fromEntries(Object.entries(stored.meta).filter(([key]) => !differ.has(key)));
      if (Object.keys(agreed).length > 0) stored.meta = agreed;
      else delete stored.meta;
    }
    if (!tally.recorded) continue;
    const { [CAUSE_META]: _cause, [PACKAGE_META]: _package, ...rest } = stored.meta ?? {};
    stored.meta = { ...rest, [CAUSES_META]: tally.parts(differ) };
  }
  return out;
};

/** The keys of a fold's meta some row folded into it writes otherwise than the first, the cause and its package aside (they are listed per cause). */
const DISAGREE = new WeakMap<Unresolved, Set<string>>();

const disagreeing = (first: Unresolved, row: Unresolved): void => {
  const mine = first.meta ?? {};
  const theirs = row.meta ?? {};
  for (const key of Object.keys(mine)) {
    if (key === CAUSE_META || key === PACKAGE_META || JSON.stringify(mine[key]) === JSON.stringify(theirs[key])) continue;
    const differ = DISAGREE.get(first) ?? new Set<string>();
    differ.add(key);
    DISAGREE.set(first, differ);
  }
};

/**
 * Collects the graph of one repository.
 *
 * Everything that must hold for every graph, regardless of which adapter
 * produced it, lives here: identity-based deduplication, the rule for merging
 * two contributions of the same edge, and a deterministic order in `build()` so
 * that two runs over unchanged sources produce byte-identical output.
 */
export class GraphBuilder {
  readonly repo: string;

  /** The calls that may be messages and that nothing drew yet (R254). */
  readonly messageCalls = new MessageCalls();

  readonly #nodes = new Map<string, GraphNode>();
  readonly #edges = new Map<string, GraphEdge>();
  readonly #types = new Map<string, TypeEntry>();
  readonly #unresolved = new Map<string, Unresolved>();
  readonly #generatedAt: string | undefined;
  #meta: Record<string, unknown> | undefined;
  readonly #notesFrom: GraphBuilderOptions['notesFrom'];
  readonly #dangling: 'row' | 'throw';

  constructor(options: GraphBuilderOptions) {
    this.repo = options.repo;
    this.#generatedAt = options.generatedAt;
    this.#meta = options.meta;
    this.#notesFrom = options.notesFrom;
    this.#dangling = options.dangling ?? 'row';
  }

  /** Adds to what the graph itself says under a key; two halves of one reading each add their own. */
  addMeta(key: string, value: Record<string, unknown>): void {
    this.#meta = { ...this.#meta, [key]: { ...(this.#meta?.[key] as Record<string, unknown> | undefined), ...value } };
  }

  /**
   * Adds a node, or merges into the one already stored under that id.
   *
   * First writer wins on every scalar field; `meta` is shallow-merged with the
   * existing keys kept. Returns the stored node, which is the merged one.
   */
  addNode(node: GraphNode): GraphNode {
    const existing = this.#nodes.get(node.id);
    if (existing === undefined) {
      const stored: GraphNode = { ...node };
      this.#nodes.set(node.id, stored);
      return stored;
    }
    if (node.meta !== undefined) existing.meta = { ...node.meta, ...existing.meta };
    return existing;
  }

  /**
   * Adds an edge, or merges into the one already stored for the same
   * `(from, type, to)`.
   *
   * The stronger confidence wins, so a marker or a static resolution upgrades an
   * earlier guess. Fields the first contribution left empty are filled in by
   * later ones; fields it set are never overwritten.
   */
  addEdge(edge: GraphEdge): GraphEdge {
    const key = edgeKey(edge);
    const existing = this.#edges.get(key);
    if (existing === undefined) {
      const stored: GraphEdge = { ...edge };
      if (edge.params !== undefined) stored.params = [...edge.params];
      this.#edges.set(key, stored);
      return stored;
    }
    existing.confidence = strongerConfidence(existing.confidence, edge.confidence);
    if (existing.params === undefined && edge.params !== undefined) {
      existing.params = [...edge.params];
    }
    if (existing.returns === undefined && edge.returns !== undefined) {
      existing.returns = edge.returns;
    }
    if (existing.file === undefined && edge.file !== undefined) existing.file = edge.file;
    if (existing.line === undefined && edge.line !== undefined) existing.line = edge.line;
    if (edge.meta !== undefined) existing.meta = { ...edge.meta, ...existing.meta };
    return existing;
  }

  /**
   * Registers a type under its registry id.
   *
   * Registering the same id twice with a different structure is a bug, not a
   * merge: one id must mean one declaration.
   */
  addType(id: string, entry: TypeEntry): TypeEntry {
    const existing = this.#types.get(id);
    if (existing === undefined) {
      const stored: TypeEntry = { ...entry };
      this.#types.set(id, stored);
      return stored;
    }
    if (existing.structuralHash !== entry.structuralHash) {
      throw new DuplicateTypeError(id, existing.structuralHash, entry.structuralHash);
    }
    if (entry.meta !== undefined) existing.meta = { ...entry.meta, ...existing.meta };
    return existing;
  }

  /** Records something that could not be resolved. Deduplicated per site. */
  addUnresolved(row: Unresolved): Unresolved {
    const key = unresolvedKey(row);
    const existing = this.#unresolved.get(key);
    if (existing === undefined) {
      const stored: Unresolved = { ...row };
      this.#unresolved.set(key, stored);
      return stored;
    }
    if (row.meta !== undefined) existing.meta = { ...row.meta, ...existing.meta };
    return existing;
  }

  /**
   * Takes back the rows a later reader answered.
   *
   * A row says a reader could not follow something; a later reader that did -
   * a description matched the call whose receiver had no type - takes it back,
   * rather than leave a row about a place the graph now draws (R173).
   */
  withdrawUnresolved(answered: (row: Unresolved) => boolean): void {
    for (const [key, row] of this.#unresolved) if (answered(row)) this.#unresolved.delete(key);
  }

  has(id: string): boolean {
    return this.#nodes.has(id);
  }

  getNode(id: string): GraphNode | undefined {
    return this.#nodes.get(id);
  }

  /**
   * Every node collected so far, for a pass that must not draw again what an
   * earlier one already drew.
   */
  get nodes(): readonly GraphNode[] {
    return [...this.#nodes.values()];
  }

  /** Every edge collected so far, for a pass that annotates them. */
  get edges(): readonly GraphEdge[] {
    return [...this.#edges.values()];
  }

  /**
   * The unresolved rows as anything downstream should read them: sorted, and
   * with the informational ones folded. Every caller goes through this, so a
   * count and a list can never disagree about what is in the graph.
   */
  #rows(): Unresolved[] {
    return foldBelowAction(
      [...this.#unresolved.values()].sort(
        (a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.reason, b.reason),
      ),
    );
  }

  /**
   * The row a dangling edge leaves: at the edge's own site, about the end that
   * is there, saying which end is not. The site falls back to the file of the
   * end that is there, for an edge drawn without one.
   */
  #danglingRow(edge: GraphEdge): Unresolved {
    const missing = [edge.from, edge.to].filter((id) => !this.#nodes.has(id));
    const present = [edge.from, edge.to].find((id) => this.#nodes.has(id));
    const anchor = present === undefined ? undefined : this.#nodes.get(present);
    return {
      file: edge.file ?? anchor?.file ?? '.',
      line: edge.line ?? anchor?.line ?? 0,
      reason: EDGE_END_MISSING_REASON,
      level: 'action',
      message: `${edge.from} -${edge.type}-> ${edge.to} was drawn and ${missing.join(' and ')} never written, so the edge is left out.`,
      hint: 'A reader drew an edge to a node it did not write: a defect of flowatlas, not of the code. Report it with this row; the rest of the service is read.',
      ...(present === undefined ? {} : { symbol: present }),
      meta: { edge: { from: edge.from, type: edge.type, to: edge.to }, missing },
    };
  }

  /** Everything recorded as unresolved so far, for reporting a count. */
  get unresolved(): readonly Unresolved[] {
    return this.#rows();
  }

  get counts(): GraphCounts {
    return {
      nodes: this.#nodes.size,
      edges: this.#edges.size,
      types: declaredTypesIn(Object.fromEntries(this.#types)).length,
      unresolved: this.#rows().length,
    };
  }

  /**
   * Freezes the collected state into a graph.
   *
   * An edge that points at a node that was never added is never written: a half
   * edge is not a graph state, and an unreachable target belongs in `unresolved`.
   * What happens instead depends on who filled the builder (R180).
   *
   * - **`row`, for a reader.** The edge is left out and one `edge-end-missing`
   *   row at `action` stands in its place, naming the edge and the end that is
   *   not there. It is still a defect of the reader that drew it, and the row says
   *   so; but refusing the graph made one edge cost the whole service - a front
   *   end of many thousand files was skipped for a handful of edges of one shape
   *   of export - and a reader's defect is not the repository's. Every fixture is
   *   checked for the reason (`scripts/invariants.sh`), so a reader that starts
   *   drawing one fails the gate exactly as the throw used to.
   * - **`throw`, for a splice.** An incremental build that leaves an edge
   *   pointing at a node it removed has a graph that is out of date rather than a
   *   reader that is wrong, and {@link DanglingEdgeError} is how it learns to
   *   read the whole repository again.
   */
  build(): RepoGraph {
    const dangling = [...this.#edges.values()].filter(
      (edge) => !this.#nodes.has(edge.from) || !this.#nodes.has(edge.to),
    );
    if (dangling.length > 0 && this.#dangling === 'throw') throw new DanglingEdgeError(dangling);
    for (const edge of dangling) {
      this.#edges.delete(edgeKey(edge));
      this.addUnresolved(this.#danglingRow(edge));
    }
    const edges = [...this.#edges.values()];

    const types: TypeRegistry = Object.fromEntries(
      [...this.#types.entries()].sort((a, b) => cmp(a[0], b[0])),
    );
    // What a comment above each declaration says about why (P234), last, once every node is in.
    if (this.#notesFrom !== undefined) attachNotes(this.#nodes.values(), this.#notesFrom.text, this.#notesFrom.tags);

    const graph: RepoGraph = {
      schemaVersion: SCHEMA_VERSION,
      ...VALUES_LEFT_OUT,
      repo: this.repo,
      generatedAt: this.#generatedAt ?? new Date().toISOString(),
      nodes: [...this.#nodes.values()].sort((a, b) => cmp(a.id, b.id)),
      edges: edges.sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.type, b.type)),
      types,
      unresolved: this.#rows(),
    };
    if (this.#meta !== undefined) graph.meta = this.#meta;
    // Last, over everything a reader wrote: no address keeps its user name or password (R247).
    return writtenWithoutCredentials(graph);
  }
}
