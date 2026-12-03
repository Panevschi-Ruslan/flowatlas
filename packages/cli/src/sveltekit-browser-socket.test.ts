import { resolve } from 'node:path';
import type { ProjectGraph } from '@flowatlas/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildProject, type BuildResult } from './commands/build.js';

/**
 * `fixtures/sveltekit-browser-socket` (R220), built: a SvelteKit service
 * whose store module opens a typed socket with its options alone at its top
 * and listens in one chain, a component opening its own, and a gateway with
 * no namespace that also tells the other servers of its cluster an event.
 * Nothing is installed in either.
 */
const CONFIG = resolve(import.meta.dirname, '../../../fixtures/sveltekit-browser-socket/flowatlas.config.json');

let built: BuildResult;
let graph: ProjectGraph;

beforeAll(async () => {
  built = await buildProject({ config: CONFIG, builtAt: '2026-01-01T00:00:00.000Z' });
  graph = built.project;
}, 240_000);

const repoOf = (id: string): string => graph.nodes.find((node) => node.id === id)?.repo ?? '?';

/** The services publishing and consuming on a channel. */
const ends = (channel: string): { from: string[]; to: string[] } => ({
  from: [...new Set(graph.edges.filter((edge) => edge.type === 'emits' && edge.to === channel).map((edge) => repoOf(edge.from)))].sort(),
  to: [...new Set(graph.edges.filter((edge) => edge.type === 'consumes' && edge.from === channel).map((edge) => repoOf(edge.to)))].sort(),
});

/** What each consumer of a channel hands the event to. */
const handlers = (channel: string): string[] =>
  graph.edges
    .filter((edge) => edge.type === 'consumes' && edge.from === channel)
    .flatMap((edge) => graph.edges.filter((each) => each.type === 'handles' && each.from === edge.to).map((each) => each.to))
    .sort();

describe('a SvelteKit browser socket opened with its options alone (R220)', () => {
  it("joins the gateway's emits to the store's chained listeners on the root namespace", () => {
    expect(ends('channel:on_order_delete')).toEqual({ from: ['live'], to: ['web'] });
    expect(ends('channel:on_order_update')).toEqual({ from: ['live'], to: ['web'] });
  });

  it("joins the store's emit to the gateway's handler", () => {
    expect(ends('channel:order_watch')).toEqual({ from: ['web'], to: ['live'] });
  });

  it('hands each event to the function a chain names, the top for one written in place, and the component whose script listens', () => {
    expect(handlers('channel:on_order_delete')).toEqual(['web#src/lib/stores/socket.ts:removeOrder']);
    expect(handlers('channel:on_order_update')).toEqual(['web#src/lib/OrderBadge.svelte:OrderBadge', 'web#src/lib/stores/socket.ts:socket.ts:top']);
  });

  it('reads each browser subscription once: the server half of the directory leaves it to the browser half', () => {
    const consumers = graph.nodes.filter((node) => node.type === 'consumer' && node.repo === 'web');
    expect(consumers.map((node) => node.id).sort()).toEqual([
      'consumer:web#src/lib/OrderBadge.svelte:OrderBadge',
      'consumer:web#src/lib/stores/socket.ts:removeOrder',
      'consumer:web#src/lib/stores/socket.ts:socket.ts:top',
    ]);
    // A browser's listener is no way in of the service.
    expect(consumers.every((node) => node.meta?.['entryId'] === null)).toBe(true);
    // Each listener of the chain is at its own line.
    const lines = graph.edges.filter((edge) => edge.type === 'consumes' && edge.to.startsWith('consumer:web#src/lib/stores/')).map((edge) => edge.line).sort();
    expect(lines).toEqual([30, 31]);
  });

  it('says nothing about where the socket is is unread', () => {
    expect(graph.unresolved.filter((row) => row.reason === 'channel-dynamic')).toEqual([]);
  });

  it('joins an event one server tells the others of its cluster to the listener on its server', () => {
    expect(ends('channel:CacheFlush')).toEqual({ from: ['live'], to: ['live'] });
    const [producer] = graph.edges.filter((edge) => edge.type === 'emits' && edge.to === 'channel:CacheFlush').map((edge) => edge.from);
    expect(graph.edges.filter((edge) => edge.type === 'calls' && edge.to === producer).map((edge) => edge.from)).toEqual(['live#src/live.gateway.ts:LiveGateway.flushCaches']);
    // Listened for and sent by nothing: a listener with no publisher, said as one.
    expect(ends('channel:ConfigReload')).toEqual({ from: [], to: ['live'] });
  });
});
