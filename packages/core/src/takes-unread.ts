import type { GraphBuilder } from './builder.js';
import type { GraphNode } from './model/nodes.js';

/**
 * On a consumer that takes a channel which was read and another whose name was
 * not (R254): `subscribe({ topics: ['stock', process.argv[2]] })`. A message may
 * come to it by the other, so what is known of the first is not all.
 */
export const TAKES_UNREAD_META = 'takesUnread';

export const takesUnread = (consumer: Pick<GraphNode, 'meta'>): boolean => consumer.meta?.[TAKES_UNREAD_META] === true;

/**
 * Says it on those of the consumers, each with a name that was not read, that
 * take one that was. The others are drawn on no channel, which says as much.
 * Asked once every end is drawn: the two may be read in either order.
 */
export const markTakesUnread = (builder: GraphBuilder, consumers: ReadonlySet<string>): void => {
  if (consumers.size === 0) return;
  const taking = new Set([...builder.edges].filter(({ type, to }) => type === 'consumes' && consumers.has(to)).map(({ to }) => to));
  for (const id of taking) {
    const node = builder.getNode(id);
    if (node !== undefined) node.meta = { ...node.meta, [TAKES_UNREAD_META]: true };
  }
};
