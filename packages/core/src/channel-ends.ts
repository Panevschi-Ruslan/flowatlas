import type { GraphEdge } from './model/edges.js';

/**
 * The ends of one channel that no message passes between (R254).
 *
 * A channel is one node by its name, whatever carries it: a topic of one broker
 * and a queue of another, both called `orders`, are `channel:orders`. Where what
 * is known of two ends says that no message goes from one to the other, both
 * edges say so - the publisher's names the consumers it does not reach, the
 * consumer's the publishers that do not reach it - and whatever goes through
 * the channel leaves that pair out. The channel itself still has every end.
 *
 * Without the word an end reaches every other, as in a graph built before it.
 */
export const NOT_REACHED_META = 'notReached';

type Edge = Pick<GraphEdge, 'meta'>;

/** The far ends of the channel an edge onto or off it does not reach. */
export const notReachedOf = (edge: Edge | undefined): readonly string[] => {
  const ids = edge?.meta?.[NOT_REACHED_META];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
};

/** Whether a message passes between the end this edge joins to a channel and the one called `far`. */
export const reachesEnd = (edge: Edge | undefined, far: string): boolean => {
  const ids = edge?.meta?.[NOT_REACHED_META];
  return !Array.isArray(ids) || !ids.includes(far);
};

/**
 * The far ends an edge reaches only if something nobody read joins the two:
 * what was read says that no message passes, and not all was read. A walk goes
 * on to them, as a guess.
 */
export const PERHAPS_REACHED_META = 'perhapsReached';

/** What the edge off a channel says for itself where it is such a guess. */
export const PERHAPS_REACHED_SAID = 'nothing read passes a message between the two ends here, and something not read may';

export const perhapsReachedOf = (edge: Edge | undefined): readonly string[] => {
  const ids = edge?.meta?.[PERHAPS_REACHED_META];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
};

/** The edge to `far` as a walk that came onto the channel by `came` has it: a guess where only something not read joins the two. */
export const edgeAfter = <T extends Pick<GraphEdge, 'meta' | 'confidence'>>(came: Edge | undefined, edge: T, far: string): T => {
  if (edge.confidence === 'heuristic' || !perhapsReachedOf(came).includes(far)) return edge;
  const because = edge.meta?.['because'];
  return { ...edge, confidence: 'heuristic', meta: { ...edge.meta, because: [...(Array.isArray(because) ? because : []), PERHAPS_REACHED_SAID] } };
};

/**
 * What a walk that visits each node once keeps a node under: a channel it
 * comes onto from two ends that reach different far ends, or reach them less
 * surely, is two visits.
 */
export const visitKeyOf = (id: string, edge: Edge | undefined): string => {
  const [never, perhaps] = [notReachedOf(edge), perhapsReachedOf(edge)];
  if (perhaps.length > 0) return `${id}\u0000${never.join('\u0000')}\u0000?\u0000${perhaps.join('\u0000')}`;
  return never.length === 0 ? id : `${id}\u0000${never.join('\u0000')}`;
};
