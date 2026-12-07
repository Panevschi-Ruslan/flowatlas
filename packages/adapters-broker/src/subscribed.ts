import { patternText, UNREAD_PART, type SubscriptionPattern } from '@flowatlas/core';
import type { PatternSpelling, SubscriptionSpelling } from './adapters/types.js';

/**
 * What one subscription's name says on a transport that subscribes by a
 * pattern (P410, P409): the channel it is drawn on, the group whose members
 * share its messages where the name says one, and the P407 pattern where the
 * name is one by its transport's syntax.
 */
export interface Subscribed {
  /**
   * The name the channel is drawn under: the filter of a shared subscription,
   * else the name as written; a pattern bound on an exchange of a known type,
   * with the exchange beside it (P411).
   */
  readonly name: string;
  /** The group a shared subscription names. */
  readonly group?: string;
  readonly pattern?: SubscriptionPattern;
  /**
   * The name is written in a pattern's syntax and a part of it was not read
   * (P409): kept as a name, which the reader says in a row. The part not
   * read is `${…}`, no wildcard of anyone's (R183), so the wildcards the
   * row is about are ones the code wrote.
   */
  readonly unread?: true;
}

/** How the patterns of one subscription are read: off for a handler whose server leaves them off, or on as far as can be told. */
export interface PatternsAt {
  /** The transport reads this subscription's name as a name (a server's `wildcards` left off, a verb that takes a name). */
  readonly off?: boolean;
  /** Why patterns are only taken to be on: the setting that turns them on is not read. */
  readonly assumed?: string;
  /** The exchange the subscription is bound on, its pattern scoped to it (P411). */
  readonly exchange?: string;
  /** Where the binding's own dispatch lets a segments pattern's many-wildcard stand, where it narrows the spelling's (P411). */
  readonly manyAt?: 'anywhere' | 'end';
}

/** A pattern scoped to the exchange it is bound on, and read by its binding's dispatch, where `at` says (P411). */
const boundTo = (pattern: SubscriptionPattern, at: PatternsAt): SubscriptionPattern => {
  const scoped = at.exchange === undefined ? pattern : { ...pattern, scope: { ...pattern.scope, exchange: at.exchange } };
  return at.manyAt === undefined || scoped.kind !== 'segments' ? scoped : { ...scoped, manyAt: at.manyAt };
};

/** The characters that make a glob more than a name. */
const GLOB_CHARACTERS = /[*?[\\]/;

/**
 * Whether a name is a pattern by a spelling, and the pattern's own values:
 * each kind of `PatternSpelling` is one branch, and a new kind one more.
 */
const patternOf = (
  spelling: PatternSpelling,
  name: string,
  adapter: string,
  assumed: string | undefined,
): SubscriptionPattern | undefined => {
  const scope = { scope: { adapter }, ...(assumed === undefined ? {} : { assumed }) };
  switch (spelling.kind) {
    case 'segments': {
      const wildcard = name.split(spelling.delimiter).some((segment) => segment === spelling.one || segment === spelling.many);
      if (!wildcard) return undefined;
      return {
        kind: 'segments',
        text: name,
        delimiter: spelling.delimiter,
        one: spelling.one,
        ...(spelling.many === undefined ? {} : { many: spelling.many }),
        manyAt: spelling.manyAt,
        manyMayBeEmpty: spelling.manyMayBeEmpty,
        ...(spelling.hiddenFirst === undefined ? {} : { hiddenFirst: spelling.hiddenFirst }),
        ...scope,
      };
    }
    case 'glob':
      return GLOB_CHARACTERS.test(name) ? { kind: 'glob', text: name, ...scope } : undefined;
    case 'regex':
      // A name written as a string is that name: a regular expression is told
      // apart by how it is written, not by its characters (`regexSubscribed`).
      return undefined;
  }
};

/** The separators a bus of one's own is taken to split a name by, where its description says no pattern spelling (R222). */
const GUESSED_DELIMITERS = [':', '.', '/'] as const;

/**
 * The spelling a subscription of a bus of one's own is taken to write a
 * pattern in, where the description says none (R222): a whole segment `*`
 * between one of the usual separators, a one-segment wildcard, the reading
 * only assumed and saying why. Before R183 such a `*` met a publish whose part
 * was not read on one channel by its name; since then a name is a name unless
 * the description says otherwise, so a description written for 0.7.0 left
 * every such subscription on a channel nothing publishes to, silently.
 * Undefined where the name holds no such segment, or a part not read.
 */
export const guessedSpelling = (name: string): { readonly spelling: SubscriptionSpelling; readonly assumed: string } | undefined => {
  if (name.includes(UNREAD_PART)) return undefined;
  for (const delimiter of GUESSED_DELIMITERS) {
    const segments = name.split(delimiter);
    if (segments.length < 2 || !segments.includes('*')) continue;
    return {
      spelling: { pattern: { kind: 'segments', delimiter, one: '*', manyAt: 'end', manyMayBeEmpty: false } },
      assumed: `the bus's description says no subscriptionSpelling, so a whole \`*\` segment between \`${delimiter}\` is taken as a one-segment wildcard; declare subscriptionSpelling.pattern to make it certain`,
    };
  }
  return undefined;
};

/** A subscription by a regular expression the code writes (P412), drawn on the channel named by its text. */
export const regexSubscribed = (source: string, flags: string, adapter: string): Subscribed => {
  const pattern: SubscriptionPattern = { kind: 'regex', source, flags, scope: { adapter } };
  return { name: patternText(pattern), pattern };
};

/**
 * A subscription's name read by its transport's spelling.
 *
 * A pattern is what the code wrote whole: a name with a part that could not
 * be read (`orders.${region}`) carries the reader's `${…}` for that part
 * (R183), and is never read as a pattern (P407, item 7) - it keeps the
 * reading as a name, said `unread` where the parts read hold a wildcard. On a
 * segments transport a wildcard is a whole segment: `orders*` is a name; on a
 * glob transport any of `*` `?` `[` `\` makes the name a pattern.
 */
export const readSubscribed = (
  spelling: SubscriptionSpelling | undefined,
  written: string,
  adapter: string,
  at: PatternsAt = {},
): Subscribed => {
  if (spelling === undefined) return { name: written };
  const { pattern: syntax, sharedPrefix } = spelling;
  let name = written;
  let group: string | undefined;
  if (syntax.kind === 'segments' && sharedPrefix !== undefined && written.startsWith(sharedPrefix)) {
    const rest = written.slice(sharedPrefix.length);
    const split = rest.indexOf(syntax.delimiter);
    // `$share/<group>/<filter>`, both parts there; anything less is a name.
    if (split > 0 && split < rest.length - 1) {
      group = rest.slice(0, split);
      name = rest.slice(split + 1);
    }
  }
  const shared = group === undefined ? {} : { group };
  if (at.off === true) return { name, ...shared };
  const pattern = patternOf(syntax, name, adapter, at.assumed);
  if (pattern === undefined) return { name, ...shared };
  return name.includes(UNREAD_PART) ? { name, ...shared, unread: true } : { name, ...shared, pattern: boundTo(pattern, at) };
};
