import { Node, Project, SyntaxKind, ts, type CallExpression, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { socketio } from './adapters/index.js';
import { shapeChannelNames } from './channel-name.js';
import { endpointShapingAt, endpointUnstatedAt, isUnreadable } from './endpoint.js';

/**
 * A browser's socket opened through a factory of the repository's own (R219):
 * `openSocket('/orders')` beside an `openSocket(ns)` that returns
 * `io(`${base}${ns}`)`, with `socket.io-client` not installed. The path the
 * caller writes is the namespace, so a namespaced gateway's events and the
 * browser's listeners land on the same channel.
 */
const FACTORY = `
import { io, type Socket } from 'socket.io-client';
import { API_URL } from './settings';

const baseUrl = (): string => API_URL.replace(/\\/api$/, '');

export function openSocket(ns: string, options: Record<string, unknown> = {}): Socket {
  const socket = io(\`\${baseUrl()}\${ns}\`, { transports: ['websocket'], ...options });
  socket.on('unauthorized', () => socket.disconnect());
  return socket;
}
`;

const SETTINGS = `export const API_URL: string = window.location.origin + '/api';`;

/** A project of in-memory files, the first one returned. */
const project = (files: Record<string, string>): SourceFile[] => {
  const p = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      strict: false,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      baseUrl: '/',
      paths: { '@shop/realtime': ['packages/realtime/src/index.ts'] },
    },
  });
  return Object.entries(files).map(([path, source]) => p.createSourceFile(path, source));
};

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

const ownerOf = (call: CallExpression) => call.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);

/** The channel names an event written at `call` lands on. */
const namesAt = (call: CallExpression, names: string[]): string[] | 'unreadable' => {
  const shaping = endpointShapingAt(socketio, ownerOf(call), receiverOf(call));
  return isUnreadable(shaping) ? 'unreadable' : shapeChannelNames(names, shaping);
};

const unstatedAt = (call: CallExpression): boolean => endpointUnstatedAt(socketio, ownerOf(call), receiverOf(call));

describe('a socket opened through a factory of the repository own (R219)', () => {
  it('puts each caller on the namespace it hands the factory, through a `let` and a `const`', () => {
    const [, , orders, alerts] = project({
      '/web/src/lib/socket.ts': FACTORY,
      '/web/src/lib/settings.ts': SETTINGS,
      '/web/src/features/orders.ts': `
import type { Socket } from 'socket.io-client';
import { openSocket } from '../lib/socket';
let socket: Socket | null = null;
export function watchOrders(refresh: () => void): void {
  if (!socket) socket = openSocket('/orders', { reconnection: true });
  socket.on('orders:changed', refresh);
}
export function stop(): void { socket?.disconnect(); socket = null; }
`,
      '/web/src/features/alerts.ts': `
import { openSocket } from '../lib/socket';
const ALERTS_NAMESPACE = '/alerts';
const alerts = openSocket(ALERTS_NAMESPACE);
export function acknowledge(id: string): void { alerts.emit('alert:ack', { id }); }
`,
    });
    const on = callOf(orders!, 'on');
    expect(namesAt(on, ['orders:changed'])).toEqual(['orders/orders:changed']);
    expect(unstatedAt(on)).toBe(false);
    expect(namesAt(callOf(alerts!, 'emit'), ['alert:ack'])).toEqual(['alerts/alert:ack']);
  });

  it('reads a bare parameter as the address, a default for what is not handed, and an arrow held in a const', () => {
    const [, feed, plain] = project({
      '/web/src/lib/socket.ts': `
import { io } from 'socket.io-client';
export const connectTo = (namespace = '/feed') => io(namespace, { transports: ['websocket'] });
`,
      '/web/src/feed.ts': `
import { connectTo } from './lib/socket';
const feed = connectTo();
feed.on('post:new', () => undefined);
`,
      '/web/src/inbox.ts': `
import { connectTo } from './lib/socket';
const inbox = connectTo('/inbox');
inbox.on('message:new', () => undefined);
`,
    });
    expect(namesAt(callOf(feed!, 'on'), ['post:new'])).toEqual(['feed/post:new']);
    expect(namesAt(callOf(plain!, 'on'), ['message:new'])).toEqual(['inbox/message:new']);
  });

  it('follows a method of a class held by another class, `this.sockets.open(...)`', () => {
    const [, , board] = project({
      '/web/src/lib/socket.ts': FACTORY,
      '/web/src/lib/settings.ts': SETTINGS,
      '/web/src/board.ts': `
import type { Socket } from 'socket.io-client';
import { openSocket } from './lib/socket';
class Sockets {
  open(ns: string): Socket { return openSocket(ns); }
}
export class Board {
  private readonly sockets = new Sockets();
  private socket: Socket | null = null;
  start(): void {
    this.socket = this.sockets.open('/board');
    this.socket.on('card:moved', () => undefined);
  }
}
`,
    });
    const on = callOf(board!, 'on');
    expect(namesAt(on, ['card:moved'])).toEqual(['board/card:moved']);
  });

  it('follows a factory imported from another package of the workspace', () => {
    const [, web] = project({
      '/packages/realtime/src/index.ts': `
import { io } from 'socket.io-client';
export function namespaced(base: string, ns: string) { return io(base + ns); }
`,
      '/web/src/live.ts': `
import { namespaced } from '@shop/realtime';
declare const SOCKET_ORIGIN: string;
const live = namespaced(SOCKET_ORIGIN, '/live');
live.on('score:changed', () => undefined);
`,
    });
    expect(namesAt(callOf(web!, 'on'), ['score:changed'])).toEqual(['live/score:changed']);
  });

  it('refuses a namespace the caller cannot read: a row, not a guess', () => {
    const [, , channel] = project({
      '/web/src/lib/socket.ts': FACTORY,
      '/web/src/lib/settings.ts': SETTINGS,
      '/web/src/channel.ts': `
import { openSocket } from './lib/socket';
export function useChannel(ns: string, onChange: () => void): void {
  const socket = openSocket(ns);
  socket.on('changed', onChange);
}
`,
    });
    expect(namesAt(callOf(channel!, 'on'), ['changed'])).toBe('unreadable');
  });

  it('refuses a socket handed two namespaces, and keeps a factory own listener a row', () => {
    const [factory, , both] = project({
      '/web/src/lib/socket.ts': FACTORY,
      '/web/src/lib/settings.ts': SETTINGS,
      '/web/src/both.ts': `
import type { Socket } from 'socket.io-client';
import { openSocket } from './lib/socket';
let socket: Socket | null = null;
export function toOrders(): void { socket = openSocket('/orders'); }
export function toAlerts(): void { socket = openSocket('/alerts'); }
export function ping(): void { socket?.emit('ping'); }
`,
    });
    expect(namesAt(callOf(both!, 'emit'), ['ping'])).toBe('unreadable');
    // Every caller's namespace: the factory's own listener is on none it can name.
    expect(namesAt(callOf(factory!, 'on'), ['unauthorized'])).toBe('unreadable');
  });

  it('keeps today reading where the factory leaves its own address unread', () => {
    const [, page] = project({
      '/web/src/lib/socket.ts': `
import { io } from 'socket.io-client';
declare const SOCKET_URL: string;
export function getSocket() { return io(SOCKET_URL); }
export function nested(ns: string) { return io(SOCKET_URL + ns.slice(0)); }
`,
      '/web/src/page.ts': `
import { getSocket, nested } from './lib/socket';
const socket = getSocket();
socket.on('tick', () => undefined);
const other = nested('/other');
other.on('tock', () => undefined);
`,
    });
    // Nothing the call writes decides it: the root, said to be unread, as before.
    const tick = callOf(page!, 'on');
    expect(namesAt(tick, ['tick'])).toEqual(['tick']);
    expect(unstatedAt(tick)).toBe(true);
    const tock = callOf(page!, 'on', 1);
    expect(namesAt(tock, ['tock'])).toEqual(['tock']);
    expect(unstatedAt(tock)).toBe(true);
  });

  it('follows a wrapper around the factory, and a factory whose returns disagree is on none', () => {
    const [, , wrapped] = project({
      '/web/src/lib/socket.ts': `${FACTORY}
export function adminSocket(area: string) { return openSocket(\`/admin-\${area}\`); }
export function either(admin: boolean) {
  if (admin) return openSocket('/admin');
  return openSocket('/public');
}
`,
      '/web/src/lib/settings.ts': SETTINGS,
      '/web/src/wrapped.ts': `
import { adminSocket, either } from './lib/socket';
const users = adminSocket('users');
users.on('user:added', () => undefined);
const any = either(true);
any.on('changed', () => undefined);
`,
    });
    expect(namesAt(callOf(wrapped!, 'on'), ['user:added'])).toEqual(['admin-users/user:added']);
    expect(namesAt(callOf(wrapped!, 'on', 1), ['changed'])).toBe('unreadable');
  });
});
