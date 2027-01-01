import { BASE_UNREAD_META, compileGlob, pathUnderUnread, UNREADABLE_FILE_REASON, type FlowatlasConfig, type GraphNode, type Unresolved } from '@flowatlas/core';
import { cmp } from './order.js';
import { servesRequest } from './request-served.js';

/**
 * A request whose path is written and whose base nobody read (R245):
 * `fetch(new URL('predict', url))`, the address taken from a row of a table.
 *
 * Nothing in the code says which service that is, so nothing is joined. The
 * configuration may say it, `services[].baseUrlAt`, and the request then joins
 * as declared; otherwise the services serving its path are named beside it.
 */

const nameOf = (call: GraphNode): string | undefined => {
  const name = call.meta?.[BASE_UNREAD_META];
  return typeof name === 'string' ? name : undefined;
};

/** A place `services[].baseUrlAt` names, and whether a request is at it. */
interface Place {
  /** The service whose entry it is, and the entry as it is written. */
  readonly name: string;
  readonly written: string;
  /** Who asks, by its configured name; undefined for any service. */
  readonly service: string | undefined;
  readonly isAt: (call: GraphNode, variable: string) => boolean;
  /** Whether a file of a service is one it names, or may be. */
  readonly mayHold: (service: string | undefined, file: string | undefined) => boolean;
}

const placesOf = (config: FlowatlasConfig): Place[] => {
  const names = new Map(config.services.flatMap(({ name, aliases }) => [name, ...(aliases ?? [])].map((each) => [each, name] as const)));
  return config.services.flatMap(({ name, baseUrlAt }) =>
    (baseUrlAt ?? []).map((entry): Place => {
      const { service, file, variable } = entry;
      const from = service === undefined ? undefined : (names.get(service) ?? service);
      const glob = file === undefined ? undefined : compileGlob(file);
      const mayHold: Place['mayHold'] = (asking, path) => (from === undefined || from === asking) && (glob === undefined || (path !== undefined && glob.test(path)));
      const isAt: Place['isAt'] = (call, named) => mayHold(call.repo, call.file) && (variable === undefined || variable === named);
      return { name, written: JSON.stringify(entry), service: from, isAt, mayHold };
    }),
  );
};

/** The services the configuration says the base of a request is, where nobody read it. */
export const declaredBasesOf = (config: FlowatlasConfig): ((call: GraphNode) => readonly string[]) => {
  const places = placesOf(config);
  return (call) => {
    const variable = nameOf(call);
    if (variable === undefined || places.length === 0) return [];
    return [...new Set(places.filter((place) => place.isAt(call, variable)).map(({ name }) => name))].sort(cmp);
  };
};

export const BASE_URL_AT_UNMATCHED = 'base-url-at-unmatched';

/** Rows that nothing, or not all, of a service was read. */
const NOTHING_READ: ReadonlySet<string> = new Set(['service-read-nothing', 'application-root-unread', 'submodule-not-checked-out']);

/**
 * The entries of `baseUrlAt` no request is at, one row each. Said only where
 * every service that may hold the request was read this time, and every file.
 */
export const unmatchedBases = (config: FlowatlasConfig, calls: Iterable<GraphNode>, skipped: ReadonlySet<string>, rows: readonly Unresolved[]): Unresolved[] => {
  const notRead = new Set([...skipped, ...rows.flatMap(({ reason, service }) => (NOTHING_READ.has(reason) && service !== undefined ? [service] : []))]);
  const broken = rows.filter(({ reason }) => reason === UNREADABLE_FILE_REASON);
  const places = placesOf(config);
  if (places.length === 0) return [];
  const unread = [...calls].flatMap((call) => {
    const variable = nameOf(call);
    return variable === undefined ? [] : [{ call, variable }];
  });
  return places
    .filter(({ service }) => (service === undefined ? notRead.size === 0 : !notRead.has(service)))
    .filter(({ mayHold }) => !broken.some(({ service, file }) => mayHold(service, file)))
    .filter(({ isAt }) => !unread.some(({ call, variable }) => isAt(call, variable)))
    .map(({ name, written }) => ({
      service: name,
      file: '',
      line: 0,
      reason: BASE_URL_AT_UNMATCHED,
      level: 'info',
      message: `services[].baseUrlAt of ${name} names ${written}, and no request there has an address that was not read, so nothing is decided by it`,
      hint: 'Check the entry against the row of the request it is meant for, which gives the entry to copy, or remove it.',
      symbol: written,
    }));
};

/** The services serving what a request asks of a base nobody read. Never a join: another service, or none of these, may be at that address. */
export const mayBeAskedOf = (
  call: GraphNode,
  services: readonly string[],
  routesOf: (service: string) => readonly GraphNode[] | undefined,
): readonly string[] => {
  const path = pathUnderUnread(call.meta?.['path']);
  const method = call.meta?.['method'];
  if (path === undefined || typeof method !== 'string' || nameOf(call) === undefined) return [];
  return services.filter(servesRequest(routesOf, { method, paths: [path], call }));
};

/** How many services a row names before it counts the rest. */
const NAMED = 3;

const listed = (services: readonly string[]): string => {
  const more = services.length - NAMED;
  const named = services.slice(0, NAMED);
  return more > 0 ? `${named.join(', ')} and ${more} more` : named.join(' and ');
};

const whoServes = (asked: string, serving: readonly string[]): string => {
  if (serving.length === 0) return `no service read here serves ${asked} as it stands`;
  return serving.length === 1 ? `${listed(serving)} alone serves ${asked} and may be what it asks` : `${listed(serving)} each serve ${asked}, and any of them may be what it asks`;
};

/** What a row says beside a request whose base nobody read: who may be asked, and how to say who is. */
export const unreadBaseSaid = (call: GraphNode, serving: readonly string[], declared: readonly string[]): { readonly message: string; readonly hint: string } | undefined => {
  const path = pathUnderUnread(call.meta?.['path']);
  const name = nameOf(call);
  if (path === undefined || name === undefined) return undefined;
  const asked = `${String(call.meta?.['method'] ?? 'a request to')} ${path}`;
  const [only] = declared;
  if (declared.length > 1) {
    return { message: `services[].baseUrlAt of ${declared.join(' and ')} each name this request, so it is joined to none of them`, hint: 'Leave the place on the one service that answers it.' };
  }
  if (only !== undefined) {
    return {
      message: `services[].baseUrlAt says its base is ${only}, which serves no ${asked}; the base may have a path of its own`,
      hint: `Check the routes of ${only}, or the entry of baseUrlAt that names this request.`,
    };
  }
  const place = JSON.stringify({ service: call.repo, file: call.file ?? '', ...(name === '' ? {} : { variable: name }) });
  return {
    message: `the address in front of the path${name === '' ? '' : `, ${name},`} is not read; ${whoServes(asked, serving)}`,
    hint: `Where that address is always one service's, add ${place} to services[].baseUrlAt of that service: the request is then joined there, as declared.`,
  };
};
