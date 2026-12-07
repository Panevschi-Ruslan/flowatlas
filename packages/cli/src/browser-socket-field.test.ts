import { resolve } from 'node:path';
import type { ProjectGraph } from '@flowatlas/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildProject, summariseBuild, type BuildResult } from './commands/build.js';

/**
 * `fixtures/browser-socket-field` (R210), built: a React browser keeping its
 * socket.io socket in a class field, opened later on the `live` namespace,
 * and a gateway on that namespace, neither with anything installed. Both
 * directions join.
 */
const CONFIG = resolve(import.meta.dirname, '../../../fixtures/browser-socket-field/flowatlas.config.json');

let built: BuildResult;
let graph: ProjectGraph;

beforeAll(async () => {
  built = await buildProject({ config: CONFIG, builtAt: '2026-01-01T00:00:00.000Z' });
  graph = built.project;
}, 240_000);

/** The services publishing and consuming on a channel. */
const ends = (channel: string): { from: string[]; to: string[] } => {
  const repoOf = (id: string): string => graph.nodes.find((node) => node.id === id)?.repo ?? '?';
  return {
    from: [...new Set(graph.edges.filter((edge) => edge.type === 'emits' && edge.to === channel).map((edge) => repoOf(edge.from)))].sort(),
    to: [...new Set(graph.edges.filter((edge) => edge.type === 'consumes' && edge.from === channel).map((edge) => repoOf(edge.to)))].sort(),
  };
};

describe('a browser socket held in a field, the package not installed (R210)', () => {
  it('joins every browser emit to the gateway handler on the namespace the URL names', () => {
    for (const event of ['like_add', 'like_remove', 'comment_typing', 'post_watch']) {
      expect(ends(`channel:live/${event}`)).toEqual({ from: ['web'], to: ['live'] });
    }
  });

  it('joins every gateway emit a listener is registered for, through the class helper, to the browser', () => {
    for (const event of ['like_added', 'like_removed', 'comment_posted']) {
      expect(ends(`channel:live/${event}`)).toEqual({ from: ['live'], to: ['web'] });
    }
    const handlers = graph.edges
      .filter((edge) => edge.type === 'handles' && edge.from.startsWith('consumer:web'))
      .map((edge) => edge.to);
    expect(handlers.sort()).toEqual([
      'web#src/features/alerts.ts:onRaised',
      'web#src/features/inbox.ts:watchInbox',
      'web#src/screens/latest-comment.tsx:LatestComment.onPosted',
      'web#src/screens/post-likes.ts:watchPost',
      'web#src/services/presence.ts:showTyping',
      'web#src/services/relays.ts:fallbacks[0].onRemoved',
    ]);
  });

  it("joins what a module's own statements and a class component's constructor listen for and emit (R213)", () => {
    // Listened for at the top of the module that opens the socket.
    expect(ends('channel:live/user_typing')).toEqual({ from: ['live'], to: ['web'] });
    // Emitted from the top, in a listener the top hands its `connect`.
    const top = graph.edges.filter((edge) => edge.type === 'calls' && edge.from === 'web#src/services/presence.ts:presence.ts:top').map((edge) => edge.to);
    expect(top).toEqual(['producer:web#src/services/presence.ts:14:30']);
    expect(graph.edges.filter((edge) => edge.type === 'emits' && edge.from === top[0]).map((edge) => edge.to)).toEqual(['channel:live/post_watch']);
    // Listened for in a class component's constructor, by the field holding the listener.
    const posted = graph.edges
      .filter((edge) => edge.type === 'consumes' && edge.from === 'channel:live/comment_posted')
      .map((edge) => edge.to)
      .sort();
    expect(posted).toEqual(['consumer:web#src/screens/latest-comment.tsx:LatestComment.onPosted', 'consumer:web#src/screens/post-likes.ts:watchPost']);
  });

  it('names a class held in a property, an array or a function\'s return as the broker reader does, not class@<line> (R217)', () => {
    const callers = (event: string): string[] =>
      graph.edges
        .filter((edge) => edge.type === 'emits' && edge.to === `channel:live/${event}` && edge.from.startsWith('producer:web#src/services/relays.ts'))
        .flatMap((emit) => graph.edges.filter((edge) => edge.type === 'calls' && edge.to === emit.from).map((edge) => edge.from));
    expect(callers('like_remove')).toEqual(['web#src/services/relays.ts:relays.Liker.unlike']);
    expect(callers('post_watch')).toEqual(['web#src/services/relays.ts:makeWatcher().watch']);
    expect(graph.edges.filter((edge) => edge.type === 'consumes' && edge.from === 'channel:live/like_removed').map((edge) => edge.to).sort()).toEqual([
      'consumer:web#src/screens/post-likes.ts:watchPost',
      'consumer:web#src/services/relays.ts:fallbacks[0].onRemoved',
    ]);
    expect(graph.nodes.some((node) => node.id.includes('class@'))).toBe(false);
  });

  it("joins a socket a factory of the repository's own returns, on the namespace its caller hands it (R219)", () => {
    expect(ends('channel:alerts/alert:raised')).toEqual({ from: ['live'], to: ['web'] });
    expect(ends('channel:alerts/alert:ack')).toEqual({ from: ['web'], to: ['live'] });
    expect(ends('channel:inbox/message:received')).toEqual({ from: ['live'], to: ['web'] });
    // Nothing is left on the root for the factory's callers.
    expect(graph.nodes.some((node) => node.id === 'channel:alert:raised' || node.id === 'channel:message:received')).toBe(false);
    // The factory's own listener is on whichever namespace each caller hands in.
    const factory = graph.unresolved.filter((row) => row.file === 'src/services/authed-socket.ts' && row.reason === 'channel-dynamic');
    expect(factory).toHaveLength(1);
  });

  it('draws the browser end heuristic, and says so once for the service', () => {
    const browser = graph.edges.filter(
      (edge) => (edge.type === 'emits' && edge.from.startsWith('producer:web')) || (edge.type === 'consumes' && edge.to.startsWith('consumer:web')),
    );
    expect(browser.length).toBeGreaterThan(0);
    expect(new Set(browser.map((edge) => edge.confidence))).toEqual(new Set(['heuristic']));
    expect(summariseBuild(built)).toContain(
      'web read receivers by the class their declaration names, as its package is not installed: socket.io-client (13 calls, Socket in socket, this.socket)',
    );
  });
});
