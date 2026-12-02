import { GraphBuilder, noAdapters, parseConfig, silentLogger, type ExtractContext, type RepoGraph } from '@flowatlas/core';
import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { extractReact } from './extract-repo.js';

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
