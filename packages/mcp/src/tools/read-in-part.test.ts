import type { Unresolved } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { settledAnswer } from '../settled.js';
import { buildTestDb, edge, entry, node, removeTestDbs, testDbDirectory } from '../test-graph.js';
import { impactOf } from './reach.js';

/**
 * impact beside a service whose client is of a package nobody installed
 * (R265): the caller it may hide is said to be missing, and the answer never
 * says that it lists them all.
 */
const ROUTE = 'entry:orders:http:POST:/orders';
const CREATE = 'orders#src/orders.service.ts:OrdersService.create';
const NIGHTLY = 'orders#src/orders.service.ts:OrdersService.nightly';
const CLOCK = 'entry:orders:cron:nightly';

const missing = (service: string, name: string): Unresolved => ({
  service,
  file: 'src/orders.client.ts',
  line: 10,
  reason: 'di-type-unresolved',
  meta: { cause: 'module-not-installed', package: name },
});

interface Answer {
  complete?: boolean;
  settled?: string;
  left?: string[];
}

const impact = (unresolved: Unresolved[], symbol: string, callersIn?: string): Answer => {
  const db = buildTestDb({
    nodes: [entry(ROUTE), node(CREATE), entry(CLOCK, { kind: 'cron' }), node(NIGHTLY)],
    edges: [edge(ROUTE, CREATE, { type: 'handles' }), edge(CLOCK, NIGHTLY, { type: 'handles' })],
    unresolved,
  });
  return settledAnswer('impact', impactOf(db, { path: testDbDirectory, config: undefined }, { symbol, detail: 1, maxNodes: 150,...(callersIn === undefined ? {} : { callersIn }) }).answer) as Answer;
};

afterAll(removeTestDbs);

describe('impact beside a service read in part (R265)', () => {
  it('is whole with nothing missing', () => {
    expect(impact([], CREATE)).toMatchObject({ complete: true, settled: '1 way in breaks, all listed' });
  });

  it('is not whole, and names the service, the package and what to do', () => {
    const answer = impact([missing('billing', '@nestjs/axios')], CREATE);
    expect(answer.settled).toBeUndefined();
    expect(answer).toMatchObject({
      complete: false,
      left: ['unread: billing was read in part: @nestjs/axios is not installed, so a request from it to orders may be missing here (src/orders.client.ts:10). Install it in billing, then run flowatlas build'],
    });
  });

  it('stays whole where the package sends nothing, the gap is its own, or only a clock starts the code', () => {
    expect(impact([missing('billing', '@nestjs/config')], CREATE).complete).toBe(true);
    expect(impact([missing('orders', '@nestjs/axios')], CREATE).complete).toBe(true);
    expect(impact([missing('billing', '@nestjs/axios')], NIGHTLY).complete).toBe(true);
  });

  it('names only a service the rows are asked of', () => {
    expect(impact([missing('billing', '@nestjs/axios')], CREATE, 'billing').left?.join()).toContain('billing was read in part');
    expect(impact([missing('billing', '@nestjs/axios')], CREATE, 'gateway').left?.join() ?? '').not.toContain('read in part');
  });
});
