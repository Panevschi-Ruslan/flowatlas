import type { ValueFilter } from './adapters/deployment.js';

/**
 * Three facts a reader of a deployment leaves on the graph for the linker to
 * finish, because finishing them needs every repository's graph at once.
 *
 * Each is a key of a node's `meta` and a shape, stated here so that whoever
 * writes one and the linker that reads it cannot come to spell it differently.
 * None of them names a platform: a value a function is deployed with, an address
 * waiting on such a value, and a channel named by a filter rather than by a name
 * are the same things wherever code is deployed.
 */

/**
 * On a node that runs code a deployment configures - a deployed function's
 * entry - the values it is deployed with, by variable: a record of
 * {@link EnvironmentValue}.
 */
export const ENVIRONMENT_META = 'environment';

/** One value a deployment sets, as the graph keeps it. */
export interface EnvironmentValue {
  /** What it is written as, for a reader: a reference or a literal. */
  readonly written: string;
  /**
   * The value, when it was read: the deployed name of what it refers to, or the
   * text the files settle. Absent when it was not read, and `unread` says why.
   */
  readonly value?: string;
  /** What the value refers to, when it refers to something deployed. */
  readonly kind?: string;
  readonly unread?: string;
  /** The input variable it depends on, when that is why it is not read. */
  readonly variable?: string;
  /** The variable files that disagree on it, and what each says. */
  readonly files?: Readonly<Record<string, string>>;
  /** The key of a value another deployment publishes, which this one is (P249). */
  readonly imported?: string;
  /** The service that declares what it refers to, where that is another one's: an API it publishes (P249). */
  readonly service?: string;
  /** For an API's address, written out, the path it asks for on the API, after its stage (P268). */
  readonly path?: string;
  /** That API's address is built around a reference to it rather than written out with an id (P272). */
  readonly referenced?: boolean;
}

/**
 * On a node that runs code a deployment configures, what the deployment lets
 * it send to, write to, invoke or start (P272): a list of {@link GrantValue}.
 */
export const GRANTS_META = 'grants';

/** One grant, as the graph keeps it: the deployment's `DeployedGrant`, minus where it is written. */
export interface GrantValue {
  /** The kind of thing granted, as `DeployedKind` spells it. */
  readonly kind: string;
  readonly name?: string;
  readonly any?: string;
  readonly unread?: string;
  readonly by: string;
}

/**
 * On a producer whose address is not read, the address with the part it
 * could not read named by the kind of deployed thing that part names (P272):
 * a list of {@link GrantableAddress}. What the deployment of a function that
 * runs it grants it of that kind, where it grants a few things by name, is
 * where it can send.
 */
export const GRANTABLE_META = 'grantable';

/** A part of an address: written in the code, or the one part it could not read, by what it names. */
export type GrantablePart = string | { readonly granted: string };

/** An address a grant may bound, and the message sent to it. */
export interface GrantableAddress {
  readonly parts: readonly GrantablePart[];
  readonly payload?: string;
}

/**
 * On a repository's node, the values its deployments publish for other
 * deployments to read (P249): a list of {@link ExportedValue}.
 */
export const EXPORTS_META = 'exports';

/** One published value, as the graph keeps it. */
export interface ExportedValue {
  readonly keys: readonly string[];
  readonly address: string;
  readonly file: string;
  readonly line: number;
  /** What the value names, as an {@link EnvironmentValue} spells it: `kind` and the name in `value`. */
  readonly kind?: string;
  readonly value?: string;
  /** The value as text, when it is text. */
  readonly text?: string;
  readonly unread?: string;
  readonly deployedBy?: string;
}

/**
 * On a repository's node, every place its deployments read a value another
 * publishes (P249): a list of {@link ImportedValue}. Something imported is
 * named by its key's stand-in, which the linker renames to what the value
 * names, and a value of the environment carries the key under `imported`.
 */
export const IMPORTS_META = 'imports';

/** One place a published value is read. */
export interface ImportedValue {
  readonly key: string;
  readonly file: string;
  readonly line: number;
  readonly what: string;
  /** The kinds it may be, where it is used; absent where it may be anything. */
  readonly kinds?: readonly string[];
  /** One reading of the declaration per kind it may be, by address, of which the linker keeps one (P253). */
  readonly alternatives?: readonly { readonly kind: string; readonly address: string }[];
  /** `name` where the value is the name of what it names, written into an address of it (P253). */
  readonly as?: 'name';
  /** The name built of several values it is one part of, each part's stand-in in place (P259). */
  readonly within?: string;
  /** The repository whose value it was joined to, once it is. */
  readonly from?: string;
}

/**
 * On a producer, every address it sends to that is one value of the
 * environment away from being read: a list of {@link AwaitedAddress}.
 */
export const AWAITING_META = 'awaiting';

/**
 * On a channel, that a deployment declares it - a table's stream, a stream - by
 * what declares it; on a producer that publishes only onto such a channel,
 * `true` under {@link WHERE_DECLARED_META}. The linker keeps such a producer's
 * edge onto a declared channel and drops the rest, with the producer, its
 * rows and a channel left with nothing (P51).
 */
export const CHANNEL_DECLARED_META = 'declaredBy';
export const WHERE_DECLARED_META = 'whereDeclared';

/**
 * One part of an address: written in the code, or the value of an environment
 * variable with the longer spellings the name may be written inside (`forms`,
 * each a regular expression whose first group is the name), and the name the
 * code falls back to where the variable is not set (`otherwise`, from
 * `process.env.X ?? 'default'`; R175) - or, where settings parsed from the
 * environment write a default deeper than is read, why it is not read and
 * where it is written (`defaultUnread`, R218), no `otherwise` then.
 */
export type AwaitedPart =
  | string
  | { readonly environment: string; readonly forms?: readonly string[]; readonly otherwise?: string; readonly defaultUnread?: string };

/**
 * The name inside a longer spelling of it.
 *
 * Each form is a regular expression whose first group is the name; the first
 * that matches answers, and a value none matches is the name as written. Applied
 * to a pattern as readily as to a name, because the part a pattern leaves open
 * is often exactly the part the form drops - a region, an account.
 */
export const nameWithin = (value: string, forms: readonly string[] = []): string => nameInForms(value, forms) ?? value;

/** The name inside a longer spelling of it, or `undefined` when no form fits. */
export const nameInForms = (value: string, forms: readonly string[]): string | undefined => {
  for (const form of forms) {
    const found = new RegExp(form).exec(value)?.[1];
    if (found !== undefined && found !== '') return found;
  }
  return undefined;
};

/**
 * What joins the parts of an address into the name of its channel.
 *
 * Stated once for every side that spells a name in parts: a publisher read
 * from code joins what it read with it, a reader of a deployment joins the
 * names it settled with it, and a pattern is matched against a name split on it.
 */
export const ADDRESS_SEPARATOR = '/';

/** An address waiting on the environment, and the message sent to it. */
export interface AwaitedAddress {
  /** The channel's name in parts, joined by `ADDRESS_SEPARATOR` once every part is known. */
  readonly parts: readonly AwaitedPart[];
  /** The type id of the message, when it was read. */
  readonly payload?: string;
}

/**
 * On a consumer, the channels it takes from when they are selected by a filter
 * rather than named: a {@link ChannelPattern}. The linker joins it to every
 * channel in the project whose name the pattern matches.
 */
export const CHANNEL_PATTERN_META = 'channelPattern';

/**
 * A channel name as a filter: one entry per `ADDRESS_SEPARATOR`-separated part of the name, in
 * order. A part with no filters matches any value; several are any-of.
 */
export interface ChannelPattern {
  readonly parts: readonly { readonly name: string; readonly filters: readonly ValueFilter[] }[];
}

/** How a channel matched a pattern. */
export interface PatternMatch {
  /** Every part matched by an exact value, which is a join as good as a name. */
  readonly exact: boolean;
  /** Why the match is not exact, one phrase per part that is not. */
  readonly because: readonly string[];
}

const wildcardTest = (pattern: string): RegExp =>
  new RegExp(`^${pattern.split('*').map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);

/** Whether one value passes one filter. */
const passes = (value: string, filter: ValueFilter): boolean => {
  if ('equals' in filter) return value === filter.equals;
  if ('prefix' in filter) return value.startsWith(filter.prefix);
  if ('suffix' in filter) return value.endsWith(filter.suffix);
  if ('equalsIgnoreCase' in filter) return value.toLowerCase() === filter.equalsIgnoreCase.toLowerCase();
  if ('wildcard' in filter) return wildcardTest(filter.wildcard).test(value);
  if ('anythingBut' in filter) return !filter.anythingBut.some((inner) => passes(value, inner));
  if ('exists' in filter) return filter.exists;
  return false;
};

/** A filter as a phrase. */
const phrase = (filter: ValueFilter): string => {
  if ('equals' in filter) return JSON.stringify(filter.equals);
  if ('prefix' in filter) return `prefix ${JSON.stringify(filter.prefix)}`;
  if ('suffix' in filter) return `suffix ${JSON.stringify(filter.suffix)}`;
  if ('equalsIgnoreCase' in filter) return `${JSON.stringify(filter.equalsIgnoreCase)} in any case`;
  if ('wildcard' in filter) return `wildcard ${JSON.stringify(filter.wildcard)}`;
  if ('anythingBut' in filter) return `anything but ${filter.anythingBut.map(phrase).join(' or ')}`;
  if ('exists' in filter) return filter.exists ? 'present' : 'absent';
  return filter.unread;
};

/**
 * Whether a channel's name matches a pattern, and how.
 *
 * Every part is matched as written: an exact value is an exact match, and any
 * other filter - a prefix, a negation, a wildcard, a part not filtered at all -
 * is a match the tool worked out rather than a name both sides wrote, which the
 * answer says and the caller ranks below a name (I3). A part of the channel's
 * name that was not read on the publishing side (`*`) matches only a part that
 * is not filtered. A filter this reading does not evaluate matches nothing.
 */
export const matchChannelPattern = (name: string, pattern: ChannelPattern): PatternMatch | undefined => {
  const segments = name.split(ADDRESS_SEPARATOR);
  if (segments.length !== pattern.parts.length) return undefined;
  const because: string[] = [];
  for (const [index, part] of pattern.parts.entries()) {
    const segment = segments[index] as string;
    if (part.filters.length === 0) {
      because.push(`${part.name} is not filtered`);
      continue;
    }
    if (segment.includes('*')) return undefined;
    const matched = part.filters.find((filter) => passes(segment, filter));
    if (matched === undefined) return undefined;
    if (!('equals' in matched)) because.push(`${part.name} ${JSON.stringify(segment)} matches ${phrase(matched)}`);
  }
  return { exact: because.length === 0, because };
};

/**
 * On a consumer that takes its channels by a filter and carries what it takes on
 * to other channels - a rule whose target is another bus - where it carries
 * them: a {@link ChannelForward}. The linker has the publisher it names put each
 * channel the filter matched onto the channel the forward renames it to, so
 * whatever reads that channel sees it.
 */
export const CHANNEL_FORWARD_META = 'forwardsTo';

/** Where a consumer carries what it takes. */
export interface ChannelForward {
  /** The publisher that puts it there. */
  readonly producer: string;
  /** For each part of a matched channel's name, by position, a value to put in its place, or `null` to keep it. */
  readonly parts: readonly (string | null)[];
}

/** The name a forward gives a channel it carries on, or `undefined` when the name does not have the forward's parts. */
export const forwardedName = (name: string, forward: ChannelForward): string | undefined => {
  const segments = name.split(ADDRESS_SEPARATOR);
  if (segments.length !== forward.parts.length) return undefined;
  return segments.map((segment, index) => forward.parts[index] ?? segment).join(ADDRESS_SEPARATOR);
};
