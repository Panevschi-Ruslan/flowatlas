import {
  BUS_INSTANCES_META,
  EVERY_CHANNEL_META,
  IN_PROCESS_CHANNEL_META,
  makeInProcessChannelId,
  ON_EVERY_INSTANCE_META,
  SUBSCRIBED_PATTERN_META,
  type GraphEdge,
  type GraphNode,
  type SubscriptionPattern,
} from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { joinEveryChannel } from './every-channel-link.js';
import { spreadClassBuses } from './instance-bus-link.js';
import { edgeKey } from './order.js';
import { joinSubscribedPatterns } from './subscribed-pattern-link.js';

/**
 * A class's own emitter spread over the instances of it a caller tells apart
 * (R209): what the class emits and hears itself, and what goes through an
 * instance not told apart, is on every instance's channel; what a caller sends
 * or hears through one instance is on that instance's alone.
 */
const OWNER = 'src/shelf.ts:Shelf';
const channel = (name: string, instance?: string): GraphNode => ({
  id: makeInProcessChannelId(name, 'shop', OWNER, instance),
  type: 'channel',
  label: name,
  repo: 'shop',
  meta: { [IN_PROCESS_CHANNEL_META]: { service: 'shop', name, owner: OWNER, ...(instance === undefined ? {} : { instance }) } },
});
const end = (id: string, type: 'producer' | 'consumer'): GraphNode => ({ id, type, label: id, repo: 'shop', meta: { adapter: 'event-emitter', bus: OWNER } });
const emits = (from: string, to: GraphNode, meta?: Record<string, unknown>): GraphEdge => ({ from, to: to.id, type: 'emits', confidence: 'static', ...(meta === undefined ? {} : { meta }) });
const consumes = (from: GraphNode, to: string, meta?: Record<string, unknown>): GraphEdge => ({ from: from.id, to, type: 'consumes', confidence: 'static', ...(meta === undefined ? {} : { meta }) });

const graphOf = (nodes: GraphNode[], edges: GraphEdge[]) => ({
  nodes: new Map(nodes.map((node) => [node.id, node])),
  edges: new Map(edges.map((edge) => [edgeKey(edge), edge])),
});
const heard = (edges: Map<string, GraphEdge>, channelId: string): string[] =>
  [...edges.values()].filter((edge) => edge.type === 'consumes' && edge.from === channelId).map((edge) => edge.to).sort();
const sent = (edges: Map<string, GraphEdge>, channelId: string): string[] =>
  [...edges.values()].filter((edge) => edge.type === 'emits' && edge.to === channelId).map((edge) => edge.from).sort();

describe('spreadClassBuses (R209)', () => {
  it("moves the class's channel onto each instance's of the name, and the class's goes", () => {
    const cls = channel('restocked');
    const front = channel('restocked', 'src/shelves.ts:front');
    const back = channel('restocked', 'src/shelves.ts:back');
    const { nodes, edges } = graphOf(
      [cls, front, back, end('p:class', 'producer'), end('p:front', 'producer'), end('c:class', 'consumer'), end('c:front', 'consumer'), end('c:back', 'consumer')],
      [emits('p:class', cls), consumes(cls, 'c:class'), emits('p:front', front), consumes(front, 'c:front'), consumes(back, 'c:back')],
    );
    spreadClassBuses(nodes, edges);
    expect(nodes.has(cls.id)).toBe(false);
    expect(sent(edges, front.id)).toEqual(['p:class', 'p:front']);
    expect(heard(edges, front.id)).toEqual(['c:class', 'c:front']);
    // The front's publish reaches the back's listener nowhere.
    expect(sent(edges, back.id)).toEqual(['p:class']);
    expect(heard(edges, back.id)).toEqual(['c:back', 'c:class']);
    const moved = [...edges.values()].find((edge) => edge.from === 'p:class' && edge.to === back.id);
    expect(moved?.meta?.[ON_EVERY_INSTANCE_META]).toContain('written in the class');
    expect([...edges.values()].find((edge) => edge.from === 'p:front')?.meta).toBeUndefined();
  });

  it('leaves a class with no instance told apart, and a name no instance carries, as they are', () => {
    const only = channel('counted');
    const { nodes, edges } = graphOf([only, end('p', 'producer')], [emits('p', only)]);
    spreadClassBuses(nodes, edges);
    expect(nodes.has(only.id)).toBe(true);
    expect(sent(edges, only.id)).toEqual(['p']);
    const cls = channel('restocked');
    const other = channel('emptied');
    const front = channel('restocked', 'src/shelves.ts:front');
    const spread = graphOf([cls, other, front, end('p', 'producer')], [emits('p', cls), emits('p', other), emits('p', front)]);
    spreadClassBuses(spread.nodes, spread.edges);
    expect(spread.nodes.has(other.id)).toBe(true);
    expect(sent(spread.edges, other.id)).toEqual(['p']);
  });

  it("joins an instance's pattern to its own channels and the class's, never another instance's", () => {
    const pattern = (instance?: string): SubscriptionPattern => ({
      kind: 'segments',
      text: 'price.*',
      delimiter: '.',
      one: '*',
      many: '**',
      manyAt: 'end',
      manyMayBeEmpty: true,
      scope: { adapter: 'event-emitter', service: 'shop', bus: OWNER, ...(instance === undefined ? {} : { instance }) },
    });
    const cls = channel('price.changed');
    const front = channel('price.changed', 'src/shelves.ts:front');
    const back = channel('price.dropped', 'src/shelves.ts:back');
    const listening = { ...channel('price.*', 'src/shelves.ts:back'), meta: { ...channel('price.*', 'src/shelves.ts:back').meta, [SUBSCRIBED_PATTERN_META]: pattern('src/shelves.ts:back') } };
    const { nodes, edges } = graphOf(
      [cls, front, back, listening, end('p:class', 'producer'), end('p:front', 'producer'), end('p:back', 'producer'), end('c:back', 'consumer')],
      [
        emits('p:class', cls),
        emits('p:front', front),
        emits('p:back', back),
        consumes(listening, 'c:back', { [SUBSCRIBED_PATTERN_META]: pattern('src/shelves.ts:back') }),
      ],
    );
    spreadClassBuses(nodes, edges);
    // The class's price.changed, spread over the front (which carries it) and the back (which listens by a pattern).
    const backChanged = makeInProcessChannelId('price.changed', 'shop', OWNER, 'src/shelves.ts:back');
    expect(sent(edges, backChanged)).toEqual(['p:class']);
    joinSubscribedPatterns(nodes, edges);
    const selected = [...edges.values()].filter((edge) => edge.type === 'consumes' && edge.to === 'c:back').map((edge) => edge.from).sort();
    expect(selected).toContain(back.id);
    expect(selected).toContain(backChanged);
    expect(selected).not.toContain(front.id);
  });

  it("joins an every-channel listener registered on some instances to their channels and the class's alone (R211)", () => {
    const front = channel('restocked', 'src/shelves.ts:front');
    const back = channel('restocked', 'src/shelves.ts:back');
    const counted = channel('counted');
    const everyOf = (id: string, instances?: string[]): GraphNode => ({
      ...end(id, 'consumer'),
      meta: { adapter: 'event-emitter', bus: OWNER, [EVERY_CHANNEL_META]: 'event-emitter', ...(instances === undefined ? {} : { [BUS_INSTANCES_META]: instances }) },
    });
    const { nodes, edges } = graphOf(
      [front, back, counted, end('p:front', 'producer'), end('p:back', 'producer'), end('p:class', 'producer'), everyOf('c:front', ['src/shelves.ts:front']), everyOf('c:every')],
      [emits('p:front', front), emits('p:back', back), emits('p:class', counted)],
    );
    joinEveryChannel(nodes, edges);
    expect(heard(edges, front.id)).toEqual(['c:every', 'c:front']);
    expect(heard(edges, back.id)).toEqual(['c:every']);
    expect(heard(edges, counted.id)).toEqual(['c:every', 'c:front']);
  });
});
