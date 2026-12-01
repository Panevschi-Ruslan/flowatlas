import { IN_PROCESS_CHANNEL_META, ON_EVERY_INSTANCE_META, type GraphEdge, type GraphNode } from '@flowatlas/core';
import { cmp, edgeKey } from './order.js';
import { isPatternChannel } from './subscribed-pattern-link.js';

/**
 * Spreads the channels of a class's own emitter over the instances of it a
 * caller tells apart (R209).
 *
 * Inside the class every instance runs the same code, so what the class
 * itself emits and listens to is on every instance's emitter; and a call read
 * at a caller through an instance not told apart may be on any of them. Both
 * are drawn on the class's channel (`channel:<name>@<service>#<file>:<Class>`).
 * A call a caller makes through one instance it tells apart - a `const` or a
 * field made with `new Class()` - is drawn on that instance's channel
 * (`…#<file>:<Class>@<holder>`), and joins nothing another instance carries.
 *
 * Here, where a class's channel and a channel of one of its instances share a
 * name, every edge of the class's channel is moved onto the channel of each
 * instance of that class that carries the name, or that listens or publishes
 * by a pattern (which may select it); the class's channel goes. Each moved
 * edge says why it is on every one of them. A pattern's own channel is never
 * moved: the pattern join scopes it, an instance's pattern selecting its own
 * channels and the class's, the class's every instance's.
 */
export const spreadClassBuses = (nodes: Map<string, GraphNode>, edges: Map<string, GraphEdge>): void => {
  type Placed = { readonly service: string; readonly owner: string; readonly name: string; readonly instance?: string };
  const placeOf = (node: GraphNode): Placed | undefined => {
    if (node.type !== 'channel') return undefined;
    const held = node.meta?.[IN_PROCESS_CHANNEL_META] as Record<string, unknown> | undefined;
    if (held === undefined || held === null || typeof held['owner'] !== 'string' || typeof held['service'] !== 'string' || typeof held['name'] !== 'string') return undefined;
    return { service: held['service'], owner: held['owner'], name: held['name'], ...(typeof held['instance'] === 'string' ? { instance: held['instance'] } : {}) };
  };
  const classKey = (placed: Placed): string => `${placed.service}\u0000${placed.owner}`;
  const nameKey = (placed: Placed): string => `${classKey(placed)}\u0000${placed.name}`;

  /** Each class's channels by name; each instance's, by name, and whether it carries a pattern. */
  const classChannels = new Map<string, GraphNode>();
  const instanceChannels = new Map<string, GraphNode[]>();
  /** For each class, its instances that listen or publish by a pattern, by holder: the channel of each. */
  const byPattern = new Map<string, Map<string, GraphNode>>();
  for (const node of [...nodes.values()].sort((a, b) => cmp(a.id, b.id))) {
    const placed = placeOf(node);
    if (placed === undefined) continue;
    if (placed.instance === undefined) {
      if (!isPatternChannel(node)) classChannels.set(nameKey(placed), node);
      continue;
    }
    instanceChannels.set(nameKey(placed), [...(instanceChannels.get(nameKey(placed)) ?? []), node]);
    if (isPatternChannel(node)) {
      const holders = byPattern.get(classKey(placed)) ?? new Map<string, GraphNode>();
      if (!holders.has(placed.instance)) holders.set(placed.instance, node);
      byPattern.set(classKey(placed), holders);
    }
  }
  if (instanceChannels.size === 0) return;

  for (const [key, channel] of classChannels) {
    const placed = placeOf(channel) as Placed;
    const named = (instanceChannels.get(key) ?? []).filter((each) => !isPatternChannel(each));
    // An instance that selects by a pattern, without a channel of this name: one of its own is drawn for it.
    const holders = new Set(named.map((each) => placeOf(each)?.instance));
    const patterned = [...(byPattern.get(classKey(placed)) ?? new Map<string, GraphNode>())].filter(([holder]) => !holders.has(holder));
    if (named.length === 0 && patterned.length === 0) continue;
    const targets = [
      ...named,
      ...patterned.map(([holder]): GraphNode => {
        const id = `${channel.id}@${holder}`;
        const made = nodes.get(id) ?? {
          ...channel,
          id,
          meta: { ...channel.meta, [IN_PROCESS_CHANNEL_META]: { ...(channel.meta?.[IN_PROCESS_CHANNEL_META] as object), instance: holder } },
        };
        nodes.set(id, made);
        return made;
      }),
    ];
    const why = `drawn on every instance of ${placed.owner} that carries ${placed.name}: written in the class, or through an instance not told apart`;
    const touching = [...edges.values()].filter((edge) => edge.from === channel.id || edge.to === channel.id).sort((a, b) => cmp(edgeKey(a), edgeKey(b)));
    for (const edge of touching) {
      edges.delete(edgeKey(edge));
      for (const target of targets) {
        const moved: GraphEdge = {
          ...edge,
          from: edge.from === channel.id ? target.id : edge.from,
          to: edge.to === channel.id ? target.id : edge.to,
          meta: { ...edge.meta, [ON_EVERY_INSTANCE_META]: why },
        };
        if (!edges.has(edgeKey(moved))) edges.set(edgeKey(moved), moved);
      }
    }
    nodes.delete(channel.id);
  }
};
