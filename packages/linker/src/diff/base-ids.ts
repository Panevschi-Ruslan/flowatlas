/**
 * The base side with the ids of today (R264), where an earlier version wrote it.
 *
 * A way in whose name is read in part has the rest of it in its id as code,
 * `find{nameFor('…')}`. An earlier version kept there what is handed to the
 * call, so the same way in has another id on the two sides, and would be one
 * that went and one that came.
 */
import { AS_PROSE, pairedWithToday, withoutMarks, type GraphEdge, type GraphNode, type ProjectGraph, type Unresolved } from '@flowatlas/core';
import type { KeptValues } from './kept-values.js';

const placeOf = ({ type, repo, file }: GraphNode): string => `${type}\u0000${repo}\u0000${file ?? ''}`;

const byPlace = (nodes: readonly GraphNode[]): Map<string, string[]> => {
  const places = new Map<string, string[]>();
  for (const node of nodes) {
    const place = placeOf(node);
    const ids = places.get(place);
    if (ids === undefined) places.set(place, [node.id]);
    else ids.push(node.id);
  }
  return places;
};

/** The ids of the base side that are written otherwise today, each with the one of today. */
const renamedIds = (base: ProjectGraph, head: ProjectGraph, isKept: KeptValues): ReadonlyMap<string, string> => {
  const renamed = new Map<string, string>();
  const [had, has] = [new Set(base.nodes.map(({ id }) => id)), new Set(head.nodes.map(({ id }) => id))];
  const came = byPlace(head.nodes.filter(({ id, repo }) => isKept(repo) && !had.has(id) && withoutMarks(id) !== id));
  if (came.size === 0) return renamed;
  const gone = byPlace(base.nodes.filter(({ id, repo }) => isKept(repo) && !has.has(id)));
  for (const [place, today] of came) {
    const before = gone.get(place) ?? [];
    pairedWithToday(before, today, AS_PROSE).forEach((id, index) => {
      if (id !== undefined) renamed.set(before[index] as string, id);
    });
  }
  return renamed;
};

export const withIdsOfToday = (base: ProjectGraph, head: ProjectGraph, isKept: KeptValues): ProjectGraph => {
  const renamed = renamedIds(base, head, isKept);
  if (renamed.size === 0) return base;
  const idOf = (id: string): string => renamed.get(id) ?? id;
  return {
    ...base,
    nodes: base.nodes.map((node): GraphNode => (renamed.has(node.id) ? { ...node, id: idOf(node.id) } : node)),
    edges: base.edges.map((edge): GraphEdge => (renamed.has(edge.from) || renamed.has(edge.to) ? { ...edge, from: idOf(edge.from), to: idOf(edge.to) } : edge)),
    unresolved: base.unresolved.map((row): Unresolved => (row.symbol !== undefined && renamed.has(row.symbol) ? { ...row, symbol: idOf(row.symbol) } : row)),
  };
};
