import { matchSubscription } from '@flowatlas/core';
import { Project, SyntaxKind, type ObjectLiteralExpression, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { rabbitmq } from './adapters/index.js';
import type { ExchangeRouting } from './adapters/types.js';
import { bindingOn, bindingUnread, keyAddress, readExchangeTypes, serverBinding } from './exchanges.js';
import { readNestTransports } from './nest-transports.js';
import { readSubscribed } from './subscribed.js';

/**
 * AMQP exchanges (P411): where an exchange's type is declared, what a binding
 * on each type makes of its key, and the topic spelling through the P407
 * matcher. In-memory projects; the libraries are the few declarations the
 * reading leans on, written here.
 */
const routing = rabbitmq.subscriptionSpelling?.exchange as ExchangeRouting;

const MODULE = `
export interface RabbitMQConfig { uri: string; exchanges?: Array<{ name: string; type?: string }>; defaultExchangeType?: string }
export declare class RabbitMQModule { static forRoot(config: RabbitMQConfig): any; static forRootAsync(options: any): any }
`;
const AMQPLIB = `
export interface Channel { assertExchange(exchange: string, type: string, options?: unknown): Promise<unknown> }
`;
const FRAMEWORK = `
export declare enum Transport { TCP = 0, REDIS = 1, NATS = 2, MQTT = 3, GRPC = 4, RMQ = 5, KAFKA = 6 }
export declare const NestFactory: { createMicroservice(module: any, options?: any): any };
`;

const project = (files: Record<string, string>): SourceFile[] => {
  const made = new Project({ useInMemoryFileSystem: true, compilerOptions: { experimentalDecorators: true, moduleResolution: 2 } });
  made.createSourceFile('node_modules/@golevelup/nestjs-rabbitmq/package.json', '{ "name": "@golevelup/nestjs-rabbitmq", "types": "index.d.ts" }');
  made.createSourceFile('node_modules/@golevelup/nestjs-rabbitmq/index.d.ts', MODULE);
  made.createSourceFile('node_modules/amqplib/package.json', '{ "name": "amqplib", "types": "index.d.ts" }');
  made.createSourceFile('node_modules/amqplib/index.d.ts', AMQPLIB);
  made.createSourceFile('framework.ts', FRAMEWORK);
  return Object.entries(files).map(([name, text]) => made.createSourceFile(name, text));
};

const IMPORTS = `import { RabbitMQModule, type RabbitMQConfig } from '@golevelup/nestjs-rabbitmq';\n`;

const typesOf = (files: SourceFile[]) => Object.fromEntries(readExchangeTypes(files, routing, readNestTransports(files).servers, rabbitmq.subscriptionSpelling?.handlersOption));

describe('where an exchange is declared', () => {
  it('reads the module written in place, its entries with no type at the default type, topic unless it says otherwise', () => {
    const files = project({
      'a.ts': `${IMPORTS}RabbitMQModule.forRoot({ uri: 'amqp://x', exchanges: [{ name: 'orders', type: 'topic' }, { name: 'audit', type: 'fanout' }, { name: 'plain' }] });`,
      'b.ts': `${IMPORTS}RabbitMQModule.forRoot({ uri: 'amqp://x', defaultExchangeType: 'direct', exchanges: [{ name: 'payments' }] });`,
    });
    expect(typesOf(files)).toEqual({ orders: { type: 'topic' }, audit: { type: 'fanout' }, plain: { type: 'topic' }, payments: { type: 'direct' } });
  });

  it('follows the options through constants and imports, and reads what a factory answers', () => {
    const files = project({
      'names.ts': `export const ORDERS = 'orders';`,
      'exchanges.ts': `import { ORDERS } from './names';\nexport const EXCHANGES = [{ name: ORDERS, type: 'topic' }, { name: 'legacy', type: 'headers' }];\nexport const config = { uri: 'amqp://x', exchanges: EXCHANGES };`,
      'module.ts': `${IMPORTS}import { config } from './exchanges';\nRabbitMQModule.forRoot(config);\nRabbitMQModule.forRootAsync({ useFactory: () => ({ uri: 'amqp://x', exchanges: [{ name: 'later', type: 'fanout' }] }) });`,
    });
    expect(typesOf(files)).toEqual({ orders: { type: 'topic' }, legacy: { type: 'headers' }, later: { type: 'fanout' } });
  });

  it("reads a channel's assertExchange, and no other receiver's method of that name", () => {
    const files = project({
      'setup.ts': `import type { Channel } from 'amqplib';\nexport async function setup(channel: Channel, other: { assertExchange(a: string, b: string): void }) {\n  await channel.assertExchange('payments', 'direct');\n  other.assertExchange('elsewhere', 'fanout');\n}`,
    });
    expect(typesOf(files)).toEqual({ payments: { type: 'direct' } });
  });

  it("reads a framework server's exchange: the one it names, else its queue's where its patterns are bound, topic unless it says otherwise", () => {
    const files = project({
      'main.ts': `import { NestFactory, Transport } from './framework';\nNestFactory.createMicroservice(App, { transport: Transport.RMQ, options: { queue: 'notices', wildcards: true } });\nNestFactory.createMicroservice(App, { transport: Transport.RMQ, options: { queue: 'q', exchange: 'broadcasts', exchangeType: 'fanout' } });\nNestFactory.createMicroservice(App, { transport: Transport.RMQ, options: { queue: 'plain' } });\ndeclare const App: unknown;`,
    });
    expect(typesOf(files)).toEqual({ notices: { type: 'topic' }, broadcasts: { type: 'fanout' } });
  });

  it('says why a type is not read: written and not read, or declared two ways', () => {
    const files = project({
      'a.ts': `${IMPORTS}declare const kind: string;\nRabbitMQModule.forRoot({ uri: 'x', exchanges: [{ name: 'dynamic', type: kind }, { name: 'twice', type: 'topic' }] });`,
      'b.ts': `${IMPORTS}RabbitMQModule.forRoot({ uri: 'x', exchanges: [{ name: 'twice', type: 'fanout' }] });`,
    });
    expect(typesOf(files)).toEqual({
      dynamic: { why: 'its type is kind, which is not read' },
      twice: { why: 'it is declared as fanout and topic' },
    });
  });
});

describe('what a binding makes of its key', () => {
  const types = new Map([
    ['orders', { type: 'topic' }],
    ['payments', { type: 'direct' }],
    ['audit', { type: 'fanout' }],
    ['legacy', { type: 'headers' }],
    ['delayed', { type: 'x-delayed-message' }],
    ['dynamic', { why: 'its type is kind, which is not read' }],
  ]);

  it('reads it by the exchange type: a pattern on topic, a name on direct, nothing on fanout, the headers on headers', () => {
    expect(bindingOn('orders', types, routing)).toEqual({ route: 'pattern', exchange: 'orders', bound: { exchange: 'orders' } });
    expect(bindingOn('payments', types, routing)).toEqual({ route: 'exact', exchange: 'payments' });
    expect(bindingOn('audit', types, routing)).toEqual({ route: 'every', exchange: 'audit' });
    expect(bindingOn('legacy', types, routing)).toEqual({ route: 'headers', exchange: 'legacy' });
  });

  it('guesses a pattern, saying why, where the type is not read or is one this does not read', () => {
    expect(bindingOn('stock', types, routing)).toEqual({
      route: 'pattern',
      exchange: 'stock',
      bound: { exchange: 'stock', assumed: 'the type of the exchange stock is not read: it is declared nowhere this reads' },
      // Declared nowhere here: another service may say its type (R201).
      undeclared: 'stock',
    });
    expect(bindingOn('dynamic', types, routing)).toMatchObject({ bound: { assumed: 'the type of the exchange dynamic is not read: its type is kind, which is not read' } });
    // Declared here with a type not read: a reason of this repository's own, no other service's to settle.
    expect(bindingOn('dynamic', types, routing)).not.toHaveProperty('undeclared');
    // An exchange written and not read is said apart from one not written: the consumer then carries exchange: null (R201).
    expect(bindingUnread('why', true)).toMatchObject({ route: 'pattern', exchangeUnread: true });
    expect(bindingUnread('why')).not.toHaveProperty('exchangeUnread');
    expect(bindingOn('delayed', types, routing)).toMatchObject({ bound: { assumed: 'the exchange delayed is of the type x-delayed-message, which routes in a way this does not read' } });
  });

  it("reads a framework server's handlers by whether patterns are on and the exchange type its options name", () => {
    const server = routing.server!;
    const options = (text: string): ObjectLiteralExpression[] => [
      project({ 'o.ts': `declare const kind: string;\nexport const o = ${text};` })[0]!.getFirstDescendantByKindOrThrow(SyntaxKind.ObjectLiteralExpression),
    ];
    // On (P409 read `wildcards: true`): a pattern by the framework's dispatch, `#` last.
    expect(serverBinding({}, options(`{ queue: 'q', wildcards: true }`), server, routing)).toEqual({ route: 'pattern', bound: { manyAt: 'end' } });
    expect(serverBinding({}, options(`{ queue: 'q', wildcards: true, exchangeType: 'fanout' }`), server, routing)).toEqual({ route: 'pattern', bound: { manyAt: 'end' } });
    // A direct exchange compares the bound keys whole.
    expect(serverBinding({}, options(`{ queue: 'q', wildcards: true, exchangeType: 'direct' }`), server, routing)).toEqual({ route: 'exact' });
    // Off, or not written: a name.
    expect(serverBinding({ off: true }, options(`{ queue: 'q' }`), server, routing)).toEqual({ route: 'exact' });
    // Taken as on, saying why; an exchange type not read is said too.
    expect(serverBinding({ assumed: 'not read' }, [], server, routing)).toEqual({ route: 'pattern', bound: { assumed: 'not read', manyAt: 'end' } });
    expect(serverBinding({}, options(`{ queue: 'q', wildcards: true, exchangeType: kind }`), server, routing)).toEqual({
      route: 'pattern',
      bound: { assumed: "the server's exchangeType option is not read", manyAt: 'end' },
    });
  });

  it('an empty key names the exchange, and nothing where both are empty', () => {
    expect(keyAddress('order.created', 'orders')).toBe('order.created');
    expect(keyAddress('', 'audit')).toBe('audit');
    expect(keyAddress('', '')).toBeUndefined();
    expect(keyAddress(' ', null)).toBeUndefined();
  });
});

describe('a topic binding key', () => {
  const read = (key: string, bound: Parameters<typeof readSubscribed>[3] = { exchange: 'orders' }) =>
    readSubscribed(rabbitmq.subscriptionSpelling, key, rabbitmq.name, bound);

  it('is a pattern scoped to its exchange where a word is * or #', () => {
    expect(read('order.*').pattern).toMatchObject({ kind: 'segments', text: 'order.*', delimiter: '.', one: '*', many: '#', manyAt: 'anywhere', manyMayBeEmpty: true, scope: { adapter: 'nestjs-rabbitmq', exchange: 'orders' } });
    expect(read('order.created').pattern).toBeUndefined();
    expect(read('order*').pattern).toBeUndefined();
    // A word not read is `${…}` (R183), no wildcard: a name; a wildcard the code wrote beside it, a pattern not read.
    expect(read('order.${…}')).toEqual({ name: 'order.${…}' });
    expect(read('order.${…}.#')).toEqual({ name: 'order.${…}.#', unread: true });
    expect(read('stock.*', { exchange: 'stock', assumed: 'not read' }).pattern).toMatchObject({ assumed: 'not read', scope: { exchange: 'stock' } });
  });

  it('selects by the topic rules: * one word, # zero or more words anywhere', () => {
    const word = read('order.*').pattern!;
    const rest = read('order.#').pattern!;
    const all = read('#').pattern!;
    const middle = read('*.eu.#').pattern!;
    const created = read('*.created').pattern!;
    expect(matchSubscription('order.created', word)).toMatchObject({ matches: true });
    expect(matchSubscription('order.eu.shipped', word)).toEqual({ matches: false });
    expect(matchSubscription('order', rest)).toMatchObject({ matches: true });
    expect(matchSubscription('order.eu.shipped', rest)).toMatchObject({ matches: true });
    expect(matchSubscription('anything.at.all', all)).toMatchObject({ matches: true });
    expect(matchSubscription('order.eu', middle)).toMatchObject({ matches: true });
    expect(matchSubscription('order.eu.shipped.late', middle)).toMatchObject({ matches: true });
    expect(matchSubscription('order.created', created)).toMatchObject({ matches: true });
    expect(matchSubscription('payment.created', created)).toMatchObject({ matches: true });
    expect(matchSubscription('order.created.late', created)).toEqual({ matches: false });
  });

  it("is read with the framework's own dispatch where it has one: # last only", () => {
    const end = read('notice.#', { manyAt: 'end' }).pattern!;
    expect(end).toMatchObject({ manyAt: 'end', scope: { adapter: 'nestjs-rabbitmq' } });
    expect(end.scope).not.toHaveProperty('exchange');
    expect(matchSubscription('notice.eu.sent', end)).toMatchObject({ matches: true });
  });
});
