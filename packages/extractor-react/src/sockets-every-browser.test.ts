import { isBrowserDrawn } from '@flowatlas/adapters-broker';
import { GraphBuilder, noAdapters, parseConfig, silentLogger, type ExtractContext, type RepoGraph } from '@flowatlas/core';
import { Node, Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { PLAIN_READING } from './adapter.js';
import { extractBrowser, type BrowserReading } from './extract-repo.js';
import { declaresSvelte, declaresVue, PLAIN_BROWSER_TYPE } from './framework.js';

/**
 * The browser's socket read for every framework this reader reads, not React
 * alone (R220): a store module of a Svelte or Vue application, or a plain
 * script, holding a socket opened with its options alone, typed with its
 * events, and listened on in one chain at the module's top.
 */
const STORE = [
  "import { io, type Socket } from 'socket.io-client';",
  'interface Events {',
  '  order_deleted: (id: string) => void;',
  '  order_updated: (order: { id: string }) => void;',
  '}',
  'export const seen: string[] = [];',
  "const socket: Socket<Events> = io({ path: '/api/socket.io', transports: ['websocket'], autoConnect: false });",
  'function forget(id: string): void { seen.splice(seen.indexOf(id), 1); }',
  'socket',
  "  .on('connect', () => seen.push('up'))",
  "  .on('order_deleted', forget)",
  "  .on('order_updated', (order) => seen.push(order.id));",
  "export const watch = (id: string): void => { socket.emit('order_watch', id); };",
].join('\n');

const read = (reading: BrowserReading, dependencies: Record<string, string>, type: string, meta: Record<string, unknown> = {}): { graph: RepoGraph; project: Project } => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false, lib: ['lib.dom.d.ts', 'lib.es2022.d.ts'] } });
  project.createSourceFile('/src/lib/socket.ts', STORE);
  const builder = new GraphBuilder({ repo: 'web' });
  const ctx: ExtractContext = {
    repo: 'web',
    repoDir: '/',
    service: { name: 'web', repo: '/', type },
    config: parseConfig({}),
    pkg: { dependencies },
    project,
    checker: project.getTypeChecker(),
    builder,
    adapters: noAdapters,
    logger: silentLogger,
    meta,
  };
  extractBrowser(ctx, { noTypes: true }, reading);
  return { graph: builder.build(), project };
};

/** Each edge onto or off a channel and what a consumer hands the event to, ids without the service. */
const wires = (graph: RepoGraph): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'emits' || edge.type === 'consumes' || (edge.type === 'handles' && edge.from.startsWith('consumer:')))
    .map((edge) => `${edge.from.replace('web#', '')} ${edge.type} ${edge.to.replace('web#', '')}${edge.type === 'handles' ? '' : ` ${edge.confidence}`}`)
    .sort();

const EXPECTED = [
  'channel:order_deleted consumes consumer:src/lib/socket.ts:forget heuristic',
  'channel:order_updated consumes consumer:src/lib/socket.ts:socket.ts:top heuristic',
  'consumer:src/lib/socket.ts:forget handles src/lib/socket.ts:forget',
  'consumer:src/lib/socket.ts:socket.ts:top handles src/lib/socket.ts:socket.ts:top',
  'producer:src/lib/socket.ts:13:46 emits channel:order_watch heuristic',
];

describe('a browser socket in every framework this reader reads (R220)', () => {
  for (const [framework, reading, dependencies] of [
    ['Svelte', { declares: declaresSvelte }, { svelte: '^5.0.0', 'socket.io-client': '^4.8.0' }],
    ['Vue', { declares: declaresVue }, { vue: '^3.5.0', 'socket.io-client': '^4.8.0' }],
  ] as const) {
    it(`reads a ${framework} store's socket opened with its options alone on the root namespace, each listener of a chain on the socket`, () => {
      const { graph } = read(reading, dependencies, framework.toLowerCase());
      expect(wires(graph)).toEqual(EXPECTED);
      // Nothing about where the socket is is left unread.
      expect(graph.unresolved.filter((row) => row.reason === 'channel-dynamic')).toEqual([]);
    });
  }

  it("reads a plain script's the same way", () => {
    const { graph } = read(PLAIN_READING, { 'socket.io-client': '^4.8.0' }, PLAIN_BROWSER_TYPE);
    expect(wires(graph)).toEqual(EXPECTED);
  });

  it('places each listener of a chain at its own line, and reads the chain on the socket its declaration types', () => {
    const { graph } = read({ declares: declaresSvelte }, { svelte: '^5.0.0', 'socket.io-client': '^4.8.0' }, 'svelte');
    const lines = graph.edges.filter((edge) => edge.type === 'consumes').map((edge) => `${edge.from} ${edge.line}`).sort();
    expect(lines).toEqual(['channel:order_deleted 11', 'channel:order_updated 12']);
    // The whole chain is read on `socket`, its declared `Socket<Events>`, not on what each call hands back.
    expect(graph.unresolved.filter((row) => row.reason === 'receiver-type-stated')).toMatchObject([{ sites: 4, meta: { classes: ['Socket'], holders: ['socket'] } }]);
    expect(graph.unresolved.filter((row) => row.reason === 'receiver-handed-back')).toEqual([]);
  });

  it('says on the shared meta which calls it drew, for the server half of a full-stack directory to leave alone', () => {
    const meta: Record<string, unknown> = {};
    const { project } = read({ declares: declaresSvelte }, { svelte: '^5.0.0', 'socket.io-client': '^4.8.0' }, 'svelte', meta);
    const socketCalls = project
      .getSourceFileOrThrow('/src/lib/socket.ts')
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .filter((call) => {
        const callee = call.getExpression();
        return Node.isPropertyAccessExpression(callee) && ['on', 'emit'].includes(callee.getName());
      });
    expect(socketCalls).toHaveLength(4);
    expect(socketCalls.every((call) => isBrowserDrawn(meta, call))).toBe(true);
    // `seen.push` and `seen.splice` are not the socket's.
    const others = project.getSourceFileOrThrow('/src/lib/socket.ts').getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => call.getExpression().getText().startsWith('seen.'));
    expect(others.some((call) => isBrowserDrawn(meta, call))).toBe(false);
  });
});
