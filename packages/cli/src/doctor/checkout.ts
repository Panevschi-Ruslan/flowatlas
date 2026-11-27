import { checkoutLine, unreadLine, type CheckoutMoved, type UnreadService, type Unresolved } from '@flowatlas/core';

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
