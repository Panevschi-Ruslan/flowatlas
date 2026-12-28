import { accessOf, doubtsOf, unreadSaid, type AccessGuard, type GraphNode } from '@flowatlas/core';

/**
 * What stands in front of each way in, and from where, for the page (P76).
 *
 * Keyed by the entry's position in `nodes`. `g` lists the checks in the order
 * they run, each as `[name, where, via, skippedBy?, probable?]` — `where` is
 * `global`, `module`, `controller` or `route`, `via` how it was attached
 * (`APP_GUARD in AuthModule`), `skippedBy` the decorator that switches it
 * off for this route, empty where only what follows it is said, and `probable`
 * why the check is not certain to turn a caller away (P437). `o` lists the
 * opt-outs written on the handler or its class as
 * `[decorator, public, where, skips]`, `public` 1 when the decorator says the
 * route is open on purpose and `skips` the checks that read its flag,
 * comma-separated. `u` says what stands there and was not read.
 */
export interface PackedAccessOf {
  g: Array<[name: string, where: string, via: string, skippedBy?: string, probable?: string]>;
  o?: Array<[decorator: string, isPublic: 0 | 1, where: string, skips: string]>;
  u?: string[];
}

export type PackedAccess = Record<number, PackedAccessOf>;

const packGuard = (guard: AccessGuard): PackedAccessOf['g'][number] => {
  const doubts = doubtsOf(guard);
  if (doubts !== undefined) return [guard.name, guard.where, guard.via, guard.skippedBy ?? '', doubts.join('; ')];
  return guard.skippedBy === undefined ? [guard.name, guard.where, guard.via] : [guard.name, guard.where, guard.via, guard.skippedBy];
};

export const packAccess = (nodes: readonly GraphNode[]): PackedAccess | undefined => {
  const out: PackedAccess = {};
  nodes.forEach((node, index) => {
    if (node.type !== 'entry') return;
    const access = accessOf(node);
    if (access === undefined) return;
    out[index] = {
      g: access.guards.map(packGuard),
      ...(access.optOuts === undefined
        ? {}
        : {
            o: access.optOuts.map(
              (item) => [item.decorator, item.public ? 1 : 0, item.where, item.skips.join(', ')] as [string, 0 | 1, string, string],
            ),
          }),
      ...(access.unread === undefined ? {} : { u: access.unread.map(unreadSaid) }),
    };
  });
  return Object.keys(out).length === 0 ? undefined : out;
};
