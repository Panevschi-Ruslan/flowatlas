import { resolve } from 'node:path';
import type { RepoGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

/**
 * `fixtures/plain-workers` (P415, R191), each service read with every pass the
 * build runs: a subscription in a plain function, a `const` arrow or at the
 * module's top is read like one in a method, the consumer named for the
 * handler it hands over; one that cannot be named is the function or the top
 * that subscribes; one in a constructor is read as one in a method (R198).
 */
const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/plain-workers');

const read = (service: string): Promise<RepoGraph> =>
  extractRepo({ rootDir: resolve(FIXTURE, service), repo: service, registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });

const graphs = new Map<string, RepoGraph>();
const SERVICES = ['orders', 'billing', 'shipping', 'dispatch', 'notifier'];

beforeAll(async () => {
  const results = await Promise.all(SERVICES.map((service) => read(service)));
  SERVICES.forEach((service, index) => graphs.set(service, results[index] as RepoGraph));
}, 120_000);

const graph = (service: string): RepoGraph => graphs.get(service) as RepoGraph;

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

const published = (): Set<string> =>
  new Set(SERVICES.flatMap((service) => graph(service).edges.filter((edge) => edge.type === 'emits').map((edge) => edge.to)));

describe('subscriptions with no class around them (R191)', () => {
  it('reads a kafkajs consumer written as module-level functions, its runner handed a const arrow or a method of its options, and a bullmq worker made at the top', () => {
    // The chargebacks are R200's, the payouts R207's, below.
    expect(consumed('billing').filter(([channel]) => channel !== 'channel:order.placed' && !channel.startsWith('channel:chargeback.') && !channel.startsWith('channel:payout.'))).toEqual([
      ['channel:order.disputed', 'consumer:billing#src/disputes.ts:listenForDisputes.eachMessage@21', 'billing#src/disputes.ts:listenForDisputes.eachMessage@21'],
      ['channel:order.refunded', 'consumer:billing#src/refunds.ts:handleRefund', 'billing#src/refunds.ts:handleRefund'],
      ['channel:receipts', 'consumer:billing#src/receipts.ts:sendReceipt@src/receipts.ts:15', 'billing#src/receipts.ts:sendReceipt'],
    ]);
  });

  it('reads amqplib consume in an exported function: a function declaration by name, a callback that does more as a function of its own', () => {
    // The queue-binding consumers (P417) are that ticket's; this one reads the subscriptions with no class around them.
    const own = consumed('dispatch').filter(([channel, consumer]) => !/DispatchWorker\.on(Update|Broadcast)$/.test(consumer ?? '') && channel !== 'channel:return.*.audit');
    expect(own).toEqual([
      ['channel:return.cancelled', 'consumer:dispatch#src/returns.ts:startReturns.consume@22', 'dispatch#src/returns.ts:startReturns.consume@22'],
      ['channel:return.requested', 'consumer:dispatch#src/returns.ts:onReturn', 'dispatch#src/returns.ts:onReturn'],
      ['channel:shipment.requested', 'consumer:dispatch#src/main.ts:DispatchWorker.onRequested', 'dispatch#src/main.ts:DispatchWorker.onRequested'],
    ]);
    // Nothing of the callback is lost for the function around it standing for it.
    expect(graph('dispatch').unresolved.filter((row) => row.reason === 'consumer-handler-unresolved')).toEqual([]);
  });

  it("reads NATS at the module's top: a delegating callback is what it calls, one that does more is itself, one not named is the top", () => {
    expect(consumed('notifier').filter(([channel]) => channel !== 'channel:shipment.paged')).toEqual([
      ['channel:shipment.delayed', 'consumer:notifier#src/alerts.ts:onDelayed', 'notifier#src/alerts.ts:onDelayed'],
      ['channel:shipment.delivered', 'consumer:notifier#src/main.ts:NotifierWorker.onDelivered', 'notifier#src/main.ts:NotifierWorker.onDelivered'],
      ['channel:shipment.dispatched', 'consumer:notifier#src/main.ts:NotifierWorker.onDispatched', 'notifier#src/main.ts:NotifierWorker.onDispatched'],
      ['channel:shipment.returned', 'consumer:notifier#src/alerts.ts:alerts.ts:top', 'notifier#src/alerts.ts:alerts.ts:top'],
      ['channel:shipment.stranded', 'consumer:notifier#src/alerts.ts:callback@34', 'notifier#src/alerts.ts:callback@34'],
    ]);
    const lost = graph('notifier').nodes.find((node) => node.id === 'consumer:notifier#src/alerts.ts:callback@34');
    expect(lost?.meta).toMatchObject({ adapter: 'nats', group: 'notifiers', decorator: 'subscribe' });
    const unnamed = graph('notifier').unresolved.find((row) => row.reason === 'consumer-handler-unresolved');
    expect([unnamed?.file, unnamed?.line, unnamed?.symbol]).toEqual(['src/alerts.ts', 41, 'alerts.ts:top']);
  });

  it('reads a subscription in a constructor as one in a method, the consumer the function its callback hands the message on to (R198)', () => {
    expect(graph('notifier').unresolved.filter((row) => row.reason === 'subscription-unread')).toEqual([]);
    expect(consumed('notifier').filter(([channel]) => channel === 'channel:shipment.paged')).toEqual([
      ['channel:shipment.paged', 'consumer:notifier#src/alerts.ts:onDelayed', 'notifier#src/alerts.ts:onDelayed'],
    ]);
  });

  it('pairs a subscribe with the run of another function on the same consumer, and reads the choice its handler makes with no class around it (R200)', () => {
    // The handler is the `const` arrow the other function's runner is handed; each branch is a consumer of its own topic.
    expect(consumed('billing').filter(([channel]) => channel.startsWith('channel:chargeback.')).map((each) => each.join(' ')).sort()).toEqual([
      'channel:chargeback.closed consumer:billing#src/charge.ts:charge billing#src/charge.ts:charge',
      'channel:chargeback.closed consumer:billing#src/chargebacks.ts:route billing#src/chargebacks.ts:route',
      'channel:chargeback.opened consumer:billing#src/chargebacks.ts:onOpened billing#src/chargebacks.ts:onOpened',
      'channel:chargeback.opened consumer:billing#src/chargebacks.ts:route billing#src/chargebacks.ts:route',
    ]);
    const rows = graph('billing').unresolved.filter((row) => row.file === 'src/chargebacks.ts');
    expect(rows).toEqual([]);
  });

  it('pairs a subscribe with the run one step away through a parameter: a function it hands the consumer to, and the caller that hands it in (R207)', () => {
    expect(consumed('billing').filter(([channel]) => channel.startsWith('channel:payout.')).map((each) => each.join(' '))).toEqual([
      'channel:payout.failed consumer:billing#src/payouts.ts:onPayoutFailed billing#src/payouts.ts:onPayoutFailed',
      'channel:payout.held consumer:billing#src/payouts.ts:onPayoutHeld billing#src/payouts.ts:onPayoutHeld',
      'channel:payout.reversed consumer:billing#src/payouts.ts:onPayoutReversed billing#src/payouts.ts:onPayoutReversed',
      'channel:payout.sent consumer:billing#src/payouts.ts:onPayoutSent billing#src/payouts.ts:onPayoutSent',
    ]);
    expect(graph('billing').unresolved.filter((row) => row.file === 'src/payouts.ts')).toEqual([]);
  });

  it('follows a consumer as far as functions hand it on: down two functions, and up two callers then down (R211)', () => {
    const held = consumed('billing').find(([channel]) => channel === 'channel:payout.held');
    const reversed = consumed('billing').find(([channel]) => channel === 'channel:payout.reversed');
    expect(held?.[1]).toBe('consumer:billing#src/payouts.ts:onPayoutHeld');
    expect(reversed?.[1]).toBe('consumer:billing#src/payouts.ts:onPayoutReversed');
  });

  it("reads the queue consume names as a name, a '*' in it a character (R200)", () => {
    const edge = graph('dispatch').edges.find((each) => each.type === 'consumes' && each.from === 'channel:return.*.audit');
    expect(edge?.to).toBe('consumer:dispatch#src/returns.ts:onAudit');
    expect(edge?.confidence).toBe('static');
    expect(edge?.meta?.['subscribedPattern']).toBeUndefined();
  });

  it('joins every function-style consumer to a publish in another service', () => {
    const publishes = published();
    for (const channel of ['order.refunded', 'order.disputed', 'receipts', 'return.requested', 'return.cancelled', 'return.*.audit', 'chargeback.opened', 'chargeback.closed', 'payout.sent', 'payout.failed', 'payout.held', 'payout.reversed', 'shipment.delayed', 'shipment.delivered', 'shipment.stranded', 'shipment.returned', 'shipment.paged']) {
      expect(publishes.has(`channel:${channel}`)).toBe(true);
      expect(SERVICES.some((service) => graph(service).edges.some((edge) => edge.type === 'consumes' && edge.from === `channel:${channel}`))).toBe(true);
    }
  });
});
