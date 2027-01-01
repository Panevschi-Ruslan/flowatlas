import { notReachedOf, perhapsReachedOf } from '@flowatlas/core';
import type { GraphDb } from '@flowatlas/linker';

/** The most pairs said before the rest are counted. */
const MOST_PAIRS = 3;

/**
 * Which ends of a channel no message passes between (R254), and which only
 * something not read may join, in a sentence; undefined where every publish
 * reaches every handler. An answer that lists
 * both ends beside each other would otherwise say that they meet.
 */
export const apartSaid = (db: GraphDb, channel: string): string | undefined => {
  const named = (id: string): string => {
    const node = db.node(id);
    if (node === undefined) return id;
    return node.type === 'producer' ? `the publish at ${node.file ?? '?'}:${node.line ?? 0} (${node.repo})` : `${node.label} (${node.repo})`;
  };
  const emits = db.edgesTo(channel, ['emits']);
  const listed = (pairs: readonly string[]): string => {
    const more = pairs.length - MOST_PAIRS;
    return `${[...pairs].sort().slice(0, MOST_PAIRS).join('; ')}${more > 0 ? `; and ${more} more` : ''}`;
  };
  const never = emits.flatMap((edge) => notReachedOf(edge).map((far) => `${named(edge.from)} does not reach ${named(far)}`));
  const perhaps = emits.flatMap((edge) => perhapsReachedOf(edge).map((far) => `${named(edge.from)} and ${named(far)}`));
  const said = [
    ...(never.length === 0 ? [] : [`not every end reaches every other: ${listed(never)}. They are on two transports, or no binding leads from the key to the queue`]),
    ...(perhaps.length === 0 ? [] : [`joined only as a guess: ${listed(perhaps)}. They are on two transports, or no binding read leads from the key to the queue, and something not read may carry the messages over; the channel-ends-unsure note on the channel names it`]),
  ];
  return said.length === 0 ? undefined : said.join('. ');
};
