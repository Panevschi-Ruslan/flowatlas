import { BUS_INSTANCES_META, EVERY_CHANNEL_META, inProcessInstanceOf, isMessageTypeNode, PUBLISHED_PATTERN_META, type GraphEdge, type GraphNode, type Unresolved } from '@flowatlas/core';
import { cmp, edgeKey } from './order.js';

/**
 * Joins a consumer that subscribes to every channel of a bus at once (P369)
 * to each channel that bus carries.
 *
 * A project's own bus is usually in-process: a subject every publish writes
 * to, which hands each subscriber the frames of one channel - or, through a
 * call that names none (`bus.all().subscribe(…)`), the frames of every
 * channel. The reader drew such a subscriber with the bus's name and no
 * channel, because which channels the bus carries is only known once every
 * publish through it has been read. Here they are: every channel a publish
 * through that bus, in the same service, writes to. Each gets a `consumes`
 * edge, `static` - the bus hands the subscriber every frame it carries - with
 * `via: every-channel`. The types the subscriber chooses are drawn by the
 * message types' join only on those of them where a publish sends that type
 * (or a type not read), since the subscriber chose no channel (P374).
 *
 * A subscriber whose bus carries nothing read is one `info` row.
 */
/** The `via` on the `consumes` edge joining a subscriber to every channel of a bus to each of them. */
export const EVERY_CHANNEL_VIA = 'every-channel';

/** A bus in a service, and the class whose own emitter it is where it is one (R203). */
const busKey = (service: string, adapter: string, owner: unknown): string =>
  `${service}\u0000${adapter}${typeof owner === 'string' ? `\u0000${owner}` : ''}`;

export const joinEveryChannel = (nodes: Map<string, GraphNode>, edges: Map<string, GraphEdge>): Unresolved[] => {
  const subscribers = [...nodes.values()]
    .filter((node) => node.type === 'consumer' && typeof node.meta?.[EVERY_CHANNEL_META] === 'string')
    .sort((a, b) => cmp(a.id, b.id));
  if (subscribers.length === 0) return [];
  // The channels each bus carries, by service: where its publishes write.
  const carried = new Map<string, Set<string>>();
  for (const edge of edges.values()) {
    if (edge.type !== 'emits') continue;
    // A publish sent to a pattern reaches the channels it selects, which the
    // pattern join draws; the pattern's own channel is not one the bus carries (P408).
    if (edge.meta?.[PUBLISHED_PATTERN_META] !== undefined) continue;
    const producer = nodes.get(edge.from);
    const channel = nodes.get(edge.to);
    const adapter = producer?.meta?.['adapter'];
    if (producer?.type !== 'producer' || typeof adapter !== 'string' || channel?.type !== 'channel' || isMessageTypeNode(channel)) continue;
    // A class's own emitter carries what is published through it alone (R203).
    const key = busKey(producer.repo, adapter, producer.meta?.['bus']);
    const set = carried.get(key) ?? new Set<string>();
    set.add(channel.id);
    carried.set(key, set);
  }
  const rows: Unresolved[] = [];
  for (const subscriber of subscribers) {
    const bus = subscriber.meta?.[EVERY_CHANNEL_META] as string;
    // Registered on some instances of a class's own emitter: their channels and the class's alone (R211).
    const instances = subscriber.meta?.[BUS_INSTANCES_META];
    const onInstances = Array.isArray(instances) ? new Set(instances as string[]) : undefined;
    const channels = [...(carried.get(busKey(subscriber.repo, bus, subscriber.meta?.['bus'])) ?? [])]
      .filter((id) => {
        if (onInstances === undefined) return true;
        const channel = nodes.get(id);
        const instance = channel === undefined ? undefined : inProcessInstanceOf(channel);
        return instance === undefined || onInstances.has(instance);
      })
      .sort(cmp);
    if (channels.length === 0) {
      rows.push({
        service: subscriber.repo,
        file: subscriber.file ?? '',
        line: subscriber.line ?? 0,
        reason: 'subscription-matches-nothing',
        level: 'info',
        message: `${subscriber.label} subscribes to every channel of ${bus}, and no publish through ${bus} in ${subscriber.repo} was read`,
        hint: 'The bus hands it every message published through it in this service; none of those publishes was read, so it is joined to no channel. Nothing to fix if the bus carries messages from outside the code read here.',
        symbol: subscriber.id,
      });
      continue;
    }
    for (const channel of channels) {
      const edge: GraphEdge = {
        from: channel,
        to: subscriber.id,
        type: 'consumes',
        confidence: 'static',
        ...(subscriber.file === undefined ? {} : { file: subscriber.file }),
        ...(subscriber.line === undefined ? {} : { line: subscriber.line }),
        meta: { via: EVERY_CHANNEL_VIA },
      };
      if (!edges.has(edgeKey(edge))) edges.set(edgeKey(edge), edge);
    }
  }
  return rows;
};
