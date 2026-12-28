import {
  declaredOf,
  FlowatlasError,
  isOneFile,
  isSameDeclaration,
  PLAIN_META,
  SCHEMA_VERSION,
  schemaMismatchSaid,
  withoutDeclared,
  type FlowatlasConfig,
  type GraphEdge,
  type GraphNode,
  type PlainReading,
  type RepoGraph,
  type TypeEntry,
  type TypeRegistry,
  type Unresolved,
} from '@flowatlas/core';
import { withReadings } from './one-reading.js';
import { cmp, edgeKey } from './order.js';

/** One repository's reading of a type a shared package declares. */
export interface TypeVersion {
  repo: string;
  structuralHash: string;
}

export interface Merged {
  nodes: Map<string, GraphNode>;
  edges: Map<string, GraphEdge>;
  types: TypeRegistry;
  unresolved: Unresolved[];
  sharedTypes: number;
  /** Ids two repositories both claimed, which should not be possible. */
  collisions: Unresolved[];
}

/** Nodes that belong to the project rather than to any one repository. */
const isShared = (node: GraphNode): boolean =>
  node.type === 'channel' || node.type === 'external_api';

/** `type:@fx/contracts#OrderDto` → `@fx/contracts`. */
const packageOfTypeId = (id: string): string | undefined => /^type:([^#]+)#/.exec(id)?.[1];

/** One service's reading of a type. */
interface Reading {
  repo: string;
  entry: TypeEntry;
}

/**
 * One id, two shapes, which is what a version skew between repositories looks
 * like. Every shape is kept beside the entry, so the difference is visible to
 * whoever compares contracts rather than lost in the merge.
 */
const withVersions = (entry: TypeEntry, copies: readonly Reading[]): TypeEntry => {
  const before = (entry.meta?.['versions'] as TypeVersion[] | undefined) ?? [];
  const versions = [...before, ...copies.map((copy): TypeVersion => ({ repo: copy.repo, structuralHash: copy.entry.structuralHash }))]
    .filter((version, index, all) => all.findIndex((other) => other.structuralHash === version.structuralHash) === index)
    .sort((a, b) => cmp(a.structuralHash, b.structuralHash));
  return versions.length < 2 ? entry : { ...entry, meta: { ...entry.meta, versions } };
};

const isAnnotated = (reading: Reading): boolean => declaredOf(reading.entry)?.annotated === true;

/**
 * What a copy of a shared type is, of all the readings of it (R235): the one
 * that took annotations into account says the most, and what the services that
 * read none have of it is kept beside, where that is something else.
 */
const readingOf = (copy: readonly Reading[]): Reading => {
  const chosen = copy.find(isAnnotated) ?? (copy[0] as Reading);
  const entry = withoutDeclared(chosen.entry);
  if (!isAnnotated(chosen)) return { ...chosen, entry };
  const said = JSON.stringify(entry.fields);
  const plain = copy.filter((reading) => !isAnnotated(reading));
  const [first] = plain;
  const isOther = plain.some((reading) => reading.entry.structuralHash !== entry.structuralHash || JSON.stringify(reading.entry.fields) !== said);
  if (first?.entry.fields === undefined || !isOther) return { ...chosen, entry };
  const beside: PlainReading = { in: plain.map(({ repo }) => repo), fields: first.entry.fields, structuralHash: first.entry.structuralHash };
  return { ...chosen, entry: { ...entry, meta: { ...entry.meta, [PLAIN_META]: beside } } };
};

/** The readings of each file, which are one however they differ. */
const byFile = (readings: readonly Reading[]): Reading[][] => {
  const files: Reading[][] = [];
  for (const reading of readings) {
    const same = files.find(([first]) => isOneFile((first as Reading).entry, reading.entry));
    if (same === undefined) files.push([reading]);
    else same.push(reading);
  }
  return files;
};

/** The one entry of a type of a shared package, out of what each service read; the first copy wins. */
const sharedType = (sharedPackage: string, readings: readonly Reading[]): TypeEntry => {
  const copies: Reading[][][] = [];
  const isSame = (one: readonly Reading[], other: readonly Reading[]): boolean => one.some((a) => other.some((b) => isSameDeclaration(a.entry, b.entry)));
  for (const file of byFile(readings)) {
    const same = copies.find((copy) => copy.every((each) => isSame(each, file)));
    if (same === undefined) copies.push([file]);
    else same.push(file);
  }
  const [first, ...others] = copies.map((copy) => readingOf(copy.flat())) as [Reading, ...Reading[]];
  const entry = { ...first.entry, meta: { ...first.entry.meta, sharedPackage } };
  return withVersions(entry, [{ repo: entry.declaredIn, entry }, ...others]);
};

/** A graph from another version of the model cannot be merged with this one. */
const assertCurrent = (graph: RepoGraph): void => {
  if (graph.schemaVersion === SCHEMA_VERSION) return;
  const said = schemaMismatchSaid(graph.schemaVersion);
  throw new FlowatlasError('schema-version-mismatch', `graph.json of ${graph.repo}: ${said.message}`, said.hint);
};

/**
 * Puts the repository graphs side by side.
 *
 * Almost every id already carries its repository, so merging is mostly a
 * concatenation. The exceptions are the nodes that exist so two services can
 * meet on them: a channel and a third party are one node for the whole project,
 * which is why neither carries a repository prefix.
 */
export const mergeGraphs = (graphs: readonly RepoGraph[], config: FlowatlasConfig): Merged => {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const types: TypeRegistry = {};
  const unresolved: Unresolved[] = [];
  const shared = new Set(config.sharedPackages);
  const collisions: Unresolved[] = [];
  /** Every reading of each type of a shared package, in the order of the services. */
  const readings = new Map<string, Reading[]>();

  for (const graph of graphs) assertCurrent(graph);
  const typesOf = withReadings(graphs, config);

  for (const [at, graph] of graphs.entries()) {
    for (const node of graph.nodes) {
      const existing = nodes.get(node.id);
      if (existing === undefined) {
        nodes.set(node.id, { ...node });
        continue;
      }
      // Two repositories describing one shared node; keep the first and note
      // that both reached it.
      if (isShared(node)) {
        const seen = new Set([
          ...((existing.meta?.['adapters'] as string[] | undefined) ?? []),
          ...((node.meta?.['adapters'] as string[] | undefined) ?? []),
        ]);
        existing.meta = {
          ...node.meta,
          ...existing.meta,
          ...(seen.size > 0 ? { adapters: [...seen].sort() } : {}),
        };
        continue;
      }
      // Every other id carries its repository, so two repositories reaching the
      // same one means an id is not as unique as it claims. Keep the first and
      // say where both came from rather than losing one of them.
      if (existing.repo !== node.repo) {
        collisions.push({
          service: node.repo,
          file: node.file ?? '',
          line: node.line ?? 0,
          reason: 'duplicate-node-id',
          message: `${node.id} was produced by both ${existing.repo} and ${node.repo}`,
          hint: `Kept the one from ${existing.repo} (${existing.file ?? 'unknown file'}).`,
          symbol: node.id,
        });
      }
    }

    for (const edge of graph.edges) {
      const key = edgeKey(edge);
      if (!edges.has(key)) edges.set(key, { ...edge });
    }

    for (const [id, entry] of Object.entries(typesOf[at] as TypeRegistry)) {
      const pkg = packageOfTypeId(id);
      if (pkg !== undefined && shared.has(pkg)) {
        readings.set(id, [...(readings.get(id) ?? []), { repo: graph.repo, entry }]);
        // Its place among the types; what it is follows once every service was read.
        types[id] ??= entry;
        continue;
      }
      const existing = types[id];
      if (existing === undefined) types[id] = entry;
      else types[id] = withVersions(existing, [{ repo: existing.declaredIn, entry: existing }, { repo: graph.repo, entry }]);
    }

    for (const row of graph.unresolved) {
      unresolved.push({ ...row, service: row.service ?? graph.repo });
    }
  }

  for (const [id, each] of readings) types[id] = sharedType(packageOfTypeId(id) as string, each);

  return { nodes, edges, types, unresolved, sharedTypes: readings.size, collisions };
};
