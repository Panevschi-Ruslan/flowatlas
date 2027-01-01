import {
  BUILD_AGAIN_META,
  calledIn,
  DECLARED_META,
  declaredOf,
  FlowatlasError,
  idsOfTypeRef,
  INDEX_META,
  isOneFile,
  isSameDeclaration,
  parseTypeRef,
  PLAIN_META,
  plainOf,
  READ_FROM_META,
  READINGS_META,
  UNSEEN_META,
  SCHEMA_VERSION,
  schemaMismatchSaid,
  shapeHashOf,
  wholeEntry,
  withoutDeclared,
  type FileStates,
  type FlowatlasConfig,
  type GraphEdge,
  type GraphNode,
  type OtherReading,
  type PlainReading,
  type RepoGraph,
  type TypeEntry,
  type TypeRegistry,
  type Unresolved,
} from '@flowatlas/core';
import { withReadings, type Place, type ReadTypes } from './one-reading.js';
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
  /** Where it is, of one of the repository's own packages. */
  place?: Place;
}

/**
 * One id, two shapes, which is what a version skew between repositories looks
 * like. Every shape is kept beside the entry, so the difference is visible to
 * whoever compares contracts rather than lost in the merge.
 */
const withVersions = (entry: TypeEntry, copies: readonly Reading[]): TypeEntry => {
  const before = (entry.meta?.['versions'] as TypeVersion[] | undefined) ?? [];
  const versions = [...before, ...copies.map((copy): TypeVersion => ({ repo: copy.repo, structuralHash: shapeHashOf(copy.entry) }))]
    .filter((version, index, all) => all.findIndex((other) => other.structuralHash === version.structuralHash) === index)
    .sort((a, b) => cmp(a.structuralHash, b.structuralHash));
  return versions.length < 2 ? entry : { ...entry, meta: { ...entry.meta, versions } };
};

const isAnnotated = (reading: Reading): boolean => declaredOf(reading.entry)?.annotated === true;
/** Whether a service read a class out of its build whose annotations it would have read (R256). */
const isUnseen = (reading: Reading): boolean => declaredOf(reading.entry)?.unseen === true;

/**
 * What a copy of a shared type is, of all the readings of it (R235): the one
 * that took annotations into account says the most, and what the services that
 * read none have of it is kept beside, where that is something else.
 */
const readingOf = (copy: readonly Reading[]): Reading => {
  const chosen = copy.find(isAnnotated) ?? copy.find(isUnseen) ?? (copy[0] as Reading);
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

/** Whether a graph has a type by its name alone, as an older one has those of a package that was not listed. */
const isNameAlone = ({ entry }: Reading): boolean => entry.kind === 'external';

/** Of several types of a package that share a name, all but the first one a service met are named by their file too. */
const NAMED_BY_FILE = /#[^<]*@/;

/** Whether each copy is called something of its own in its file: `Create.Body` is no version of `Find.Body` (R262). */
const areCalledApart = (copies: ReadonlyArray<readonly Reading[]>): boolean => {
  const copyOf = new Map<string, number>();
  return copies.every((copy, at) =>
    copy.every(({ entry }) => {
      const called = calledIn(entry);
      const before = copyOf.get(called) ?? at;
      copyOf.set(called, at);
      return declaredOf(entry) !== undefined && before === at;
    }),
  );
};

/** The states of one file that the copies of a type are, where that is all they differ by. */
const behindIn = (copies: ReadonlyArray<readonly Reading[]>): FileStates | undefined => {
  const said = copies.flat().map(({ entry }) => declaredOf(entry)?.behind);
  const [first] = said;
  return first !== undefined && said.every((each) => each?.of === first.of) ? first : undefined;
};

/** The copy that was read of a state. */
const copyOfState = (copies: ReadonlyArray<readonly Reading[]>, state: string | undefined): number =>
  copies.findIndex((copy) => copy.some(({ entry }) => declaredOf(entry)?.reading === state));

/** Whether copies are types of their own that share a name: each in files of its own, in one package. */
const areApart = (copies: ReadonlyArray<readonly Reading[]>): boolean => {
  if (areCalledApart(copies)) return true;
  const places = copies.flatMap((copy, at) => copy.map(({ place, entry }) => ({ at, place, called: calledIn(entry) })));
  const folder = places[0]?.place?.package;
  if (folder === undefined || places.some(({ place }) => place?.package !== folder)) return false;
  const copyOf = new Map<string, number>();
  return places.every(({ at, place, called }) => {
    const key = `${place?.file}#${called}`;
    const before = copyOf.get(key) ?? at;
    copyOf.set(key, at);
    return before === at;
  });
};

/** The services that took a class from its build, where none read its annotations elsewhere. */
const unseenBy = (copy: readonly Reading[]): string[] => (copy.some(isAnnotated) ? [] : copy.filter(isUnseen).map(({ repo }) => repo));

const withMeta = (entry: TypeEntry, meta: Readonly<Record<string, unknown>>): TypeEntry => ({ ...entry, meta: { ...entry.meta, ...meta } });

/** What services have under one id: the entry, and beside it what is something else to some of them. */
interface SharedType {
  readonly main: Reading;
  readonly others: ReadonlyArray<Reading & { readonly in: readonly string[] }>;
}

/**
 * The one entry of a type of a shared package, out of what each service read;
 * the first copy wins, and of the states of one file the last. Another copy is another version of it where the package
 * is said to be one (`isListed`), and else a type of its own, to be compared by
 * its fields (R256).
 */
const sharedType = (id: string, readings: readonly Reading[], isListed: boolean): SharedType => {
  const sharedPackage = packageOfTypeId(id) as string;
  const copies: Reading[][][] = [];
  const isSame = (one: readonly Reading[], other: readonly Reading[]): boolean => one.some((a) => other.some((b) => isSameDeclaration(a.entry, b.entry)));
  for (const file of byFile(readings)) {
    const same = copies.find((copy) => copy.every((each) => isSame(each, file)));
    if (same === undefined) copies.push([file]);
    else same.push(file);
  }
  const flat = copies.map((copy) => copy.flat());
  const isApart = flat.length > 1 && (!isListed || areApart(flat));
  const isLocal = readings.some(({ place }) => place !== undefined);
  const behind = flat.length > 1 && !isApart ? behindIn(flat) : undefined;
  const chosen = flat.map((copy): Reading & { in: string[] } => {
    const reading = { ...readingOf(copy), in: copy.map(({ repo }) => repo) };
    const by = declaredOf((copy.find(isAnnotated) ?? (copy[0] as Reading)).entry);
    // Of two versions under one id, which of them a service has as its own is not known of either; two states of one
    // file are one declaration, which its own service may have read in a third (R262).
    const isOfService = by?.at !== undefined && (flat.length === 1 || behind !== undefined);
    if (!isLocal && !isOfService) return reading;
    const unseen = isLocal ? unseenBy(copy) : [];
    // A service may have this very one under another id, and what it is declared by tells.
    const said = isApart || isOfService || NAMED_BY_FILE.test(id) ? by : undefined;
    if (unseen.length === 0 && said?.reading === undefined) return reading;
    return { ...reading, entry: withMeta(reading.entry, { ...(said?.reading === undefined ? {} : { [DECLARED_META]: said }), ...(unseen.length === 0 ? {} : { [UNSEEN_META]: unseen }) }) };
  });
  const read = isApart ? chosen.findIndex((reading) => !isNameAlone(reading)) : behind === undefined ? 0 : copyOfState(flat, behind.states[0]);
  const first = chosen[Math.max(read, 0)] as Reading;
  const others = chosen.filter((each) => each !== first);
  const entry = withMeta(first.entry, { sharedPackage, ...(behind === undefined ? {} : { [BUILD_AGAIN_META]: behind.in }) });
  return isApart ? { main: { ...first, entry }, others } : { main: { ...first, entry: withVersions(entry, [{ repo: entry.declaredIn, entry }, ...others]) }, others: [] };
};

const idsIn = (ref: string): string[] => {
  try {
    return idsOfTypeRef(parseTypeRef(ref));
  } catch {
    return [];
  }
};

/**
 * The entries of what services share, each with what is something else to some
 * of them (R256), and, where it names such a type, with whose reading of that
 * it means.
 */
const entriesOf = (shared: ReadonlyMap<string, SharedType>): Array<[id: string, entry: TypeEntry]> => {
  const apart = new Set([...shared].filter(([, { others }]) => others.length > 0).map(([id]) => id));
  if (apart.size === 0) return [...shared].map(([id, { main }]) => [id, main.entry]);
  const placed = ({ repo, entry }: Reading): TypeEntry => {
    const { kind, fields = [], members = [], meta } = wholeEntry(entry);
    const refs = [...fields, ...(plainOf(entry)?.fields ?? [])].map(({ type }) => type);
    const index = meta?.[INDEX_META];
    const named = [...refs, ...(kind === 'enum' ? [] : members), ...(typeof index === 'string' ? [index] : []), ...((meta?.['extends'] as string[] | undefined) ?? [])];
    return named.some((ref) => idsIn(ref).some((id) => apart.has(id))) ? withMeta(entry, { [READ_FROM_META]: repo }) : entry;
  };
  return [...shared].map(([id, { main, others }]) => {
    const beside = others.map((other): OtherReading => ({ in: other.in, type: placed(other) }));
    return [id, others.length === 0 ? placed(main) : withMeta(placed(main), { [READINGS_META]: beside })];
  });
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
export const mergeGraphs = (graphs: readonly RepoGraph[], config: FlowatlasConfig, undated?: readonly string[]): Merged => {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const types: TypeRegistry = {};
  const unresolved: Unresolved[] = [];
  const shared = new Set(config.sharedPackages);
  const collisions: Unresolved[] = [];
  /** Every reading of each type of a shared package, in the order of the services. */
  const readings = new Map<string, Reading[]>();

  for (const graph of graphs) assertCurrent(graph);
  const typesOf = withReadings(graphs, config, undated);
  /** What a service of the same repository read out of its package, though nothing lists that (R256). */
  const isLocal = new Set(typesOf.flatMap(({ places }) => [...places.keys()]));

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

    const { types: own, places } = typesOf[at] as ReadTypes;
    for (const [id, entry] of Object.entries(own)) {
      const pkg = packageOfTypeId(id);
      if (pkg !== undefined && (shared.has(pkg) || isLocal.has(id))) {
        const place = places.get(id);
        readings.set(id, [...(readings.get(id) ?? []), { repo: graph.repo, entry, ...(place === undefined ? {} : { place }) }]);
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

  const sharedTypes = new Map([...readings].map(([id, each]) => [id, sharedType(id, each, shared.has(packageOfTypeId(id) as string))] as const));
  for (const [id, entry] of entriesOf(sharedTypes)) types[id] = entry;

  return { nodes, edges, types, unresolved, sharedTypes: readings.size, collisions };
};
