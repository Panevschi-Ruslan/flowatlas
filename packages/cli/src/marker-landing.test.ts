import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { ProjectGraph, RepoGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';
import { buildProject } from './commands/build.js';
import { runDoctorCommand } from './commands/doctor.js';

/**
 * Where a `@Emits` / `@Consumes` lands, by what the readers drew (R202): an
 * event emitted in one process is the service's own channel, never the one
 * every service shares by name; and a key a subscription bound on a topic
 * exchange wrote is recognised as the code saying it, though its channel is
 * drawn under the exchange (P411). Copies of `fixtures/nest-event-emitter/shop`
 * and `fixtures/rabbit-topics/shipping` beside the fixtures, an annotation
 * written into each, so the packages hoisted there still resolve and the
 * fixtures' outputs are left alone. The handler drawn on each transport is
 * held in `commands/hybrid-transports.test.ts`.
 */
const ROOT = resolve(import.meta.dirname, '../../..');
const scratch = mkdtempSync(join(ROOT, 'fixtures', '.scratch-markers-'));
const copy = (from: string, to: string): string => {
  const at = join(scratch, to);
  cpSync(join(ROOT, 'fixtures', from), at, { recursive: true, filter: (each) => !each.split(sep).includes('.flowatlas') });
  return at;
};
const read = (rootDir: string, repo: string): Promise<RepoGraph> =>
  extractRepo({ rootDir, repo, registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });

const LEDGER = `import { Injectable } from '@nestjs/common';
import { Consumes, Emits } from '@flowatlas/markers';

/** Annotated where nothing is read: the names are events the service emits and listens to in one process. */
@Injectable()
export class LedgerService {
  @Emits('order.created')
  replay(): void {}

  @Consumes('payment.refunded')
  book(value: unknown): void {
    void value;
  }

  @Consumes('ledger.closed')
  close(value: unknown): void {
    void value;
  }
}
`;

let shop: RepoGraph;
let shipping: ProjectGraph;
let shippingConfig: string;

beforeAll(async () => {
  const shopAt = copy('nest-event-emitter/shop', 'shop');
  writeFileSync(join(shopAt, 'src', 'audit', 'ledger.service.ts'), LEDGER);
  const shippingAt = copy('rabbit-topics/shipping', 'shipping');
  const consumer = join(shippingAt, 'src', 'shipping', 'orders.consumer.ts');
  const text = readFileSync(consumer, 'utf8')
    .replace("import { RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';", "import { RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';\nimport { Consumes } from '@flowatlas/markers';")
    .replace('  onOrderWord(event', "  @Consumes('order.*')\n  onOrderWord(event");
  writeFileSync(consumer, text);
  shippingConfig = join(scratch, 'shipping.config.json');
  writeFileSync(shippingConfig, JSON.stringify({ services: [{ name: 'shipping', repo: './shipping', type: 'nestjs' }], output: '.flowatlas-shipping' }));
  const built = await buildProject({ config: shippingConfig, builtAt: '2026-01-01T00:00:00.000Z' });
  shipping = built.project;
  shop = await read(shopAt, 'shop');
}, 240_000);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const endsOf = (graph: RepoGraph | ProjectGraph, symbol: string): Array<[string, string, string]> =>
  graph.edges
    .filter((edge) => (edge.type === 'emits' && edge.from.startsWith('producer:') && graph.edges.some((call) => call.type === 'calls' && call.to === edge.from && call.from.endsWith(symbol))) || (edge.type === 'consumes' && edge.to.includes(symbol)))
    .map((edge): [string, string, string] => [edge.type, edge.type === 'emits' ? edge.to : edge.from, edge.confidence])
    .sort((a, b) => a[1].localeCompare(b[1]));

describe('an annotation naming an event emitted in one process (R202)', () => {
  it("lands on the service's own channel, by an end of the bus a pattern of it selects", () => {
    expect(endsOf(shop, 'LedgerService.replay')).toEqual([['emits', 'channel:order.created@shop', 'marker']]);
    expect(endsOf(shop, 'LedgerService.book')).toEqual([['consumes', 'channel:payment.refunded@shop', 'marker']]);
    expect(shop.nodes.find((node) => node.id === 'channel:order.created')).toBeUndefined();
    const producer = shop.nodes.find((node) => node.type === 'producer' && node.label === 'event order.created' && node.file === 'src/audit/ledger.service.ts');
    expect(producer?.meta?.['adapter']).toBe('event-emitter');
    const consumer = shop.nodes.find((node) => node.id.endsWith('LedgerService.book'));
    expect(consumer?.meta?.['adapter']).toBe('event-emitter');
  });

  it('keeps the shared channel for a name nothing in the process emits or listens to', () => {
    expect(endsOf(shop, 'LedgerService.close')).toEqual([['consumes', 'channel:ledger.closed', 'marker']]);
  });
});

describe('an annotation spelling the key a binding on a topic exchange wrote (R202, P411)', () => {
  it('says what the code says, and draws nothing of its own', () => {
    const onWord = endsOf(shipping, 'OrdersConsumer.onOrderWord');
    expect(onWord.map(([, channel, confidence]) => [channel, confidence])).toContainEqual(['channel:order.* (exchange orders)', 'static']);
    expect(onWord.filter(([, , confidence]) => confidence === 'marker')).toEqual([]);
    expect(shipping.nodes.find((node) => node.id === 'channel:order.*')).toBeUndefined();
  });

  it('is the annotation doctor says to remove', () => {
    const quiet = { out(): void {}, err(): void {}, tty: false };
    const { report } = runDoctorCommand({ config: shippingConfig, contracts: false }, quiet);
    const issues = report.markers.issues.filter((issue) => issue.message.includes('OrdersConsumer.onOrderWord'));
    expect(issues.map((issue) => [issue.code, issue.argument])).toEqual([['marker-consumes-shadowed', 'order.*']]);
  });
});
