import { GraphBuilder, messageCallKey, nameMark, type GraphNode, type MessageCallsUnread } from '@flowatlas/core';
import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { noteUnreadMessages, transportsOfPackage } from './unread-messages.js';

/** What may be a message in a service and is drawn by nobody (R254). */

const REPO = '/repo';

const callsIn = (text: string, packages: Readonly<Record<string, string>>, installed: Readonly<Record<string, string>>, file = 'src/app.ts'): GraphBuilder => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true, moduleResolution: 100, module: 99, jsx: 1 } });
  for (const [name, types] of Object.entries(packages)) {
    project.createSourceFile(`${REPO}/node_modules/${name}/index.d.ts`, types);
    project.getFileSystem().writeFileSync(`${REPO}/node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.0.0', types: 'index.d.ts' }));
  }
  project.createSourceFile(`${REPO}/${file}`, text);
  const builder = new GraphBuilder({ repo: 'shop' });
  noteUnreadMessages({ builder, project, repoDir: REPO, pkg: { dependencies: { ...installed } }, fileOf: (node) => node.getSourceFile().getFilePath().slice(REPO.length + 1) });
  return builder;
};

/** Of a service that installs a client of NATS, unless it says what it does. */
const noted = (text: string, packages: Readonly<Record<string, string>> = {}, drawn: readonly GraphNode[] = [], installed: Readonly<Record<string, string>> = { nats: '2.0.0' }, file?: string): readonly MessageCallsUnread[] =>
  callsIn(text, packages, installed, file).messageCalls.unread(drawn, []);
const transportsOf = (text: string, installed: Readonly<Record<string, string>>) => callsIn(text, {}, installed).messageCalls.stats([], []).messageTransports;

const REDIS = { ioredis: 'export declare class Redis { publish(channel: string, message: string): Promise<number>; subscribe(...channels: string[]): Promise<number>; get(key: string): Promise<string>; on(event: string, handler: () => void): this; }' };
const client = (call: string): string => `import { Redis } from 'ioredis';\nconst redis = new Redis();\nexport const go = (id: string) => redis.${call};\n`;

describe('a call into a package that names two transports and a channel (R254)', () => {
  const bridges = (text: string, packages = {}) => callsIn(text, packages, {}).messageCalls.stats([], []).messageBridges;
  const IMPORT = "import { bridge, Relay } from 'house-relay';\n";

  it('is kept with both and a mark of each name, called or made, by a name or by an address', () => {
    expect(bridges(`${IMPORT}bridge({ from: 'kafka', to: 'redis', topics: ['stock', 'orders'] });\n`)).toEqual([
      { package: 'house-relay', file: 'src/app.ts', line: 2, call: 'bridge', transports: ['nestjs-kafka', 'redis-pubsub'], nameMarks: ['stock', 'orders'].map(nameMark).sort() },
    ]);
    expect(bridges(`${IMPORT}const relay = new Relay();\nrelay.carry('stock-in', { from: { url: 'amqp://broker' }, to: { url: 'nats://bus' }, queue: 'stock' });\n`)).toMatchObject([{ call: 'relay.carry', transports: ['nats', 'nestjs-rabbitmq'], nameMarks: [nameMark('stock')] }]);
  });

  it('keeps no text it is handed, since one under the name of a channel may be a password too', () => {
    const kept = JSON.stringify(bridges(`${IMPORT}bridge('loose', { from: 'kafka', to: 'redis://user:hunter2@store', password: 'hunter2', topic: 'stock', event: 'hunter3' });\nnew Relay({ password: 'hunter2' }).run({ from: 'kafka', to: 'redis', topic: 'stock' });\n`));
    expect(kept).toContain("new Relay({ password: '…' }).run");
    expect(kept).not.toMatch(/hunter|loose|store|stock/);
  });

  it.each<[string, string]>([
    ['one transport', `${IMPORT}bridge({ from: 'kafka', to: 'kafka', topic: 'stock' });\n`],
    ['no channel', `${IMPORT}bridge(['kafka', 'redis']);\n`],
    ['a function of the service', "const bridge = (of: object) => of;\nbridge({ from: 'kafka', to: 'redis', topic: 'stock' });\n"],
  ])('is none with %s', (_, text) => {
    expect(bridges(text)).toBeUndefined();
  });
});

it('of calls alike, the first three are named and each other has a key of its own (R254)', () => {
  const many = (...names: string[]) => noted(`export const go = (${names.map((name) => `${name}: any`).join(', ')}) => [\n${names.map((name) => `  ${name}.publish('stock', 1),`).join('\n')}\n];\n`)[0]!;
  const [four, other] = [many('a', 'b', 'c', 'd'), many('a', 'b', 'c', 'e')];
  expect([four.calls, four.at.map(({ call }) => call)]).toEqual([4, ['a.publish', 'b.publish', 'c.publish']]);
  expect(four.others).toEqual([messageCallKey({ file: 'src/app.ts', call: 'd.publish' })]);
  expect(other.others).not.toEqual(four.others);
  expect(many('a', 'b', 'c')).not.toHaveProperty('others');
});

describe('a call that may be a message (R254)', () => {
  it('is noted with its library, the transport of it and its end, whatever the manifest names', () => {
    expect(noted(client("publish('stock', id)"), REDIS)).toEqual([{ end: 'publish', package: 'ioredis', transport: 'redis-pubsub', calls: 1, at: [{ file: 'src/app.ts', line: 3, call: 'redis.publish' }] }]);
    expect(noted(client("subscribe('stock')"), REDIS)).toMatchObject([{ end: 'subscribe', transport: 'redis-pubsub' }]);
  });

  it('is not one of the library that moves no message, or says something of the client itself', () => {
    expect(noted(client('get(id)'), REDIS)).toEqual([]);
    expect(noted(client("on('error', () => {})"), REDIS)).toEqual([]);
  });

  it('is on no one transport where nobody knows what it is called on', () => {
    expect(noted("export const go = (client: any) => client.publish('stock', 1);\n")).toMatchObject([{ end: 'publish', calls: 1 }]);
    expect(noted("export const go = (client: any) => client.publish('stock', 1);\n")[0]).not.toHaveProperty('transport');
  });

  it('is none where an end is drawn at it, and is one beside another that is drawn on its line', () => {
    const text = client("publish('stock', id)");
    const drawnAt = (column: number): GraphNode => ({ id: `producer:shop#src/app.ts:3:${column}`, type: 'producer', label: 'stock', repo: 'shop', file: 'src/app.ts', line: 3 });
    const column = text.split('\n')[2]!.indexOf('redis.publish') + 1;
    expect(noted(text, REDIS, [drawnAt(column)])).toEqual([]);
    expect(noted(text, REDIS, [drawnAt(1)])).toHaveLength(1);
    const two = "import { Redis } from 'ioredis';\nconst redis = new Redis();\nexport const go = (out: any, id: string) => [redis.publish('stock', id), out.publish(id)];\n";
    expect(noted(two, REDIS, [drawnAt(two.split('\n')[2]!.indexOf('redis.publish') + 1)])).toMatchObject([{ calls: 1, at: [{ call: 'out.publish' }] }]);
  });

  it('that subscribes is none where there are as many consumers as calls on its line, and all of them are ones where there are fewer', () => {
    const consumer = (name: string): GraphNode => ({ id: `consumer:shop#src/app.ts:${name}`, type: 'consumer', label: name, repo: 'shop', file: 'src/app.ts', line: 3 });
    const two = client("subscribe('stock') && redis.subscribe(id)");
    expect(noted(two, REDIS, [consumer('one'), consumer('two')])).toEqual([]);
    expect(noted(two, REDIS, [consumer('one')])).toMatchObject([{ calls: 2 }]);
  });

  it.each<[string, string]>([
    ['a method of the service', "class Bus { publish(name: string) { void name; } }\nexport const go = (bus: Bus) => bus.publish('stock');\n"],
    ['a request waited for', 'export const go = (request: any) => request.subscribe();\n'],
    ['a value followed with a function', 'export const go = (price: any) => price.subscribe((next: number) => next);\n'],
    ['a value followed with an observer', 'export const go = (price: any) => price.subscribe({ next: () => {} });\n'],
    ['a component that says it was closed', "export const go = (component: any) => component.emit('closed');\n"],
    ['an answer that is sent','export const go = (response: any) => response.send({ ok: true });\n'],
    ['a command to a store', "export const go = (client: any) => client.send(new PutItemCommand({}));\ndeclare class PutItemCommand { constructor(input: object); }\n"],
  ])('is none where it is %s', (_, text) => {
    expect(noted(text)).toEqual([]);
  });

  const inScreen = (text: string): number => noted(text, {}, [], undefined, 'src/card.tsx').reduce((sum, { calls }) => sum + calls, 0);

  it.each([
    'export const Card = (props: any) => <button onClick={() => props.publish(1)} />;\n',
    'export const Card = (props: any) => <button onClick={props.publish} />;\n',
    'export function Card(props: any) { props.publish(1); return props.open ? <b /> : null; }\n',
    'export default (props: any) => <button onClick={() => props.publish(1)} />;\n',
    'declare const memo: any; export const card = memo((props: any) => <button onClick={() => props.publish(1)} />);\n',
    'declare class Component { props: any } export class Card extends Component { go() { this.props.publish(1); } render() { return <b />; } }\n',
  ])('is none of what a component is handed: what hands it over is asked where it does: %s', (text) => {
    expect(inScreen(text)).toBe(0);
  });

  it.each([
    'export const Card = (props: any) => <button onClick={() => props.client.publish(1)} />;\n',
    'declare const Card: any; export const page = (client: any) => <Card publish={client.publish} />;\n',
    // Called so, and handed to no component.
    "export const go = (props: any, topic: string) => props.publish(topic, 1);\n",
    "export const Card = (id: string, props: any) => { props.publish(id, 1); return <b />; };\n",
    "export const Go = (props: any) => { props.publish('stock', 1); const draw = () => <b />; void draw; };\n",
    "export const Rows = (rows: any[]) => <ul>{rows.map((props: any) => <li onClick={() => props.publish('stock', 1)} />)}</ul>;\n",
    "declare const props: any; export const Card = () => <button onClick={() => props.publish('stock', 1)} />;\n",
    "export class Card { props: any; go() { this.props.publish('stock', 1); } }\n",
  ])('is one of anything else that is called so: %s', (text) => {
    expect(inScreen(text)).toBe(1);
  });

  it('is none with nothing in it only where a class of the service shows what is called', () => {
    expect(noted('class Article { publish() {} }\nexport const go = (article: Article) => article.publish();\n')).toEqual([]);
    expect(noted('abstract class Article { abstract publish(): void }\nclass Page extends Article { publish() {} }\nexport const go = (article: Article) => { void Page; article.publish(); };\n')).toEqual([]);
    // A class called so, and nothing that says it is that one.
    expect(noted('class Article { publish() {} }\nexport const go = (article: any) => { void Article; article.publish(); };\n')).toHaveLength(1);
    expect(noted("class Article { publish() {} }\nexport const go = (envelope: any) => { void Article; envelope.to('stock').body(1).publish(); };\n")).toHaveLength(1);
    // Whoever is behind it may be a client.
    expect(noted('interface Outgoing { publish(): void }\nexport const go = (outgoing: Outgoing) => outgoing.publish();\n')).toHaveLength(1);
    expect(noted('abstract class Outgoing { abstract publish(): void }\nexport const go = (outgoing: Outgoing) => outgoing.publish();\n')).toHaveLength(1);
  });

  it('is kept without a value that is written in what it is on', () => {
    const texts = (call: string, file?: string): string => JSON.stringify(noted(`declare const open: any;\nexport const go = () => ${call};\n`, {}, [], undefined, file));
    expect(texts("open({ password: 'hunter2' }).publish('stock', 1)")).toContain("open({ password: '…' }).publish");
    expect(texts("open(<p>don't hunter2</p>, 'hunter2').publish('stock', 1)", 'src/a.tsx')).toContain("open(<…>, '…').publish");
    expect(texts("open('hunter2')['publish']('stock', 1)")).toContain("open('…')['publish']");
    expect(JSON.stringify(noted("declare const open: any;\nconst { publish } = open('hunter2', 12345);\nexport { publish };\n"))).toContain("{ publish } = open('…', …)");
  });

  it.each<[string, (value: string) => string]>([
    ['a text', (value) => `open('${value}').publish('a', 1)`],
    ['a piece of a screen', (value) => `open(<p>${value}</p>).publish('a', 1)`],
    ['what a method is taken out of', (value) => `{ const { publish } = open('${value}'); return publish; }`],
  ])('has a mark of the value that is left out, by which another is told: %s', (_, call) => {
    const markOf = (value: string): unknown => /"valuesMark":"([0-9a-f]{2})"/.exec(JSON.stringify(noted(`declare const open: any;\nexport const go = () => ${call(value)};\n`, {}, [], undefined, 'src/a.tsx')))?.[1];
    expect(markOf('stock')).toBeDefined();
    expect(markOf('stock')).not.toBe(markOf('prices'));
  });

  it('is one on what is called a component where it has a payload, or on anything else', () => {
    expect(noted("export const go = (component: any, id: string) => component.emit('stock', id);\n")).toHaveLength(1);
    expect(noted("export const go = (out: any) => out.emit('stock');\n")).toHaveLength(1);
  });

  it('says of a library of several transports that it is one, and of a package nobody knows nothing', () => {
    const calls = (from: string) => noted(`import { Client } from '${from}';\nexport const go = (client: Client) => client.emit('stock', 1);\n`, { [from]: 'export declare class Client { emit(name: string, value: unknown): void; }' });
    expect(calls('@nestjs/microservices')).toMatchObject([{ package: '@nestjs/microservices', transport: '*' }]);
    const [other] = calls('house-bus');
    expect(other).toMatchObject({ package: 'house-bus' });
    expect(other).not.toHaveProperty('transport');
  });

  it.each([
    ['kafkajs', ['nestjs-kafka']],
    ['pg-boss', ['*']],
    ['@nestjs/microservices', ['*']],
    ['express', []],
  ])('says what a package may carry a message on: %s', (name, transports) => {
    expect(transportsOfPackage(name)).toEqual(transports);
  });

  it('is none of a library known to carry none', () => {
    const packages = { rxjs: 'export declare class Subject { subscribe(to: string): void; }' };
    expect(noted("import { Subject } from 'rxjs';\nexport const go = (subject: Subject) => subject.subscribe('stock');\n", packages)).toEqual([]);
  });

  it('is one that moves a message by a command', () => {
    expect(noted('export const go = (client: any) => client.send(new SendMessageCommand({}));\ndeclare class SendMessageCommand { constructor(input: object); }\n')).toHaveLength(1);
  });

  it('takes a message where the command does', () => {
    expect(noted('export const go = (client: any) => client.send(new ReceiveMessageCommand({}));\ndeclare class ReceiveMessageCommand { constructor(input: object); }\n')).toMatchObject([{ end: 'subscribe' }]);
  });

  it.each<[string, string]>([
    ['kept under a name', 'const send = redis.publish;\nexport const go = (id: string) => send(id);\n'],
    ['bound to its client', 'const send = redis.publish.bind(redis);\nexport const go = (id: string) => send(id);\n'],
    ['taken out of its client', 'const { publish } = redis;\nexport const go = (id: string) => publish(id);\n'],
    ['taken out under another name', 'const { publish: send } = redis;\nexport const go = (id: string) => send(id);\n'],
    ['handed on', 'declare function relay(send: unknown): void;\nexport const go = () => relay(redis.publish);\n'],
    ['kept in an object', 'export const sender = { send: redis.publish };\n'],
    ['kept in a field', 'export class Relay {\n  private readonly send = redis.publish;\n}\n'],
    ['named in brackets', "export const go = (id: string) => redis['publish'](id);\n"],
    ['asked for as a command', "export const go = (id: string) => redis.call('PUBLISH', 'stock', id);\n"],
    ['asked for as a list', "export const go = (id: string) => redis.sendCommand(['PUBLISH', 'stock', id]);\n"],
  ])('is one where the method is %s, on the transport of its library or on none known', (_, text) => {
    const packages = { ioredis: `${REDIS.ioredis.slice(0, -1)} call(name: string, ...args: string[]): Promise<string>; sendCommand(args: string[]): Promise<string>; }` };
    const made = "import { Redis } from 'ioredis';\nconst redis = new Redis();\n";
    expect(noted(made + text, packages)).toMatchObject([{ end: 'publish', package: 'ioredis', transport: 'redis-pubsub', calls: 1 }]);
    expect(noted(`declare const redis: any;\n${text}`)).toMatchObject([{ end: 'publish', calls: 1 }]);
  });

  it.each<[string, string]>([
    ['a setting that is called so', 'export const make = (options: { publish: boolean }) => ({ publish: options.publish });\n'],
    ['a method of the service that is kept', "class Bus { publish(name: string) { void name; } }\nconst send = new Bus().publish;\nexport const go = () => send('stock');\n"],
    ['a function of the service that is taken out', 'const use = () => ({ publish: (name: string) => name });\nconst { publish } = use();\nexport const go = () => publish(\'stock\');\n'],
    ['another command', "export const go = (redis: any) => redis.call('GET', 'stock');\n"],
  ])('is none where it is %s', (_, text) => {
    expect(noted(text)).toEqual([]);
  });

  it('is none on an object the service makes and provides, and one where it provides what a library made', () => {
    const packages = { '@nestjs/common': 'export declare function Injectable(): ClassDecorator;\nexport declare function Module(metadata: object): ClassDecorator;\nexport declare function Inject(token: string): ParameterDecorator;' };
    const provided = (made: string) =>
      `import { Inject, Injectable, Module } from '@nestjs/common';\ndeclare const made: any;\ninterface Client { publish(message: string): string }\n@Injectable()\nexport class Orders {\n  constructor(@Inject('CLIENT') private readonly client: Client) {}\n  go() { return this.client.publish('stock'); }\n}\n@Module({ providers: [Orders, { provide: 'CLIENT', useFactory: () => (${made}) }] })\nexport class App {}\n`;
    expect(noted(provided('{ publish: (message: string) => message }'), packages)).toEqual([]);
    expect(noted(provided('made'), packages)).toMatchObject([{ calls: 1 }]);
  });

  it('is left out where its transport is not known and the service has no library and no end of any', () => {
    const text = "export const go = (client: any) => client.publish('stock', 1);\n";
    expect(noted(text, {}, [], {})).toEqual([]);
    expect(noted(text, {}, [], { kafkajs: '2.0.0' })).toHaveLength(1);
    expect(noted(text, {}, [{ id: 'consumer:shop#src/b.ts:on', type: 'consumer', label: 'on', repo: 'shop', file: 'src/b.ts', line: 1, meta: { adapter: 'nats' } }], {})).toHaveLength(1);
  });

  it('has the transports of what its service installs and imports beside it', () => {
    const text = "import { connect } from 'nats';\nexport const go = (client: any) => client.publish('stock', connect);\n";
    expect(transportsOf(text, { kafkajs: '2.0.0', express: '4.0.0' })).toEqual(['nats', 'nestjs-kafka']);
    // The framework has a client for each of several, and which it is the library beside it says.
    expect(transportsOf("export const go = (client: any) => client.publish('stock');\n", { '@nestjs/microservices': '11.0.0', ioredis: '5.0.0' })).toEqual(['redis-pubsub']);
    expect(transportsOf("export const go = (client: any) => client.publish('stock');\n", { '@nestjs/microservices': '11.0.0' })).toEqual(['*']);
  });

  it('is said of a whole library nobody reads by its import, however it is loaded', () => {
    expect(noted("import { Pusher } from 'pusher';\nvoid Pusher;\n")).toMatchObject([{ end: 'either', package: 'pusher', calls: 1 }]);
    expect(noted("import type { Pusher } from 'pusher';\nexport type P = Pusher;\n")).toEqual([]);
    expect(noted("export const load = () => import('zeromq');\n")).toMatchObject([{ end: 'either', package: 'zeromq' }]);
  });

  it('is counted with those alike, and a few of them are named', () => {
    const calls = Array.from({ length: 5 }, (_, i) => `export const go${i} = (client: any) => client.publish('stock');`).join('\n');
    const [group] = noted(calls);
    expect([group?.calls, group?.at.map(({ line }) => line)]).toEqual([5, [1, 2, 3]]);
  });
});
