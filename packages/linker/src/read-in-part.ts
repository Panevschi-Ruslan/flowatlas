/**
 * The services a missing package may have hidden a caller in (R265).
 *
 * A client whose package is not installed has no type, so what it sends is in
 * no graph: `impact` listed two ways in of three and said it was all of them.
 * The gap is recorded (`module-not-installed`). What was missing is the one
 * question every answer about callers has to ask of it: could this place be a
 * request or a message to the service asked about?
 *
 * It could where all of these hold, and only then is it said:
 *
 * - the place is a call nothing could follow, or a client nothing could
 *   inject; a type alone sends nothing;
 * - the package it points into is not one known to reach no other service (a
 *   framework, a database, a validator), nor one whose sends are read without
 *   it (a broker's or a GraphQL client, told by its import);
 * - it is in another service than the one it could reach, and that one is
 *   reached in a way the package could use: a route for a client of requests,
 *   a route or a channel for a package nobody knows.
 */
import { causePartsOf, wasMissed, type CantFollowRow, type CauseSample, type GraphNode } from '@flowatlas/core';
import { sentBy, type Reaching } from './packages-that-send.js';

export type { Reaching };

/** The services asked about, each with how another could reach the part asked about. */
export type ReachedServices = ReadonlyMap<string, ReadonlySet<Reaching>>;

const MISSING_PACKAGE = 'module-not-installed';

/** The rows that are a call or an injected client, by its type or by a token; every other one is a type, a name or a module. */
const PLACES_THAT_SEND: ReadonlySet<string> = new Set(['call-dynamic-receiver', 'call-through-token', 'di-type-unresolved', 'di-token-unknown']);

/** How a way in of each kind is reached from another service; a kind not here is reached by a person or a clock. */
const REACHED_BY_KIND: Readonly<Record<string, readonly Reaching[]>> = {
  http: ['request'],
  graphql: ['request'],
  invoke: ['request'],
  workflow: ['request'],
  rpc: ['request', 'message'],
  event: ['message'],
};

/** How another service reaches a way in of this kind, `[]` where none does. */
export const reachingOfKind = (kind: string | undefined): readonly Reaching[] => REACHED_BY_KIND[kind ?? 'http'] ?? [];

/** How another service reaches a node itself: a route is asked, a consumer is sent to, code is reached through one of them. */
export const reachingOf = (node: Pick<GraphNode, 'type' | 'kind'>): readonly Reaching[] => {
  if (node.type === 'entry') return reachingOfKind(node.kind);
  return node.type === 'consumer' ? ['message'] : [];
};

/** The services several ways in are reached in, each with how. */
export const reachedServices = (found: Iterable<{ service: string; by: readonly Reaching[] }>): ReachedServices => {
  const reached = new Map<string, Set<Reaching>>();
  for (const { service, by } of found) {
    if (service === '' || by.length === 0) continue;
    const known = reached.get(service) ?? new Set<Reaching>();
    for (const one of by) known.add(one);
    reached.set(service, known);
  }
  return reached;
};

/** A service read in part: the packages it lacks, a place of each, and the services asked about that it may reach there. */
export interface ReadInPart {
  service: string;
  packages: Array<{ package: string; first?: CauseSample }>;
  /** The services it may reach, each with how. */
  reaches: Array<{ service: string; by: Reaching[] }>;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The services that may reach one asked about from a place a missing package left unread, in name order. */
export const readInPart = (rows: Iterable<CantFollowRow>, reached: ReachedServices): ReadInPart[] => {
  if (reached.size === 0) return [];
  const found = new Map<string, { packages: Map<string, CauseSample | undefined>; reaches: Map<string, Set<Reaching>> }>();
  for (const row of rows) {
    const service = row.service ?? '';
    if (service === '' || !PLACES_THAT_SEND.has(row.reason) || !wasMissed(row)) continue;
    for (const part of causePartsOf(row)) {
      if (part.cause !== MISSING_PACKAGE || part.package === undefined) continue;
      const sends = sentBy(part.package);
      for (const [target, by] of reached) {
        const shared = target === service ? [] : [...sends].filter((one) => by.has(one));
        if (shared.length === 0) continue;
        const known = found.get(service) ?? { packages: new Map(), reaches: new Map() };
        found.set(service, known);
        if (!known.packages.has(part.package)) known.packages.set(part.package, part.samples[0]);
        known.reaches.set(target, new Set([...(known.reaches.get(target) ?? []), ...shared]));
      }
    }
  }
  return [...found]
    .sort(([a], [b]) => byText(a, b))
    .map(([service, { packages, reaches }]) => ({
      service,
      packages: [...packages].sort(([a], [b]) => byText(a, b)).map(([name, first]) => ({ package: name, ...(first === undefined ? {} : { first }) })),
      reaches: [...reaches].sort(([a], [b]) => byText(a, b)).map(([name, by]) => ({ service: name, by: [...by].sort(byText) })),
    }));
};

/** The most services said one by one, and the most names in one of their lines; the rest are counted. */
const MOST_SERVICES = 3;
const MOST_NAMES = 3;

/** Names in one line, `a, b and c`; past the most, how many more. */
const named = (names: readonly string[], joined: 'and' | 'or' = 'and'): string => {
  const said = names.length <= MOST_NAMES ? [...names] : [...names.slice(0, MOST_NAMES), `${names.length - MOST_NAMES} more`];
  const last = said.pop() ?? '';
  return said.length === 0 ? last : `${said.join(', ')} ${joined} ${last}`;
};

/** A line about a service read in part: what may be missing, and what to do about it. */
export interface ReadInPartLine {
  /** Null on the line that counts the services past the ones named. */
  service: string | null;
  message: string;
}

const lineOf = ({ service, packages, reaches }: ReadInPart): ReadInPartLine => {
  const by = new Set(reaches.flatMap((one) => one.by));
  // A message may be one it sends or one it takes; a request is one it sends.
  const what = by.size > 1 ? 'a request or a message between it and' : by.has('message') ? 'a message between it and' : 'a request from it to';
  const first = packages[0]?.first;
  const place = first === undefined || first.file === '' ? '' : ` (${first.file}:${first.line})`;
  const isOne = packages.length === 1;
  return {
    service,
    message: `${service} was read in part: ${named(packages.map((one) => one.package))} ${isOne ? 'is' : 'are'} not installed, so ${what} ${named(reaches.map((one) => one.service), 'or')} may be missing here${place}. Install ${isOne ? 'it' : 'them'} in ${service}, then run flowatlas build`,
  };
};

/** What is said of the services read in part: one line each, and one that counts those past the first few. */
export const readInPartLines = (parts: readonly ReadInPart[]): ReadInPartLine[] => {
  const rest = parts.slice(MOST_SERVICES);
  return [
    ...parts.slice(0, MOST_SERVICES).map(lineOf),
    ...(rest.length === 0
      ? []
      : [
          {
            service: null,
            message: `${rest.length} more service${rest.length === 1 ? ' was' : 's were'} read in part for a package that is not installed: ${named(rest.map((one) => one.service))}. flowatlas doctor --unresolved names each package`,
          },
        ]),
  ];
};
