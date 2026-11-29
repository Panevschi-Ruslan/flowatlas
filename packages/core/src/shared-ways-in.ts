/**
 * The ways in written in code several services share, kept only in the
 * services that run them (R190).
 *
 * A library a workspace's applications share through tsconfig `paths` is read
 * into each application that imports it (R180), and so is every way in it
 * declares: a consumer class registered only by the worker's module tree was
 * drawn in all five applications that compile the file, and a subscription had
 * five handlers. Whether an application runs a way in is a question for the
 * reader that knows how the framework registers it; this file only acts on the
 * answer, the way {@link withoutOtherServicesWaysIn} acts on the configuration's:
 *
 * - a `consumer` the judge says this service does not run is dropped, with the
 *   edges at either end of it;
 * - an `entry` is dropped when none of the handlers it hands to is run here,
 *   and a handler that is not run loses the `handles` edge from an entry that
 *   stays; an entry with no handler is judged where it is written;
 * - the handler itself, a function, stays, and so do the calls into and out of
 *   it: only the ways in are placed, so call chains and impact still cross into
 *   the library;
 * - a `producer` written in shared code is placed the same way, as the
 *   publishing half of the same question: a publisher in a class only another
 *   application registers sends nothing from this one, and drawn here it had
 *   no listener here, so every in-process channel it fed read as having no
 *   handler. It goes with its edges, and a channel only it fed; the function
 *   making it stays, and so do the calls into that function;
 * - where the reader could not tell, the way in or the publish stays as it
 *   was, and one row per service says how many were kept that way and why.
 *
 * Nothing is asked of a node outside the code the judge calls shared: it
 * answers `undefined` for those, and they are untouched.
 */
import type { RepoGraph, Unresolved } from './model/graph.js';
import type { GraphEdge } from './model/edges.js';
import type { GraphNode } from './model/nodes.js';

/**
 * Whether code written at this place runs in the service: `undefined` for a
 * place the reader does not judge. `handler` asks of a way in, written where
 * its handler is; `body` asks of what a function's body does, a publish,
 * written inside that function.
 */
export type SharedWayInJudge = (file: string, line: number, role: 'handler' | 'body') => 'run' | 'not-run' | 'unread' | undefined;

/** What a reader says of the shared code one service reads. */
export interface SharedWayInPlacement {
  readonly judge: SharedWayInJudge;
  /** The first place that kept the reader from telling, for the row; `undefined` when nothing did. */
  readonly unreadAt: () => { file: string; line: number; text: string } | undefined;
}

/** The reason of the one row a service gets when some of its shared ways in could not be placed. */
export const SHARED_WAYS_IN_UNPLACED = 'shared-ways-in-unplaced';

const WAY_IN_TYPES: ReadonlySet<string> = new Set(['entry', 'consumer']);

/** The node a publish is drawn as. */
const PUBLISHER_TYPE = 'producer';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The graph with the ways in its shared code does not run left out, and a row
 * when some could not be placed.
 */
export const placeSharedWaysIn = (graph: RepoGraph, placement: SharedWayInPlacement | undefined, adapter?: string): RepoGraph => {
  if (placement === undefined) return graph;
  const { judge } = placement;
  const verdicts = new Map<string, ReturnType<SharedWayInJudge>>();
  const verdictOf = (node: GraphNode | undefined, role: 'handler' | 'body' = 'handler'): ReturnType<SharedWayInJudge> => {
    if (node === undefined || node.file === undefined || node.line === undefined) return undefined;
    const cached = verdicts.get(node.id);
    if (cached !== undefined || verdicts.has(node.id)) return cached;
    const verdict = judge(node.file, node.line, role);
    verdicts.set(node.id, verdict);
    return verdict;
  };
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const handled = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    if (edge.type !== 'handles') continue;
    const list = handled.get(edge.from);
    if (list === undefined) handled.set(edge.from, [edge]);
    else list.push(edge);
  }

  const dropped = new Set<string>();
  const droppedEdges = new Set<GraphEdge>();
  const moved = new Map<string, GraphNode>();
  // Counted by the place a handler is written, so an entry and its consumer are one.
  const unplacedAt = new Set<string>();
  const placeOf = (node: GraphNode | undefined): string => `${node?.file ?? ''}:${node?.line ?? 0}`;
  for (const node of graph.nodes) {
    if (node.type === PUBLISHER_TYPE) {
      const verdict = verdictOf(node, 'body');
      if (verdict === 'not-run') dropped.add(node.id);
      else if (verdict === 'unread') unplacedAt.add(placeOf(node));
      continue;
    }
    if (!WAY_IN_TYPES.has(node.type)) continue;
    const edges = node.type === 'entry' ? (handled.get(node.id) ?? []) : [];
    if (edges.length === 0) {
      const verdict = verdictOf(node);
      if (verdict === 'not-run') dropped.add(node.id);
      else if (verdict === 'unread') unplacedAt.add(placeOf(node));
      continue;
    }
    const kept = edges.filter((edge) => verdictOf(byId.get(edge.to)) !== 'not-run');
    if (kept.length === 0) {
      dropped.add(node.id);
      continue;
    }
    for (const edge of edges) if (!kept.includes(edge)) droppedEdges.add(edge);
    for (const edge of kept) if (verdictOf(byId.get(edge.to)) === 'unread') unplacedAt.add(placeOf(byId.get(edge.to)));
    // An entry written where a handler not run here is: shown where one that is run is.
    const handler = byId.get((kept[0] as GraphEdge).to);
    if (verdictOf(node) === 'not-run' && handler?.file !== undefined) {
      moved.set(node.id, { ...node, file: handler.file, ...(handler.line === undefined ? {} : { line: handler.line }) });
    }
  }
  const unplaced = unplacedAt.size;
  if (dropped.size === 0 && droppedEdges.size === 0 && moved.size === 0 && unplaced === 0) return graph;

  const unresolved = graph.unresolved.filter((row) => row.symbol === undefined || !dropped.has(row.symbol));
  if (unplaced > 0) {
    const at = placement.unreadAt();
    const row: Unresolved = {
      file: at?.file ?? '.',
      line: at?.line ?? 0,
      reason: SHARED_WAYS_IN_UNPLACED,
      message: `${unplaced} way${unplaced === 1 ? '' : 's'} in or publish${unplaced === 1 ? '' : 'es'} written in code this service shares with others (outside its own directory) ${unplaced === 1 ? 'is' : 'are'} kept here, though whether an application of this service registers the class${unplaced === 1 ? '' : 'es'} ${unplaced === 1 ? 'it is' : 'they are'} written in could not be read${at === undefined ? '' : `: ${at.text}`}`,
      hint: 'Make the module tree readable from each root module: modules imported as classes or as X.forRoot(...), whose lists are written in place, in consts or in what a configuring method returns. A way in or a publish of a shared library is drawn only in the services whose application registers its class, and where that cannot be read it is drawn in every service that reads the library.',
      ...(adapter === undefined ? {} : { adapter }),
      meta: { kept: unplaced },
    };
    unresolved.push(row);
    unresolved.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.reason, b.reason));
  }
  const edges = graph.edges.filter((edge) => !droppedEdges.has(edge) && !dropped.has(edge.from) && !dropped.has(edge.to));
  // A channel only a dropped way in took from, or a dropped publish fed, is no channel of this service's.
  const touched = new Set<string>();
  for (const edge of graph.edges) if (dropped.has(edge.from) || dropped.has(edge.to)) touched.add(dropped.has(edge.from) ? edge.to : edge.from);
  const stillTouched = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  for (const id of touched) if (byId.get(id)?.type === 'channel' && !stillTouched.has(id)) dropped.add(id);
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => !dropped.has(node.id)).map((node) => moved.get(node.id) ?? node),
    edges,
    unresolved,
  };
};
