/** The address a FastAPI path is (P435). */
import { PARAM_PLACEHOLDER, UNREAD_SPAN, normalizePath } from '@flowatlas/core';

/** `{name}` and `{name:converter}` as the framework finds them: nothing else in braces is a parameter. */
const PARAMETER = /\{([A-Za-z_][A-Za-z0-9_]*)(?::([A-Za-z_][A-Za-z0-9_]*))?\}/g;

/** The converter that takes the slashes too. */
const REST = 'path';

/** What the literal text of a path may not hold, since an address means something by it. */
const RESERVED = [PARAM_PLACEHOLDER, UNREAD_SPAN, '?', '#'];

const segmentOf = (segment: string): string | undefined => {
  const parameters = [...segment.matchAll(PARAMETER)];
  const literal = segment.replace(PARAMETER, '\n');
  if (literal === '*' || RESERVED.some((mark) => literal.includes(mark))) return undefined;
  if (!parameters.some((each) => each[2] === REST)) return literal.replaceAll('\n', PARAM_PLACEHOLDER);
  // Slashes taken in the middle of a segment have no spelling a request could be matched on.
  return literal === '\n' ? '*' : undefined;
};

/**
 * The address of a path as the framework serves it, or `undefined` where an
 * address cannot say it: `:id`, `<id>` and `{item-id}` are plain text to the
 * framework and parameters to an address, so such a path is a row and never a
 * route that would answer everything.
 */
export const addressOf = (path: string): string | undefined => {
  if (!path.startsWith('/')) return undefined;
  if (path === '/') return path;
  // The slash at the end is redirected to the address without it.
  const segments = path.slice(1).replace(/\/$/, '').split('/').map(segmentOf);
  if (segments.includes(undefined) || segments.includes('')) return undefined;
  const address = `/${segments.join('/')}`;
  return normalizePath(address) === address ? address : undefined;
};

/** Whether a converter keeps a path from taking everything a plain parameter there would. */
export const isNarrowed = (path: string): boolean =>
  [...path.matchAll(PARAMETER)].some((each) => each[2] !== undefined && each[2] !== REST && each[2] !== 'str');
