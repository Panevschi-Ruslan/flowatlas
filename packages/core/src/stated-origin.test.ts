import { Node, Project, SyntaxKind, ts, type Node as TsNode, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { statedOrigin } from './stated-origin.js';

/**
 * A client a stated client hands back, with nothing installed (R206): the
 * value a method of `new StreamClient(...)` answers with, or what `queues.connect(url)`
 * answers and its `createChannel()` after it, is stated as coming from the
 * same package, with no class.
 */
const parse = (source: string, more: Record<string, string> = {}): SourceFile => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false, moduleResolution: ts.ModuleResolutionKind.Node10 } });
  for (const [path, text] of Object.entries(more)) project.createSourceFile(path, text);
  return project.createSourceFile('main.ts', source);
};

/** The receiver of the `index`th call of `method` in the file. */
const receiverOf = (file: SourceFile, method: string, index = 0): TsNode => {
  const calls = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .map((call) => call.getExpression())
    .filter((callee) => Node.isPropertyAccessExpression(callee) && callee.getName() === method);
  const callee = calls[index];
  if (callee === undefined || !Node.isPropertyAccessExpression(callee)) throw new Error(`no ${method} call`);
  return callee.getExpression();
};

/** What a test compares: the package, the class, and the call that handed the value back. */
const said = (receiver: TsNode) => {
  const origin = statedOrigin(receiver);
  if (origin === undefined) return undefined;
  return {
    package: origin.package,
    ...(origin.typeName === undefined ? {} : { typeName: origin.typeName }),
    ...(origin.handedBy === undefined ? {} : { handedBy: `${origin.handedBy.call.getExpression().getText()} ${origin.handedBy.method}` }),
  };
};

describe('a value a stated client hands back, with nothing installed (R206)', () => {
  it('is of the client\'s package, with no class, through a const', () => {
    const file = parse(`import { StreamClient } from '@acme/stream';
const bus = new StreamClient({ brokers: [] });
const consumer = bus.consumer({ groupId: 'billing' });
const producer = bus.producer();
consumer.subscribe({ topic: 'orders.placed' });
producer.send({ topic: 'orders.placed', messages: [] });
bus.producer().send({ topic: 'direct', messages: [] });`);
    expect(said(receiverOf(file, 'subscribe'))).toEqual({ package: '@acme/stream', handedBy: 'bus.consumer consumer' });
    expect(said(receiverOf(file, 'send'))).toEqual({ package: '@acme/stream', handedBy: 'bus.producer producer' });
    expect(said(receiverOf(file, 'send', 1))).toEqual({ package: '@acme/stream', handedBy: 'bus.producer producer' });
  });

  it('follows a module of the package called on its import, then a method of what it answered, both awaited', () => {
    const file = parse(`import queues from '@acme/queues';
import { connect } from '@acme/queues/callback';
const open = async () => {
  const connection = await queues.connect('queues://localhost');
  const channel = await connection.createChannel();
  channel.consume('invoices.issue', () => undefined);
  const other = await (await connect('queues://localhost')).createChannel();
  other.sendToQueue('invoices.issue', Buffer.from(''));
};`);
    expect(said(receiverOf(file, 'consume'))).toEqual({ package: '@acme/queues', handedBy: 'connection.createChannel createChannel' });
    expect(said(receiverOf(file, 'sendToQueue'))).toEqual({ package: '@acme/queues', handedBy: '(await connect(\'queues://localhost\')).createChannel createChannel' });
  });

  it('follows a field one method sets and another clears, and a factory of the repository\'s own', () => {
    const file = parse(`import { StreamClient } from '@acme/stream';
const bus = new StreamClient({ brokers: [] });
function createConsumer(groupId: string) {
  if (groupId === '') return bus.consumer({ groupId: 'default' });
  return bus.consumer({ groupId });
}
const makeStreamClient = () => new StreamClient({ brokers: [] });
class Events {
  private producer;
  start() { this.producer = bus.producer(); }
  stop() { this.producer = undefined; }
  placed() { this.producer.send({ topic: 'orders.placed', messages: [] }); }
}
const consumer = createConsumer('billing');
consumer.subscribe({ topic: 'orders.placed' });
makeStreamClient().admin();`);
    expect(said(receiverOf(file, 'send'))).toEqual({ package: '@acme/stream', handedBy: 'bus.producer producer' });
    expect(said(receiverOf(file, 'subscribe'))).toEqual({ package: '@acme/stream', handedBy: 'bus.consumer consumer' });
    // A factory returning a construction states the class it constructs.
    expect(said(receiverOf(file, 'admin'))).toEqual({ package: '@acme/stream', typeName: 'StreamClient' });
  });

  it('stays unknown through a name that may hold another value, a parameter, or returns that disagree', () => {
    const file = parse(`import { StreamClient } from '@acme/stream';
import { Queue } from '@acme/jobs';
const bus = new StreamClient({ brokers: [] });
let producer = bus.producer();
producer = bus.producer();
producer.send({ topic: 'a', messages: [] });
const take = (given: any) => given.send({ topic: 'b', messages: [] });
function mixed(flag: boolean) { if (flag) return bus.producer(); return new Queue('jobs'); }
mixed(true).send({ topic: 'c', messages: [] });
class Twice {
  private producer;
  a() { this.producer = bus.producer(); }
  b() { this.producer = bus.producer(); }
  c() { this.producer.send({ topic: 'd', messages: [] }); }
}`);
    expect(statedOrigin(receiverOf(file, 'send', 0))).toBeUndefined();
    expect(statedOrigin(receiverOf(file, 'send', 1))).toBeUndefined();
    expect(statedOrigin(receiverOf(file, 'send', 2))).toBeUndefined();
    expect(statedOrigin(receiverOf(file, 'send', 3))).toBeUndefined();
  });

  it('is not the fallback\'s where the package resolves, or the value is the repository\'s own', () => {
    const file = parse(
      `import { connect } from 'broker-kit';
import { local } from './local';
const channel = connect('x').createChannel();
channel.consume('a', () => undefined);
const mine = local().createChannel();
mine.consume('b', () => undefined);`,
      {
        'node_modules/broker-kit/index.d.ts': `export declare function connect(url: string): any;`,
        'node_modules/broker-kit/package.json': `{ "name": "broker-kit", "types": "index.d.ts" }`,
        'local.ts': `export const local = (): any => ({});`,
      },
    );
    expect(statedOrigin(receiverOf(file, 'consume', 0))).toBeUndefined();
    expect(statedOrigin(receiverOf(file, 'consume', 1))).toBeUndefined();
  });

  it('follows at most four calls back', () => {
    const file = parse(`import queues from '@acme/queues';
const a = queues.connect('x');
const b = a.one();
const c = b.two();
const d = c.three();
const e = d.four();
d.near();
e.far();`);
    expect(said(receiverOf(file, 'near'))).toEqual({ package: '@acme/queues', handedBy: 'c.three three' });
    expect(statedOrigin(receiverOf(file, 'far'))).toBeUndefined();
  });
});

describe('a client a declaration or its every value states, with nothing installed (R210)', () => {
  it('reads the class a field is declared with past `| null`, `| undefined` and parentheses, as declared', () => {
    for (const annotation of ['Socket | null', 'Socket | undefined', '(Socket | null)', 'null | Socket | undefined']) {
      const file = parse(`import { Socket } from 'socket-kit';
class Live {
  private socket: ${annotation} = null;
  send(): void { this.socket?.emit('x'); }
}`);
      expect(statedOrigin(receiverOf(file, 'emit'))).toMatchObject({ package: 'socket-kit', typeName: 'Socket', declared: true });
    }
  });

  it('reads nothing from a union of two classes', () => {
    const file = parse(`import { Socket, Peer } from 'socket-kit';
class Live {
  private socket: Socket | Peer;
  send(): void { this.socket.emit('x'); }
}`);
    expect(statedOrigin(receiverOf(file, 'emit'))).toBeUndefined();
  });

  it('marks a construction in place as not declared', () => {
    const file = parse(`import { Socket } from 'socket-kit';
const socket = new Socket();
socket.emit('x');`);
    expect(statedOrigin(receiverOf(file, 'emit'))?.declared).toBeUndefined();
  });

  it('reads a field typed `any` or with no type from every value it is given, past the clearing ones', () => {
    const file = parse(`import { io } from 'socket-kit';
class Live {
  private socket: any = null;
  open(): void { this.socket = io('/live'); }
  reopen(): void { this.socket = io('/live'); }
  close(): void { this.socket = undefined; }
  send(): void { this.socket.emit('x'); }
}`);
    expect(said(receiverOf(file, 'emit'))).toMatchObject({ package: 'socket-kit', handedBy: 'io io' });
  });

  it('reads a `let` from every value it is given in its module', () => {
    const file = parse(`import { io } from 'socket-kit';
let socket = null;
export function open(): void { socket = io('/live'); }
export function send(): void { socket.emit('x'); }`);
    expect(said(receiverOf(file, 'emit'))).toMatchObject({ package: 'socket-kit', handedBy: 'io io' });
  });

  it('reads nothing where the values disagree on the package', () => {
    const file = parse(`import { io } from 'socket-kit';
import { connect } from 'other-kit';
class Live {
  private socket;
  open(): void { this.socket = io('/live'); }
  other(): void { this.socket = connect('/live'); }
  send(): void { this.socket.emit('x'); }
}`);
    expect(statedOrigin(receiverOf(file, 'emit'))).toBeUndefined();
  });
});
