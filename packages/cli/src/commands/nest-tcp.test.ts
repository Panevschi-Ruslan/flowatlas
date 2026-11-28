import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { GraphNode, ProjectGraph, RepoGraph } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runExtract } from './extract.js';

/**
 * The framework's TCP transport read as its own (R185): a microservice or a
 * client on `Transport.TCP`, or on no transport written - the framework's
 * default - is drawn under `nestjs-tcp`, its channels the handlers' patterns
 * (`channel`, never a broker's `topic`); Kafka reads only what is registered
 * with `Transport.KAFKA`. Read end to end over `fixtures/nest-tcp`, copied
 * beside the fixtures so the packages hoisted there still resolve, and over
 * copies of its calculator with the microservice made another way.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const FIXED = '2026-01-01T00:00:00.000Z';
const scratch = mkdtempSync(join(ROOT, 'fixtures', '.scratch-nest-tcp-'));
const copy = (name: string): string => {
  const to = join(scratch, name);
  cpSync(join(ROOT, 'fixtures', name), to, { recursive: true, filter: (from) => !from.split(sep).includes('.flowatlas') });
  return to;
};

/** The calculator again, its `main.ts` making the microservice as given. */
const calculatorWith = async (name: string, main: string | undefined): Promise<RepoGraph> => {
  const repo = join(scratch, name);
  cpSync(join(scratch, 'nest-tcp', 'calculator'), repo, { recursive: true });
  if (main === undefined) rmSync(join(repo, 'src', 'main.ts'));
  else writeFileSync(join(repo, 'src', 'main.ts'), main);
  return (await runExtract(repo, { out: '.flowatlas' })).graph;
};

const bootstrap = (options: string, declare = ''): string => `import { NestFactory } from '@nestjs/core';
import { type MicroserviceOptions, Transport } from '@nestjs/microservices';
import { AppModule } from './app.module';
${declare}
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createMicroservice<MicroserviceOptions>(AppModule${options});
  await app.listen();
}
void bootstrap();
`;

let project: ProjectGraph;
let noOptions: RepoGraph;
let kafka: RepoGraph;
let unread: RepoGraph;
let none: RepoGraph;
let kafkaClient: RepoGraph;

beforeAll(async () => {
  project = (await buildProject({ config: join(copy('nest-tcp'), 'flowatlas.config.json'), builtAt: FIXED })).project;
  noOptions = await calculatorWith('no-options', bootstrap(''));
  kafka = await calculatorWith('kafka', bootstrap(', { transport: Transport.KAFKA, options: { client: { brokers: [] } } }'));
  unread = await calculatorWith('unread', bootstrap(', { transport: settings.transport }', 'declare const settings: { transport: Transport.TCP | Transport.KAFKA };'));
  none = await calculatorWith('none', undefined);
  // The billing service, its `MATH` client registered with Transport.KAFKA.
  const billing = join(scratch, 'kafka-client');
  cpSync(join(scratch, 'nest-tcp', 'billing'), billing, { recursive: true });
  const module = join(billing, 'src', 'app.module.ts');
  writeFileSync(module, readFileSync(module, 'utf8').replace("transport: Transport.TCP, options: { host: 'localhost', port: 4010 }", 'transport: Transport.KAFKA'));
  kafkaClient = (await runExtract(billing, { out: '.flowatlas' })).graph;
}, 180_000);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const byLabel = (graph: { nodes: GraphNode[] }, type: string, label: string): GraphNode | undefined =>
  graph.nodes.find((each) => each.type === type && each.label === label);
const adapterOf = (graph: { nodes: GraphNode[] }, label: string): unknown => byLabel(graph, 'consumer', label)?.meta?.['adapter'];
const transportRows = (graph: RepoGraph | ProjectGraph) => graph.unresolved.filter((row) => row.reason === 'nest-transport-unread');

describe('a microservice and its clients on TCP (R185)', () => {
  it('draws a client on Transport.TCP and one on no transport under nestjs-tcp, joined to the TCP handlers by their patterns', () => {
    const producers = project.nodes.filter((each) => each.type === 'producer');
    expect(producers.map((each) => [each.meta?.['method'], each.meta?.['adapter']]).sort()).toEqual([
      ['emit', 'nestjs-tcp'],
      ['send', 'nestjs-tcp'],
    ]);
    expect(adapterOf(project, 'MathController.sum')).toBe('nestjs-tcp');
    expect(adapterOf(project, 'MathController.onInvoice')).toBe('nestjs-tcp');
    const joined = (channel: string): string[] =>
      project.edges.filter((edge) => edge.type === 'consumes' && edge.from === channel).map((edge) => edge.to);
    expect(joined('channel:{"cmd":"sum"}')).toEqual(['consumer:calculator#src/math/math.controller.ts:MathController.sum']);
    expect(joined('channel:invoice_created')).toEqual(['consumer:calculator#src/math/math.controller.ts:MathController.onInvoice']);
    expect(project.edges.some((edge) => edge.type === 'emits' && edge.to === 'channel:{"cmd":"sum"}')).toBe(true);
  });

  it('draws the patterns as channels, not broker topics, and nothing under Kafka', () => {
    const channels = project.nodes.filter((each) => each.type === 'channel');
    expect(channels.map((each) => [each.id, each.meta?.['channelKind']]).sort()).toEqual([
      ['channel:invoice_created', 'channel'],
      ['channel:{"cmd":"sum"}', 'channel'],
    ]);
    expect(project.nodes.some((each) => each.meta?.['adapter'] === 'nestjs-kafka')).toBe(false);
    expect(transportRows(project)).toEqual([]);
  });

  it('reads the handlers of a microservice made with no options under nestjs-tcp, saying nothing', () => {
    expect(adapterOf(noOptions, 'MathController.sum')).toBe('nestjs-tcp');
    expect(transportRows(noOptions)).toEqual([]);
  });

  it('reads the handlers of a Transport.KAFKA microservice under Kafka, with no Kafka package in the manifest', () => {
    expect(adapterOf(kafka, 'MathController.sum')).toBe('nestjs-kafka');
    expect(adapterOf(kafka, 'MathController.onInvoice')).toBe('nestjs-kafka');
    expect(kafka.nodes.find((each) => each.id === 'channel:invoice_created')?.meta?.['channelKind']).toBe('topic');
  });

  it('reads a client registered with Transport.KAFKA under Kafka, and the one on no transport under TCP', () => {
    const producers = kafkaClient.nodes.filter((each) => each.type === 'producer');
    expect(producers.map((each) => [each.meta?.['method'], each.meta?.['adapter']]).sort()).toEqual([
      ['emit', 'nestjs-tcp'],
      ['send', 'nestjs-kafka'],
    ]);
  });

  it('reads a transport written and not read under TCP, and says so even with no other transport in play', () => {
    expect(adapterOf(unread, 'MathController.sum')).toBe('nestjs-tcp');
    const rows = transportRows(unread);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ level: 'info' });
    expect(rows[0]?.message).toContain('settings.transport');
    expect(rows[0]?.message).toContain('it is read under nestjs-tcp, the transport the framework takes where none is written');
  });

  it('reads handlers whose microservice is not read at all under TCP, the default, saying nothing', () => {
    expect(adapterOf(none, 'MathController.sum')).toBe('nestjs-tcp');
    expect(transportRows(none)).toEqual([]);
  });
});
