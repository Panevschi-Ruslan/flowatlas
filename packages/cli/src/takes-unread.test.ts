/**
 * What is said of a consumer that takes one channel by its name and another by
 * a name that was not read (R254): the first is drawn, the second has its row,
 * and the consumer says that more may come to it.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { takesUnread } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { afterAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

const FIXTURES = resolve(import.meta.dirname, '../../../fixtures');
// Beside the fixtures, so a copy still resolves the type stubs hoisted there.
const scratch = mkdtempSync(join(FIXTURES, '.scratch-takes-unread-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const NAME = 'String(process.argv[2])';

/** Each channel with what takes it, `nothing` for one that takes none, `?` behind one that takes more than was read; and where each row of a name is. */
const takenIn = async (service: string, ...source: readonly string[]) => {
  const root = mkdtempSync(join(scratch, 'service-'));
  cpSync(join(FIXTURES, service), root, { recursive: true, filter: (path) => !/[\\/](?:src|\.flowatlas)$/.test(path) });
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/main.ts'), `${source.join('\n')}\n`);
  const { nodes, edges, unresolved } = await extractRepo({ rootDir: root, repo: 'service', registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true });
  const consumers = nodes.flatMap((node) => {
    if (node.type !== 'consumer') return [];
    const channels = edges.filter(({ type, to }) => type === 'consumes' && to === node.id).map(({ from }) => from.replace('channel:', ''));
    return (channels.length === 0 ? ['nothing'] : channels).map((channel) => `${channel}${takesUnread(node) ? ' ?' : ''}`);
  });
  const ofNames = unresolved.filter(({ reason }) => reason.startsWith('channel-') || reason === 'queue-binding-unread' || reason === 'decorator-arg-dynamic');
  return { consumers: consumers.sort(), rows: ofNames.map(({ reason, line }) => `${reason} ${line}`) };
};
const taken = (service: string, ...source: readonly string[]) => takenIn(`one-name-two-transports/${service}`, ...source);

const kafka = (...subscribing: readonly string[]) =>
  taken(
    'billing',
    "import { Kafka } from 'kafkajs';",
    "const consumer = new Kafka({ clientId: 'billing', brokers: ['localhost:9092'] }).consumer({ groupId: 'billing' });",
    'const onOrder = async (order: string): Promise<void> => void order;',
    'export const start = async (): Promise<void> => {',
    ...subscribing.map((each) => `  ${each}`),
    '  await consumer.run({ eachMessage: async ({ message }) => onOrder(String(message.value)) });',
    '};',
  );

describe('a consumer with a name that was read and one that was not', { timeout: 120_000 }, () => {
  it.each<[string, readonly string[]]>([
    ['in one list', [`await consumer.subscribe({ topics: ['quiet', ${NAME}] });`]],
    ['in one list, the other first', [`await consumer.subscribe({ topics: [${NAME}, 'quiet'] });`]],
    ['by two calls on one line', [`await consumer.subscribe({ topic: 'quiet' }); await consumer.subscribe({ topic: ${NAME} });`]],
  ])('says so %s, and has a row at the place', async (_, subscribing) => {
    expect(await kafka(...subscribing)).toEqual({ consumers: ['quiet ?'], rows: ['channel-dynamic 5'] });
  });

  it.each<[string, readonly string[], readonly string[]]>([
    ["await consumer.subscribe({ topic: '' });", ['nothing'], ['channel-dynamic 5']],
    ["await consumer.subscribe({ topics: ['', 'quiet'] });", ['quiet ?'], ['channel-dynamic 5']],
    [`await consumer.subscribe({ topics: ['', 'quiet', ${NAME}] });`, ['quiet ?'], ['channel-dynamic 5', 'channel-dynamic 5']],
    ["await consumer.subscribe({ topics: ['', /^quiet/] });", ['/^quiet/ ?'], ['channel-dynamic 5']],
  ])('takes an empty name as one that was not read: %s', async (subscribing, consumers, rows) => {
    expect(await kafka(subscribing)).toEqual({ consumers, rows });
  });

  it('takes an empty name as one that was not read on Redis, where it is subscribed to and where it is published to', async () => {
    expect(
      await taken('screens', "import { Redis } from 'ioredis';", 'const redis = new Redis();', 'export const start = async (which: boolean): Promise<void> => {', "  await redis.subscribe('', 'quiet', (message) => void message);", "  await redis.publish('', 'x');", "  await redis.publish(which ? 'loud' : '', 'x');", '};'),
    ).toEqual({ consumers: ['quiet ?'], rows: ['channel-dynamic 4', 'channel-dynamic 5', 'channel-dynamic 6'] });
  });

  it.each<[string, string, readonly string[], readonly string[]]>([
    [
      'of jobs',
      'nest-bullmq',
      ["import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';", "import type { Queue } from 'bullmq';", "@Processor('')", 'export class Mails extends WorkerHost {', "  constructor(@InjectQueue('') private readonly mails: Queue) { super(); }", '  async process(): Promise<void> {', "    await this.mails.add('send', {});", '  }', '}'],
      ['channel-dynamic 6', 'channel-dynamic 7'],
    ],
    [
      'in one process',
      'nest-event-emitter/shop',
      ["import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';", 'export class Orders {', '  constructor(private readonly bus: EventEmitter2) {}', "  @OnEvent('')", '  onOrder(): void {}', "  place(): void { this.bus.emit('', 1); }", '}'],
      ['channel-dynamic 4', 'channel-dynamic 6'],
    ],
  ])('takes an empty name as one that was not read on a bus %s', async (_, fixture, source, rows) => {
    expect(await takenIn(fixture, ...source)).toEqual({ consumers: ['nothing'], rows });
  });

  it('takes an empty name as one that was not read on a queue, and an empty key as its exchange', async () => {
    const { consumers, rows } = await taken(
      'refunds',
      "import { connect } from 'amqplib';",
      'export const start = async (): Promise<void> => {',
      "  const channel = await (await connect('amqp://localhost:5672')).createChannel();",
      "  channel.publish('sales', '', Buffer.from('x'));",
      "  channel.publish('', '', Buffer.from('x'));",
      "  channel.sendToQueue('', Buffer.from('x'));",
      "  await channel.consume('', (message) => void message);",
      '};',
    );
    expect({ consumers, rows }).toEqual({ consumers: ['nothing'], rows: ['channel-dynamic 5', 'channel-dynamic 6', 'channel-dynamic 7'] });
  });

  it('says so on Redis', async () => {
    const { consumers, rows } = await taken('screens', "import { Redis } from 'ioredis';", 'const redis = new Redis();', 'const show = (message: string): void => void message;', 'export const start = async (): Promise<void> => {', `  await redis.subscribe('quiet', ${NAME});`, "  redis.on('message', (_channel, message) => show(message));", '};');
    expect({ consumers, rows }).toEqual({ consumers: ['quiet ?'], rows: ['channel-dynamic 5'] });
  });

  const queueBound = (...binding: readonly string[]) =>
    taken(
      'refunds',
      "import { connect } from 'amqplib';",
      'const onRefund = (content: Uint8Array | undefined): void => void content;',
      'export const start = async (): Promise<void> => {',
      "  const channel = await (await connect('amqp://localhost:5672')).createChannel();",
      "  await channel.assertExchange('sales', 'direct');",
      "  await channel.assertQueue('quiet');",
      `  ${binding.map((each) => `await channel.bindQueue('quiet', ${each});`).join(' ')}`,
      "  await channel.consume('quiet', (message) => onRefund(message?.content));",
      '};',
    );

  it.each<[string, readonly string[], readonly string[]]>([
    ['by a key that was not read', [`'sales', ${NAME}`], ['quiet ?']],
    ['on an exchange and by a key neither of which was read', [`${NAME}, ${NAME}`], ['quiet ?']],
  ])('says so of a queue bound %s', async (_, binding, consumers) => {
    expect(await queueBound(...binding)).toEqual({ consumers, rows: ['queue-binding-unread 8'] });
  });

  it('says nothing of a queue bound by a key that was read, on an exchange that was not', async () => {
    expect((await queueBound(`${NAME}, 'refunded'`)).consumers.filter((each) => each.endsWith('?'))).toEqual([]);
  });

  it('says nothing where all were read, and so where none was', async () => {
    expect(await kafka("await consumer.subscribe({ topics: ['quiet', 'loud'] });")).toEqual({ consumers: ['loud', 'quiet'], rows: [] });
    expect(await kafka(`await consumer.subscribe({ topic: ${NAME} });`)).toEqual({ consumers: ['nothing'], rows: ['channel-dynamic 5'] });
  });

  describe('that is marked with a decorator', () => {
    const marked = (argument: string, ...others: readonly string[]) =>
      takenIn(
        'nest-kafka',
        "import { Controller } from '@nestjs/common';",
        "import { NestFactory } from '@nestjs/core';",
        "import { EventPattern, MessagePattern, Transport, type MicroserviceOptions } from '@nestjs/microservices';",
        `const LOUD = ['loud', 'louder']; const SOME = ['quiet', ${NAME}];`,
        '@Controller()',
        'export class Orders {',
        `  @EventPattern(${argument}) ${others.join(' ')}`,
        '  onOrder(order: string): void { void order; }',
        '}',
        'export const start = () => NestFactory.createMicroservice<MicroserviceOptions>(Orders, { transport: Transport.KAFKA });',
      );

    it.each<[string, string, readonly string[], readonly string[]]>([
      ['one name of a list was not read', `['quiet', ${NAME}]`, ['quiet ?'], ['channel-dynamic 7']],
      ['the first name of a list was not read', `[${NAME}, 'quiet']`, ['quiet ?'], ['channel-dynamic 7']],
      ['one name was not read beside a list put in', `[...LOUD, 'quiet', ${NAME}]`, ['loud ?', 'louder ?', 'quiet ?'], ['channel-dynamic 7']],
      ['a list put in was not read', `['quiet', ...process.argv]`, ['quiet ?'], ['channel-const-unresolved 7']],
      ['one name of a list a const holds was not read', 'SOME', ['quiet ?'], ['channel-dynamic 7']],
    ])('says so where %s', async (_, argument, consumers, rows) => {
      expect(await marked(argument)).toEqual({ consumers, rows });
    });

    it('says so where a second decorator names what was not read', async () => {
      expect(await marked("'quiet'", `@MessagePattern(${NAME})`)).toEqual({ consumers: ['quiet ?'], rows: ['decorator-arg-dynamic 7'] });
    });

    it('is drawn on nothing where no name was read', async () => {
      const nothing = { consumers: ['nothing'], rows: ['decorator-arg-dynamic 7'] };
      expect(await marked(NAME)).toEqual(nothing);
      expect(await marked(`[${NAME}, ${NAME}]`)).toEqual(nothing);
    });

    it.each<[string, readonly string[], readonly string[]]>([
      ["'  '", ['nothing'], ['decorator-arg-dynamic 7']],
      ["['']", ['nothing'], ['decorator-arg-dynamic 7']],
      [`['', ${NAME}]`, ['nothing'], ['decorator-arg-dynamic 7']],
      ["['quiet', '']", ['quiet ?'], ['channel-dynamic 7']],
      [`['quiet', '', ${NAME}]`, ['quiet ?'], ['channel-dynamic 7', 'channel-dynamic 7']],
    ])('takes an empty name as one that was not read: %s', async (argument, consumers, rows) => {
      expect(await marked(argument)).toEqual({ consumers, rows });
    });

    it('takes an empty name of a request as one that was not read', async () => {
      expect(await marked("'quiet'", `@MessagePattern(['', ${NAME}])`)).toEqual({ consumers: ['quiet ?'], rows: ['decorator-arg-dynamic 7'] });
    });

    it('says nothing where all were read', async () => {
      expect(await marked("['quiet', 'loud']")).toEqual({ consumers: ['loud', 'quiet'], rows: [] });
      expect(await marked("['quiet', ...LOUD]")).toEqual({ consumers: ['loud', 'louder', 'quiet'], rows: [] });
    });
  });
});
