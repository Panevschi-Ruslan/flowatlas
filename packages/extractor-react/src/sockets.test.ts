import { GraphBuilder, noAdapters, parseConfig, silentLogger, type ExtractContext, type RepoGraph } from '@flowatlas/core';
import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { plainBrowserAdapter } from './adapter.js';
import { extractReact } from './extract-repo.js';
import { PLAIN_BROWSER_TYPE } from './framework.js';

/**
 * A browser's socket in a React application (R210): the same description the
 * gateway's reader reads, with `socket.io-client` in the manifest and not
 * installed, so every receiver is what the source states.
 */
const read = (files: Record<string, string>, dependencies: Record<string, string> = { react: '^19.0.0', 'socket.io-client': '^4.8.0' }): RepoGraph => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false, jsx: 4, allowJs: true, lib: ['lib.dom.d.ts', 'lib.es2022.d.ts'] } });
  for (const [path, source] of Object.entries(files)) project.createSourceFile(path, source);
  const builder = new GraphBuilder({ repo: 'web' });
  const ctx: ExtractContext = {
    repo: 'web',
    repoDir: '/',
    service: { name: 'web', repo: '/', type: 'react' },
    config: parseConfig({}),
    pkg: { dependencies },
    project,
    checker: project.getTypeChecker(),
    builder,
    adapters: noAdapters,
    logger: silentLogger,
  };
  extractReact(ctx, { noTypes: true });
  return builder.build();
};

/** Each edge onto or off a channel, as `<from> <type> <to> <confidence>`. */
const wires = (graph: RepoGraph): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'emits' || edge.type === 'consumes')
    .map((edge) => `${edge.from.replace(/^web#/, '')} ${edge.type} ${edge.to.replace(/^web#/, '')} ${edge.confidence}`)
    .sort();

/** What each consumer of a channel hands the event to. */
const handled = (graph: RepoGraph): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'consumes')
    .map((edge) => {
      const handler = graph.edges.find((each) => each.type === 'handles' && each.from === edge.to);
      return `${edge.from} -> ${handler?.to.replace(/^web#/, '') ?? '?'}`;
    })
    .sort();

const reasons = (graph: RepoGraph): string[] => graph.unresolved.map((row) => `${row.file}:${row.line} ${row.reason}`).sort();

const EVENTS = `export const EVENTS = { LIKE: { ADD: 'like_add', ADDED: 'like_added' } } as const;`;

const LIVE = [
  "import { io, Socket } from 'socket.io-client';",
  "import { EVENTS } from './events';",
  'type Listener = (data: unknown) => void;',
  'class LiveSocket {',
  '  private socket: Socket | null = null;',
  '  connect(base: string): void {',
  "    this.socket = io(`${base}/live`, { transports: ['websocket'] });",
  "    this.socket.on('connect', () => undefined);",
  '  }',
  '  close(): void {',
  '    this.socket?.removeAllListeners();',
  '    this.socket?.disconnect();',
  '    this.socket = null;',
  '  }',
  '  on(event: string, callback: Listener): void {',
  '    const listener = callback as Listener;',
  '    if (this.socket) {',
  '      this.socket.off(event, listener);',
  '      this.socket.on(event, listener);',
  '    }',
  '  }',
  '  addLike(data: unknown): void {',
  '    if (!this.socket) return;',
  '    this.socket.emit(EVENTS.LIKE.ADD, data);',
  '  }',
  '  onLikeAdded(callback: Listener): void {',
  '    this.on(EVENTS.LIKE.ADDED, callback);',
  '  }',
  '}',
  'export const live = new LiveSocket();',
].join('\n');

describe('a browser socket held in a field, the package not installed (R210)', () => {
  it('says of an empty name that it is one, and of any other that it is not read', () => {
    const { unresolved } = read({
      '/src/live.ts': [
        "import { io } from 'socket.io-client';",
        "const socket = io('/live');",
        'export const go = (of: string): void => {',
        "  socket.emit('', 1);",
        '  socket.emit(of.trim(), 1);',
        '};',
      ].join('\n'),
    });
    expect(unresolved.filter(({ reason }) => reason === 'channel-dynamic').map(({ hint = '' }) => hint.split('. ')[0])).toEqual([
      'The name is an empty text, which is the name of no channel',
      'The event name cannot be read here, so this end of the channel cannot be joined to the service that writes the other end',
    ]);
  });

  it('reads its emits under the namespace the URL handed to io() names, as stated', () => {
    const graph = read({ '/src/events.ts': EVENTS, '/src/live.ts': LIVE });
    expect(wires(graph).filter((wire) => wire.includes(' emits '))).toEqual([
      'producer:web#src/live.ts:24:5 emits channel:live/like_add heuristic',
    ]);
    const producer = graph.nodes.find((node) => node.id === 'producer:web#src/live.ts:24:5');
    expect(producer?.meta).toMatchObject({ adapter: 'socketio', receiverStated: true });
    expect(producer?.meta?.['namespaceUnread']).toBeUndefined();
  });

  it('reads a listener handed through the class helper at each caller, handled where the caller is handed it', () => {
    const graph = read({
      '/src/events.ts': EVENTS,
      '/src/live.ts': LIVE,
      '/src/likes.ts': [
        "import { live } from './live';",
        'function countLike(event: unknown): void { void event; }',
        'export function watch(): void {',
        '  live.onLikeAdded(countLike);',
        '}',
        'export function watchInPlace(): void {',
        '  live.onLikeAdded((event) => { void event; });',
        '}',
      ].join('\n'),
    });
    expect(handled(graph)).toEqual([
      'channel:live/like_added -> src/likes.ts:countLike',
      'channel:live/like_added -> src/likes.ts:watchInPlace',
    ]);
    // `connect` is the library's own, `off` and `removeAllListeners` draw nothing.
    expect(graph.nodes.filter((node) => node.type === 'channel').map((node) => node.id).sort()).toEqual([
      'channel:live/like_add',
      'channel:live/like_added',
    ]);
  });

  it('says so once for the service, and a helper nothing calls is a row', () => {
    const graph = read({ '/src/events.ts': EVENTS, '/src/live.ts': LIVE });
    const note = graph.unresolved.find((row) => row.reason === 'receiver-type-stated');
    expect(note).toMatchObject({ level: 'info', meta: { package: 'socket.io-client', classes: ['Socket'], holders: ['this.socket'] } });
    // Nothing calls `onLikeAdded`, so the listener it is handed is not read.
    expect(reasons(graph)).toContain('src/live.ts:27 consumer-handler-unresolved');
  });

  it('takes an empty name as one that was not read, and reads the one beside it', () => {
    const graph = read({
      '/src/socket.ts': [
        "import { io } from 'socket.io-client';",
        "const socket = io('/live');",
        'export function go(): void {',
        "  socket.emit('', 1);",
        "  socket.emit(['hold', ''], 1);",
        "  socket.on('', () => undefined);",
        '}',
      ].join('\n'),
    });
    expect(graph.nodes.filter(({ type }) => type === 'channel').map(({ label }) => label)).toEqual(['live/hold']);
    expect(reasons(graph).filter((reason) => reason.includes('channel-'))).toEqual(['4', '5', '6'].map((line) => `src/socket.ts:${line} channel-dynamic`));
  });

  it('reads a socket a module keeps in a variable, used in a hook', () => {
    const graph = read({
      '/src/socket.ts': [
        "import { io } from 'socket.io-client';",
        "export const socket = io('/live');",
      ].join('\n'),
      '/src/useLikes.ts': [
        "import { socket } from './socket';",
        'export function useLikes(onLike: (count: number) => void): void {',
        "  socket.on('like_added', (event: { count: number }) => onLike(event.count));",
        "  socket.emit('like_add', { postId: 'a' });",
        '}',
      ].join('\n'),
    });
    expect(wires(graph)).toEqual([
      'channel:live/like_added consumes consumer:web#src/useLikes.ts:useLikes heuristic',
      'producer:web#src/useLikes.ts:4:3 emits channel:live/like_add heuristic',
    ]);
    expect(graph.unresolved.find((row) => row.reason === 'receiver-handed-back')).toMatchObject({ meta: { package: 'socket.io-client' } });
  });

  it('marks what it reads on no stated namespace', () => {
    const graph = read({
      '/src/relay.ts': [
        "import type { Socket } from 'socket.io-client';",
        'export class Relay {',
        '  constructor(private readonly socket: Socket) {}',
        "  like(): void { this.socket.emit('like_add'); }",
        '}',
      ].join('\n'),
    });
    const producer = graph.nodes.find((node) => node.type === 'producer');
    expect(producer?.meta).toMatchObject({ namespaceUnread: true });
    expect(wires(graph)).toEqual(['producer:web#src/relay.ts:4:18 emits channel:like_add heuristic']);
  });

  it('reads nothing where the manifest names no socket client', () => {
    const graph = read({ '/src/events.ts': EVENTS, '/src/live.ts': LIVE }, { react: '^19.0.0' });
    expect(wires(graph)).toEqual([]);
  });
});

/** Every edge drawn off or onto a socket call, as `<from> <type> <to>`, duplicates kept. */
const allWires = (graph: RepoGraph): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'emits' || edge.type === 'consumes' || edge.type === 'handles' || (edge.type === 'calls' && edge.to.startsWith('producer:')))
    .map((edge) => `${edge.from.replace(/web#/g, '')} ${edge.type} ${edge.to.replace(/web#/g, '')}`)
    .sort();

describe("a browser socket at a module's top and in every class (R213)", () => {
  it("draws what a module's own statements emit and listen for from <file>:top", () => {
    const graph = read({
      '/src/events.ts': EVENTS,
      '/src/presence.ts': [
        "import { io } from 'socket.io-client';",
        "import { EVENTS } from './events';",
        "export const socket = io('/live');",
        'function countLike(event: unknown): void { void event; }',
        'socket.on(EVENTS.LIKE.ADDED, countLike);',
        "socket.on('like_removed', (event: unknown) => { void event; });",
        "socket.on('connect', () => socket.emit(EVENTS.LIKE.ADD, { postId: 'feed' }));",
        'export function later(): void {',
        "  socket.emit('later', 1);",
        '}',
      ].join('\n'),
    });
    expect(allWires(graph)).toEqual([
      'channel:live/like_added consumes consumer:src/presence.ts:countLike',
      'channel:live/like_removed consumes consumer:src/presence.ts:presence.ts:top',
      'consumer:src/presence.ts:countLike handles src/presence.ts:countLike',
      'consumer:src/presence.ts:presence.ts:top handles src/presence.ts:presence.ts:top',
      'producer:src/presence.ts:7:28 emits channel:live/like_add',
      'producer:src/presence.ts:9:3 emits channel:live/later',
      'src/presence.ts:later calls producer:src/presence.ts:9:3',
      'src/presence.ts:presence.ts:top calls producer:src/presence.ts:7:28',
    ]);
    const top = graph.nodes.find((node) => node.id === 'web#src/presence.ts:presence.ts:top');
    expect(top).toMatchObject({ type: 'function', label: 'presence.ts:top', line: 5 });
    // A listener written in place at the top is the top's: no row says it is not read.
    expect(reasons(graph).filter((row) => row.includes('consumer-handler-unresolved'))).toEqual([]);
  });

  it("reads a helper's event and listener at a caller written at a module's top", () => {
    const graph = read({
      '/src/socket.ts': [
        "import { io } from 'socket.io-client';",
        "const socket = io('/live');",
        'export function send(event: string, data: unknown): void { socket.emit(event, data); }',
        'export function listen(event: string, cb: (data: unknown) => void): void { socket.on(event, cb); }',
      ].join('\n'),
      '/src/boot.ts': [
        "import { listen, send } from './socket';",
        "send('like_add', 1);",
        "listen('like_added', (data) => { void data; });",
      ].join('\n'),
    });
    expect(allWires(graph)).toEqual([
      'channel:live/like_added consumes consumer:src/boot.ts:boot.ts:top',
      'consumer:src/boot.ts:boot.ts:top handles src/boot.ts:boot.ts:top',
      'producer:src/boot.ts:2:1 emits channel:live/like_add',
      'src/boot.ts:boot.ts:top calls producer:src/boot.ts:2:1',
    ]);
  });

  it('reads a constructor, a field holding a listener, a class written as an expression and one declared inside a hook', () => {
    const graph = read({
      '/src/events.ts': EVENTS,
      '/src/badge.tsx': [
        "import { Component } from 'react';",
        "import { io, Socket } from 'socket.io-client';",
        "import { EVENTS } from './events';",
        'export class LikeBadge extends Component {',
        '  private readonly socket: Socket;',
        '  constructor(props: object) {',
        '    super(props);',
        "    this.socket = io('/live');",
        '    this.socket.on(EVENTS.LIKE.ADDED, this.onLike);',
        '  }',
        '  private onLike = (event: unknown): void => { void event; };',
        '  render() { return <span />; }',
        '}',
        'export const Relay = class {',
        "  private readonly socket = io('/live');",
        "  like(): void { this.socket.emit('like_add', 1); }",
        '};',
        'export function useRelay(): void {',
        '  class Inner {',
        "    ping(): void { io('/live').emit('ping', 1); }",
        '  }',
        '  new Inner().ping();',
        '}',
      ].join('\n'),
    });
    expect(allWires(graph)).toEqual([
      'channel:live/like_added consumes consumer:src/badge.tsx:LikeBadge.onLike',
      'consumer:src/badge.tsx:LikeBadge.onLike handles src/badge.tsx:LikeBadge.onLike',
      'producer:src/badge.tsx:16:18 emits channel:live/like_add',
      'producer:src/badge.tsx:20:20 emits channel:live/ping',
      'src/badge.tsx:Inner.ping calls producer:src/badge.tsx:20:20',
      'src/badge.tsx:Relay.like calls producer:src/badge.tsx:16:18',
    ]);
  });

  it("draws a call an exported value is built by once, from the export, not again from the module's top", () => {
    const graph = read({
      '/src/presence.ts': [
        "import { io } from 'socket.io-client';",
        "const socket = io('/live');",
        "export const joined = socket.emit('post_watch', { postId: 'feed' });",
        "socket.emit('like_add', 1);",
      ].join('\n'),
    });
    expect(allWires(graph)).toEqual([
      'producer:src/presence.ts:3:23 emits channel:live/post_watch',
      'producer:src/presence.ts:4:1 emits channel:live/like_add',
      'src/presence.ts:joined calls producer:src/presence.ts:3:23',
      'src/presence.ts:presence.ts:top calls producer:src/presence.ts:4:1',
    ]);
  });

  it('draws one edge per call where a body is read by both the index and the walk of the classes', () => {
    // A plain script's `new` makes the class's constructor a function of the
    // index (P349), and the walk of every class reads the same constructor.
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true, checkJs: false, strict: false } });
    project.createSourceFile(
      '/js/live.js',
      [
        "import { io } from 'socket.io-client';",
        'function countLike(event) { void event; }',
        "const socket = io('/live');",
        'class Live {',
        '  constructor() {',
        "    socket.on('like_added', countLike);",
        "    socket.emit('like_add', 1);",
        '  }',
        '}',
        'function start() { return new Live(); }',
        'start();',
      ].join('\n'),
    );
    const builder = new GraphBuilder({ repo: 'web' });
    const ctx: ExtractContext = {
      repo: 'web',
      repoDir: '/',
      service: { name: 'web', repo: '/', type: PLAIN_BROWSER_TYPE },
      config: parseConfig({}),
      pkg: { dependencies: { 'socket.io-client': '^4.8.0' } },
      project,
      checker: project.getTypeChecker(),
      builder,
      adapters: { ...noAdapters, frontend: [plainBrowserAdapter] },
      logger: silentLogger,
    };
    plainBrowserAdapter.extract(ctx, { noTypes: true });
    const graph = builder.build();
    expect(allWires(graph)).toEqual([
      'channel:live/like_added consumes consumer:js/live.js:countLike',
      'consumer:js/live.js:countLike handles js/live.js:countLike',
      'js/live.js:Live.constructor calls producer:js/live.js:7:5',
      'producer:js/live.js:7:5 emits channel:live/like_add',
    ]);
  });
});

describe('a class named where it is held, as the broker reader names it (R217)', () => {
  it('names a class in a property of a const object, an element of a const array, a call and a function return by core naming', () => {
    const graph = read({
      '/src/relays.ts': [
        "import { io } from 'socket.io-client';",
        'export const relays = {',
        '  Liker: class {',
        "    like(): void { io('/live').emit('like_add', 1); }",
        '  },',
        '};',
        'export const pool = [',
        '  class {',
        "    ping(): void { io('/live').emit('ping', 1); }",
        '  },',
        '];',
        'export const register = (make: unknown): unknown => make;',
        'register(',
        '  class {',
        "    watch(): void { io('/live').emit('post_watch', 1); }",
        '  },',
        ');',
        'export function makeTyper() {',
        '  return class {',
        "    type(): void { io('/live').emit('comment_typing', 1); }",
        '  };',
        '}',
        "export const choose = (fast: boolean) => (fast ? class { go(): void { io('/live').emit('fast', 1); } } : class {});",
      ].join('\n'),
    });
    // Nothing names a class in a branch of a condition: this reading keeps no row, so it is named by its line.
    expect(allWires(graph).filter((wire) => wire.includes(' calls '))).toEqual([
      'src/relays.ts:class@23.go calls producer:src/relays.ts:23:71',
      'src/relays.ts:makeTyper().type calls producer:src/relays.ts:20:20',
      'src/relays.ts:pool[0].ping calls producer:src/relays.ts:9:20',
      'src/relays.ts:register(arg 0)@13.watch calls producer:src/relays.ts:15:21',
      'src/relays.ts:relays.Liker.like calls producer:src/relays.ts:4:20',
    ]);
  });
});
