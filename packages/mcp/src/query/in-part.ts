/**
 * The callers and ends a missing package may hide from an answer (R265), as
 * its `left` says them. The linker's `read-in-part.ts` decides; here is only what
 * each answer is about: the ways in and consumers on the way to a symbol, or
 * the two ends of a channel.
 */
import { isMessageTypeNode, type GraphNode } from '@flowatlas/core';
import { reachedServices, reachingOf, readInPart, readInPartLines, type GraphDb, type Reaching } from '@flowatlas/linker';

/** A service asked about, and how another could reach the part asked about. */
export interface Reached {
  service: string;
  by: readonly Reaching[];
}

const MESSAGE: readonly Reaching[] = ['message'];

/**
 * A channel is reached by a message through any of its ends: a consumer not
 * read takes what its publishers send, and a publisher not read sends what
 * its consumers take.
 */
const endsReached = (db: GraphDb, asked: GraphNode): Reached[] => {
  // A type of message travels on its channel, which holds the ends.
  const channel = isMessageTypeNode(asked) ? String(asked.meta?.['channel'] ?? asked.id) : asked.id;
  return [...db.edgesTo(channel, ['emits']).map((edge) => edge.from), ...db.edgesFrom(channel, ['consumes']).map((edge) => edge.to)]
    .flatMap((id) => db.node(id) ?? [])
    .map((end) => ({ service: end.repo, by: MESSAGE }));
};

/**
 * How what an answer is about is reached from another service: a channel asked
 * about through its ends, every other node itself. `onTheWay` is what the walk
 * back met: a channel there is reached through the consumer it was met from.
 */
export const reachedIn = (db: GraphDb, asked: Iterable<GraphNode>, onTheWay: Iterable<GraphNode> = []): Reached[] => {
  const itself = (node: GraphNode): Reached => ({ service: node.repo, by: reachingOf(node) });
  return [...[...asked].flatMap((node) => (node.type === 'channel' ? endsReached(db, node) : [itself(node)])), ...[...onTheWay].map(itself)];
};

/** One line per service read in part that may reach one of these; with `service`, only where it is that one. */
export const inPartLines = (db: GraphDb, reached: Iterable<Reached>, service?: string): string[] => {
  const services = reachedServices(reached);
  if (services.size === 0) return [];
  const parts = readInPart(db.allUnresolved(), services).filter((part) => service === undefined || part.service === service);
  return readInPartLines(parts).map(({ message }) => message);
};

/** The same lines as an answer's `left` holds them. */
export const inPartLeft = (db: GraphDb, reached: Iterable<Reached>, service?: string): string[] =>
  inPartLines(db, reached, service).map((line) => `unread: ${line}`);
