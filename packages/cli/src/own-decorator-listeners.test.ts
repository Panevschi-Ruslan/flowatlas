import { resolve } from 'node:path';
import { DECORATED_VIA_META, type RepoGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

/**
 * A service's own decorators round `@OnEvent`, and event names its own
 * helpers compute (R221), with every pass the build runs, on
 * `fixtures/own-decorator-listeners`.
 */
const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/own-decorator-listeners');

let shop: RepoGraph;

beforeAll(async () => {
  shop = await extractRepo({ rootDir: resolve(FIXTURE, 'shop'), repo: 'shop', registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });
}, 120_000);

const consumed = (graph: RepoGraph, listener: string): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'consumes' && edge.to.endsWith(`:${listener}`))
    .map((edge) => edge.from)
    .sort();
const emittedFrom = (graph: RepoGraph, file: string): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'emits' && edge.from.includes(`#${file}:`))
    .map((edge) => edge.to)
    .sort();

describe("a service's own decorator round @OnEvent (R221)", () => {
  it('reads each form as @OnEvent with what the use hands it, naming the decorator on the consumer and its edges', () => {
    expect(consumed(shop, 'BatchListeners.billed')).toEqual(['channel:account.billed@shop']);
    expect(consumed(shop, 'BatchListeners.closed')).toEqual(['channel:account.closed@shop']);
    expect(consumed(shop, 'BatchListeners.invoiceCreated')).toEqual(['channel:invoice.created@shop']);
    // Two decorators of its own on one listener: each one's event.
    expect(consumed(shop, 'BatchListeners.invoiceChanged')).toEqual(['channel:invoice.deleted@shop', 'channel:invoice.updated@shop']);
    expect(consumed(shop, 'BatchListeners.opened')).toEqual(['channel:account.opened@shop']);
    expect(consumed(shop, 'BatchListeners.paused')).toEqual(['channel:account.paused@shop']);
    expect(consumed(shop, 'BatchListeners.reopened')).toEqual(['channel:account.reopened@shop']);
    expect(consumed(shop, 'BatchListeners.counted')).toEqual(['channel:stock.counted@shop']);
    const billed = shop.nodes.find((node) => node.id === 'consumer:shop#src/events/batch.listeners.ts:BatchListeners.billed');
    expect(billed?.meta).toMatchObject({ decorator: 'OnEvent', [DECORATED_VIA_META]: 'OnBatchEvent' });
    const edge = shop.edges.find((each) => each.type === 'consumes' && each.to === billed?.id);
    expect(edge?.meta?.[DECORATED_VIA_META]).toBe('OnBatchEvent');
    // The decorator written on the handler, not the one it calls.
    const reopened = shop.nodes.find((node) => node.id.endsWith('BatchListeners.reopened'));
    expect(reopened?.meta?.[DECORATED_VIA_META]).toBe('OnAccountEvent');
  });

  it('says why where the use hands a name worked out when the code runs, and reads nothing of a decorator that applies nothing known', () => {
    expect(consumed(shop, 'BatchListeners.fromSettings')).toEqual([]);
    const row = shop.unresolved.find((each) => each.symbol?.startsWith('BatchListeners.fromSettings') === true);
    expect(row?.reason).toMatch(/^channel-/);
    expect(shop.nodes.some((node) => node.id.endsWith('BatchListeners.idle') && node.type === 'consumer')).toBe(false);
  });
});

describe('an event name a helper of the service computes (R221)', () => {
  it('is read at each call that decides it, through the helper, a destructured parameter and a template', () => {
    expect(emittedFrom(shop, 'src/events/accounts.service.ts')).toEqual([
      'channel:${…}.updated@shop',
      'channel:account.billed@shop',
      'channel:account.closed@shop',
      'channel:audit.invoice.deleted@shop',
      'channel:invoice.created@shop',
    ]);
  });

  it('is read where it is written where the call hands the helper all it needs', () => {
    expect(emittedFrom(shop, 'src/events/record-events.ts')).toEqual(['channel:stock.north.counted@shop']);
    // A subscription through the same helper meets it.
    expect(shop.edges.some((edge) => edge.type === 'consumes' && edge.from === 'channel:stock.north.counted@shop')).toBe(true);
    expect(shop.unresolved.filter((each) => each.file === 'src/events/record-events.ts' && each.reason.startsWith('channel-'))).toEqual([]);
  });
});
