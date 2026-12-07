import { SUBSCRIBED_PATTERN_META, type GraphEdge, type GraphNode, type SubscriptionPattern } from '@flowatlas/core';
import { joinSubscribedPatterns, surveyChannels } from '@flowatlas/linker';
import { describe, expect, it } from 'vitest';
import { channelsLine } from './build.js';

/**
 * The build summary's channels line (P407): the channels joined only by a
 * pattern counted apart, on a linker-level graph of the probe - one service
 * publishing `order.created`, `order.shipped` and `payment.refunded`,
 * handlers listening to `order.*`, `order.created` and `**`.
 */
const pattern = (text: string): SubscriptionPattern => ({
  kind: 'segments',
  text,
  delimiter: '.',
  one: '*',
  many: '**',
  manyAt: 'anywhere',
  manyMayBeEmpty: false,
  scope: { adapter: 'shop-bus', service: 'shop' },
});
const channel = (name: string, meta?: Record<string, unknown>): GraphNode => ({ id: `channel:${name}`, type: 'channel', label: name, repo: 'shop', ...(meta === undefined ? {} : { meta }) });
const end = (id: string, type: 'producer' | 'consumer'): GraphNode => ({ id, type, label: id, repo: 'shop', meta: { adapter: 'shop-bus' } });
const link = (from: string, to: string, type: 'emits' | 'consumes', meta?: Record<string, unknown>): GraphEdge => ({ from, to, type, confidence: 'static', ...(meta === undefined ? {} : { meta }) });

const probe = (): { nodes: Map<string, GraphNode>; edges: Map<string, GraphEdge> } => {
  const anyOrder = pattern('order.*');
  const everything = pattern('**');
  const nodes = [
    channel('order.created'),
    channel('order.shipped'),
    channel('payment.refunded'),
    channel('order.*', { [SUBSCRIBED_PATTERN_META]: anyOrder }),
    channel('**', { [SUBSCRIBED_PATTERN_META]: everything }),
    end('producer:orders', 'producer'),
    end('producer:payments', 'producer'),
    end('consumer:created', 'consumer'),
    end('consumer:anyOrder', 'consumer'),
    end('consumer:everything', 'consumer'),
  ];
  const edges = [
    link('producer:orders', 'channel:order.created', 'emits'),
    link('producer:orders', 'channel:order.shipped', 'emits'),
    link('producer:payments', 'channel:payment.refunded', 'emits'),
    link('channel:order.created', 'consumer:created', 'consumes'),
    link('channel:order.*', 'consumer:anyOrder', 'consumes', { [SUBSCRIBED_PATTERN_META]: anyOrder }),
    link('channel:**', 'consumer:everything', 'consumes', { [SUBSCRIBED_PATTERN_META]: everything }),
  ];
  return { nodes: new Map(nodes.map((node) => [node.id, node])), edges: new Map(edges.map((edge) => [`${edge.from} ${edge.type} ${edge.to}`, edge])) };
};

describe('channelsLine (P407)', () => {
  it('counts the channels a pattern joined, and none missing its other half', () => {
    const { nodes, edges } = probe();
    joinSubscribedPatterns(nodes, edges);
    expect(channelsLine(surveyChannels(nodes.values(), edges.values()))).toBe('channels: 5 total, 5 joined (4 by pattern), 0 with no handler, 0 with no publisher');
  });

  it('reads as before where no pattern joined anything', () => {
    const { nodes, edges } = probe();
    expect(channelsLine(surveyChannels(nodes.values(), edges.values()))).toBe('channels: 5 total, 1 joined, 2 with no handler, 2 with no publisher');
  });
});
