import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { GraphEdge, GraphNode, ProjectGraph, RepoGraph } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runExtract } from './extract.js';

/**
 * NATS and MQTT read as brokers of their own (P410): the framework's shared
 * client and handler shapes split by the transport a client or a server is
 * registered with, the native clients read, and the wildcards of each written
 * as P407 patterns the linker joins. Read end to end over `fixtures/nest-nats`
 * and `fixtures/nest-mqtt`, copied beside the fixtures so the packages hoisted
 * there still resolve and the fixtures' own outputs are left alone.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const FIXED = '2026-01-01T00:00:00.000Z';
const scratch = mkdtempSync(join(ROOT, 'fixtures', '.scratch-nats-mqtt-'));
const copy = (name: string): string => {
  const to = join(scratch, name);
  cpSync(join(ROOT, 'fixtures', name), to, { recursive: true, filter: (from) => !from.split(sep).includes('.flowatlas') });
  return to;
};

let natsProject: ProjectGraph;
let mqttProject: ProjectGraph;
let unread: RepoGraph;
let hybrid: RepoGraph;

beforeAll(async () => {
  natsProject = (await buildProject({ config: join(copy('nest-nats'), 'flowatlas.config.json'), builtAt: FIXED })).project;
  mqttProject = (await buildProject({ config: join(copy('nest-mqtt'), 'flowatlas.config.json'), builtAt: FIXED })).project;
  // The NATS service again, its microservice's transport written and not read.
  const unreadRepo = join(scratch, 'unread');
  cpSync(join(scratch, 'nest-nats', 'shipping'), unreadRepo, { recursive: true });
  writeFileSync(
    join(unreadRepo, 'src', 'main.ts'),
    `import { NestFactory } from '@nestjs/core';
import { type MicroserviceOptions, Transport } from '@nestjs/microservices';
import { AppModule } from './app.module';
declare const settings: { transport: Transport.NATS | Transport.MQTT };
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(AppModule, { transport: settings.transport });
  await app.listen();
}
void bootstrap();
`,
  );
  unread = (await runExtract(unreadRepo, { out: '.flowatlas' })).graph;
  // And on two transports at once, NATS and TCP.
  const hybridRepo = join(scratch, 'hybrid');
  cpSync(join(scratch, 'nest-nats', 'shipping'), hybridRepo, { recursive: true });
  writeFileSync(
    join(hybridRepo, 'src', 'main.ts'),
    `import { NestFactory } from '@nestjs/core';
import { Transport } from '@nestjs/microservices';
import { AppModule } from './app.module';
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.connectMicroservice({ transport: Transport.NATS });
  app.connectMicroservice({ transport: Transport.TCP, options: { port: 4001 } });
  await app.startAllMicroservices();
}
void bootstrap();
`,
  );
  hybrid = (await runExtract(hybridRepo, { out: '.flowatlas' })).graph;
}, 180_000);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const node = (graph: { nodes: GraphNode[] }, id: string): GraphNode | undefined => graph.nodes.find((each) => each.id === id);
const byLabel = (graph: { nodes: GraphNode[] }, type: string, label: string): GraphNode | undefined =>
  graph.nodes.find((each) => each.type === type && each.label === label);
const consumersOf = (graph: { edges: GraphEdge[] }, channel: string): GraphEdge[] =>
  graph.edges.filter((edge) => edge.type === 'consumes' && edge.from === channel);
const heardBy = (graph: { nodes: GraphNode[]; edges: GraphEdge[] }, channel: string): string[] =>
  consumersOf(graph, channel)
    .map((edge) => node(graph, edge.to)?.label ?? edge.to)
    .sort();

describe('NATS (P410)', () => {
  it('draws what a client registered with Transport.NATS emits and what the native client publishes under the NATS description', () => {
    const producers = natsProject.nodes.filter((each) => each.type === 'producer');
    const adapterOf = (channel: string): unknown[] =>
      natsProject.edges
        .filter((edge) => edge.type === 'emits' && edge.to === channel)
        .map((edge) => node(natsProject, edge.from)?.meta?.['adapter']);
    expect(adapterOf('channel:orders.created')).toEqual(['nats']);
    expect(adapterOf('channel:orders.paid')).toEqual(['nats']);
    expect(producers.find((each) => each.meta?.['method'] === 'publish')?.meta?.['adapter']).toBe('nats');
  });

  it('draws a client registered with Transport.TCP under the TCP description, never a broker (R185)', () => {
    const audit = natsProject.edges.find((edge) => edge.type === 'emits' && edge.to === 'channel:audit.recorded');
    expect(node(natsProject, audit?.from ?? '')?.meta?.['adapter']).toBe('nestjs-tcp');
  });

  it('reads the handlers of a NATS microservice as NATS consumers, in the queue group its server names', () => {
    const onOrder = byLabel(natsProject, 'consumer', 'ShippingController.onOrder');
    expect(onOrder?.meta).toMatchObject({ adapter: 'nats', group: 'shipping-workers' });
  });

  it('joins orders.* to the subjects of one token and orders.> to every subject under orders', () => {
    expect(heardBy(natsProject, 'channel:orders.created')).toEqual(['ShippingController.onAnyOrder', 'ShippingController.onOrder']);
    expect(heardBy(natsProject, 'channel:orders.eu.shipped')).toEqual(['CancellationsSubscriber.drainEurope', 'ShippingController.onAnyOrder']);
    expect(node(natsProject, 'channel:orders.*')?.meta?.['subscribedPattern']).toMatchObject({ kind: 'segments', many: '>', scope: { adapter: 'nats' } });
  });

  it('reads a native subscription with a callback in a queue group, and one read in a loop', () => {
    expect(byLabel(natsProject, 'consumer', 'CancellationsSubscriber.onCancelled')?.meta).toMatchObject({ adapter: 'nats', group: 'cancellations' });
    expect(consumersOf(natsProject, 'channel:orders.eu.>').map((edge) => node(natsProject, edge.to)?.label)).toEqual(['CancellationsSubscriber.drainEurope']);
  });

  it('joins a subject with a part not read as a maybe where some values fit, saying which part', () => {
    const maybe = consumersOf(natsProject, 'channel:orders.eu.${…}').find((edge) => node(natsProject, edge.to)?.label === 'CancellationsSubscriber.onCancelled');
    expect(maybe?.confidence).toBe('heuristic');
    expect(maybe?.meta).toMatchObject({ via: 'pattern', pattern: 'orders.*.cancelled', maybe: true });
  });

  it('keeps a subject with a part not read apart from the pattern spelled alike, and joins it as a maybe (R183)', () => {
    // `orders.${kind}` is `orders.${…}`, never the channel `orders.*` the handler subscribes by.
    const pattern = node(natsProject, 'channel:orders.*');
    expect(natsProject.edges.filter((edge) => edge.type === 'emits' && edge.to === pattern?.id)).toEqual([]);
    const joined = consumersOf(natsProject, 'channel:orders.${…}');
    const onOrder = joined.find((edge) => node(natsProject, edge.to)?.label === 'ShippingController.onOrder');
    expect(onOrder).toMatchObject({ confidence: 'heuristic', meta: { via: 'pattern', pattern: 'orders.*', maybe: true } });
    expect(joined.every((edge) => edge.confidence === 'heuristic')).toBe(true);
  });

  it('draws no channel for a subject no part of which is read, and never one two such publishes share (R183)', () => {
    expect(natsProject.nodes.filter((each) => each.type === 'channel' && !/[A-Za-z0-9]/.test(each.label))).toEqual([]);
    const rows = natsProject.unresolved.filter((row) => row.reason === 'channel-dynamic' && /No part of the name is read/.test(row.hint ?? ''));
    expect(rows.map((row) => `${row.service} ${row.file}`)).toEqual(['orders src/payments/payments.publisher.ts', 'orders src/payments/payments.publisher.ts']);
    expect(new Set(rows.map((row) => row.line)).size).toBe(2);
  });
});

describe('MQTT (P410)', () => {
  it('draws a factory-made Transport.MQTT client and the native client under the MQTT description', () => {
    const adapters = mqttProject.nodes.filter((each) => each.type === 'producer').map((each) => each.meta?.['adapter']);
    expect(new Set(adapters)).toEqual(new Set(['mqtt']));
  });

  it('joins + to one level and # to any number, none included', () => {
    expect(heardBy(mqttProject, 'channel:orders/eu/created')).toEqual([
      'AlertsController.onAnyOrder',
      'AlertsController.onCreated',
      'AlertsController.onEverything',
      'AlertsController.onShared',
    ]);
    expect(heardBy(mqttProject, 'channel:orders/eu/shipped')).toEqual(['AlertsController.onAnyOrder', 'AlertsController.onEverything', 'AlertsController.onShared', 'LoadWatcher.onMessage']);
  });

  it('never lets a first-level wildcard hear a $ topic: only the subscription naming it does', () => {
    expect(heardBy(mqttProject, 'channel:$SYS/orders/load')).toEqual(['LoadWatcher.onMessage']);
  });

  it('reads a shared subscription as its filter, the group kept on the consumer', () => {
    expect(byLabel(mqttProject, 'consumer', 'AlertsController.onShared')?.meta).toMatchObject({ adapter: 'mqtt', group: 'workers' });
    expect(consumersOf(mqttProject, 'channel:orders/#').map((edge) => node(mqttProject, edge.to)?.label).sort()).toEqual(['AlertsController.onAnyOrder', 'AlertsController.onShared']);
  });
});

describe('a transport not read, or several (P410)', () => {
  it('reads it under TCP, the framework default, and says so, one info row standing for each handler', () => {
    const onOrder = byLabel(unread, 'consumer', 'ShippingController.onOrder');
    expect(onOrder?.meta?.['adapter']).toBe('nestjs-tcp');
    // TCP compares a pattern whole: no pattern.
    expect(node(unread, 'channel:orders.*')?.meta?.['subscribedPattern']).toBeUndefined();
    // The native client's subscriptions are NATS whatever the microservice is.
    expect(byLabel(unread, 'consumer', 'CancellationsSubscriber.onCancelled')?.meta?.['adapter']).toBe('nats');
    const rows = unread.unresolved.filter((row) => row.reason === 'nest-transport-unread');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ level: 'info', sites: 3 });
    expect(rows[0]?.message).toContain('settings.transport');
    expect(rows[0]?.message).toContain('it is read under nestjs-tcp');
  });

  it('draws a handler on two transports, both read, on each, with nothing to say (R194)', () => {
    const drawn = hybrid.nodes.filter((each) => each.type === 'consumer' && each.label === 'ShippingController.onOrder');
    expect(drawn.map((each) => each.meta?.['adapter']).sort()).toEqual(['nats', 'nestjs-tcp']);
    expect(drawn.every((each) => each.id.endsWith(`@${String(each.meta?.['adapter'])}`))).toBe(true);
    expect(hybrid.unresolved.find((each) => each.reason === 'nest-transport-unread' && each.symbol === 'ShippingController.onOrder')).toBeUndefined();
  });
});
