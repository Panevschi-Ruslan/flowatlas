/**
 * Two project graphs, and what a pull request did to them.
 *
 * Pure: two graphs in, one answer out. Ids are path-based and therefore stable
 * across revisions (plan §5), which is the whole basis of this — without that
 * every rebuild would look like a rewrite.
 */
import {
  countsOf as rowCountsOf,
  declaredTypesIn,
  keptValuesBefore,
  KNOWN_HASH_META,
  readingFor,
  readingsOf,
  shapeHashOf,
  type GraphEdge,
  type GraphNode,
  type ProjectGraph,
  type TypeEntry,
  type TypeRegistry,
  type Unresolved,
} from '@flowatlas/core';
import { withIdsOfToday } from './base-ids.js';
import { compareDeclarations } from './compare-declarations.js';
import { diffUnresolved } from './gap-refs.js';
import type { KeptValues } from './kept-values.js';
import { joinDiff } from './lost-joins.js';
import {
  changedEdgeFields,
  changedNodeFields,
  edgeFingerprint,
  nodeFingerprint,
} from './fingerprint.js';
import {
  edgeKeyOf,
  type DiffOptions,
  type EdgeChange,
  type EdgeRef,
  type GraphCounts,
  type GraphDiff,
  type NodeChange,
  type NodeDiff,
  type TypeChange,
  type TypeDiff,
  type UnresolvedCount,
} from './types.js';

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const indexNodes = (nodes: readonly GraphNode[]): Map<string, GraphNode> =>
  new Map(nodes.map((node) => [node.id, node]));

/**
 * Edges by `from|type|to`.
 *
 * A repeated key is one edge as far as the diff is concerned: the graph does
 * deduplicate them, and two rows that would key alike differ only in where they
 * were written, which is not a change anybody can act on.
 */
const indexEdges = (edges: readonly GraphEdge[]): Map<string, GraphEdge> => {
  const found = new Map<string, GraphEdge>();
  for (const edge of edges) {
    const key = edgeKeyOf(edge);
    if (!found.has(key)) found.set(key, edge);
  }
  return found;
};

/**
 * Rows and the places they stand for, counting what was not read.
 *
 * Counted by the one counter every surface uses (P81): a place where nothing
 * joins is left out for the same reason it is left out of the build summary - a
 * revision that added a button to a template would otherwise report unresolved
 * growth for a template that is perfectly readable - and so are notes and
 * findings, which are not places the reader missed.
 */
const sites = (unresolved: readonly Unresolved[]): UnresolvedCount => {
  const counted = rowCountsOf(unresolved);
  return { rows: counted.missed, sites: counted.sites };
};

const countsOf = (graph: ProjectGraph): GraphCounts => ({
  nodes: graph.nodes.length,
  edges: graph.edges.length,
  types: declaredTypesIn(graph.types).length,
  unresolved: sites(graph.unresolved),
});

const diffNodes = (base: ProjectGraph, head: ProjectGraph, isKept: KeptValues): NodeDiff => {
  const before = indexNodes(base.nodes);
  const after = indexNodes(head.nodes);
  const added: string[] = [];
  const removed: string[] = [];
  const changed: NodeChange[] = [];
  const moved: string[] = [];

  for (const [id, node] of after) {
    const old = before.get(id);
    if (old === undefined) {
      added.push(id);
      continue;
    }
    const fields = nodeFingerprint(old) === nodeFingerprint(node) ? [] : changedNodeFields(old, node, isKept(node.repo));
    if (fields.length > 0) {
      changed.push({ id, service: node.repo, label: node.label, fields });
      continue;
    }
    // Same in every way but where it sits. Reported, because a reviewer looking
    // for a symbol wants the new line, and kept apart from a change, because
    // nothing about it changed.
    if ((old.line ?? null) !== (node.line ?? null)) moved.push(id);
  }
  for (const id of before.keys()) if (!after.has(id)) removed.push(id);

  return {
    added: added.sort(byText),
    removed: removed.sort(byText),
    changed: changed.sort((a, b) => byText(a.id, b.id)),
    moved: moved.sort(byText),
  };
};

const refOf = (edge: GraphEdge): EdgeRef => ({ from: edge.from, to: edge.to, type: edge.type });

const diffEdges = (base: ProjectGraph, head: ProjectGraph, isKept: KeptValues): EdgeDiffResult => {
  const repoOf = new Map(head.nodes.map((node) => [node.id, node.repo]));
  const before = indexEdges(base.edges);
  const after = indexEdges(head.edges);
  const added: EdgeRef[] = [];
  const removed: EdgeRef[] = [];
  const changed: EdgeChange[] = [];

  for (const [key, edge] of after) {
    const old = before.get(key);
    if (old === undefined) {
      added.push(refOf(edge));
      continue;
    }
    if (edgeFingerprint(old) === edgeFingerprint(edge)) continue;
    const fields = changedEdgeFields(old, edge, isKept(repoOf.get(edge.from)));
    if (fields.length > 0) changed.push({ key, ...refOf(edge), fields });
  }
  for (const [key, edge] of before) if (!after.has(key)) removed.push(refOf(edge));

  const order = (a: EdgeRef, b: EdgeRef): number =>
    byText(edgeKeyOf(a), edgeKeyOf(b));
  return {
    added: added.sort(order),
    removed: removed.sort(order),
    changed: changed.sort((a, b) => byText(a.key, b.key)),
  };
};

type EdgeDiffResult = GraphDiff['edges'];

/**
 * Declarations added, removed and changed, by structural hash first.
 *
 * The hash is what §2.3 keeps for exactly this question, and it answers it
 * without reading a field. Which fields moved is a second question, and it is
 * asked of the comparator the caller handed over, because the rules of the JSON
 * wire live in `@flowatlas/contracts` and must be the same ones `flowatlas
 * contracts` applies — a field the wire drops is not a change to the wire.
 */
/**
 * The registry a nested reference is resolved against, and why it is one.
 *
 * Both declarations of a type carry the same id, so one lookup cannot answer
 * for both sides and a shape nested inside them is compared head against head.
 * That loses nothing: a nested declaration that changed has its own row in
 * `types.changed`, with its own field diff, which is where it belongs. What is
 * left on the outer row is the hash saying the shape differs somewhere.
 */
const comparator = (
  base: TypeRegistry,
  head: TypeRegistry,
  options: DiffOptions,
): ((old: TypeEntry, entry: TypeEntry, id: string) => TypeChange['fieldDiff']) => {
  if (options.compareTypes !== undefined) return options.compareTypes;
  const registry: TypeRegistry = { ...base, ...head };
  return (old, entry) =>
    compareDeclarations(old, entry, registry, {
      ...(options.depth === undefined ? {} : { depth: options.depth }),
      ...(options.disableRules === undefined ? {} : { disableRules: options.disableRules }),
    });
};

/** One type before and after, where it is another, with the two hashes that say so. */
interface ChangedPair {
  readonly old: TypeEntry;
  readonly entry: TypeEntry;
  readonly hashes: readonly [base: string, head: string];
}

/** The hashes two revisions of a type differ by; nothing where they do not. */
const hashesApart = (old: TypeEntry, entry: TypeEntry): ChangedPair['hashes'] | undefined => {
  if (old.structuralHash !== entry.structuralHash) return [old.structuralHash, entry.structuralHash];
  // What the text of a type does not have is kept beside it, and not by an earlier flowatlas (R259).
  if (old.meta?.[KNOWN_HASH_META] === undefined || entry.meta?.[KNOWN_HASH_META] === undefined) return undefined;
  const [before, after] = [shapeHashOf(old), shapeHashOf(entry)];
  return before === after ? undefined : [before, after];
};

/** What changed under one id: once, or once for each type that services have there where they do not have the same (R256). */
const readingPairs = (old: TypeEntry, entry: TypeEntry): ChangedPair[] => {
  const services = new Set([...readingsOf(old), ...readingsOf(entry)].flatMap((other) => other.in));
  const pairs = new Map<string, ChangedPair>();
  const add = (before: TypeEntry, after: TypeEntry): void => {
    const hashes = hashesApart(before, after);
    if (hashes !== undefined) pairs.set(hashes.join(' '), { old: before, entry: after, hashes });
  };
  add(old, entry);
  for (const service of services) add(readingFor(old, service) as TypeEntry, readingFor(entry, service) as TypeEntry);
  return [...pairs.values()];
};

const diffTypes = (
  base: ProjectGraph,
  head: ProjectGraph,
  options: DiffOptions,
): TypeDiff => {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: TypeChange[] = [];
  const compare = comparator(base.types, head.types, options);

  for (const id of declaredTypesIn(head.types)) {
    const entry = head.types[id] as TypeEntry;
    const old: TypeEntry | undefined = base.types[id];
    if (old === undefined) {
      added.push(id);
      continue;
    }
    const [first, ...others] = readingPairs(old, entry);
    if (first === undefined) continue;
    changed.push({
      id,
      name: entry.name,
      baseHash: first.hashes[0],
      headHash: first.hashes[1],
      fieldDiff: [first, ...others].flatMap((pair) => compare(pair.old, pair.entry, id)),
    });
  }
  for (const id of declaredTypesIn(base.types)) if (head.types[id] === undefined) removed.push(id);

  return {
    added: added.sort(byText),
    removed: removed.sort(byText),
    changed: changed.sort((a, b) => byText(a.id, b.id)),
  };
};

/**
 * What changed between two revisions of one project.
 *
 * Every array comes out in a fixed order, because every row of the report
 * derives from one of them and a report that reshuffles itself between runs is
 * one nobody can diff.
 */
export const diffGraphs = (
  kept: ProjectGraph,
  head: ProjectGraph,
  options: DiffOptions = {},
): GraphDiff => {
  const isKept = keptValuesBefore(kept, head);
  const base = withIdsOfToday(kept, head, isKept);
  return {
    nodes: diffNodes(base, head, isKept),
    edges: diffEdges(base, head, isKept),
    types: diffTypes(base, head, options),
    unresolved: diffUnresolved(base, head, isKept),
    joins: joinDiff(base, head, options),
    counts: { base: countsOf(base), head: countsOf(head) },
  };
};

/**
 * Every node the diff has something to say about, in the order to report them.
 *
 * Added nodes are deliberately not here: nothing reached them before, so "what
 * would notice" has no answer worth the row. Changed and removed both have one.
 */
export const impactedNodes = (diff: GraphDiff): Array<{ id: string; side: 'head' | 'base' }> => [
  ...diff.nodes.changed.map((node) => ({ id: node.id, side: 'head' as const })),
  ...diff.nodes.removed.map((id) => ({ id, side: 'base' as const })),
];
