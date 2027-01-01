import { FIELDS_READ_META, PERHAPS_REACHED_META, PERHAPS_REACHED_SAID, ruleSchema, type GraphEdge, type GraphNode } from '@flowatlas/core';
import { deadEntries, evaluateRules, surveyChannels, type GraphDb } from '@flowatlas/linker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apartSaid } from './query/apart.js';
import { buildFlowTree, flatten } from './query/flow.js';
import { findPath } from './query/path.js';
import { buildTestDb, edge, entry, node, removeTestDbs } from './test-graph.js';
import { crossingsBetween } from './tools/contract.js';
import { channelContract } from './tools/fields-contract.js';
import { impactOf } from './tools/reach.js';

/**
 * One channel two transports share, and something not read that may carry its
 * messages over (R254): `shop` publishes `orders` with Kafka and `admin` with
 * Redis; `screens` takes it from Redis. Both edges onto and off the channel are
 * sure, for one end each; what `shop` publishes comes to `screens` as a guess.
 */
const SHOP = 'producer:shop#src/kafka.ts:5:3';
const ADMIN = 'producer:admin#src/redis.ts:5:3';
const BILLING = 'consumer:billing#src/orders.ts:Orders.onOrder';
const SCREENS = 'consumer:screens#src/orders.ts:Screens.onOrder';
const ORDERS = 'channel:orders';
const WAY = { shop: 'entry:shop:http:POST:/orders', admin: 'entry:admin:http:POST:/orders' };

const taker = (id: string, repo: string, ...reads: string[]): GraphNode[] => {
  const handler = id.replace('consumer:', '');
  return [node(id, { type: 'consumer', repo, label: handler.split(':').at(-1)! }), node(handler, { repo, file: 'src/orders.ts', line: 3, meta: { [FIELDS_READ_META]: reads.map((field) => ({ field, line: 4 })) } })];
};
const nodes: GraphNode[] = [
  entry(WAY.shop, { repo: 'shop', label: 'POST /orders', meta: { method: 'POST', path: '/orders' } }),
  entry(WAY.admin, { repo: 'admin', label: 'POST /orders', meta: { method: 'POST', path: '/orders' } }),
  node(SHOP, { type: 'producer', repo: 'shop', file: 'src/kafka.ts', line: 5 }),
  node(ADMIN, { type: 'producer', repo: 'admin', file: 'src/redis.ts', line: 5 }),
  node(ORDERS, { type: 'channel', repo: 'shop', label: 'orders' }),
  ...taker(BILLING, 'billing', 'id'),
  ...taker(SCREENS, 'screens', 'id', 'label'),
];
const edges: GraphEdge[] = [
  edge(WAY.shop, SHOP),
  edge(WAY.admin, ADMIN),
  edge(SHOP, ORDERS, { type: 'emits', params: ['{id:string}'], meta: { [PERHAPS_REACHED_META]: [SCREENS] } }),
  edge(ADMIN, ORDERS, { type: 'emits', params: ['{id:string;label:string}'] }),
  edge(ORDERS, BILLING, { type: 'consumes' }),
  edge(ORDERS, SCREENS, { type: 'consumes', meta: { [PERHAPS_REACHED_META]: [SHOP] } }),
  ...[BILLING, SCREENS].map((id) => edge(id, id.replace('consumer:', ''), { type: 'handles' })),
];

let db: GraphDb;
beforeAll(() => {
  db = buildTestDb({ nodes, edges });
});
afterAll(() => {
  db.close();
  removeTestDbs();
});

describe('a path that goes on only by something not read is a guess (R254)', () => {
  const stepTo = (way: string, to: string) => flatten(buildFlowTree(db, way).root).find((row) => row.node.id === to)?.edge;

  it('in the flow of a way in, and says why, while the same step is sure from another', () => {
    expect(stepTo(WAY.shop, SCREENS)).toMatchObject({ confidence: 'heuristic', because: [PERHAPS_REACHED_SAID] });
    expect(stepTo(WAY.shop, BILLING)).toMatchObject({ confidence: 'static' });
    expect(stepTo(WAY.admin, SCREENS)).toMatchObject({ confidence: 'static' });
  });

  it('in a path', () => {
    const last = (from: string) => flatten(findPath(db, from, SCREENS).root).at(-1)?.edge?.confidence;
    expect([last(WAY.shop), last(WAY.admin)]).toEqual(['heuristic', 'static']);
  });

  it('in a walk either way', () => {
    const walked = { edgeTypes: ['calls', 'emits', 'consumes'], maxDepth: 10, maxNodes: 100 } as const;
    const confidenceOf = (rows: readonly { id: string; confidence: string | null }[], id: string) => rows.find((row) => row.id === id)?.confidence;
    expect(confidenceOf(db.forwardReach(WAY.shop, walked).rows, SCREENS)).toBe('heuristic');
    expect(confidenceOf(db.forwardReach(WAY.admin, walked).rows, SCREENS)).toBe('static');
    const back = db.reverseReach(SCREENS, walked).rows;
    expect([confidenceOf(back, SHOP), confidenceOf(back, ADMIN)]).toEqual(['heuristic', 'static']);
  });

  it('in a rule about what is reached, directly or along a way', () => {
    const never = (service: string, reach: string) => ruleSchema.parse({ name: `${service}-${reach}`, forbid: { from: { service }, to: { service: 'screens' }, reach } });
    const guessed = (service: string) => evaluateRules({ nodes, edges, tags: {} }, [never(service, 'transitive')]).violations.map(({ heuristic }) => heuristic);
    expect([guessed('shop'), guessed('admin')]).toEqual([[true], [false]]);
  });

  it('in what impact counts beyond a channel, and in the ways in it lists there', () => {
    const asked = (symbol: string, channel?: string) => impactOf(db, { path: 'graph.db', config: undefined }, { symbol: symbol.replace('consumer:', ''), detail: 1, maxNodes: 50, ...(channel === undefined ? {} : { channel }) }).answer as Record<string, unknown>;
    expect(asked(SCREENS)['throughChannels']).toMatchObject([
      { ways: 2, guessed: 1, because: PERHAPS_REACHED_SAID, sample: [{ id: WAY.admin }, { id: WAY.shop, confidence: 'heuristic' }] },
    ]);
    const [sure] = asked(BILLING)['throughChannels'] as object[];
    expect(sure).toMatchObject({ ways: 2 });
    expect(sure).not.toHaveProperty('guessed');
    const beyond = asked(SCREENS, 'orders');
    expect(beyond).toMatchObject({ guessed: 1, because: PERHAPS_REACHED_SAID });
    expect((beyond['entries'] as { id: string; confidence?: string }[]).map(({ id, confidence }) => [id, confidence])).toEqual([[WAY.admin, undefined], [WAY.shop, 'heuristic']]);
  });

  it('and is none where the same way in comes there surely as well', () => {
    const both = buildTestDb({ nodes, edges: [...edges, edge(WAY.shop, ADMIN)] });
    try {
      const { answer } = impactOf(both, { path: 'graph.db', config: undefined }, { symbol: SCREENS.replace('consumer:', ''), detail: 1, maxNodes: 50 });
      const [row] = (answer as { throughChannels: object[] }).throughChannels;
      expect(row).toMatchObject({ ways: 2 });
      expect(row).not.toHaveProperty('guessed');
    } finally {
      both.close();
    }
  });

  it('for what crosses between two services', () => {
    expect(crossingsBetween(db, 'shop', 'screens')).toMatchObject([{ to: SCREENS, because: PERHAPS_REACHED_SAID }]);
    expect(crossingsBetween(db, 'admin', 'screens')[0]).not.toHaveProperty('because');
  });
});

describe('two ends joined as a guess are still joined (R254)', () => {
  it('for the survey and what is dead', () => {
    const survey = surveyChannels(nodes, edges);
    expect(survey).toMatchObject({ linked: 1, noConsumers: [], noProducers: [] });
    expect(deadEntries(db, undefined).map(({ id }) => id)).not.toContain(SCREENS);
  });

  it('and an answer that lists both says that it is one', () => {
    expect(apartSaid(db, ORDERS)).toContain('joined only as a guess: the publish at src/kafka.ts:5 (shop) and Screens.onOrder (screens)');
  });

  it('a field only such a publish lacks is not said to be missing for sure', () => {
    const reader = { annotate: (row: unknown) => row, left: () => [] } as unknown as Parameters<typeof channelContract>[1];
    const { missing } = channelContract(db, reader, { channel: 'orders', maxNodes: 50 }) as { missing: unknown[] };
    expect(missing).toEqual([expect.objectContaining({ field: 'label', notSentBy: [SHOP], unsure: PERHAPS_REACHED_SAID })]);
  });
});
