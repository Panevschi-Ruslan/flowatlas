import { edgeAfter, notReachedOf, PATH_DEPTHS, shortestWays, type DetailLevel, type GraphEdge, type ShortestWays, type WayRow } from '@flowatlas/core';
import type { GraphDb } from '@flowatlas/linker';
import { apartSaid } from './apart.js';
import { projectDetail, projectEdge } from './detail.js';
import { FORWARD_EDGES } from './flow.js';
import type { CompactNode, FlowNode } from './types.js';

/** How many nodes on a shortest path an answer keeps when nobody says. */
export const DEFAULT_PATH_NODES = 60;

export interface PathOptions {
  /** Along the edges the way the calls run (the default), or either way: "are these joined at all". */
  directed?: boolean;
  /** Steps looked along. Absent, `PATH_DEPTHS` are tried in turn until one finds a path. */
  depth?: number;
  /** Most nodes kept; one whole path first when cut. */
  maxNodes?: number;
  detail?: DetailLevel;
  /** Filled with the graph edge behind each row, as `buildFlowTree` fills it, for a sequence. */
  edgesOf?: Map<FlowNode, GraphEdge>;
}

/** The other way round, when it holds and the way asked for does not. */
export interface ReversePath {
  length: number;
  paths: number;
}

export interface PathResult {
  found: boolean;
  /** `from`, and under it the steps of every kept shortest path, in call order. */
  root: FlowNode;
  /** Steps on a shortest path; null when none was found. */
  length: number | null;
  /** How many shortest paths there are. */
  paths: number;
  /** Nodes reached looking. */
  searched: number;
  /** The depth looked along: the one asked for, or the first of `PATH_DEPTHS` that found it, or the last tried. */
  depth: number;
  /** Nodes on a shortest path the answer does not show. */
  left: number;
  /** Kept nodes something could not be read about, as `flow` counts them (P229 D4). */
  unresolvedOnPath: number;
  /** Present only when no path was found directed and `to` reaches `from`. */
  reverse?: ReversePath;
  /** Present only when no path was found and one would be, did every end of this channel reach every other (R254). */
  apart?: { channel: string; said: string };
}

const missingNode = (id: string): CompactNode => ({ id, type: 'missing', label: id });

const byLine = (a: GraphEdge, b: GraphEdge): number =>
  (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER) || (a.to < b.to ? -1 : a.to > b.to ? 1 : 0);

/** The steps of a search between rows: where nothing parts the ways, a node is one row. */
const turnsOf = (ways: ShortestWays<string, GraphEdge>): NonNullable<ShortestWays<string, GraphEdge>['turns']> => {
  if (ways.turns !== undefined) return ways.turns;
  const rows = new Map(ways.kept.map((at) => [at, { at }]));
  return ways.steps.map((step) => ({ from: rows.get(step.from)!, to: rows.get(step.to)!, edge: step.edge }));
};

/** The first channel a way goes through whose two ends on it do not reach each other. */
const partedAt = (ways: ShortestWays<string, GraphEdge>): string | undefined =>
  ways.steps.find((into) => into.edge.type === 'emits' && ways.steps.some((on) => on.from === into.to && notReachedOf(into.edge).includes(on.to)))?.to;

/** One search over the database, along the edges `flow` and `impact` walk; `parting` false takes every end of a channel to reach every other. */
const search = (db: GraphDb, from: string, to: string, directed: boolean, depth: number, cap: number, parting = true): ShortestWays<string, GraphEdge> => {
  const out = new Map<string, Array<readonly [string, GraphEdge]>>();
  const back = new Map<string, Array<readonly [string, GraphEdge]>>();
  const forward = (u: string): Array<readonly [string, GraphEdge]> => {
    let found = out.get(u);
    if (found === undefined) {
      found = db.edgesFrom(u, FORWARD_EDGES).filter((edge) => edge.to !== u).map((edge) => [edge.to, edge] as const);
      out.set(u, found);
    }
    return found;
  };
  const backward = (u: string): Array<readonly [string, GraphEdge]> => {
    let found = back.get(u);
    if (found === undefined) {
      found = db.edgesTo(u, FORWARD_EDGES).filter((edge) => edge.from !== u).map((edge) => [edge.from, edge] as const);
      back.set(u, found);
    }
    return found;
  };
  const label = (id: string): string => db.node(id)?.label ?? id;
  return shortestWays<string, GraphEdge>({
    from,
    to,
    moves: (u, ahead) => (!directed ? [...forward(u), ...backward(u)] : ahead ? forward(u) : backward(u)),
    named: (a, b) => {
      const la = label(a);
      const lb = label(b);
      return la < lb ? -1 : la > lb ? 1 : a < b ? -1 : a > b ? 1 : 0;
    },
    depth,
    cap,
    ...(directed && parting ? { barred: (edge: GraphEdge) => (edge.type === 'emits' ? notReachedOf(edge) : []) } : {}),
  });
};

/** The depths to try: the one asked for, or `PATH_DEPTHS` in turn. */
const depthsOf = (depth: number | undefined): readonly number[] => (depth === undefined ? PATH_DEPTHS : [depth]);

/**
 * How `from` reaches `to`, by the shortest ways (P229).
 *
 * The search is core's `shortestWays`, the one the page's path finder asks,
 * over the edges `flow` walks: directed, a path is how a request gets from one
 * to the other; undirected, it says whether they are joined at all. Without a
 * depth it looks along `PATH_DEPTHS` in turn, so a near path costs a near
 * search. With none found directed, the other way round is tried at the same
 * depth, since asking the wrong way round is the common mistake.
 *
 * The answer is a tree from `from` in the shape `get_flow` answers: each kept
 * node written once, met again under another step as a reference to where it
 * is (`seenAt`), children in the order their calls are written.
 */
export const findPath = (db: GraphDb, from: string, to: string, options: PathOptions = {}): PathResult => {
  const directed = options.directed !== false;
  const cap = options.maxNodes ?? DEFAULT_PATH_NODES;
  const detail = options.detail ?? 1;

  let ways: ShortestWays<string, GraphEdge> | undefined;
  for (const depth of depthsOf(options.depth)) {
    ways = search(db, from, to, directed, depth, cap);
    if (ways.found) break;
  }
  const found = ways as ShortestWays<string, GraphEdge>;

  const nodeOf = (id: string): CompactNode => {
    const node = db.node(id);
    return node === undefined ? missingNode(id) : projectDetail(node, detail);
  };
  const root: FlowNode = { node: nodeOf(from), children: [] };

  // Walked in call order, as `get_flow` writes a tree: a kept node's row is
  // under the step that reaches it first, and under any other a reference to
  // that row. Every step is one layer further from `from`, so each way to a
  // node is as long as the others and no cycle can be met. A channel some of
  // whose ends do not reach each other is a row for each way in that goes on
  // differently (R254): one row would read as a way that is not there.
  const childrenOf = new Map<WayRow<string>, Array<{ to: WayRow<string>; edge: GraphEdge }>>();
  const turns = turnsOf(found);
  const cameBy = new Map<WayRow<string>, GraphEdge[]>();
  for (const step of turns) cameBy.set(step.to, [...(cameBy.get(step.to) ?? []), step.edge]);
  for (const step of turns) {
    const list = childrenOf.get(step.from) ?? [];
    // One row stands for every way into it, so a step that is a guess for one of them is one.
    const edge = (cameBy.get(step.from) ?? []).reduce((at, came) => edgeAfter(came, at, step.to.at), step.edge);
    list.push({ to: step.to, edge });
    childrenOf.set(step.from, list);
  }
  const placedUnder = new Map<WayRow<string>, string>();
  const visit = (u: WayRow<string>, row: FlowNode): void => {
    const steps = [...(childrenOf.get(u) ?? [])].sort((a, b) => byLine(a.edge, b.edge) || (a.to.at < b.to.at ? -1 : a.to.at > b.to.at ? 1 : 0));
    for (const { to: next, edge } of steps) {
      const v = next.at;
      const seenAt = placedUnder.get(next);
      const child: FlowNode =
        seenAt === undefined
          ? { node: nodeOf(v), edge: projectEdge(edge, detail), children: [] }
          : { node: { id: v, type: 'ref', label: db.node(v)?.label ?? v, ref: true, seenAt }, edge: projectEdge(edge, detail), children: [] };
      options.edgesOf?.set(child, edge);
      row.children.push(child);
      if (seenAt === undefined) {
        placedUnder.set(next, u.at);
        visit(next, child);
      }
    }
  };
  const start = [...childrenOf.keys()].find((row) => row.at === from);
  if (start !== undefined) {
    placedUnder.set(start, from);
    visit(start, root);
  }

  const unresolvedOnPath = found.kept.filter((id) => db.node(id) === undefined || db.unresolvedFor(id).length > 0).length;
  let reverse: ReversePath | undefined;
  if (!found.found && directed && from !== to) {
    const back = search(db, to, from, true, found.depth, cap);
    if (back.found && back.length !== null) reverse = { length: back.length, paths: back.paths };
  }
  const apart = !found.found && directed ? partedAt(search(db, from, to, true, found.depth, cap, false)) : undefined;
  return {
    found: found.found,
    root,
    length: found.length,
    paths: found.paths,
    searched: found.searched,
    depth: found.depth,
    left: found.left,
    unresolvedOnPath,
    ...(reverse === undefined ? {} : { reverse }),
    ...(apart === undefined ? {} : { apart: { channel: apart, said: apartSaid(db, apart) ?? '' } }),
  };
};
