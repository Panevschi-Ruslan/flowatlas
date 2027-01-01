/**
 * Which readings of a shared declaration are of one file in one state (R235).
 *
 * Each graph says which file a declaration is in and what was in that file and
 * in those it leads to, from its own service's folder. Put on the
 * configuration's folder, the places of two services of one repository are the
 * same, and those of two repositories are not.
 */
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import {
  calledIn,
  DECLARED_FILES_META,
  DECLARED_META,
  declaredOf,
  ELSEWHERE,
  isSameDeclaration,
  toPosixPath,
  typeIdPattern,
  withoutDeclared,
  type Declared,
  type FileState,
  type FlowatlasConfig,
  type RepoGraph,
  type TypeEntry,
  type TypeRegistry,
} from '@flowatlas/core';

/** A file as one service read it, with every place from the configuration's folder. */
interface Read {
  readonly hash: string;
  /** What each import led to: a place, or the state of a package. */
  readonly imports: ReadonlyMap<string, string>;
  readonly leadsTo: readonly string[];
}
type Reads = ReadonlyMap<string, Read>;

const placedIn = (repo: string, place: string): string => (place.startsWith(ELSEWHERE) ? place : posix.join(toPosixPath(repo), place));

const readsOf = (files: Readonly<Record<string, FileState>>, repo: string): Reads =>
  new Map(
    Object.entries(files).map(([place, [hash, imports = {}]]) => {
      const ledTo = new Map<string, string>();
      const leadsTo: string[] = [];
      for (const [specifier, to] of Object.entries(imports)) {
        const [manifest, entered] = typeof to === 'string' ? [undefined, to] : to;
        const file = entered === undefined ? undefined : placedIn(repo, entered);
        if (file !== undefined) leadsTo.push(file);
        ledTo.set(specifier, manifest === undefined ? (file as string) : `package ${manifest}`);
      }
      return [placedIn(repo, place), { hash, imports: ledTo, leadsTo }];
    }),
  );

/** An import only one of them could resolve says nothing against one state. */
const isOtherwise = (one: Read, other: Read): boolean =>
  one.hash !== other.hash || [...one.imports].some(([specifier, is]) => (other.imports.get(specifier) ?? is) !== is);

const reachedFrom = (reads: Reads, file: string): Set<string> => {
  const found = new Set([file]);
  for (const place of found) for (const next of reads.get(place)?.leadsTo ?? []) found.add(next);
  return found;
};

/** Every file that leads to one of these. */
const leadingTo = (reads: Reads, places: readonly string[], isFollowed: (from: string, to: string) => boolean = () => true): Set<string> => {
  const from = new Map<string, string[]>();
  for (const [place, { leadsTo }] of reads) {
    for (const next of leadsTo) {
      if (!isFollowed(place, next)) continue;
      const before = from.get(next) ?? [];
      from.set(next, before);
      before.push(place);
    }
  }
  const found = new Set(places);
  for (const place of found) for (const before of from.get(place) ?? []) found.add(before);
  return found;
};

/**
 * The files two services read in two states: those from which both reached a
 * file that had something else in it, or an import that led elsewhere, for one
 * of them.
 *
 * Mostly there is no such file, or both reached it the same way; only what
 * each reached on a way of its own is walked file by file.
 */
const apartIn = (one: Reads, other: Reads): ReadonlySet<string> => {
  const otherwise = [...one].filter(([place, read]) => isOtherwise(read, other.get(place) ?? read)).map(([place]) => place);
  if (otherwise.length === 0) return new Set();
  const inOther = new Map([...other].map(([place, { leadsTo }]) => [place, new Set(leadsTo)]));
  const apart = leadingTo(one, otherwise, (from, to) => inOther.get(from)?.has(to) === true);
  const byOther = leadingTo(other, otherwise);
  for (const place of leadingTo(one, otherwise)) {
    if (apart.has(place) || !byOther.has(place)) continue;
    const [mine, others] = [reachedFrom(one, place), reachedFrom(other, place)];
    if (otherwise.some((each) => mine.has(each) && others.has(each))) apart.add(place);
  }
  return apart;
};

/** Where a declaration of one of the repository's own packages is: the folder of the package and the file, from the configuration's folder. */
export interface Place {
  readonly package: string;
  readonly file: string;
}

/** The types of a graph, and where those of the repository's own packages are (R256). */
export interface ReadTypes {
  readonly types: TypeRegistry;
  readonly places: ReadonlyMap<string, Place>;
}

interface PlacedTypes extends ReadTypes {
  /** The file of each type a graph says that of, from the configuration's folder. */
  readonly files: ReadonlyMap<string, string>;
}

const argumentsOf = (entry: TypeEntry): readonly string[] => (entry.meta?.['typeArgs'] as string[] | undefined) ?? [];

/**
 * What a type is called in its file, with no service named in it. Of two types
 * of one name it is chance which has the plain id in a service, so an argument
 * goes by what it is called too.
 */
const calledAs = (entry: TypeEntry, types: TypeRegistry): string => {
  const own = `type:${entry.declaredIn.split('#')[0] as string}#`;
  const named = argumentsOf(entry).map((ref) =>
    ref.replace(typeIdPattern(), (id) => {
      const argument = types[id];
      return id.startsWith(own) ? `type:#${argument === undefined ? id.slice(own.length) : calledIn(argument)}` : id;
    }),
  );
  return JSON.stringify([calledIn(entry), entry.kind, named]);
};

const withDeclared = (entry: TypeEntry, more: Partial<Declared>): TypeEntry => ({ ...entry, meta: { ...entry.meta, [DECLARED_META]: { ...declaredOf(entry), ...more } } });

/** Whether what differs between two readings of a file is what was written in it and in what it leads to, and no import that leads elsewhere. */
const isWrittenAnew = (one: Reads, other: Reads, file: string): boolean => {
  const others = reachedFrom(other, file);
  const both = [...reachedFrom(one, file)].flatMap((place) => {
    const [mine, its] = [one.get(place), other.get(place)];
    return others.has(place) && mine !== undefined && its !== undefined ? [[mine, its] as const] : [];
  });
  return both.some(([mine, its]) => mine.hash !== its.hash) && both.every(([mine, its]) => !isOtherwise({ ...mine, hash: its.hash }, its));
};

/** All but the first type of a name in a service have more than the name in their id. */
const NAMED_FURTHER = /#[^<]*@/;

interface ReadBy {
  readonly at: number;
  readonly id: string;
}

/**
 * The types of each graph, with what only shows where all the readings of one
 * declaration are side by side: in which states of its file services read it,
 * and who has it with no annotation read where its id does not say so (R262).
 */
const withOthers = (graphs: readonly PlacedTypes[], reads: readonly Reads[], services: ReadonlyArray<{ readonly name: string; readonly builtAt: number; readonly isUndated: boolean }>): PlacedTypes[] => {
  const types = graphs.map((graph) => ({ ...graph.types }));
  const entryOf = ({ at, id }: ReadBy): TypeEntry => (types[at] as TypeRegistry)[id] as TypeEntry;
  const add = ({ at, id }: ReadBy, more: Partial<Declared>): void => void ((types[at] as TypeRegistry)[id] = withDeclared(entryOf({ at, id }), more));
  const nameOf = ({ at }: ReadBy): string => services[at]?.name as string;
  const builtAt = ({ at }: ReadBy): number => services[at]?.builtAt ?? Number.NaN;
  const readings = new Map<string, ReadBy[]>();
  for (const [at, { files }] of graphs.entries()) {
    for (const [id, file] of files) {
      const entry = entryOf({ at, id });
      // Each service may give a generic a type of its own, both of one name.
      const given = argumentsOf(entry).flatMap((ref) => (ref.match(typeIdPattern()) ?? []).map((each) => files.get(each) ?? each));
      const key = JSON.stringify([file, calledAs(entry, graphs[at]?.types as TypeRegistry), given]);
      readings.set(key, [...(readings.get(key) ?? []), { at, id }]);
    }
  }
  for (const [key, all] of readings) {
    if (all.length < 2) continue;
    if (all.some(({ id }) => NAMED_FURTHER.test(id))) {
      const plain = all.filter((each) => declaredOf(entryOf(each))?.annotated !== true);
      for (const each of all.filter((one) => !plain.includes(one))) {
        const by = plain.filter((one) => one.at !== each.at && isSameDeclaration(entryOf(one), entryOf(each))).map(nameOf);
        if (by.length > 0) add(each, { takenBy: [...new Set(by)].sort() });
      }
    }
    const stateOf = (each: ReadBy): string | undefined => declaredOf(entryOf(each))?.reading;
    const stated = all.filter((each) => stateOf(each) !== undefined).sort((one, other) => builtAt(other) - builtAt(one));
    if (new Set(stated.map(stateOf)).size < 2) continue;
    const [first] = stated as [ReadBy];
    const isLatest = (each: ReadBy): boolean => stateOf(each) === stateOf(first);
    // Two states of one moment, or a graph that does not say how old the code in it is: which state is the earlier one is not known.
    const isInOrder =
      stated.every((each) => !Number.isNaN(builtAt(each)) && services[each.at]?.isUndated !== true) &&
      stated.every((each) => isLatest(each) || builtAt(each) < builtAt(first));
    const file = graphs[first.at]?.files.get(first.id) as string;
    const earlier = stated.filter((each) => !isLatest(each) && isWrittenAnew(reads[each.at] as Reads, reads[first.at] as Reads, file));
    if (earlier.length === 0) continue;
    const both = stated.filter((each) => isLatest(each) || earlier.includes(each));
    const namesOf = (some: readonly ReadBy[]): string[] => [...new Set(some.map(nameOf))].sort();
    const plain = namesOf(both.filter((each) => declaredOf(entryOf(each))?.annotated !== true));
    const behind = {
      of: createHash('sha256').update(key).digest('hex').slice(0, 16),
      in: namesOf(isInOrder ? earlier : both),
      states: [...new Set(both.map(stateOf))] as string[],
      ...(plain.length === 0 ? {} : { plain }),
    };
    for (const each of both) add(each, { behind });
  }
  return graphs.map((graph, at) => ({ ...graph, types: types[at] as TypeRegistry }));
};

/**
 * The types of each graph, with what a service's own are declared by only
 * where another service has one of them too, by whatever name it took it
 * (R262).
 *
 * One out of a build is in another file than the service's. It is the
 * service's where that has one type of the name, of the very shape; of another
 * shape, it is another version of it.
 */
const withServiceTypes = (graphs: readonly PlacedTypes[], services: ReadonlyArray<{ readonly name: string; readonly repo: string | undefined }>): ReadTypes[] => {
  const types = graphs.map((graph) => ({ ...graph.types }));
  const calledOf = (at: number, entry: TypeEntry): string => calledAs(entry, graphs[at]?.types as TypeRegistry);
  for (const [at, { name, repo }] of services.entries()) {
    if (repo === undefined) continue;
    const folder = posix.join(toPosixPath(repo), '.');
    const isWithin = (file: string | undefined): file is string => file !== undefined && (folder === '.' ? !file.startsWith('../') && !file.startsWith(ELSEWHERE) : file.startsWith(`${folder}/`));
    const { files } = graphs[at] as PlacedTypes;
    const own = Object.entries(types[at] as TypeRegistry).filter(([id]) => id.startsWith(`type:${name}#`) && isWithin(files.get(id)));
    if (own.length === 0) continue;
    // `Page<Order>` may be there twice, of two types of that name in two files.
    const idsOf = new Map<string, string[]>();
    for (const [id, entry] of own) {
      const key = `${files.get(id)}\0${calledOf(at, entry)}`;
      idsOf.set(key, [...(idsOf.get(key) ?? []), id]);
    }
    /** Who else has each of them, and who of those has it as it is with no annotation read. */
    const taken = new Map<string, Set<string>>();
    const isTaken = (id: string | undefined, entry: TypeEntry, by: string): void => {
      const mine = id === undefined ? undefined : (types[at] as TypeRegistry)[id];
      if (id === undefined || mine === undefined) return;
      const plain = taken.get(id) ?? new Set();
      taken.set(id, plain);
      if (declaredOf(entry)?.annotated !== true && isSameDeclaration(entry, mine)) plain.add(by);
    };
    for (const [index, other] of graphs.entries()) {
      if (index === at) continue;
      for (const [id, file] of other.files) {
        const entry = (types[index] as TypeRegistry)[id] as TypeEntry;
        const declared = declaredOf(entry);
        if (declared?.at === undefined || !isWithin(file)) continue;
        const called = calledOf(index, entry);
        const by = (services[index] as { name: string }).name;
        for (const each of idsOf.get(`${file}\0${called}`) ?? []) isTaken(each, entry, by);
        if (declared.text !== undefined) continue;
        const same = own.filter(([, each]) => calledOf(at, each) === called);
        const [first] = same;
        const source = same.length === 1 ? declaredOf(first?.[1]) : undefined;
        const isSame = source !== undefined && source.shape === declared.shape && source.open !== true && declared.open !== true;
        const built = withDeclared(entry, { builtOf: name, ...(isSame ? { at: source.at as string } : {}) });
        (types[index] as TypeRegistry)[id] = built;
        if (isSame) isTaken(first?.[0], built, by);
      }
    }
    for (const [id, entry] of own) {
      const by = taken.get(id);
      (types[at] as TypeRegistry)[id] = by === undefined ? withoutDeclared(entry) : by.size === 0 ? entry : withDeclared(entry, { takenBy: [...by].sort() });
    }
  }
  return graphs.map(({ places }, at) => ({ types: types[at] as TypeRegistry, places }));
};

/**
 * The types of each graph, with one mark on every declaration two services read
 * out of one file, in place of the file.
 */
export const withReadings = (graphs: readonly RepoGraph[], config: FlowatlasConfig, undated: readonly string[] = []): ReadTypes[] => {
  const repos = graphs.map((graph) => config.services.find(({ name }) => name === graph.repo)?.repo);
  const reads = graphs.map((graph, at): Reads => {
    const repo = repos[at];
    return repo === undefined ? new Map() : readsOf((graph.meta?.[DECLARED_FILES_META] as Record<string, FileState> | undefined) ?? {}, repo);
  });
  const known = new Map<string, ReadonlySet<string>>();
  const isApart = (one: number, other: number, place: string): boolean => {
    const pair = `${one} ${other}`;
    const apart = known.get(pair) ?? apartIn(reads[one] as Reads, reads[other] as Reads);
    known.set(pair, apart);
    return apart.has(place);
  };
  /** The states each file was read in, each as the graphs that read it so. */
  const seen = new Map<string, number[][]>();
  const markOf = (graph: number, file: string): string | undefined => {
    const repo = repos[graph];
    const place = repo === undefined ? undefined : placedIn(repo, file);
    if (place === undefined || reads[graph]?.has(place) !== true) return undefined;
    const states = seen.get(place) ?? [];
    seen.set(place, states);
    const found = states.findIndex((state) => state.every((each) => !isApart(each, graph, place)));
    const at = found === -1 ? states.push([]) - 1 : found;
    states[at]?.push(graph);
    return createHash('sha256').update(JSON.stringify([at, place])).digest('hex').slice(0, 16);
  };
  const placed = graphs.map((graph, index): PlacedTypes => {
    const marks = new Map<string, string | undefined>();
    const places = new Map<string, Place>();
    const files = new Map<string, string>();
    // A service with no folder here keeps its places to itself.
    const from = repos[index] ?? `${ELSEWHERE}${graph.repo}`;
    const markIn = (file: string): string | undefined => {
      if (!marks.has(file)) marks.set(file, markOf(index, file));
      return marks.get(file);
    };
    /** `Page<Body>` is one reading with another where what is given to it is one too, which its id does not say. */
    const readingOf = (entry: TypeEntry, mark: string | undefined): string | undefined => {
      const given = mark === undefined ? [] : argumentsOf(entry).flatMap((ref) => ref.match(typeIdPattern()) ?? []);
      if (given.length === 0) return mark;
      const said = given.map((id) => {
        const argument = graph.types[id];
        const file = declaredOf(argument)?.file;
        const own = file === undefined ? undefined : markIn(file);
        return argument === undefined || own === undefined ? id : [own, calledIn(argument)];
      });
      return createHash('sha256').update(JSON.stringify([mark, said])).digest('hex').slice(0, 16);
    };
    const types = Object.fromEntries(
      Object.entries(graph.types).map(([id, entry]) => {
        const said = declaredOf(entry);
        if (said?.file === undefined) return [id, entry];
        const { file, package: folder, ...declared } = said;
        files.set(id, placedIn(from, file));
        if (folder !== undefined) places.set(id, { package: placedIn(from, folder), file: placedIn(from, file) });
        const reading = readingOf(entry, markIn(file));
        return [id, { ...entry, meta: { ...entry.meta, [DECLARED_META]: { ...declared, ...(reading === undefined ? {} : { reading }) } } }];
      }),
    );
    return { types, places, files };
  });
  const services = graphs.map(({ repo: name, generatedAt }, at) => ({ name, repo: repos[at], builtAt: Date.parse(generatedAt), isUndated: undated.includes(name) }));
  return withServiceTypes(withOthers(placed, reads, services), services);
};
