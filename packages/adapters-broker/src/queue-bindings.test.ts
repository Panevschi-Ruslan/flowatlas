import { Project, SyntaxKind, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { rabbitmq } from './adapters/index.js';
import type { ExchangeRouting } from './adapters/types.js';
import { bindingOn, readExchangeTypes } from './exchanges.js';
import { bindingsOf, queueOf, queueSaid, readExchangeBindings, readQueueBindings, type QueueBinding } from './queue-bindings.js';

/**
 * A queue's bindings to exchanges on a plain AMQP channel (P417): which
 * `bindQueue` calls are read, how a consumer's queue is matched to them - by
 * its name, or by the variable holding a name the broker chooses - and what
 * each binding makes of its key by the exchange's type. In-memory projects;
 * the library is the few declarations the reading leans on, written here.
 */
const routing = rabbitmq.subscriptionSpelling?.exchange as ExchangeRouting;

const AMQPLIB = `
export namespace Replies { export interface AssertQueue { queue: string; messageCount: number } }
export interface Channel {
  assertExchange(exchange: string, type: string, options?: unknown): Promise<unknown>;
  assertQueue(queue: string, options?: unknown): Promise<Replies.AssertQueue>;
  bindQueue(queue: string, source: string, pattern: string): Promise<unknown>;
  consume(queue: string, onMessage: (message: unknown) => void): Promise<unknown>;
}
`;

const project = (files: Record<string, string>): SourceFile[] => {
  const made = new Project({ useInMemoryFileSystem: true, compilerOptions: { moduleResolution: 2 } });
  made.createSourceFile('node_modules/amqplib/package.json', '{ "name": "amqplib", "types": "index.d.ts" }');
  made.createSourceFile('node_modules/amqplib/index.d.ts', AMQPLIB);
  return Object.entries(files).map(([name, text]) => made.createSourceFile(name, text));
};

const IMPORTS = `import type { Channel } from 'amqplib';\n`;

/** Each binding as a line: queue, exchange, key - a part not read in brackets. */
const said = (bindings: readonly QueueBinding[]): string[] =>
  bindings.map(
    (each) =>
      `${each.queue === undefined ? `[${each.queueText}]` : 'name' in each.queue ? each.queue.name : `<${each.queueText}>`} ${each.exchange ?? `[${each.exchangeText}]`} ${each.key ?? `[${each.keyText}]`}`,
  );

/** The queue the consume call in a file names. */
const consumedIn = (file: SourceFile) => {
  const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText().endsWith('.consume'));
  return queueOf(call?.getArguments()[0], routing);
};

describe('the bindings of a queue (P417)', () => {
  it('reads bindQueue on a channel, the key through a constant, and no other receiver of that name', () => {
    const [file] = project({
      'worker.ts': `${IMPORTS}const DELAYED = 'shipment.*.delayed';
export async function start(channel: Channel, other: { bindQueue(a: string, b: string, c: string): void }) {
  await channel.bindQueue('updates', 'shipments', DELAYED);
  await channel.bindQueue('updates', 'carriers', 'carrier.assigned');
  other.bindQueue('updates', 'elsewhere', 'x');
}`,
    });
    expect(said(readQueueBindings([file!], routing))).toEqual(['updates shipments shipment.*.delayed', 'updates carriers carrier.assigned']);
  });

  it('reads which exchange is bound to which, and that a list of them is there (R254)', () => {
    const files = project({
      'setup.ts': `const PAID = 'paid';
export async function setup(channel: any, name: string) {
  await channel.bindExchange(PAID, 'orders', 'order.paid');
  await channel.bindExchange(name, 'orders', '#');
}`,
      'app.module.ts': `export const options = { exchangeBindings: [{ source: 'orders', destination: 'paid', pattern: '#' }] };`,
      'other.ts': `export const bindings = ['bindExchange'];`,
    });
    expect(readExchangeBindings(files, routing)).toEqual([
      { from: 'orders', to: 'paid' },
      { from: 'orders', to: null },
      { from: null, to: null },
    ]);
  });

  it('joins a queue read by its name to every binding of that name, wherever in the repository it is written', () => {
    const files = project({
      'setup.ts': `${IMPORTS}export async function setup(channel: Channel) { await channel.bindQueue('updates', 'shipments', 'shipment.#'); }`,
      'worker.ts': `${IMPORTS}export class Worker { async start(channel: Channel) { await channel.consume('updates', () => undefined); } }`,
    });
    const bindings = readQueueBindings(files, routing);
    expect(said(bindingsOf(bindings, consumedIn(files[1]!)))).toEqual(['updates shipments shipment.#']);
  });

  it("reads the name assertQueue answers, and matches a name the broker chooses by the variable holding it", () => {
    const [file] = project({
      'worker.ts': `${IMPORTS}export class Worker {
  async named(channel: Channel) {
    const q = await channel.assertQueue('jobs');
    await channel.bindQueue(q.queue, 'work', 'job.*');
  }
  async chosen(channel: Channel) {
    const { queue } = await channel.assertQueue('', { exclusive: true });
    await channel.bindQueue(queue, 'broadcasts', '');
    await channel.consume(queue, () => undefined);
  }
}`,
    });
    const bindings = readQueueBindings([file!], routing);
    expect(said(bindings)).toEqual(['jobs work job.*', '<queue> broadcasts ']);
    const consumed = consumedIn(file!);
    expect(consumed).toMatchObject({ chosenByBroker: true });
    expect(said(bindingsOf(bindings, consumed))).toEqual(['<queue> broadcasts ']);
    expect(queueSaid(consumed, 'queue')).toBe('queue (a name the broker chooses)');
  });

  it('never joins a binding in another class whose queue is not read: the variable is another', () => {
    const [file] = project({
      'worker.ts': `${IMPORTS}export class Tap {
  constructor(private readonly channel: Channel, private readonly queue: string) {}
  async bind() { await this.channel.bindQueue(this.queue, 'shipments', '#'); }
}
export class Worker {
  constructor(private readonly channel: Channel, private readonly queue: string) {}
  async start() { await this.channel.consume(this.queue, () => undefined); }
}`,
    });
    const bindings = readQueueBindings([file!], routing);
    expect(said(bindings)).toEqual(['<this.queue> shipments #']);
    expect(bindingsOf(bindings, consumedIn(file!))).toEqual([]);
  });

  it('keeps an exchange or a key not read as not read', () => {
    const [file] = project({
      'worker.ts': `${IMPORTS}declare const settings: { exchange: string; key: string };
export async function start(channel: Channel) {
  await channel.bindQueue('updates', settings.exchange, 'a.b');
  await channel.bindQueue('updates', 'shipments', settings.key);
}`,
    });
    expect(said(readQueueBindings([file!], routing))).toEqual(['updates [settings.exchange] a.b', 'updates shipments [settings.key]']);
  });

  it("reads each binding by its exchange's type: a pattern on topic, a name on direct, every publish on fanout", () => {
    const files = project({
      'worker.ts': `${IMPORTS}export async function start(channel: Channel) {
  await channel.assertExchange('shipments', 'topic');
  await channel.assertExchange('carriers', 'direct');
  await channel.assertExchange('broadcasts', 'fanout');
}`,
    });
    const types = readExchangeTypes(files, routing);
    expect(bindingOn('shipments', types, routing)).toEqual({ route: 'pattern', exchange: 'shipments', bound: { exchange: 'shipments' } });
    expect(bindingOn('carriers', types, routing)).toEqual({ route: 'exact', exchange: 'carriers' });
    expect(bindingOn('broadcasts', types, routing)).toEqual({ route: 'every', exchange: 'broadcasts' });
  });
});
