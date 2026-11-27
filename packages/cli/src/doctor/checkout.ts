import { behindLine, checkoutLine, unreadLine, type CheckoutBehind, type CheckoutMoved, type UnreadService, type Unresolved } from '@flowatlas/core';

/**
 * The reason a row about a checkout that moved since the build carries (P230).
 *
 * Asked when `doctor` runs, like the age of a declared document (R78): the
 * commit a checkout is on moves whenever anybody switches branch, so the
 * build records the one it read and this is the only place the two are
 * compared. Info: it decides no exit code and moves no baseline, since a graph
 * one commit behind is often all anyone needs.
 */
export const CHECKOUT_REASON = 'checkout-moved';

/** One row per service whose checkout is not where the build found it. */
export const checkoutRows = (moved: readonly CheckoutMoved[]): Unresolved[] =>
  moved.map((item) => ({
    file: '.',
    line: 1,
    reason: CHECKOUT_REASON,
    level: 'info',
    service: item.service,
    symbol: item.service,
    message: `${checkoutLine(item)}: the graph describes the commit it was built on`,
    hint: 'Run flowatlas build; flowatlas hook install rebuilds in the background after every checkout and merge.',
  }));

/**
 * The reason a row about source files added since the build carries (P413):
 * files the build's own selection would read, in a directory it read from,
 * with no stamp. Info, like a checkout that moved: it decides no exit code.
 */
export const UNREAD_REASON = 'files-unread';

/** One row per service holding source files added since the build that the graph never read. */
export const unreadRows = (found: readonly UnreadService[]): Unresolved[] =>
  found.map((item) => ({
    file: item.files[0] as string,
    line: 1,
    reason: UNREAD_REASON,
    level: 'info',
    service: item.service,
    symbol: item.service,
    ...(item.files.length > 1 ? { sites: item.files.length } : {}),
    message: `${unreadLine(item)}: an answer that nobody calls something may be missing the caller in it`,
    hint: 'Run flowatlas build; mcp.rebuild: on-change has the graph server rebuild in the background when an answer finds one.',
  }));

/**
 * The reason a row about a checkout behind its upstream branch carries
 * (P414), counted from the remote-tracking ref the last fetch wrote: never a
 * fetch. Info: the graph is true of the disk; the disk is behind the team.
 */
export const BEHIND_REASON = 'checkout-behind';

/** One row per checkout behind its upstream, on its first service, naming every service in it. */
export const behindRows = (behind: readonly CheckoutBehind[], nowMs: number = Date.now()): Unresolved[] =>
  behind.map((item) => ({
    file: '.',
    line: 1,
    reason: BEHIND_REASON,
    level: 'info',
    service: item.services[0] as string,
    symbol: item.services.join(', '),
    message: `${behindLine(item, nowMs)}: the graph describes the code on this disk, not what the team merged`,
    hint: "Pull, then run flowatlas build; or flowatlas pull for the team's graph.",
  }));
