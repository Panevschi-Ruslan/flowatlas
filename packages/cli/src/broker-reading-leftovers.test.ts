import { resolve } from 'node:path';
import { SUBSCRIBED_PATTERN_META, type RepoGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

/**
 * R200, read with every pass the build runs: in `fixtures/kafka-regex`, a
 * kafkajs `run` in another method from its `subscribe`, whose `eachBatch`
 * chooses on `batch.topic` with branches that run a method, a function of the
 * module and an imported one; in `fixtures/nest-redis-pubsub`, ioredis
 * subscriptions naming several channels and patterns, one argument each.
 * (`fixtures/plain-workers` shows the rest, in its own test.)
 */
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures');

const read = (rootDir: string, repo: string): Promise<RepoGraph> =>
  extractRepo({ rootDir, repo, registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });

let billing: RepoGraph;
let cache: RepoGraph;

beforeAll(async () => {
  [billing, cache] = await Promise.all([
    read(resolve(FIXTURES, 'kafka-regex', 'billing'), 'billing'),
    read(resolve(FIXTURES, 'nest-redis-pubsub'), 'nest-redis-pubsub'),
  ]);
}, 120_000);

/** Each channel a consumer of a file consumes, with what that consumer handles. */
const consumedIn = (graph: RepoGraph, file: string): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'consumes' && edge.to.includes(file))
    .map((edge) => `${edge.from} -> ${graph.edges.find((each) => each.type === 'handles' && each.from === edge.to)?.to ?? '?'}`)
    .sort();

describe('a kafkajs run apart from its subscribe, choosing on batch.topic (R200)', () => {
  it('takes the handler from the run in another method on the same field, the method holding it standing for the subscription', () => {
    expect(consumedIn(billing, 'returns.listener.ts').filter((line) => line.startsWith('channel:/'))).toEqual([
      'channel:/^returns\\./ -> billing#src/returns.listener.ts:ReturnsListener.listen',
    ]);
  });

  it("draws each branch of the batch's choice on its topic: a method, a function of the module, an imported function", () => {
    const branches = billing.edges
      .filter((edge) => edge.type === 'consumes' && edge.from.startsWith('channel:returns.'))
      .map((edge) => `${edge.from} -> ${edge.to}`)
      .sort();
    expect(branches).toEqual([
      'channel:returns.received -> consumer:billing#src/returns.listener.ts:restock',
      'channel:returns.refunded -> consumer:billing#src/returns.ledger.ts:recordRefund',
      'channel:returns.requested -> consumer:billing#src/returns.listener.ts:ReturnsListener.onRequested',
    ]);
    expect(billing.unresolved.filter((row) => row.file === 'src/returns.listener.ts')).toEqual([]);
  });
});

describe('a Redis subscription naming several channels, one argument each (R200)', () => {
  it('reads every name and every pattern, the handler the listener on the same connection', () => {
    const edges = cache.edges.filter((edge) => edge.type === 'consumes' && edge.to.includes('CacheWarmerService'));
    expect(edges.map((edge) => [edge.from, edge.to.split('.').at(-1), edge.meta?.[SUBSCRIBED_PATTERN_META] === undefined ? 'name' : 'pattern']).sort()).toEqual([
      ['channel:cache.*', 'handleFamily', 'pattern'],
      ['channel:cache.invalidate', 'handleWarm', 'name'],
      ['channel:cache.purge', 'handlePurge', 'name'],
      ['channel:cache.warm', 'handleWarm', 'name'],
      ['channel:stats.*', 'handleFamily', 'pattern'],
    ]);
    // The second name is no handler that does more than delegate.
    expect(cache.unresolved.filter((row) => row.file === 'src/cache/cache-warmer.service.ts')).toEqual([]);
  });

  it("takes ioredis's completion callback for what it is, the handler the listener on the same connection (R207)", () => {
    const edges = cache.edges.filter((edge) => edge.type === 'consumes' && edge.from === 'channel:cache.purge');
    expect(edges.map((edge) => edge.to)).toEqual(['consumer:nest-redis-pubsub#src/cache/cache-warmer.service.ts:CacheWarmerService.handlePurge']);
  });
});
