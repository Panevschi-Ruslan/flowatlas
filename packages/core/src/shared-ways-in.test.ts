import { describe, expect, it } from 'vitest';
import type { RepoGraph } from './model/graph.js';
import type { GraphEdge } from './model/edges.js';
import type { GraphNode } from './model/nodes.js';
import { placeSharedWaysIn, SHARED_WAYS_IN_UNPLACED, type SharedWayInJudge, type SharedWayInPlacement } from './shared-ways-in.js';

const LIB = '../../libs/catalog';

const node = (id: string, type: string, file: string, line: number): GraphNode => ({ id, type: type as GraphNode['type'], label: id, repo: 'storefront', file, line });

const edge = (from: string, to: string, type: string): GraphEdge => ({ from, to, type: type as GraphEdge['type'], confidence: 'static' });

const graphOf = (nodes: GraphNode[], edges: GraphEdge[]): RepoGraph => ({
  schemaVersion: 1,
  repo: 'storefront',
  generatedAt: '',
  nodes,
  edges,
  types: {} as RepoGraph['types'],
  unresolved: [],
});

/** Shared code is what lies under the library; the verdicts are by line. */
const placementOf = (verdicts: Record<number, ReturnType<SharedWayInJudge>>, unreadAt?: { file: string; line: number; text: string }): SharedWayInPlacement => ({
  judge: (file, line) => (file.startsWith(LIB) ? verdicts[line] : undefined),
  unreadAt: () => unreadAt,
});

const HANDLER = `storefront#${LIB}/restock.consumer.ts:RestockConsumer.onLow`;
const ROUTE_HANDLER = `storefront#${LIB}/stock.controller.ts:StockController.level`;

const consumerGraph = (): RepoGraph =>
  graphOf(
    [
      node('channel:stock.low', 'channel', `${LIB}/restock.consumer.ts`, 7),
      node('consumer:storefront#restock', 'consumer', `${LIB}/restock.consumer.ts`, 7),
      node('entry:storefront:event:stock.low', 'entry', `${LIB}/restock.consumer.ts`, 7),
      node(HANDLER, 'method', `${LIB}/restock.consumer.ts`, 7),
      node('entry:storefront:http:GET:/stock/:param', 'entry', `${LIB}/stock.controller.ts`, 12),
      node(ROUTE_HANDLER, 'method', `${LIB}/stock.controller.ts`, 12),
      node('entry:storefront:http:POST:/basket', 'entry', 'src/basket.controller.ts', 9),
      node('storefront#src/basket.controller.ts:BasketController.add', 'method', 'src/basket.controller.ts', 9),
    ],
    [
      edge('channel:stock.low', 'consumer:storefront#restock', 'consumes'),
      edge('consumer:storefront#restock', HANDLER, 'handles'),
      edge('entry:storefront:event:stock.low', HANDLER, 'handles'),
      edge('entry:storefront:http:GET:/stock/:param', ROUTE_HANDLER, 'handles'),
      edge('entry:storefront:http:POST:/basket', 'storefront#src/basket.controller.ts:BasketController.add', 'handles'),
      edge('storefront#src/basket.controller.ts:BasketController.add', ROUTE_HANDLER, 'calls'),
    ],
  );

describe('placing the ways in of shared code (R190)', () => {
  it('drops a way in the service does not run, keeps its handler and the calls into it, and a channel only it took from', () => {
    const placed = placeSharedWaysIn(consumerGraph(), placementOf({ 7: 'not-run', 12: 'run' }));
    expect(placed.nodes.map((each) => each.id)).toEqual([
      HANDLER,
      'entry:storefront:http:GET:/stock/:param',
      ROUTE_HANDLER,
      'entry:storefront:http:POST:/basket',
      'storefront#src/basket.controller.ts:BasketController.add',
    ]);
    expect(placed.edges.map((each) => `${each.from} ${each.type}`)).toEqual([
      'entry:storefront:http:GET:/stock/:param handles',
      'entry:storefront:http:POST:/basket handles',
      'storefront#src/basket.controller.ts:BasketController.add calls',
    ]);
    expect(placed.unresolved).toEqual([]);
  });

  it('keeps an entry one of whose handlers runs, without the handles edge to the one that does not, shown where the one that runs is', () => {
    const graph = consumerGraph();
    const other = `storefront#src/restock.listener.ts:RestockListener.onLow`;
    graph.nodes.push(node(other, 'method', 'src/restock.listener.ts', 4));
    graph.edges.push(edge('entry:storefront:event:stock.low', other, 'handles'));
    const placed = placeSharedWaysIn(graph, placementOf({ 7: 'not-run', 12: 'run' }));
    const entry = placed.nodes.find((each) => each.id === 'entry:storefront:event:stock.low');
    expect(entry).toMatchObject({ file: 'src/restock.listener.ts', line: 4 });
    expect(placed.edges.filter((each) => each.from === 'entry:storefront:event:stock.low').map((each) => each.to)).toEqual([other]);
  });

  it('keeps what could not be placed and says so once, counting a handler once however many ways in hand to it', () => {
    const at = { file: 'src/main.ts', line: 3, text: 'roots[mode]' };
    const placed = placeSharedWaysIn(consumerGraph(), placementOf({ 7: 'unread', 12: 'run' }, at), 'nestjs');
    expect(placed.nodes.some((each) => each.id === 'consumer:storefront#restock')).toBe(true);
    expect(placed.unresolved).toHaveLength(1);
    expect(placed.unresolved[0]).toMatchObject({ reason: SHARED_WAYS_IN_UNPLACED, file: 'src/main.ts', line: 3, adapter: 'nestjs', meta: { kept: 1 } });
    expect(placed.unresolved[0]?.message).toContain('roots[mode]');
  });

  it('places a publish by its body: dropped with its edges and a channel only it fed, the function making it kept', () => {
    const maker = `storefront#${LIB}/restock.notifier.ts:RestockNotifier.notify`;
    const graph = graphOf(
      [
        node(maker, 'method', `${LIB}/restock.notifier.ts`, 20),
        node('producer:storefront#notify', 'producer', `${LIB}/restock.notifier.ts`, 21),
        node('channel:stock.restocked@storefront', 'channel', `${LIB}/restock.notifier.ts`, 21),
        node('producer:storefront#kept', 'producer', `${LIB}/restock.notifier.ts`, 30),
        node('channel:stock.kept@storefront', 'channel', `${LIB}/restock.notifier.ts`, 30),
      ],
      [
        edge(maker, 'producer:storefront#notify', 'calls'),
        edge('producer:storefront#notify', 'channel:stock.restocked@storefront', 'emits'),
        edge(maker, 'producer:storefront#kept', 'calls'),
        edge('producer:storefront#kept', 'channel:stock.kept@storefront', 'emits'),
      ],
    );
    graph.unresolved.push({ file: `${LIB}/restock.notifier.ts`, line: 21, reason: 'channel-const-unresolved', symbol: 'producer:storefront#notify' });
    const roles: string[] = [];
    const placement: SharedWayInPlacement = {
      judge: (_file, line, role) => {
        roles.push(role);
        return line === 21 ? 'not-run' : line === 30 ? 'unread' : undefined;
      },
      unreadAt: () => ({ file: 'src/main.ts', line: 1, text: 'loader.load(...)' }),
    };
    const placed = placeSharedWaysIn(graph, placement);
    expect(placed.nodes.map((each) => each.id)).toEqual([maker, 'producer:storefront#kept', 'channel:stock.kept@storefront']);
    expect(placed.edges).toHaveLength(2);
    expect(roles).toEqual(['body', 'body']);
    expect(placed.unresolved.map((row) => row.reason)).toEqual([SHARED_WAYS_IN_UNPLACED]);
    expect(placed.unresolved[0]?.message).toMatch(/^1 way in or publish written/);
  });

  it('drops the rows about a way in it drops', () => {
    const graph = consumerGraph();
    graph.unresolved.push({ file: `${LIB}/restock.consumer.ts`, line: 7, reason: 'channel-dynamic', symbol: 'consumer:storefront#restock' });
    expect(placeSharedWaysIn(graph, placementOf({ 7: 'not-run', 12: 'run' })).unresolved).toEqual([]);
  });

  it('hands the graph back untouched when there is nothing to judge or everything runs', () => {
    const graph = consumerGraph();
    expect(placeSharedWaysIn(graph, undefined)).toBe(graph);
    expect(placeSharedWaysIn(graph, placementOf({ 7: 'run', 12: 'run' }))).toBe(graph);
  });
});
