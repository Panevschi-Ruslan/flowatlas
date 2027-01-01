import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { exchangeFactsOf, loadConfig,NOT_REACHED_META, PERHAPS_REACHED_META, type ProjectGraph, type Unresolved } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { ownBin } from '../own-path.js';
import { buildAtRef } from './build-at-ref.js';

/**
 * `fixtures/one-name-two-transports` with one thing changed in each case, read
 * and joined whole (R254). `orders` is published with Kafka and listened to with
 * Redis; `refunds` is a key on an exchange and a queue no binding leads it to.
 * Two such ends are parted, or stay joined as a guess with a note that says what
 * was not read: never joined as sure without a word.
 */
const FIXTURES = resolve(import.meta.dirname, '../../../../fixtures');
const BIN = ownBin(import.meta.url);
const scratch = mkdtempSync(join(FIXTURES, '.scratch-two-transports-'));
let made = 0;

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

interface Change {
  readonly files?: Readonly<Record<string, string>>;
  /** Folders left out: a service's installed packages. */
  readonly without?: readonly string[];
  readonly services?: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

const projectWith = ({ files = {}, without = [], services = [] }: Change): string => {
  const dir = join(scratch, String((made += 1)));
  cpSync(join(FIXTURES, 'one-name-two-transports'), dir, { recursive: true, filter: (from) => !from.includes('.flowatlas') });
  for (const path of without) rmSync(join(dir, path), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const config = join(dir, 'flowatlas.config.json');
  const written = JSON.parse(readFileSync(config, 'utf8')) as { services: unknown[] };
  writeFileSync(config, JSON.stringify({ ...written, services: [...written.services, ...services] }));
  return config;
};

const graphOf = async (config: string): Promise<ProjectGraph> => {
  const { graph } = await buildAtRef(loadConfig(config), null, { workDir: join(dirname(config), 'work'), side: 'head', cache: false });
  return graph;
};

type Outcome = 'parted' | 'perhaps' | 'joined';

const outcomeOf = ({ edges, unresolved }: Pick<ProjectGraph, 'edges' | 'unresolved'>, channel: string, by: 'transport' | 'binding'): Outcome => {
  const said = (reason: string): boolean => unresolved.some((row) => row.reason === reason && row.symbol === channel && row.meta?.['by'] === by);
  const marked = (key: string): boolean => edges.some((edge) => edge.type === 'emits' && edge.to === channel && edge.meta?.[key] !== undefined);
  if (said('channel-ends-apart')) return marked(NOT_REACHED_META) ? 'parted' : 'joined';
  return said('channel-ends-unsure') && marked(PERHAPS_REACHED_META) ? 'perhaps' : 'joined';
};

const orders = (graph: ProjectGraph): Outcome => outcomeOf(graph, 'channel:orders', 'transport');
const refunds = (graph: ProjectGraph): Outcome => outcomeOf(graph, 'channel:refunds', 'binding');
const noteOf = (graph: ProjectGraph): Unresolved | undefined => graph.unresolved.find(({ reason, symbol }) => reason === 'channel-ends-unsure' && symbol === 'channel:orders');

describe('two ends on two transports are parted where only calls that are no message were not followed (R254)', () => {
  it.each<[string, Change]>([
    ['nothing is changed', {}],
    ['one service is not installed', { without: ['billing/node_modules'] }],
    ['none is', { without: ['orders', 'stock', 'billing', 'screens', 'relay', 'refunds'].map((name) => `${name}/node_modules`) }],
    [
      'an answer is waited for with `subscribe`',
      {
        files: {
          'refunds/src/prices.ts':
            "import { HttpService } from '@nestjs/axios';\nexport class Prices {\n  constructor(private readonly http: HttpService) {}\n  refresh(): void {\n    this.http.get('http://prices.example.test/today').subscribe();\n    this.http.get('http://prices.example.test/now').subscribe((price) => console.log(price));\n    this.http.get('http://prices.example.test/then').subscribe({ next: (price) => console.log(price) });\n  }\n}\n",
        },
      },
    ],
    [
      'a procedure is subscribed to, and a table is read with `send`',
      {
        files: {
          'refunds/src/more.ts':
            "import { createTRPCClient } from '@trpc/client';\nimport { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';\nexport class More {\n  constructor(private readonly trpc: ReturnType<typeof createTRPCClient>, private readonly client: DynamoDBDocumentClient) {}\n  async go(sku: string): Promise<void> {\n    this.trpc.stock.changed.subscribe({ sku }, { onData: (each: unknown) => console.log(each) });\n    await this.client.send(new UpdateCommand({ TableName: sku }));\n  }\n}\n",
        },
      },
    ],
  ])('%s', async (_name, change) => {
    const graph = await graphOf(projectWith(change));
    expect([orders(graph), refunds(graph)]).toEqual(['parted', 'parted']);
  }, 60_000);
});

const IOREDIS = 'export declare class Redis {\n  publish(channel: string, message: string): Promise<number>;\n  get(key: string): Promise<string | null>;\n}\n';
const PUSH = "import { Redis } from 'ioredis';\nexport class Push {\n  private readonly redis: Redis = new Redis();\n  async go(sku: string): Promise<void> {\n    await this.redis.publish('any', sku);\n  }\n}\n";

describe('something not read that may join them keeps them joined, as a guess, and is named (R254)', () => {
  it('a publish with a library the manifest does not name', async () => {
    const graph = await graphOf(
      projectWith({
        files: { 'billing/src/push.ts': PUSH, 'billing/node_modules/ioredis/index.d.ts': IOREDIS, 'billing/node_modules/ioredis/package.json': '{ "name": "ioredis", "version": "5.0.0", "types": "index.d.ts" }' },
      }),
    );
    expect([orders(graph), refunds(graph)]).toEqual(['perhaps', 'parted']);
    expect(noteOf(graph)?.message).toContain('billing (src/push.ts:5)');
    const [published, taken] = ['emits', 'consumes'].map((type) => graph.edges.filter((edge) => edge.type === type && edge.meta?.[PERHAPS_REACHED_META] !== undefined));
    expect(published?.length).toBeGreaterThan(0);
    // Nothing else reaches the screen by the name, so its edge is a guess; the publish surely reaches `billing`.
    expect(taken?.map(({ confidence }) => confidence)).toEqual(['heuristic']);
    expect(published?.map(({ confidence }) => confidence)).toEqual(['static']);
  }, 60_000);

  it('and not a read of its store with the same library', async () => {
    const graph = await graphOf(
      projectWith({
        files: {
          'billing/src/push.ts': PUSH.replace("publish('any', sku)", 'get(sku)'),
          'billing/node_modules/ioredis/index.d.ts': IOREDIS,
          'billing/node_modules/ioredis/package.json': '{ "name": "ioredis", "version": "5.0.0", "types": "index.d.ts" }',
        },
      }),
    );
    expect(orders(graph)).toBe('parted');
  }, 60_000);

  it('a publish on a client nobody could follow, in a service that has one of the two transports, and in no other', async () => {
    const push = "export class Push {\n  async go(client: any, sku: string): Promise<void> {\n    await client.publish('any', sku);\n  }\n}\n";
    const graph = await graphOf(projectWith({ files: { 'relay/src/push.ts': push } }));
    // `relay` has Kafka and Redis; it has no RabbitMQ, on which the two ends of `refunds` are.
    expect([orders(graph), refunds(graph)]).toEqual(['perhaps', 'parted']);
    expect(noteOf(graph)?.message).toContain('client.publish');
    // `billing` has Kafka alone, and Redis may be behind what it is handed. A client of a package nobody knows is as good.
    const other = await graphOf(
      projectWith({
        files: {
          'billing/src/push.ts': "import { Client } from 'house-bus';\nexport const go = async (client: Client, sku: string): Promise<void> => {\n  await client.publish('any', sku);\n};\n",
          'billing/node_modules/house-bus/index.d.ts': 'export declare class Client {\n  publish(name: string, message: string): Promise<void>;\n}\n',
          'billing/node_modules/house-bus/package.json': '{ "name": "house-bus", "version": "1.0.0", "types": "index.d.ts" }',
        },
      }),
    );
    expect([orders(other), refunds(other)]).toEqual(['perhaps', 'parted']);
    expect(noteOf(other)?.message).toContain('client.publish of house-bus');
    expect(orders(await graphOf(projectWith({ files: { 'billing/src/push.ts': push } })))).toBe('perhaps');
    // `refunds` has RabbitMQ alone.
    const neither = await graphOf(projectWith({ files: { 'refunds/src/push.ts': push } }));
    expect([orders(neither), refunds(neither)]).toEqual(['parted', 'perhaps']);
  }, 180_000);

  it.each<[string, string]>([
    ['a method that is kept', "import { Redis } from 'ioredis';\nexport const go = async (redis: Redis, sku: string): Promise<void> => {\n  const send = redis.publish.bind(redis);\n  await send('any', sku);\n};\n"],
    ['two publishes on one line, one of them drawn', "import { Redis } from 'ioredis';\nexport const go = async (redis: Redis, name: string, sku: string): Promise<void> => {\n  await redis.publish('any', sku); await (redis as any).publish(name, sku);\n};\n"],
  ])('%s', async (_name, push) => {
    expect(orders(await graphOf(projectWith({ files: { 'relay/src/push.ts': push } })))).toBe('perhaps');
  }, 60_000);

  it('an exchange bound to another, which a service keeps with its exchanges', async () => {
    const more = "import type { Channel } from 'amqplib';\nexport const more = async (channel: Channel, name: string): Promise<void> => {\n  await channel.bindExchange('refunds-in', 'sales', 'refunds');\n  await channel.bindExchange(name, 'sales', 'refunds');\n};\n";
    const graph = await graphOf(projectWith({ files: { 'refunds/src/more.ts': more } }));
    const kept = graph.nodes.find(({ id }) => id === 'repo:refunds');
    expect(exchangeFactsOf(kept?.meta)?.between).toEqual([
      { adapter: 'nestjs-rabbitmq', from: 'sales', to: 'refunds-in' },
      { adapter: 'nestjs-rabbitmq', from: 'sales', to: null },
    ]);
    // Its queue is bound to `sales` by another key, so an exchange bound beside it brings it nothing.
    expect(refunds(graph)).toBe('parted');
  }, 60_000);

  it('a service without a reader, in a build and in each side of a comparison alike', async () => {
    const config = projectWith({ files: { 'bridge/main.go': 'package main\n' }, services: [{ name: 'bridge', repo: './bridge', type: 'go' }] });
    const compared = await graphOf(config);
    const done = spawnSync(process.execPath, [BIN, 'build', '--config', config], { encoding: 'utf8' });
    const built = JSON.parse(readFileSync(join(dirname(config), '.flowatlas', 'project-graph.json'), 'utf8')) as ProjectGraph;
    expect([orders(compared), done.stderr.includes('Error'), orders(built)]).toEqual(['perhaps', false, 'perhaps']);
    expect(noteOf(compared)?.message).toBe(noteOf(built)?.message);
    expect(noteOf(built)?.message).toContain('bridge');
  }, 120_000);
});
