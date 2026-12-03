import { Node, Project, SyntaxKind, ts, type CallExpression, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { socketio } from './adapters/index.js';
import { isBrowserDrawn, markBrowserDrawn } from './browser-drawn.js';
import { shapeChannelNames } from './channel-name.js';
import { endpointShapingAt, endpointUnstatedAt, isUnreadable } from './endpoint.js';

/**
 * A browser's socket opened with its options alone (R220): `io({ path,
 * transports })` leaves the address out, so the socket is on the page's own
 * origin and the root namespace, `path` being where the transport's requests
 * go and not a namespace.
 */
const parse = (source: string): SourceFile =>
  new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false, moduleResolution: ts.ModuleResolutionKind.Node10 } }).createSourceFile('socket.ts', source);

const callsOf = (file: SourceFile, method: string): CallExpression[] =>
  file.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => {
    const callee = call.getExpression();
    return Node.isPropertyAccessExpression(callee) && callee.getName() === method;
  });

const receiverOf = (call: CallExpression) => {
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) throw new Error('not a method call');
  return callee.getExpression();
};

const namesAt = (call: CallExpression, names: string[]): string[] | 'unreadable' => {
  const shaping = endpointShapingAt(socketio, undefined, receiverOf(call));
  return isUnreadable(shaping) ? 'unreadable' : shapeChannelNames(names, shaping);
};

describe('a socket opened with its options alone (R220)', () => {
  it('is on the root namespace, stated: the `path` option is no namespace', () => {
    const file = parse(
      [
        "import { io, type Socket } from 'socket.io-client';",
        'interface Events { order_deleted: (id: string) => void }',
        "const socket: Socket<Events> = io({ path: '/api/socket.io', transports: ['websocket'], autoConnect: false });",
        "socket.on('order_deleted', (id) => void id);",
        "socket.emit('order_watch', 'latest');",
      ].join('\n'),
    );
    const [on] = callsOf(file, 'on');
    const [emit] = callsOf(file, 'emit');
    if (on === undefined || emit === undefined) throw new Error('missing calls');
    expect(namesAt(on, ['order_deleted'])).toEqual(['order_deleted']);
    expect(namesAt(emit, ['order_watch'])).toEqual(['order_watch']);
    // The opening call states the endpoint: nothing about it is unread.
    expect(endpointUnstatedAt(socketio, undefined, receiverOf(emit))).toBe(false);
  });

  it('reads options kept in a `const` the same way, and an address beside options as before', () => {
    const file = parse(
      [
        "import { io } from 'socket.io-client';",
        'declare const base: string;',
        "const options = { path: '/ws', transports: ['websocket'] };",
        'const root = io(options);',
        "const live = io(`${base}/live`, { path: '/ws' });",
        "root.emit('order_watch');",
        "live.emit('order_watch');",
      ].join('\n'),
    );
    const [onRoot, onLive] = callsOf(file, 'emit');
    if (onRoot === undefined || onLive === undefined) throw new Error('missing calls');
    expect(namesAt(onRoot, ['order_watch'])).toEqual(['order_watch']);
    expect(namesAt(onLive, ['order_watch'])).toEqual(['live/order_watch']);
  });

  it('still refuses an address held in a value that is not an object written out', () => {
    const file = parse(["import { io } from 'socket.io-client';", 'declare const url: string;', 'const socket = io(url);', "socket.emit('order_watch');"].join('\n'));
    const [emit] = callsOf(file, 'emit');
    if (emit === undefined) throw new Error('missing call');
    expect(namesAt(emit, ['order_watch'])).toBe('unreadable');
  });
});

describe('an event between the servers of a cluster (R220)', () => {
  it("is a server's publish, `serverSideEmit`, heard on a server's `on`", () => {
    const pattern = socketio.producerPatterns.find((each) => each.method === 'serverSideEmit');
    expect(pattern).toMatchObject({ channelArg: 0, kind: 'event', receiverPackages: ['socket.io'] });
    expect(socketio.subscriberPatterns?.some((each) => each.method === 'on' && each.receiverPackages?.includes('socket.io'))).toBe(true);
  });
});

describe('the calls the browser half drew (R220)', () => {
  it('are said on the shared meta and asked by the server half', () => {
    const file = parse(["import { io } from 'socket.io-client';", "const socket = io();", "socket.emit('a');", "socket.emit('b');"].join('\n'));
    const [first, second] = callsOf(file, 'emit');
    if (first === undefined || second === undefined) throw new Error('missing calls');
    const meta: Record<string, unknown> = {};
    markBrowserDrawn(meta, first);
    expect(isBrowserDrawn(meta, first)).toBe(true);
    expect(isBrowserDrawn(meta, second)).toBe(false);
    // A reading with no meta to share says nothing and asks nothing.
    markBrowserDrawn(undefined, first);
    expect(isBrowserDrawn(undefined, first)).toBe(false);
  });
});
