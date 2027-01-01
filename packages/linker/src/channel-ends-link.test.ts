import type { GraphLookup } from '@flowatlas/contracts';
import { CONSUMED_QUEUE_META, EXCHANGE_FACTS_META, NOT_REACHED_META, PERHAPS_REACHED_META, PERHAPS_REACHED_SAID, type ExchangeFacts, type GraphEdge, type GraphNode, type RecordedQueueBinding } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { partChannelEnds } from './channel-ends-link.js';
import { channelConsumers, channelProducers } from './document/written.js';
import { edgeKey } from './order.js';

/** One name whose ends are on two transports, or are a routing key and a queue (R254). */

const channel: GraphNode = { id: 'channel:orders', type: 'channel', label: 'orders', repo: '' };
const end = (type: 'producer' | 'consumer', repo: string, adapter: string, meta: Record<string, unknown> = {}): GraphNode => ({
  id: `${type}:${repo}:${adapter}`,
  type,
  label: 'orders',
  repo,
  file: 'src/a.ts',
  line: 3,
  meta: { adapter, ...meta },
});
const from = (repo: string, adapter: string, meta?: Record<string, unknown>) => end('producer', repo, adapter, meta);
const to = (repo: string, adapter: string, meta?: Record<string, unknown>) => end('consumer', repo, adapter, meta);
const services = (facts: Record<string, ExchangeFacts>): GraphNode[] =>
  Object.entries(facts).map(([name, each]) => ({ id: `repo:${name}`, type: 'repo', label: name, repo: name, meta: { [EXCHANGE_FACTS_META]: each } }));

const part = (ends: readonly GraphNode[], others: readonly GraphNode[] = [], meta: Partial<GraphEdge> = {}) => {
  const nodes = new Map([channel, ...ends, ...others].map((node) => [node.id, node] as const));
  const edges = new Map<string, GraphEdge>();
  for (const { id, type } of ends) {
    const edge: GraphEdge =
      type === 'producer' ? { from: id, to: channel.id, type: 'emits', confidence: 'static' } : { from: channel.id, to: id, type: 'consumes', confidence: 'static', ...meta };
    edges.set(edgeKey(edge), edge);
  }
  const rows = partChannelEnds(nodes, edges);
  const apart = [...edges.values()].flatMap((edge) => {
    const far = edge.meta?.[NOT_REACHED_META] as string[] | undefined;
    return far === undefined ? [] : [`${edge.type === 'emits' ? edge.from : edge.to} | ${far.join(', ')}`];
  });
  return { rows, apart };
};

describe('one channel name on two transports (R254)', () => {
  it('parts the ends whose known transports differ, and says so once', () => {
    const { rows, apart } = part([from('shop', 'nestjs-kafka'), to('billing', 'nestjs-kafka'), to('screens', 'redis-pubsub')]);
    expect(apart).toEqual(['producer:shop:nestjs-kafka | consumer:screens:redis-pubsub', 'consumer:screens:redis-pubsub | producer:shop:nestjs-kafka']);
    expect(rows).toMatchObject([
      {
        reason: 'channel-ends-apart',
        level: 'info',
        service: 'screens',
        symbol: 'channel:orders',
        meta: { by: 'transport', publishers: ['producer:shop:nestjs-kafka'], consumers: ['consumer:screens:redis-pubsub'] },
      },
    ]);
    expect(rows[0]!.message).toContain('nestjs-kafka in shop (src/a.ts:3) and consumed with redis-pubsub in screens (src/a.ts:3)');
  });

  it('leaves an end whose transport is not known joined to every other', () => {
    for (const adapter of ['house-bus', 'nestjs-tcp', 'asyncapi']) {
      expect(part([from('shop', adapter), to('screens', 'redis-pubsub')])).toEqual({ rows: [], apart: [] });
      expect(part([from('shop', 'nestjs-kafka'), to('screens', adapter)])).toEqual({ rows: [], apart: [] });
    }
  });

  it('takes the two clients of a table for one transport', () => {
    expect(part([from('shop', 'aws-dynamodb-document'), to('billing', 'aws-dynamodb')]).apart).toEqual([]);
  });

  it('leaves joined what a service carries over, itself or through another', () => {
    const relay = [to('relay', 'nestjs-kafka'), from('relay', 'redis-pubsub')];
    const one = part([from('shop', 'nestjs-kafka'), ...relay, to('screens', 'redis-pubsub')]);
    // Its own two ends are apart, or what it publishes would come back to it: no row, since it is what carries them.
    expect(one).toEqual({
      rows: [],
      apart: ['consumer:relay:nestjs-kafka | producer:relay:redis-pubsub', 'producer:relay:redis-pubsub | consumer:relay:nestjs-kafka'],
    });
    const second = [to('bridge', 'redis-pubsub'), from('bridge', 'nats')];
    const two = part([from('shop', 'nestjs-kafka'), ...relay, ...second, to('stores', 'nats')]);
    expect(two.apart.filter((each) => each.includes('shop') || each.includes('stores'))).toEqual([]);
  });

  it('parts what a relay carries nothing for: it goes one way', () => {
    const { rows, apart } = part([from('shop', 'nats'), to('relay', 'nestjs-kafka'), from('relay', 'redis-pubsub'), to('screens', 'redis-pubsub')]);
    expect(apart).toContain('producer:shop:nats | consumer:relay:nestjs-kafka, consumer:screens:redis-pubsub');
    expect(rows).toHaveLength(1);
  });

  it('leaves joined what passes a bus of a transport not known in one service', () => {
    expect(part([from('shop', 'nestjs-kafka'), to('relay', 'house-bus'), from('relay', 'redis-pubsub'), to('screens', 'redis-pubsub')]).apart).toEqual([]);
  });
});

it('a document names a far end only something not read may join as a guess, and says why (R254)', () => {
  const all = new Map([channel, from('shop', 'nestjs-kafka'), to('billing', 'nestjs-kafka'), to('screens', 'redis-pubsub')].map((node) => [node.id, node] as const));
  const emit: GraphEdge = { from: 'producer:shop:nestjs-kafka', to: channel.id, type: 'emits', confidence: 'static', meta: { [PERHAPS_REACHED_META]: ['consumer:screens:redis-pubsub'] } };
  const takes = ['billing:nestjs-kafka', 'screens:redis-pubsub'].map((id): GraphEdge => ({ from: channel.id, to: `consumer:${id}`, type: 'consumes', confidence: 'static' }));
  const lookup = { node: (id: string) => all.get(id), edgesFrom: () => takes, edgesTo: () => [emit] } as unknown as GraphLookup;
  expect(channelConsumers(lookup, emit).map(({ service, confidence, because }) => [service, confidence, because])).toEqual([
    ['billing', 'static', undefined],
    ['screens', 'heuristic', PERHAPS_REACHED_SAID],
  ]);
  const consume = { ...takes[1]!, meta: { [PERHAPS_REACHED_META]: [emit.from] } };
  expect(channelProducers(lookup, consume).map(({ service, confidence, because }) => [service, confidence, because])).toEqual([['shop', 'heuristic', PERHAPS_REACHED_SAID]]);
});

describe('a routing key and a queue of one name (R254)', () => {
  const RABBIT = 'nestjs-rabbitmq';
  const spellings: ExchangeFacts['spellings'] = [
    { adapter: RABBIT, channelKind: 'exchange', delimiter: '.', one: '*', many: '#', manyAt: 'anywhere', manyMayBeEmpty: true },
  ];
  const bound = (exchange: string | null, key: string | null, queue = 'orders'): RecordedQueueBinding => ({
    adapter: RABBIT,
    queue,
    exchange,
    exchangeText: exchange ?? 'x',
    key,
    keyText: key ?? 'k',
    file: 'src/setup.ts',
    line: 1,
  });
  const ends = [from('shop', RABBIT, { exchange: 'sales' }), to('billing', RABBIT, { [CONSUMED_QUEUE_META]: 'orders' })];
  const withBindings = (route: 'exact' | 'pattern' | 'every' | undefined, ...bindings: RecordedQueueBinding[]) =>
    part(ends, services({ setup: { spellings, bindings, exchanges: [{ adapter: RABBIT, exchange: 'sales', type: 'said', ...(route === undefined ? {} : { route }) }] } }));

  it('are parted where the bindings read of the queue bring it something else', () => {
    for (const { rows, apart } of [
      withBindings('exact', bound('returns', 'orders')),
      withBindings('exact', bound('sales', 'refunds')),
      withBindings('pattern', bound('sales', 'refunds.*')),
    ]) {
      expect(apart).toHaveLength(2);
      expect(rows).toMatchObject([{ reason: 'channel-ends-apart', meta: { by: 'binding' } }]);
    }
  });

  it('stay joined where a binding leads there, or may', () => {
    for (const { apart } of [
      withBindings('exact', bound('sales', 'orders')),
      withBindings('pattern', bound('sales', '#')),
      withBindings('every', bound('sales', 'refunds')),
      withBindings(undefined, bound('sales', 'refunds')),
      withBindings('exact', bound(null, 'refunds')),
      withBindings('exact', bound('sales', null)),
    ])
      expect(apart).toEqual([]);
  });

  it('stay joined where nothing is known of the bindings, or the publish is to the queue itself', () => {
    expect(part(ends).apart).toEqual([]);
    expect(withBindings('exact', bound('sales', 'refunds', 'other')).apart).toEqual([]);
    const facts = services({ setup: { spellings, bindings: [bound('returns', 'orders')] } });
    expect(part([from('shop', RABBIT), ends[1]!], facts).apart).toEqual([]);
    expect(part([from('shop', RABBIT, { exchange: null }), ends[1]!], facts).apart).toEqual([]);
    // Joined by a binding nobody kept, and not by the queue's name.
    expect(part(ends, [], { meta: { binding: { queue: 'orders' } } }).apart).toEqual([]);
  });

  it('are asked by the exchange of each publish where a binding joined the queue to its key', () => {
    const facts = (...bindings: RecordedQueueBinding[]): GraphNode[] => services({ setup: { spellings, bindings } });
    const joined = { meta: { binding: { queue: 'orders' } } };
    const both = [...ends, { ...from('stores', RABBIT, { exchange: 'returns' }), id: 'producer:stores' }];
    // Bound to `returns` by the key: what is published to `sales` by the same key is another message.
    expect(part(both, facts(bound('returns', 'orders')), joined).apart).toEqual(['producer:shop:nestjs-rabbitmq | consumer:billing:nestjs-rabbitmq', 'consumer:billing:nestjs-rabbitmq | producer:shop:nestjs-rabbitmq']);
    expect(part(both, facts(bound('returns', 'orders'), bound('sales', 'orders')), joined).apart).toEqual([]);
    // An exchange nobody read may be the one.
    expect(part(both, facts(bound(null, 'orders')), joined)).toMatchObject({ apart: [], rows: [{ reason: 'channel-ends-unsure' }] });
  });
});
