import type { Node as TsNode } from 'ts-morph';

/**
 * The socket calls a browser's reading drew, for the server half of the same
 * directory to leave alone (R220).
 *
 * A full-stack framework's directory - SvelteKit's, Nuxt's, Next's - is read
 * by both halves into one builder: the browser half first, its sockets by the
 * browser reader's own pass, then the server half's channel reader over every
 * file. A browser's `socket.on('order_update', …)` written at a store
 * module's top would be read twice: once by the browser half, its listener
 * the top or the function the caller hands in, and once by the server half,
 * as a way in of the service with the arrow as its handler - two consumers of
 * one subscription. The browser half says which calls it drew, on the
 * context's `meta` the halves share, and the server half skips them.
 *
 * Only a call on the browser client's own socket is marked; a server's socket
 * in the same directory stays the server half's to read.
 */
const BROWSER_DRAWN_META = 'browserDrawnSockets';

const drawnIn = (meta: Record<string, unknown> | undefined): Set<TsNode> | undefined => {
  const known = meta?.[BROWSER_DRAWN_META];
  return known instanceof Set ? (known as Set<TsNode>) : undefined;
};

/** Says the browser half drew this call. */
export const markBrowserDrawn = (meta: Record<string, unknown> | undefined, call: TsNode): void => {
  if (meta === undefined) return;
  const known = drawnIn(meta) ?? new Set<TsNode>();
  known.add(call);
  meta[BROWSER_DRAWN_META] = known;
};

/** Whether the browser half of this directory drew this call already. */
export const isBrowserDrawn = (meta: Record<string, unknown> | undefined, call: TsNode): boolean => drawnIn(meta)?.has(call) === true;
