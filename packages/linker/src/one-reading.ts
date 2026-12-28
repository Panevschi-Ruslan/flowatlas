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
import { DECLARED_FILES_META, DECLARED_META, declaredOf, ELSEWHERE, toPosixPath, type FileState, type FlowatlasConfig, type RepoGraph, type TypeRegistry } from '@flowatlas/core';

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

/**
 * The types of each graph, with one mark on every declaration two services read
 * out of one file, in place of the file.
 */
export const withReadings = (graphs: readonly RepoGraph[], config: FlowatlasConfig): TypeRegistry[] => {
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
  return graphs.map((graph, index) => {
    const marks = new Map<string, string | undefined>();
    return Object.fromEntries(
      Object.entries(graph.types).map(([id, entry]) => {
        const said = declaredOf(entry);
        if (said?.file === undefined) return [id, entry];
        const { file, ...declared } = said;
        if (!marks.has(file)) marks.set(file, markOf(index, file));
        const reading = marks.get(file);
        return [id, { ...entry, meta: { ...entry.meta, [DECLARED_META]: { ...declared, ...(reading === undefined ? {} : { reading }) } } }];
      }),
    );
  });
};
