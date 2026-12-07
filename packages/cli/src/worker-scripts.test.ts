import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { RepoGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

/**
 * `fixtures/worker-scripts` (R198), each service read with every pass the
 * build runs: a publish in a module's own statements is a producer of the
 * module's top, `<file>:top`; a subscription made when a class is made - in its
 * constructor, a getter, a field's value - is read as one in a method is.
 */
const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/worker-scripts');

const read = (service: string): Promise<RepoGraph> =>
  extractRepo({ rootDir: resolve(FIXTURE, service), repo: service, registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });

const graphs = new Map<string, RepoGraph>();
const SERVICES = ['inventory', 'alerts'];

beforeAll(async () => {
  const results = await Promise.all(SERVICES.map((service) => read(service)));
  SERVICES.forEach((service, index) => graphs.set(service, results[index] as RepoGraph));
}, 120_000);

const graph = (service: string): RepoGraph => graphs.get(service) as RepoGraph;

/** Each channel a service publishes on, with the body the producer hangs off. */
const emitted = (service: string): Array<[string, string]> => {
  const g = graph(service);
  return g.edges
    .filter((edge) => edge.type === 'emits')
    .map((edge): [string, string] => [edge.to, g.edges.find((each) => each.type === 'calls' && each.to === edge.from)?.from ?? ''])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
};

/** Each channel a service consumes, with the consumer and what that consumer handles. */
const consumed = (service: string): Array<[string, string, string]> => {
  const g = graph(service);
  return g.edges
    .filter((edge) => edge.type === 'consumes')
    .map((edge): [string, string, string] => [
      edge.from,
      edge.to,
      g.edges.find((each) => each.type === 'handles' && each.from === edge.to)?.to ?? '',
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
};

describe("publishes at a module's top (R198)", () => {
  it("draws each publish written in the module's own statements as a producer of <file>:top, its name followed through imports", () => {
    expect(emitted('inventory')).toEqual([
      ['channel:stock.archived', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.audited', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.corrected', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.counted', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.depleted', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.expired.daily', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.flagged', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.handed', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.kept', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.loaded', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.low', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.mended', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.moved', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.picked', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.pooled', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.pruned', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.received', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.recounted', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.recounted.shelf', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.relocated', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.reserved', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.restocked', 'inventory#src/restock.ts:(module)@6'],
      ['channel:stock.returned', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.shelved', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.shifted', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.sorted', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.stacked', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.stale', 'inventory#src/main.ts:main.ts:top'],
      ['channel:stock.tallied', 'inventory#src/main.ts:main.ts:top'],
    ]);
    const top = graph('inventory').nodes.find((node) => node.id === 'inventory#src/main.ts:main.ts:top');
    expect([top?.type, top?.label, top?.line]).toEqual(['function', 'main.ts:top', 13]);
  });

  it("draws a helper's publish its caller decides at a module's top at that call (P267)", () => {
    const producer = graph('inventory').nodes.find((node) => node.type === 'producer' && node.label.includes('stock.received'));
    expect([producer?.file, producer?.line]).toEqual(['src/main.ts', 25]);
  });

  it('says a publish whose topic is not read in a row, never silence', () => {
    const rows = graph('inventory').unresolved.filter((row) => row.reason === 'channel-dynamic');
    expect(rows.map((row) => [row.file, row.line])).toEqual([['src/main.ts', 29]]);
  });

  it('draws what a class sends in its constructor or a getter off that member, and what a class no index holds or a static block sends (R207)', () => {
    expect(emitted('alerts')).toEqual([
      ['channel:ledger.opened', 'alerts#src/ledger.ts:Ledger.constructor'],
      ['channel:ledger.totalled', 'alerts#src/ledger.ts:Ledger.total'],
      ['channel:stock.reordered', 'alerts#src/workers.ts:Restocker.start'],
      ['channel:stock.tally.opened', 'alerts#src/workers.ts:Tally.static'],
    ]);
  });
});

describe('subscriptions made when a class is made (R198)', () => {
  it('reads a subscription in a constructor, a getter and a field value as one in a method', () => {
    expect(consumed('alerts').filter(([, consumer]) => consumer.includes('watchers.ts'))).toEqual([
      ['channel:stock.audited', 'consumer:alerts#src/watchers.ts:StockWatcher.constructor', 'alerts#src/watchers.ts:StockWatcher.constructor'],
      ['channel:stock.counted', 'consumer:alerts#src/watchers.ts:StockWatcher.onCounted', 'alerts#src/watchers.ts:StockWatcher.onCounted'],
      ['channel:stock.flagged', 'consumer:alerts#src/watchers.ts:StockWatcher.onFlagged', 'alerts#src/watchers.ts:StockWatcher.onFlagged'],
      ['channel:stock.moved', 'consumer:alerts#src/watchers.ts:ShelfFeed.onMoved', 'alerts#src/watchers.ts:ShelfFeed.onMoved'],
    ]);
  });

  it('stands the constructor for a callback that does more, with the usual row, and leaves no subscription-unread row', () => {
    const rows = graph('alerts').unresolved;
    // The ones left are R217's classes nothing names, below.
    expect(rows.filter((row) => row.reason === 'subscription-unread' && row.file !== 'src/loaders.ts')).toEqual([]);
    const unnamed = rows.filter((row) => row.reason === 'consumer-handler-unresolved');
    expect(unnamed.map((row) => [row.file, row.line, row.symbol])).toEqual([['src/watchers.ts', 20, 'StockWatcher.constructor']]);
  });

  it('joins every channel the inventory script sends on to a consumer', () => {
    const consumes = new Set(consumed('alerts').map(([channel]) => channel));
    // The one a pattern selects is joined by the linker, through the pattern's channel (R207).
    for (const [channel] of emitted('inventory')) if (channel !== 'channel:stock.expired.daily') expect(consumes.has(channel)).toBe(true);
  });
});

describe('subscription helpers read at their callers (R199)', () => {
  it('reads a helper that subscribes to what it is handed at each call: the subject and the handler that call hands over', () => {
    const helped = consumed('alerts').filter(([channel]) => ['channel:stock.reserved', 'channel:stock.recounted', 'channel:stock.shelved', 'channel:stock.returned'].includes(channel));
    expect(helped).toEqual([
      ['channel:stock.recounted', 'consumer:alerts#src/reservations.ts:onRecounted', 'alerts#src/reservations.ts:onRecounted'],
      ['channel:stock.reserved', 'consumer:alerts#src/reservations.ts:onReserved', 'alerts#src/reservations.ts:onReserved'],
      ['channel:stock.returned', 'consumer:alerts#src/returns.ts:watchReturns.listen@12', 'alerts#src/returns.ts:watchReturns.listen@12'],
      ['channel:stock.shelved', 'consumer:alerts#src/reservations.ts:startReservations.on@23', 'alerts#src/reservations.ts:startReservations.on@23'],
    ]);
    // Each drawn where the caller hands the helper its channel.
    const at = graph('alerts').edges.find((edge) => edge.type === 'consumes' && edge.from === 'channel:stock.reserved');
    expect([at?.file, at?.line]).toEqual(['src/reservations.ts', 16]);
  });

  it('draws nothing in the helper itself, where every subscription it makes is decided by a caller', () => {
    const consumers = graph('alerts').nodes.filter((node) => node.type === 'consumer' && node.file === 'src/listen.ts');
    expect(consumers).toEqual([]);
  });

  it('says a call whose subject is not read, and the helper handed on as a value, in rows', () => {
    const rows = graph('alerts').unresolved.filter((row) => row.reason === 'channel-dynamic');
    expect(rows.map((row) => [row.file, row.line, row.symbol])).toEqual([
      ['src/returns.ts', 19, 'watchReturns -> planned'],
      ['src/returns.ts', 23, 'listen'],
    ]);
    expect(rows[1]?.message).toContain('handed on here as a value');
    // The call whose subject is not read still has its handler drawn, on no channel.
    expect(graph('alerts').nodes.some((node) => node.id === 'consumer:alerts#src/returns.ts:onRegional')).toBe(true);
  });

  it('reads a regular expression a caller hands the helper as a pattern at that call (R207)', () => {
    const edge = graph('alerts').edges.find((each) => each.type === 'consumes' && each.from === 'channel:/^stock\\.expired\\./');
    expect([edge?.to, edge?.file, edge?.line]).toEqual(['consumer:alerts#src/expiries.ts:onExpired', 'src/expiries.ts', 16]);
    expect(edge?.meta?.['subscribedPattern']).toMatchObject({ kind: 'regex', source: '^stock\\.expired\\.' });
    expect(graph('alerts').unresolved.filter((row) => row.file === 'src/expiries.ts')).toEqual([]);
  });
});

describe('classes no index holds and static members (R207)', () => {
  it('reads a class written as an expression by its binding, one declared in a function by its name, and static members as bodies of their own', () => {
    // Those held other than by a const are R211's, below.
    expect(consumed('alerts').filter(([channel, consumer]) => consumer.includes('workers.ts') && !['channel:stock.handed', 'channel:stock.picked', 'channel:stock.pooled'].includes(channel))).toEqual([
      ['channel:stock.corrected', 'consumer:alerts#src/workers.ts:Tally.onCorrected', 'alerts#src/workers.ts:Tally.onCorrected'],
      ['channel:stock.depleted', 'consumer:alerts#src/workers.ts:Restocker.onDepleted', 'alerts#src/workers.ts:Restocker.onDepleted'],
      ['channel:stock.stale', 'consumer:alerts#src/workers.ts:Sweeper.onStale', 'alerts#src/workers.ts:Sweeper.onStale'],
      ['channel:stock.tallied', 'consumer:alerts#src/workers.ts:Tally.onTallied', 'alerts#src/workers.ts:Tally.onTallied'],
    ]);
  });

  it('names a class held other than by a const by where it is held: an argument, a property of a const object, a default export (R211)', () => {
    const held = consumed('alerts').filter(([channel]) => ['channel:stock.handed', 'channel:stock.picked', 'channel:stock.sorted', 'channel:stock.recounted.shelf'].includes(channel));
    expect(held.map(([channel, consumer]) => [channel, consumer])).toEqual([
      ['channel:stock.handed', 'consumer:alerts#src/workers.ts:register(arg 0)@62.onHanded'],
      ['channel:stock.picked', 'consumer:alerts#src/workers.ts:crew.Picker.onPicked'],
      // A class declared as the default export with no name is the index's, `default`, as the expression is (R214).
      ['channel:stock.recounted.shelf', 'consumer:alerts#src/counter.ts:default.onCounted'],
      ['channel:stock.sorted', 'consumer:alerts#src/sorter.ts:default.onSorted'],
    ]);
  });

  it("names a class a CommonJS module exports by its export: the whole export `default`, one by one or in an object by its name (R214)", () => {
    const held = consumed('alerts').filter(([channel]) => ['channel:stock.archived', 'channel:stock.pruned', 'channel:stock.relocated', 'channel:stock.kept', 'channel:stock.mended'].includes(channel));
    expect(held).toEqual([
      ['channel:stock.archived', 'consumer:alerts#src/archiver.ts:default.onArchived', 'alerts#src/archiver.ts:default.onArchived'],
      ['channel:stock.kept', 'consumer:alerts#src/keepers.ts:Keeper.onKept', 'alerts#src/keepers.ts:Keeper.onKept'],
      // An ES module's default object is `default`, its member by its path.
      ['channel:stock.mended', 'consumer:alerts#src/menders.ts:default.Mender.onMended', 'alerts#src/menders.ts:default.Mender.onMended'],
      ['channel:stock.pruned', 'consumer:alerts#src/pruners.ts:Pruner.onPruned', 'alerts#src/pruners.ts:Pruner.onPruned'],
      ['channel:stock.relocated', 'consumer:alerts#src/pruners.ts:Mover.onMoved', 'alerts#src/pruners.ts:Mover.onMoved'],
    ]);
  });

  it('reads the CommonJS forms in a JavaScript repository, and not through a module or exports the code binds itself (R214)', async () => {
    const scratch = mkdtempSync(join(FIXTURE, '..', '.scratch-commonjs-'));
    try {
      cpSync(resolve(FIXTURE, 'alerts', 'node_modules'), join(scratch, 'node_modules'), { recursive: true });
      writeFileSync(join(scratch, 'package.json'), JSON.stringify({ name: 'shop', version: '0.0.0', dependencies: { nats: '^2.29.3' } }));
      mkdirSync(join(scratch, 'src'));
      const worker = (subject: string, handler: string): string =>
        `class {\n  async start() {\n    const nc = await ready;\n    nc.subscribe('${subject}', { callback: (err, msg) => this.${handler}(msg) });\n  }\n\n  ${handler}(msg) {\n    return msg.subject;\n  }\n}`;
      const head = "const { connect } = require('nats');\n\nconst ready = connect({ servers: 'localhost:4222' });\n\n";
      writeFileSync(join(scratch, 'src', 'orders.js'), `${head}module.exports = ${worker('orders.placed', 'onPlaced')};\n\nmodule.exports.Refunds = ${worker('orders.refunded', 'onRefunded')};\n`);
      writeFileSync(join(scratch, 'src', 'carts.js'), `${head}exports['Carts'] = ${worker('carts.opened', 'onOpened')};\n`);
      // A local `exports` is not the module's: the class stays a row.
      writeFileSync(join(scratch, 'src', 'local.js'), `${head}const exports = {};\nexports.Local = ${worker('carts.local', 'onLocal')};\n`);
      const g = await extractRepo({ rootDir: scratch, repo: 'shop', registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });
      expect(g.edges.filter((edge) => edge.type === 'consumes').map((edge) => [edge.from, edge.to]).sort()).toEqual([
        ['channel:carts.opened', 'consumer:shop#src/carts.js:Carts.onOpened'],
        ['channel:orders.placed', 'consumer:shop#src/orders.js:default.onPlaced'],
        ['channel:orders.refunded', 'consumer:shop#src/orders.js:Refunds.onRefunded'],
      ]);
      expect(g.unresolved.filter((row) => row.reason === 'subscription-unread').map((row) => row.file)).toEqual(['src/local.js']);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 60_000);

  it('names a class in a const or exported array by its index and one a function returns by the function (R217)', () => {
    const held = consumed('alerts').filter(([channel]) => ['channel:stock.pooled', 'channel:stock.stacked', 'channel:stock.loaded', 'channel:stock.shifted'].includes(channel));
    expect(held).toEqual([
      ['channel:stock.loaded', 'consumer:alerts#src/loaders.ts:makeLoader().onLoaded', 'alerts#src/loaders.ts:makeLoader().onLoaded'],
      ['channel:stock.pooled', 'consumer:alerts#src/workers.ts:pool[0].onPooled', 'alerts#src/workers.ts:pool[0].onPooled'],
      // An element of an array a const arrow returns: the function, then the index.
      ['channel:stock.shifted', 'consumer:alerts#src/loaders.ts:makeShift()[0].onShifted', 'alerts#src/loaders.ts:makeShift()[0].onShifted'],
      // A CommonJS module's whole export is an array: `default`, then the index.
      ['channel:stock.stacked', 'consumer:alerts#src/stackers.ts:default[0].onStacked', 'alerts#src/stackers.ts:default[0].onStacked'],
    ]);
  });

  it('keeps the row only for a class nothing names: one of two classes a function returns, with every way to name it in the hint', () => {
    const rows = graph('alerts').unresolved.filter((row) => row.reason === 'subscription-unread');
    expect(rows.map((row) => [row.file, row.line])).toEqual([
      ['src/loaders.ts', 34],
      ['src/loaders.ts', 40],
    ]);
    expect(rows[0]?.message).toContain('a class nothing names');
    for (const way of ['a const', 'a property of a const object', 'an element of a const array', 'module.exports', 'exports.X', 'export default', 'the one class a function returns']) {
      expect(rows[0]?.hint).toContain(way);
    }
  });
});
