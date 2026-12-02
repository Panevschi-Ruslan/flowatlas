import { Node, Project, SyntaxKind, ts, type CallExpression, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { socketio } from './adapters/index.js';
import { declaredAs, handedBackBy, libraryEvidence } from './call-site.js';
import { shapeChannelNames } from './channel-name.js';
import { endpointShapingAt, endpointUnstatedAt, isUnreadable } from './endpoint.js';
import { HandedBackReads } from './handed-back.js';

/**
 * A browser's socket held in a field, with `socket.io-client` named in the
 * manifest and not installed (R210): the checker types nothing, so whether a
 * call is the socket's, and which namespace it is on, is read from what the
 * source states.
 */
const parse = (source: string): SourceFile =>
  new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false, moduleResolution: ts.ModuleResolutionKind.Node10 } }).createSourceFile(
    'live-socket.ts',
    source,
  );

/** The `index`th call of `method` in the file. */
const callOf = (file: SourceFile, method: string, index = 0): CallExpression => {
  const calls = file.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => {
    const callee = call.getExpression();
    return Node.isPropertyAccessExpression(callee) && callee.getName() === method;
  });
  const call = calls[index];
  if (call === undefined) throw new Error(`no ${method} call`);
  return call;
};

const receiverOf = (call: CallExpression) => {
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) throw new Error('not a method call');
  return callee.getExpression();
};

const [EMIT] = socketio.producerPatterns;
const [ON] = socketio.subscriberPatterns ?? [];

/** The channel names an event written at `call` lands on. */
const namesAt = (file: SourceFile, call: CallExpression, names: string[]): string[] | 'unreadable' => {
  const owner = call.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
  const shaping = endpointShapingAt(socketio, owner, receiverOf(call));
  return isUnreadable(shaping) ? 'unreadable' : shapeChannelNames(names, shaping);
};

const LIVE = `
import { io, Socket } from 'socket.io-client';
declare const API_URL: string;

class LiveSocket {
  private socket: Socket | null = null;

  connect(): void {
    const base = API_URL.replace(/\\/api$/, '');
    this.socket = io(\`\${base}/live\`, { transports: ['websocket'] });
  }

  close(): void {
    this.socket?.disconnect();
    this.socket = null;
  }

  on(event: string, cb: (data: unknown) => void): void {
    this.socket?.on(event, cb);
  }

  addLike(data: unknown): void {
    if (!this.socket) return;
    this.socket.emit('like_add', data);
  }
}
`;

describe('a browser socket held in a field, the package not installed (R210)', () => {
  it('is stated by the class its declaration names, past `| null`', () => {
    const file = parse(LIVE);
    const emit = callOf(file, 'emit');
    expect(declaredAs(receiverOf(emit))).toEqual({ package: 'socket.io-client', typeName: 'Socket' });
    expect(handedBackBy(receiverOf(emit))).toBeUndefined();
  });

  it('reads its emits and, through optional chaining, its listeners, as stated', () => {
    const file = parse(LIVE);
    expect(libraryEvidence(receiverOf(callOf(file, 'emit')), EMIT!, false)).toBe('stated');
    expect(libraryEvidence(receiverOf(callOf(file, 'on')), ON!, true)).toBe('stated');
  });

  it('puts its events on the namespace the URL handed to io() names', () => {
    const file = parse(LIVE);
    expect(namesAt(file, callOf(file, 'emit'), ['like_add'])).toEqual(['live/like_add']);
    expect(namesAt(file, callOf(file, 'on'), ['like_added'])).toEqual(['live/like_added']);
    expect(endpointUnstatedAt(socketio, callOf(file, 'emit').getFirstAncestorByKind(SyntaxKind.ClassDeclaration), receiverOf(callOf(file, 'emit')))).toBe(false);
  });

  it('reads the field the same way with `?:` and with `| undefined`', () => {
    for (const declared of ['private socket?: Socket;', 'private socket: Socket | undefined;', 'private socket: (Socket | null);']) {
      const file = parse(LIVE.replace('private socket: Socket | null = null;', declared));
      expect(declaredAs(receiverOf(callOf(file, 'emit')))).toEqual({ package: 'socket.io-client', typeName: 'Socket' });
      expect(namesAt(file, callOf(file, 'emit'), ['like_add'])).toEqual(['live/like_add']);
    }
  });

  it('reads a field with no type from the io() every assignment calls', () => {
    const file = parse(
      LIVE.replace('private socket: Socket | null = null;', 'private socket: any = null;').replace(
        'close(): void {',
        "reconnect(): void { this.socket = io('/live'); }\n  close(): void {",
      ),
    );
    const receiver = receiverOf(callOf(file, 'emit'));
    expect(declaredAs(receiver)).toBeUndefined();
    expect(handedBackBy(receiver)?.package).toBe('socket.io-client');
    expect(libraryEvidence(receiverOf(callOf(file, 'on')), ON!, true)).toBe('stated');
    expect(namesAt(file, callOf(file, 'emit'), ['like_add'])).toEqual(['live/like_add']);
  });

  it('refuses a field opened on two namespaces: a row, not a guess', () => {
    const file = parse(LIVE.replace('close(): void {', "reconnect(): void { this.socket = io('/other'); }\n  close(): void {"));
    expect(namesAt(file, callOf(file, 'emit'), ['like_add'])).toBe('unreadable');
  });

  it('refuses a URL whose path is not written, and reads the root on a socket opened on none', () => {
    const unread = parse(LIVE.replace('io(`${base}/live`, { transports: [\'websocket\'] })', 'io(API_URL)'));
    expect(namesAt(unread, callOf(unread, 'emit'), ['like_add'])).toBe('unreadable');
    const root = parse(LIVE.replace('io(`${base}/live`, { transports: [\'websocket\'] })', 'io()'));
    expect(namesAt(root, callOf(root, 'emit'), ['like_add'])).toEqual(['like_add']);
  });

  it('follows a `let` of the module opened later, and a path kept in a const', () => {
    const file = parse(`
import { io, type Socket } from 'socket.io-client';
let socket: Socket | null = null;
export function open(server: string): void {
  const url = server.replace(/\\/$/, '') + '/live';
  socket = io(url);
}
export function like(): void {
  socket?.emit('like_add');
}
`);
    const emit = callOf(file, 'emit');
    expect(libraryEvidence(receiverOf(emit), EMIT!, false)).toBe('stated');
    expect(namesAt(file, emit, ['like_add'])).toEqual(['live/like_add']);
  });

  it('reads `connect` and a default import as the opening function', () => {
    for (const [imported, opened] of [
      ["import { connect, Socket } from 'socket.io-client';", 'connect'],
      ["import open from 'socket.io-client'; import type { Socket } from 'socket.io-client';", 'open'],
    ] as const) {
      const file = parse(LIVE.replace("import { io, Socket } from 'socket.io-client';", imported).replace('this.socket = io(', `this.socket = ${opened}(`));
      expect(namesAt(file, callOf(file, 'emit'), ['like_add'])).toEqual(['live/like_add']);
    }
  });

  it('says where nothing states the namespace', () => {
    const file = parse(`
import type { Socket } from 'socket.io-client';
export class Relay {
  constructor(private readonly socket: Socket) {}
  like(): void { this.socket.emit('like_add'); }
}
`);
    const emit = callOf(file, 'emit');
    expect(endpointUnstatedAt(socketio, emit.getFirstAncestorByKind(SyntaxKind.ClassDeclaration), receiverOf(emit))).toBe(true);
  });

  it('does not take a listener on a socket constructed in place without the checker', () => {
    const file = parse(`
import { Manager } from 'socket.io-client';
new Manager('x').on('open', () => undefined);
`);
    expect(libraryEvidence(receiverOf(callOf(file, 'on')), ON!, true)).toBeUndefined();
  });

  it('is said once per package, naming the class and the receiver, on the calls read for the first time', () => {
    const file = parse(LIVE);
    const reads = new HandedBackReads(() => 'live-socket.ts');
    const on = callOf(file, 'on');
    const emit = callOf(file, 'emit');
    reads.read(on, receiverOf(on), true);
    reads.read(emit, receiverOf(emit), true);
    // A publish read as before says nothing.
    const quiet = new HandedBackReads(() => 'live-socket.ts');
    quiet.read(emit, receiverOf(emit));
    expect(quiet.rows()).toEqual([]);
    const rows = reads.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reason: 'receiver-type-stated',
      level: 'info',
      sites: 2,
      meta: { package: 'socket.io-client', classes: ['Socket'], holders: ['this.socket'] },
    });
  });
});
