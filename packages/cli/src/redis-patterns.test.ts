import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SUBSCRIBED_PATTERN_META, type GraphEdge, type ProjectGraph, type RepoGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { missingRepoSignals } from '@flowatlas/linker';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

/**
 * `fixtures/redis-patterns` (P409), each service read with every pass the
 * build runs: the pattern verb of a plain client and the handlers of a NestJS
 * service on the Redis transport with `wildcards` on write their names as
 * globs; the plain verb and a service with `wildcards` left off write names.
 */
const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/redis-patterns');

const read = (service: string): Promise<RepoGraph> =>
  extractRepo({ rootDir: resolve(FIXTURE, service), repo: service, registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });

let orders: RepoGraph;
let notifier: RepoGraph;
let audit: RepoGraph;

beforeAll(async () => {
  [orders, notifier, audit] = await Promise.all([read('orders'), read('notifier'), read('audit')]);
}, 120_000);

/** Each `consumes` edge as channel, handler and the pattern written on it. */
const subscriptions = (graph: RepoGraph): Array<[string, string, unknown]> =>
  graph.edges
    .filter((edge: GraphEdge) => edge.type === 'consumes')
    .map((edge): [string, string, unknown] => [edge.from, edge.to.split(':').at(-1) ?? '', edge.meta?.[SUBSCRIBED_PATTERN_META]])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

const glob = (text: string): unknown => ({ kind: 'glob', text, scope: { adapter: 'redis-pubsub' } });

describe('Redis subscriptions by pattern (P409)', () => {
  it('writes the pattern verb\'s argument as a glob, in both spellings the client declares, and the plain verb\'s as a name', () => {
    expect(subscriptions(orders)).toEqual([
      ['channel:alerts:\\*', 'WatchService.onAlert', glob('alerts:\\*')],
      ['channel:orders:*', 'WatchService.onOrder', glob('orders:*')],
      ['channel:orders:?:paid', 'WatchService.onPaid', glob('orders:?:paid')],
      ['channel:parcel:[cs]hipped', 'WatchService.onParcel', glob('parcel:[cs]hipped')],
      ['channel:parcel:skipped', 'WatchService.onSkipped', undefined],
      ['channel:stock:${…}:*', 'WatchService.onStock', undefined],
    ]);
    expect(orders.nodes.find((node) => node.id === 'channel:orders:*')?.meta?.[SUBSCRIBED_PATTERN_META]).toEqual(glob('orders:*'));
  });

  it('keeps a pattern with a part not read a name, and says so', () => {
    const rows = orders.unresolved.filter((row) => row.reason === 'pattern-unreadable');
    expect(rows.map((row) => [row.file, row.line, row.symbol])).toEqual([['src/orders/watch.service.ts', 29,'WatchService.listenTo']]);
    expect(rows[0]?.message).toContain('`stock:${warehouse}:*`');
  });

  it('reads a NestJS service on Redis with wildcards on as subscribing by glob, on the Redis transport', () => {
    expect(subscriptions(notifier)).toEqual([
      ['channel:orders:*', 'NotifyController.onOrder', glob('orders:*')],
      ['channel:parcel:?hipped', 'NotifyController.onParcel', glob('parcel:?hipped')],
    ]);
    expect(notifier.nodes.filter((node) => node.type === 'consumer').map((node) => node.meta?.['adapter'])).toEqual(['redis-pubsub', 'redis-pubsub']);
  });

  it('reads a publish through a Nest client registered with the Redis transport on that transport', () => {
    const producer = orders.nodes.find((node) => node.type === 'producer' && node.file === 'src/orders/refunds.service.ts');
    expect(producer?.meta?.['adapter']).toBe('redis-pubsub');
    expect(orders.edges.some((edge) => edge.type === 'emits' && edge.from === producer?.id && edge.to === 'channel:orders:refunded')).toBe(true);
  });

  it('reads one with wildcards left off as subscribing by name, still on the Redis transport', () => {
    expect(subscriptions(audit)).toEqual([
      ['channel:invoice.*', 'AuditController.onAnyInvoice', undefined],
      ['channel:invoice.created', 'AuditController.onInvoice', undefined],
    ]);
    expect(audit.nodes.filter((node) => node.type === 'consumer').map((node) => node.meta?.['adapter'])).toEqual(['redis-pubsub', 'redis-pubsub']);
  });
});

describe('doctor --missing over the joined fixture (R209)', () => {
  it('counts no channel kept as a name with a part not read: its pattern-unreadable row says it', () => {
    const project = JSON.parse(readFileSync(resolve(FIXTURE, 'expected.project-graph.json'), 'utf8')) as ProjectGraph;
    const report = JSON.parse(readFileSync(resolve(FIXTURE, 'expected.link-report.json'), 'utf8'));
    // The survey still lists it as a channel nothing publishes; it is only no evidence of a repository.
    expect(report.channels.noProducers).toContain('channel:stock:${…}:*');
    expect(project.unresolved.some((row) => row.reason === 'pattern-unreadable' && row.service === 'orders')).toBe(true);
    const named = missingRepoSignals({ nodes: project.nodes, edges: project.edges, unresolved: project.unresolved }, report).map((signal) => signal.name);
    expect(named).not.toContain('stock:${…}:*');
    expect(named).toContain('invoice.*');
  });
});
