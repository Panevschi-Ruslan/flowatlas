import type { GraphNode } from '@flowatlas/core';
import { methodsByOwner, ownerOf, type GraphDb } from '@flowatlas/linker';

/**
 * Where the requests a method sends land (P377), said on the one node an
 * answer is about: who_calls' target, a find_symbol match, get_source's
 * header. An agent asking "which handler does this front-end method's
 * request land on" reads it there, rather than the client's source and its
 * base class to rebuild the address.
 *
 * The requests are the ones the method sends itself, and the ones the code it
 * calls in its own service sends for it: a helper of its own class, a base
 * class's verb helper, a client wrapper function. A call into a class its
 * class injects is another service's request, said on that service's method,
 * so a screen's method does not repeat its client's requests.
 */

/** A request joined to a route: the route, and the code handling it there. */
export interface RequestLanding {
  route: string;
  by?: string;
}

/** A request joined to no route, as written: the verb and the address read. */
export interface RequestUnjoined {
  unjoined: string;
}

/** How many requests past the ones listed, where there were more than `MOST_REQUESTS`: the list's last row. */
export interface RequestsMore {
  more: number;
}

/**
 * One list, so no two keys a model could confuse (P393, after P-18: it was
 * `requests`, `requestsUnjoined` and `requestsMore`): each row a route
 * joined, `{route, by}`, or a request joined to none, `{unjoined}`, and
 * past eight a last row `{more}` counting the rest.
 */
export interface RequestsSaid {
  requests?: Array<RequestLanding | RequestUnjoined | RequestsMore>;
}

/** The nodes a request is drawn as. */
const REQUEST_TYPES: ReadonlySet<string> = new Set(['ui_api_call', 'http_out']);

/** The edges joining a request to the route it lands on. */
const REQUEST_EDGES = ['hits', 'http_calls'] as const;

/** The nodes that send requests: code. */
const CODE_TYPES: ReadonlySet<string> = new Set(['method', 'function']);

/** The code handling a route, where the graph draws it. */
const HANDLER_TYPES: ReadonlySet<string> = new Set(['method', 'function']);

/** How far into its own service's code a method's requests are looked for. */
const HELPER_HOPS = 2;

/** The most requests one node lists; the rest are counted. */
export const MOST_REQUESTS = 8;

/** The classes a class injects: a call into one of them is that class's request, not this method's. */
const injectedBy = (db: GraphDb, classId: string | undefined): Set<string> =>
  new Set(classId === undefined ? [] : db.edgesFrom(classId, ['injects']).map((edge) => edge.to));

/** The request nodes a method sends, itself first, then through its helpers, each once. */
const requestNodesOf = (db: GraphDb, start: GraphNode, types: ReadonlySet<string> = REQUEST_TYPES): GraphNode[] => {
  const found: GraphNode[] = [];
  const seen = new Set<string>([start.id]);
  const injected = injectedBy(db, ownerOf(start.id));
  let frontier = [start];
  for (let hop = 0; hop <= HELPER_HOPS && frontier.length > 0; hop += 1) {
    const next: GraphNode[] = [];
    for (const from of frontier) {
      for (const edge of db.edgesFrom(from.id, ['calls'])) {
        if (seen.has(edge.to)) continue;
        seen.add(edge.to);
        const to = db.node(edge.to);
        if (to === undefined || to.repo !== start.repo) continue;
        if (types.has(to.type)) found.push(to);
        else if (hop < HELPER_HOPS && CODE_TYPES.has(to.type)) {
          const owner = ownerOf(to.id);
          if (owner === undefined || !injected.has(owner)) next.push(to);
        }
      }
    }
    frontier = next;
  }
  return found;
};

/** The code a route hands the request to. */
const handlerOf = (db: GraphDb, routeId: string): string | undefined =>
  db.edgesFrom(routeId, ['handles']).find((edge) => HANDLER_TYPES.has(db.node(edge.to)?.type ?? ''))?.to;

/** A request joined to nothing, as written: `POST ${apiUrl}/admin/:param/catalog/export`. */
const unjoinedSaid = (request: GraphNode): string => {
  const method = request.meta?.['method'];
  const url = request.meta?.['url'];
  if (typeof url !== 'string' || url === '') return request.label;
  return typeof method === 'string' && method !== '' ? `${method} ${url}` : url;
};

/** Where the requests a method sends land; nothing for a node that sends none or is not code. */
export const requestsOf = (db: GraphDb, node: GraphNode | undefined): RequestsSaid => {
  if (node === undefined || !CODE_TYPES.has(node.type)) return {};
  return landingsOf(db, requestNodesOf(db, node));
};

/**
 * Where each of `requests` lands (P404): the rows `requestsOf` says of a
 * method's requests, said of any list of request nodes - the ones a
 * `get_flow` walk crossed.
 */
export const landingsOf = (db: GraphDb, requests: readonly GraphNode[]): RequestsSaid => {
  if (requests.length === 0) return {};
  const landed: RequestLanding[] = [];
  const unjoined: string[] = [];
  for (const request of requests) {
    const routes = db.edgesFrom(request.id, [...REQUEST_EDGES]).map((edge) => edge.to);
    if (routes.length === 0) {
      const said = unjoinedSaid(request);
      if (!unjoined.includes(said)) unjoined.push(said);
      continue;
    }
    for (const route of routes) {
      if (landed.some((row) => row.route === route)) continue;
      const by = handlerOf(db, route);
      landed.push({ route, ...(by === undefined ? {} : { by }) });
    }
  }
  const listed = landed.slice(0, MOST_REQUESTS);
  const unjoinedListed = unjoined.slice(0, Math.max(0, MOST_REQUESTS - listed.length));
  const more = landed.length + unjoined.length - listed.length - unjoinedListed.length;
  const rows: Array<RequestLanding | RequestUnjoined | RequestsMore> = [
    ...listed,
    ...unjoinedListed.map((said) => ({ unjoined: said })),
    ...(more > 0 ? [{ more }] : []),
  ];
  return rows.length === 0 ? {} : { requests: rows };
};

/** A database query's node, and the operations of it that change rows. */
const QUERY_TYPES: ReadonlySet<string> = new Set(['db_query']);
const WRITE_OPS: ReadonlySet<string> = new Set(['write', 'delete']);

export interface WritesSaid {
  writes?: string[];
}

/**
 * The tables a method or function writes or deletes rows of (P406), by the
 * queries it makes itself or through a helper of its own class, as its
 * requests are read: `writes: ["catalog_collections"]` on a find_symbol row.
 * A pilot asked which methods of a service write to the database, and the
 * agent read the class's file for what the graph had already read.
 */
export const writesOf = (db: GraphDb, node: GraphNode | undefined): WritesSaid => {
  if (node === undefined || !CODE_TYPES.has(node.type)) return {};
  const tables = new Set<string>();
  for (const query of requestNodesOf(db, node, QUERY_TYPES)) {
    const op = query.meta?.['op'];
    if (typeof op !== 'string' || !WRITE_OPS.has(op)) continue;
    const named = query.meta?.['tables'];
    const list = Array.isArray(named) ? named.filter((table): table is string => typeof table === 'string') : [];
    const one = query.meta?.['table'];
    for (const table of list.length > 0 ? list : typeof one === 'string' ? [one] : []) tables.add(table);
  }
  return tables.size === 0 ? {} : { writes: [...tables].sort() };
};

/**
 * The requests a method or function sends (P406), itself or through a helper
 * of its own class, as `requestsOf` reads them: what `check_contract` takes a
 * method `from` as, where the request, not the method, is the call's end.
 */
export const requestNodesFrom = (db: GraphDb, node: GraphNode | undefined): GraphNode[] =>
  node === undefined || !CODE_TYPES.has(node.type) ? [] : requestNodesOf(db, node);

/** The nodes that are a class in the code, whose methods a row naming the class answers for. */
const CLASS_TYPES: ReadonlySet<string> = new Set(['provider', 'module', 'guard', 'interceptor', 'pipe', 'middleware', 'ui_component']);

/** The most services or routes one row's `lands` names; a last item counts the rest. */
export const MOST_LANDS = 4;

export interface LandsSaid {
  lands?: string[];
}

/** How a class's row counts the requests joined to no route. */
const unjoinedCount = (count: number): string => `${count} request${count === 1 ? '' : 's'} joined to no route`;

/**
 * Where a client's requests land (P423), short, on a row of a list - a
 * `search` row, a `find_symbol` row - so "which service answers the requests
 * this class sends" is one call. A pilot's agent searched a gateway client
 * class, read its `reach` and `from`, and spent a `get_flow` on one of its
 * ways in to find the service.
 *
 * A class's row names the services its methods' requests land on, the one
 * with most routes first (`lands: ["shipping"]`); a method's row each route
 * with its service (`lands: ["DELETE /slots/:param (shipping)"]`). A request
 * joined to no route is said, never left out: a class's row counts them, a
 * method's row writes each as read, `(joined to no route)`. Past
 * `MOST_LANDS` a last item counts the rest. The requests are the ones
 * `requestsOf` reads: a method's own and its helpers', not a class it
 * injects, so a screen's class does not repeat its client's.
 */
export interface LandsReader {
  /** A class's services, a method's routes (unless `code: false`); nothing for a node that sends no request. */
  of(node: GraphNode | undefined, options?: { code?: boolean }): LandsSaid;
}

/** One reader per answer: the classes' methods are grouped once, when the first class row asks. */
export const landsReader = (db: GraphDb): LandsReader => {
  let owners: Map<string, string[]> | undefined;
  const methodsOfClass = (id: string): string[] => (owners ??= methodsByOwner(db)).get(id) ?? [];

  const routesOf = (requests: readonly GraphNode[]): { routes: GraphNode[]; unjoined: string[] } => {
    const routes = new Map<string, GraphNode>();
    const unjoined: string[] = [];
    for (const request of requests) {
      const joined = db
        .edgesFrom(request.id, [...REQUEST_EDGES])
        .map((edge) => db.node(edge.to))
        .filter((route): route is GraphNode => route !== undefined);
      if (joined.length === 0) {
        const said = unjoinedSaid(request);
        if (!unjoined.includes(said)) unjoined.push(said);
      }
      for (const route of joined) routes.set(route.id, route);
    }
    return { routes: [...routes.values()], unjoined };
  };

  const ofClass = (node: GraphNode): LandsSaid => {
    const seen = new Set<string>();
    const requests: GraphNode[] = [];
    for (const id of methodsOfClass(node.id)) {
      const method = db.node(id);
      if (method === undefined) continue;
      for (const request of requestNodesOf(db, method)) {
        if (seen.has(request.id)) continue;
        seen.add(request.id);
        requests.push(request);
      }
    }
    if (requests.length === 0) return {};
    const { routes, unjoined } = routesOf(requests);
    const byService = new Map<string, number>();
    for (const route of routes) byService.set(route.repo, (byService.get(route.repo) ?? 0) + 1);
    const services = [...byService.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([service]) => service);
    const listed = services.slice(0, MOST_LANDS);
    return {
      lands: [
        ...listed,
        ...(services.length > listed.length ? [`+${services.length - listed.length} more services`] : []),
        ...(unjoined.length > 0 ? [unjoinedCount(unjoined.length)] : []),
      ],
    };
  };

  const ofCode = (node: GraphNode): LandsSaid => {
    const requests = requestNodesOf(db, node);
    if (requests.length === 0) return {};
    const { routes, unjoined } = routesOf(requests);
    const said = [...routes.map((route) => `${route.label} (${route.repo})`), ...unjoined.map((address) => `${address} (joined to no route)`)];
    const listed = said.slice(0, MOST_LANDS);
    return { lands: [...listed, ...(said.length > listed.length ? [`+${said.length - listed.length} more`] : [])] };
  };

  return {
    of: (node, options = {}) => {
      if (node === undefined) return {};
      if (CODE_TYPES.has(node.type)) return options.code === false ? {} : ofCode(node);
      return CLASS_TYPES.has(node.type) ? ofClass(node) : {};
    },
  };
};
