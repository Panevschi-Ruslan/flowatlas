import { resolve } from 'node:path';
import { EVERY_CHANNEL_META, PUBLISHED_PATTERN_META, SUBSCRIBED_PATTERN_META, type RepoGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

/**
 * The in-process emitter read without configuration (P408), with every pass
 * the build runs, on `fixtures/nest-event-emitter`: each way of emitting and
 * of listening, channels kept to their service, and a name made a pattern
 * only where the emitter's settings say patterns are on.
 */
const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/nest-event-emitter');

const read = (service: string): Promise<RepoGraph> =>
  extractRepo({ rootDir: resolve(FIXTURE, service), repo: service, registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });

let shop: RepoGraph;
let billing: RepoGraph;
let warehouse: RepoGraph;

beforeAll(async () => {
  [shop, billing, warehouse] = await Promise.all([read('shop'), read('billing'), read('warehouse')]);
}, 120_000);

const consumersOf = (graph: RepoGraph, channel: string): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'consumes' && edge.from === channel)
    .map((edge) => edge.to.replace(/^consumer:[^:]+:/, ''))
    .sort();
const emitted = (graph: RepoGraph): string[] =>
  [...new Set(graph.edges.filter((edge) => edge.type === 'emits').map((edge) => edge.to))].sort();
const channel = (graph: RepoGraph, id: string) => graph.nodes.find((node) => node.id === id);

describe('the in-process emitter (P408)', () => {
  it('reads emit and emitAsync, each on a channel of its own service', () => {
    expect(emitted(shop)).toEqual([
      'channel:Symbol(stock.low)@shop',
      'channel:order.created@shop',
      'channel:order.shipped@shop',
      'channel:payment.refunded@shop',
    ]);
    // The same name in another service is another channel.
    expect(emitted(billing)).toEqual(['channel:invoice.paid@billing', 'channel:order.created@billing']);
    expect(channel(shop, 'channel:order.created@shop')?.meta?.['inProcessChannel']).toEqual({ service: 'shop', name: 'order.created' });
  });

  it('reads @OnEvent with a name and a list of segments, and on, many and onAny', () => {
    expect(consumersOf(shop, 'channel:order.created@shop')).toEqual(['OrderListeners.created', 'StockService.hold']);
    // `@OnEvent(['order', 'shipped'])` is the one name order.shipped, wildcards being on (P408 D1).
    expect(consumersOf(shop, 'channel:order.shipped@shop')).toEqual(['AuditService.firstShipments', 'OrderListeners.notify']);
    expect(consumersOf(shop, 'channel:payment.refunded@shop')).toEqual([]);
    const onAny = shop.nodes.find((node) => node.id.endsWith('AuditService.record'));
    expect(onAny?.meta?.[EVERY_CHANNEL_META]).toBe('event-emitter');
  });

  it('draws no listener on a symbol where wildcards are on, and says why; the symbol stays a token for patterns (P408 D1)', () => {
    expect(consumersOf(shop, 'channel:Symbol(stock.low)@shop')).toEqual([]);
    expect(channel(shop, 'channel:Symbol(stock.low)@shop')?.meta?.['nameIsToken']).toBeDefined();
    const row = shop.unresolved.find((each) => each.symbol === 'StockService.restock');
    expect(row).toMatchObject({ reason: 'pattern-unreadable' });
    expect(row?.hint).toContain('never registers a listener on a symbol');
  });

  it('needs no mark on a name holding `*`, a part not read being `${…}` (R183), and marks a pattern walked once (P408 D1)', () => {
    expect(channel(warehouse, 'channel:stock.*@warehouse')?.meta).not.toHaveProperty('nameReadWhole');
    expect(channel(shop, 'channel:order.*@shop')?.meta).not.toHaveProperty('nameReadWhole');
    expect(channel(shop, 'channel:**.*.shipped@shop')?.meta?.[SUBSCRIBED_PATTERN_META]).toMatchObject({ walk: 'single-pass' });
    expect(channel(warehouse, 'channel:restock:**@warehouse')?.meta?.[SUBSCRIBED_PATTERN_META]).toMatchObject({ text: 'restock:**', delimiter: ':' });
  });

  it('writes a wildcard name as a pattern where the module turns patterns on, split on the separator it sets', () => {
    expect(channel(shop, 'channel:order.*@shop')?.meta?.[SUBSCRIBED_PATTERN_META]).toMatchObject({ kind: 'segments', text: 'order.*', delimiter: '.', scope: { adapter: 'event-emitter', service: 'shop' } });
    expect(channel(shop, 'channel:**@shop')?.meta?.[SUBSCRIBED_PATTERN_META]).toMatchObject({ text: '**', many: '**', manyMayBeEmpty: true });
    expect(channel(shop, 'channel:order.*@shop')?.meta?.[SUBSCRIBED_PATTERN_META]).not.toHaveProperty('assumed');
    expect(channel(warehouse, 'channel:stock:*@warehouse')?.meta?.[SUBSCRIBED_PATTERN_META]).toMatchObject({ delimiter: ':' });
    expect(channel(warehouse, 'channel:restock:*@warehouse')?.meta?.[PUBLISHED_PATTERN_META]).toMatchObject({ text: 'restock:*' });
    // `stock.*` holds no segment of its own that is a wildcard, split on `:`.
    expect(channel(warehouse, 'channel:stock.*@warehouse')?.meta?.[SUBSCRIBED_PATTERN_META]).toBeUndefined();
  });

  it('keeps a wildcard name plain where the module leaves patterns off', () => {
    expect(channel(billing, 'channel:invoice.*@billing')?.meta?.[SUBSCRIBED_PATTERN_META]).toBeUndefined();
    expect(consumersOf(billing, 'channel:invoice.*@billing')).toEqual(['InvoicesService.anyInvoice']);
  });
});
