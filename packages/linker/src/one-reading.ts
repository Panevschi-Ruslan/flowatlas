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

const placedIn = (repo: string, place: string): string => (place.startsWith(ELSEWHERE) ? place : posix.join(toPosixPath(repo), place));

/** What was in a file and in every one it leads to, by where each is from the configuration's folder. */
const stateOf = (files: Readonly<Record<string, FileState>>, file: string, repo: string): Map<string, string> => {
  const reached = new Set([file]);
  const states = new Map<string, string>();
  for (const place of reached) {
    const [hash, ...leadsTo] = files[place] ?? [];
    if (hash === undefined) continue;
    states.set(placedIn(repo, place), hash);
    for (const next of leadsTo) reached.add(next);
  }
  return states;
};

/**
 * The types of each graph, with one mark on every declaration two services read
 * out of one file, in place of the file.
 *
 * Two readings of a file are of one state where no file both of them reached
 * from it had something else in it for one of them. A file only one of them
 * could follow says nothing against that.
 */
export const withReadings = (graphs: readonly RepoGraph[], config: FlowatlasConfig): TypeRegistry[] => {
  /** The states each file was read in. */
  const seen = new Map<string, Array<Map<string, string>>>();
  return graphs.map((graph) => {
    const repo = config.services.find(({ name }) => name === graph.repo)?.repo;
    const files = (graph.meta?.[DECLARED_FILES_META] as Record<string, FileState> | undefined) ?? {};
    const marks = new Map<string, string | undefined>();
    const markOf = (file: string): string | undefined => {
      if (repo === undefined || files[file] === undefined) return undefined;
      const place = placedIn(repo, file);
      const state = stateOf(files, file, repo);
      const known = seen.get(place) ?? [];
      seen.set(place, known);
      const found = known.findIndex((each) => [...state].every(([at, hash]) => (each.get(at) ?? hash) === hash));
      const at = found === -1 ? known.push(new Map()) - 1 : found;
      for (const [each, hash] of state) known[at]?.set(each, hash);
      return createHash('sha256').update(JSON.stringify([at, place])).digest('hex').slice(0, 16);
    };
    return Object.fromEntries(
      Object.entries(graph.types).map(([id, entry]) => {
        const said = declaredOf(entry);
        if (said?.file === undefined) return [id, entry];
        const { file, ...declared } = said;
        if (!marks.has(file)) marks.set(file, markOf(file));
        const reading = marks.get(file);
        return [id, { ...entry, meta: { ...entry.meta, [DECLARED_META]: { ...declared, ...(reading === undefined ? {} : { reading }) } } }];
      }),
    );
  });
};
