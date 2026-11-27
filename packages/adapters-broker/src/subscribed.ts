import type { SegmentsPattern } from '@flowatlas/core';
import type { SubscriptionSpelling } from './adapters/types.js';

/**
 * What one subscription's name says on a transport that subscribes by a
 * pattern (P410): the channel it is drawn on, the group whose members share
 * its messages where the name says one, and the P407 pattern where a segment
 * of the name is a wildcard of the transport.
 */
export interface Subscribed {
  /** The name the channel is drawn under: the filter of a shared subscription, else the name as written. */
  readonly name: string;
  /** The group a shared subscription names. */
  readonly group?: string;
  readonly pattern?: SegmentsPattern;
}

/**
 * A subscription's name read by its transport's spelling.
 *
 * A pattern is what the code wrote whole: a name with a part that could not
 * be read (`orders.${region}`) carries the reader's `*` for that part, which
 * is no wildcard of anyone's, so such a name is never read as a pattern
 * (P407, item 7) - it keeps today's reading as a name. A wildcard is a whole
 * segment: `orders*` is a name on every transport that splits on segments.
 */
export const readSubscribed = (
  spelling: SubscriptionSpelling | undefined,
  written: string,
  wholeRead: boolean,
  adapter: string,
): Subscribed => {
  if (spelling === undefined) return { name: written };
  const { segments, sharedPrefix } = spelling;
  let name = written;
  let group: string | undefined;
  if (sharedPrefix !== undefined && written.startsWith(sharedPrefix)) {
    const rest = written.slice(sharedPrefix.length);
    const at = rest.indexOf(segments.delimiter);
    // `$share/<group>/<filter>`, both parts there; anything less is a name.
    if (at > 0 && at < rest.length - 1) {
      group = rest.slice(0, at);
      name = rest.slice(at + 1);
    }
  }
  const shared = group === undefined ? {} : { group };
  if (!wholeRead) return { name, ...shared };
  const wildcard = name.split(segments.delimiter).some((segment) => segment === segments.one || segment === segments.many);
  if (!wildcard) return { name, ...shared };
  return {
    name,
    ...shared,
    pattern: {
      kind: 'segments',
      text: name,
      delimiter: segments.delimiter,
      one: segments.one,
      ...(segments.many === undefined ? {} : { many: segments.many }),
      manyAt: segments.manyAt,
      manyMayBeEmpty: segments.manyMayBeEmpty,
      ...(segments.hiddenFirst === undefined ? {} : { hiddenFirst: segments.hiddenFirst }),
      scope: { adapter },
    },
  };
};
