import { resolve } from 'node:path';
import { EVERY_CHANNEL_META, SUBSCRIBED_PATTERN_META, type ProjectGraph } from '@flowatlas/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './commands/build.js';
import { runContracts } from './commands/contracts.js';

/**
 * `fixtures/in-process-buses` (R203), built: an emitter a class makes and
 * keeps is that class's own bus, its channels joined inside it alone; one it
 * hands out is read as the service's, with a row; a publish with several
 * values is compared with its listener position by position; and a custom
 * broker describing the emitter reads nothing the built-in reader reads.
 */
const CONFIG = resolve(import.meta.dirname, '../../../fixtures/in-process-buses/flowatlas.config.json');
const PRICE_FEED = 'src/prices/price.feed.ts:PriceFeed';
const STOCK_FEED = 'src/stock/stock.feed.ts:StockFeed';

let graph: ProjectGraph;

beforeAll(async () => {
  graph = (await buildProject({ config: CONFIG, builtAt: '2026-01-01T00:00:00.000Z' })).project;
}, 240_000);

const heard = (channel: string): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'consumes' && edge.from === channel)
    .map((edge) => edge.to.replace(/^consumer:[^:]+:/, ''))
    .sort();
const sent = (channel: string): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'emits' && edge.to === channel)
    .map((edge) => graph.edges.find((call) => call.type === 'calls' && call.to === edge.from)?.from.replace(/^[^:]+:/, '') ?? edge.from)
    .sort();
const node = (id: string) => graph.nodes.find((each) => each.id === id);

describe("an emitter a class makes and keeps (R203)", () => {
  it("is that class's own bus: its channels joined inside it alone", () => {
    expect(sent(`channel:price.changed@catalog#${PRICE_FEED}`)).toEqual(['PriceFeed.change']);
    expect(heard(`channel:price.changed@catalog#${PRICE_FEED}`)).toEqual(['PriceFeed.anyPrice', 'PriceFeed.audit', 'PriceFeed.trace']);
    expect(sent(`channel:price.changed@catalog#${STOCK_FEED}`)).toEqual(['StockFeed.restock']);
    expect(heard(`channel:price.changed@catalog#${STOCK_FEED}`)).toEqual(['StockFeed.recount']);
    // The service's own price.changed: the injected emitter's, heard by @OnEvent alone.
    expect(sent('channel:price.changed@catalog')).toEqual(['OrdersService.reprice']);
    expect(heard('channel:price.changed@catalog')).toEqual(['OrderListeners.repriced']);
    expect(node(`channel:price.changed@catalog#${PRICE_FEED}`)?.meta?.['inProcessChannel']).toEqual({ service: 'catalog', name: 'price.changed', owner: PRICE_FEED });
  });

  it('reads its settings off its own construction: patterns on for it, off for the service', () => {
    expect(node(`channel:price.*@catalog#${PRICE_FEED}`)?.meta?.[SUBSCRIBED_PATTERN_META]).toMatchObject({
      text: 'price.*',
      scope: { adapter: 'event-emitter', service: 'catalog', bus: PRICE_FEED },
    });
    expect(graph.nodes.find((each) => each.type === 'consumer' && each.id.endsWith('PriceFeed.trace'))?.meta).toMatchObject({ [EVERY_CHANNEL_META]: 'event-emitter', bus: PRICE_FEED });
  });

  it("reads one the class hands out as the service's, and says why", () => {
    expect(sent('channel:tick@catalog')).toEqual(['Ticker.tick']);
    const row = graph.unresolved.find((each) => each.reason === 'bus-instance-unread');
    expect(row?.message).toContain('Ticker.bus is an emitter the class makes');
    expect(row?.message).toContain('return this.bus');
  });
});

describe('the instances of a class with an emitter of its own (R209)', () => {
  const SHELF = 'src/shelves/shelf.ts:Shelf';
  const on = (holder: string): string => `channel:restocked@catalog#${SHELF}@src/shelves/shelves.ts:${holder}`;

  it("draws what a caller sends or hears through one instance on that instance's channel alone", () => {
    expect(heard(on('front'))).toEqual(['Shelf.count', 'Shelves.watched', 'frontRestocked']);
    expect(heard(on('back'))).toEqual(['Shelf.count', 'Shelves.watched', 'backRestocked']);
    expect(heard(on('Shelves.spare'))).toEqual(['Shelf.count', 'Shelves.spareRestocked', 'Shelves.watched']);
    // The front's publish, made by a caller, reaches the front's listeners alone.
    const fromFront = graph.edges.filter((edge) => edge.type === 'emits' && edge.from === 'producer:catalog#src/shelves/shelves.ts:34:5').map((edge) => edge.to);
    expect(fromFront).toEqual([on('front')]);
    expect(node(on('front'))?.meta?.['inProcessChannel']).toEqual({ service: 'catalog', name: 'restocked', owner: SHELF, instance: 'src/shelves/shelves.ts:front' });
  });

  it("draws what the class does itself, and what goes through an instance not told apart, on every instance's, saying why", () => {
    expect(node(`channel:restocked@catalog#${SHELF}`)).toBeUndefined();
    for (const holder of ['front', 'back', 'Shelves.spare']) {
      expect(heard(on(holder))).toContain('Shelf.count');
      expect(heard(on(holder))).toContain('Shelves.watched');
    }
    // `restock`, the class's own publish, is called on `back` alone: on the back shelf's (R211).
    const restocks = graph.edges.filter((edge) => edge.type === 'emits' && edge.from === 'producer:catalog#src/shelves/shelf.ts:32:5').map((edge) => edge.to);
    expect(restocks).toEqual([on('back')]);
    const watched = graph.edges.find((edge) => edge.type === 'consumes' && edge.from === on('back') && edge.to.endsWith('Shelves.watched'));
    expect(watched?.meta?.['busInstanceUnread']).toContain('is a parameter');
    expect(watched?.meta?.['onEveryInstance']).toContain('written in the class, or through an instance not told apart');
  });
});

describe('a method that listens with nothing handed in, called on instances told apart (R211)', () => {
  const BIN = 'src/bins/bin.ts:Bin';
  const on = (name: string, holder?: string): string => `channel:${name}@catalog#${BIN}${holder === undefined ? '' : `@src/bins/bins.ts:${holder}`}`;

  it("draws an onAny registered through left.watchAll() on the left bin's channels and the class's, never the right's", () => {
    const trace = node(`consumer:catalog#${BIN}.trace`);
    expect(trace?.meta?.[EVERY_CHANNEL_META]).toBe('event-emitter');
    expect(trace?.meta?.['busInstances']).toEqual(['src/bins/bins.ts:left']);
    const traced = graph.edges.filter((edge) => edge.type === 'consumes' && edge.to === `consumer:catalog#${BIN}.trace`).map((edge) => edge.from).sort();
    expect(traced).toEqual([on('emptied', 'left'), on('filled', 'left'), on('loaded')]);
  });

  it('draws a listener reached through this.watchFilled() from left.setup() on the left bin alone', () => {
    expect(heard(on('filled', 'left'))).toEqual(['Bin.filled', 'Bin.trace']);
    expect(heard(on('filled', 'right'))).toEqual([]);
    // `fill`, called by nothing read, is the class's, on every bin carrying `filled`.
    const fills = graph.edges.filter((edge) => edge.type === 'emits' && edge.from === 'producer:catalog#src/bins/bin.ts:31:5').map((edge) => edge.to).sort();
    expect(fills).toEqual([on('filled', 'left'), on('filled', 'right')]);
  });

  it('does not tell apart a field set again through another object, and says where', () => {
    const loaded = graph.edges.find((edge) => edge.type === 'emits' && edge.to === on('loaded'));
    expect(loaded?.meta?.['busInstanceUnread']).toContain('is a field set again through this.rack.slot = new Bin() at src/bins/bins.ts:32');
  });

  it('says why a listener in a method called on an instance not told apart is the class\'s, and marks nothing simply the class\'s (R214)', () => {
    const emptied = graph.edges.filter((edge) => edge.type === 'consumes' && edge.to === `consumer:catalog#${BIN}.emptied`);
    expect(emptied.map((edge) => edge.from)).toEqual([on('emptied', 'left')]);
    expect(emptied[0]?.meta?.['busInstanceUnread']).toMatch(/^the Bin it goes through, bin at src\/bins\/bins\.ts:\d+, is a parameter, handed in by its callers/);
    expect(emptied[0]?.meta?.['onEveryInstance']).toBeDefined();
    // `fill`, called by nothing read, is the class's with no mark.
    const fills = graph.edges.filter((edge) => edge.type === 'emits' && edge.from === 'producer:catalog#src/bins/bin.ts:31:5');
    expect(fills.every((edge) => edge.meta?.['busInstanceUnread'] === undefined)).toBe(true);
  });
});

describe('a publish with several values (R203)', () => {
  it('carries every value, and is compared with the listener position by position', () => {
    const emit = graph.edges.find((edge) => edge.type === 'emits' && edge.to === 'channel:order.placed@catalog');
    expect(emit?.params).toEqual(['type:catalog#PlacedOrder', 'string']);
    const quiet = { out(): void {}, err(): void {}, tty: false };
    const { report } = runContracts({ config: CONFIG, format: 'json' }, quiet);
    // The second value is text; `counted` takes it as a number, `placed` as text.
    const second = report.findings.filter((finding) => finding.edgeKey.endsWith('#2'));
    expect(second.length).toBeGreaterThan(0);
    expect(second.every((finding) => finding.edgeKey.includes('OrderListeners.counted'))).toBe(true);
  });
});

describe('a custom broker describing the emitter (R203)', () => {
  it('reads nothing the built-in reader reads, and a row says it can go', () => {
    expect(graph.nodes.filter((each) => each.type === 'channel' && !each.id.includes('@catalog'))).toEqual([]);
    const row = graph.unresolved.find((each) => each.reason === 'description-redundant');
    expect(row?.message).toContain('house-emitter');
    expect(row?.meta).toMatchObject({ description: 'house-emitter', by: 'event-emitter' });
  });
});
