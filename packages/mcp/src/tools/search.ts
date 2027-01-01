import {
  acceptedKeyOf,
  causePartsOf,
  describeAccepted,
  describeAcceptedProblem,
  failuresOf,
  groupFailures,
  type FailureGroup,
  gapIdOf,
  FIELDS_READ_META,
  isHttpMethod,
  isMessageTypeNode,
  isRule,
  normalizePath,
  PARAM_PLACEHOLDER,
  makeMessageTypeId,
  type FieldRead,
  rowKindOf,
  placeIdOf,
  rankByReach,
  readAccepted,
  SCREENS_META,
  waysInOf,
  type AcceptedRead,
  type GraphNode,
  type RowKind,
} from '@flowatlas/core';
import { acceptedSplitOf, messageTypeFacts, unselectedSaid, type AnchoredUnresolvedRow, type GraphDb } from '@flowatlas/linker';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { projectDetail, truncate } from '../query/detail.js';
import { hintsFor, MAX_NEXT, withNext, withoutShown, type Identified, type RowShown } from '../query/next.js';
import { reachReader, type ReachReader } from '../query/ways-in.js';
import { shapeFields, topField } from '../query/fields.js';
import type { CompactNode } from '../query/types.js';
import { landsReader, type LandsReader, type LandsSaid } from '../query/requests.js';
import { byWords, wordsLeft, type WordsFound } from '../query/words.js';
import { rankMatches } from './entries.js';
import {
  answerEach,
  answersOutput,
  askedOf,
  bound,
  callOf,
  commonInput,
  completeOf,
  completeOutput,
  inService,
  nextOutput,
  pageInput,
  reachOutput,
  READ_ONLY,
  serviceInput,
  severalInput,
  withDb,
  type Bounded,
  type ToolContext,
} from './common.js';

/**
 * One search box over everything a question starts from (P72).
 *
 * A Strategy per kind: each says how to find its rows for a query, and every
 * row carries the `id` the next tool takes, so a search hands straight on to
 * get_flow, who_emits, get_type or impact. A gap's `id` is the method or
 * function it is written in (P94), for get_source and who_calls; its `gapId`,
 * `gap:<service>|<file>|<reason>`, is the one `flowatlas accept` takes.
 */
export const SEARCH_KINDS = ['routes', 'channels', 'messages', 'tables', 'types', 'gaps', 'fails', 'classes', 'fields'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

/** Node types that are a class in the code: what DI wires and what a page renders. */
const CLASS_TYPES = ['provider', 'module', 'guard', 'interceptor', 'pipe', 'middleware', 'ui_component'] as const;

export interface GapHit {
  /** The method or function the first place is in, when the graph draws one (P94). */
  id?: string;
  /** `gap:<service>|<file>|<reason>`: what `flowatlas accept` takes. */
  gapId: string;
  type: 'gap';
  reason: string;
  /**
   * What the row is about (P81): `gap` when the reader could not follow
   * something, `note` for how a join or a reading was made, `finding` for
   * something about the code itself. Every row is searched, whatever its kind.
   */
  kind: RowKind;
  service?: string;
  loc?: string;
  message: string;
  accepted?: true;
  note?: string;
  /** The rule that accepted it, when a rule did rather than an entry for this one place (P76). */
  acceptedBy?: string;
  /** `likely` or `note`, where the row says how sure it is (P89: a loop that runs a query per item). */
  severity?: string;
  /** How many ways in of its service reach the place, where the row says; hits are ranked by it (P89). */
  waysIn?: number;
  /** Places the gap id stands for in all: one file can hold the same reason many times (P94). */
  sites: number;
  /** Those places as `file:line`, at most `MAX_PLACES`; `sites` says how many there are. */
  places: string[];
}

/** The most places one gap hit lists. */
const MAX_PLACES = 10;

export interface TypeHit {
  id: string;
  type: 'type';
  label: string;
  service?: string;
}

/** A way in that can fail with an exception: the id is the way in's, for get_flow. */
export interface FailHit {
  id: string;
  type: 'entry';
  label: string;
  /** The first answer on the route the query matched, by status then exception. */
  exception: string;
  status?: number;
  /** That status is the framework's default, written nowhere on the path (P87). */
  assumed?: true;
  /** How many places on the route raise that answer. */
  sites: number;
  /** Other answers on the same route the query matched too, when there are any. */
  more?: number;
  service?: string;
}

/**
 * A type of message on a channel (P358), found by its value: who publishes it
 * and which handlers select it, or why nothing does.
 */
export interface MessageHit {
  /** The type's node: a channel id, for who_emits, who_consumes, dead and impact. */
  id: string;
  type: 'message_type';
  label: string;
  /** The channel it is a type of. */
  channel: string;
  service?: string;
  /** The first producers and selecting handlers, by id; `sites` says how many there are in all. */
  producers: string[];
  handlers: string[];
  sites: number;
  /** No code that runs selects it: who receives the channel instead, and how sure that is. */
  unselected?: string;
}

/**
 * A field of a message or a request body (P368), by its name: what it
 * crosses (a type of message, a channel, or a route), and how many places
 * read it and how many publishes or requests send it.
 */
export interface FieldHit {
  /** The type of message, channel or route the field crosses: what who_consumes or check_contract takes. */
  id: string;
  type: 'field';
  /** The field. */
  label: string;
  read: number;
  sent: number;
}

type Hit = CompactNode | GapHit | TypeHit | FailHit | MessageHit | FieldHit;

interface SearchQuery {
  db: GraphDb;
  text: string;
  service: string | undefined;
  limit: number;
  /** Where each kind's page starts (P93): one offset pages every kind at once. */
  offset: number;
  bounded: Bounded;
  accepted: AcceptedRead;
}

type Finder = (query: SearchQuery) => { rows: Hit[]; total: number };

/** One page of a kind's rows, and how many it has in all. */
const cut = <T>(rows: readonly T[], limit: number, offset: number): { rows: T[]; total: number } => {
  const page = truncate(rows, limit, offset);
  return { rows: page.items, total: page.total };
};

const nodesOf =
  (types: readonly string[]): Finder =>
  ({ db, text, service, limit, offset, bounded }) => {
    // A type of message is found under `messages`, not as one more channel (P358).
    const pool: GraphNode[] = types.flatMap((type) => db.nodesByType(type)).filter(inService(service)).filter((node) => !isMessageTypeNode(node));
    const ranked = rankMatches(pool, text);
    return cut(
      ranked.map((match) => projectDetail(match.node, bounded.detail)),
      limit,
      offset,
    );
  };

/** A hole a client writes in a path: `${orderId}`, `{orderId}`, `:orderId`, `<orderId>`, `[orderId]`. */
const CLIENT_HOLE = /^(?:\$\{[^}]*\}|\{[^}]*\}|:[^/]+|<[^>]*>|\[[^\]]*\])$/;

/**
 * A query that is a route's path, as segments with every hole `:param`, and
 * its verb when one opens it (`POST /orders/:id`); undefined for a query that
 * holds no `/`. A host and a query string are no part of it.
 */
export const pathQueryOf = (text: string): { method?: string; segments: string[] } | undefined => {
  if (!text.includes('/')) return undefined;
  const verb = /^([A-Za-z]+)\s+(\S.*)$/.exec(text.trim());
  const method = verb !== null && isHttpMethod(verb[1] ?? '') ? (verb[1] ?? '').toUpperCase() : undefined;
  const written = (method === undefined ? text.trim() : (verb?.[2] ?? '')).replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/[?#].*$/, '');
  // `${a}` may hold a `/` of its own (`${base}/x`): read as one hole whatever it holds.
  const segments = written
    .replace(/\$\{[^}]*\}/g, ':param')
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => (CLIENT_HOLE.test(segment) ? PARAM_PLACEHOLDER : segment.toLowerCase()));
  return segments.length === 0 ? undefined : { ...(method === undefined ? {} : { method }), segments };
};

/** Where `part` sits in `whole` as consecutive segments, a hole matching a hole: the index, or -1. */
const segmentsAt = (whole: readonly string[], part: readonly string[]): number => {
  for (let at = whole.length - part.length; at >= 0; at -= 1) {
    if (part.every((segment, index) => whole[at + index] === segment)) return at;
  }
  return -1;
};

/**
 * Routes whose path holds the path asked (P377), whatever the client called
 * its parameters and without the prefix the server adds (a global `/api`):
 * the path whole first, then one ending with it, then one holding it.
 */
const routesByPath = (pool: readonly GraphNode[], text: string): GraphNode[] => {
  const asked = pathQueryOf(text);
  if (asked === undefined) return [];
  const ranked: Array<{ node: GraphNode; rank: number }> = [];
  for (const node of pool) {
    if (node.kind !== 'http') continue;
    const declared = String(node.meta?.['method'] ?? '').toUpperCase();
    if (asked.method !== undefined && declared !== asked.method && declared !== 'ALL') continue;
    const segments = normalizePath(String(node.meta?.['path'] ?? '')).split('/').filter((segment) => segment !== '').map((segment) => segment.toLowerCase());
    const at = segmentsAt(segments, asked.segments);
    if (at < 0) continue;
    const rank = segments.length === asked.segments.length ? 0 : at + asked.segments.length === segments.length ? 1 : 2;
    ranked.push({ node, rank });
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || a.node.label.length - b.node.label.length || (a.node.id < b.node.id ? -1 : 1))
    .map((row) => row.node);
};

/**
 * Ways in by their label or id, and a screen also by the component it shows
 * (P363): asked for the screen of `FloorPlanComponent`, the route that
 * registers it is the answer, though its label is the address.
 */
const routes: Finder = (input) => {
  const { db, text, service, limit, offset, bounded } = input;
  const pool = db.nodesByType('entry').filter(inService(service));
  const ranked = rankMatches(pool, text).map((match) => match.node);
  // A path written as a client writes it (P377): any parameter name, and without the prefix the server adds.
  const byPath = routesByPath(pool, text).filter((node) => !ranked.includes(node));
  ranked.push(...byPath);
  const found = new Set(ranked.map((node) => node.id));
  const wanted = text.toLowerCase();
  const showing = pool.filter((node) => {
    if (node.kind !== 'screen' || found.has(node.id)) return false;
    const shown = node.meta?.[SCREENS_META];
    return Array.isArray(shown) && shown.some((name) => typeof name === 'string' && name.toLowerCase().includes(wanted));
  });
  return cut(
    [...ranked, ...showing].map((node) => projectDetail(node, bounded.detail)),
    limit,
    offset,
  );
};

/** How many producers and handlers one message hit names. */
const MESSAGE_ENDS = 3;

const messages: Finder = ({ db, text, service, limit, offset }) => {
  const wanted = text.toLowerCase();
  const rows = db
    .nodesByType('channel')
    .filter(isMessageTypeNode)
    .flatMap((node): MessageHit[] => {
      const facts = messageTypeFacts(db, node);
      if (!facts.value.toLowerCase().includes(wanted) && !node.id.toLowerCase().includes(wanted)) return [];
      const services = new Set([...facts.producers, ...facts.selectors.map((selector) => selector.consumer)].map((each) => each.repo));
      if (service !== undefined && !services.has(service)) return [];
      const said = unselectedSaid(facts);
      return [
        {
          id: node.id,
          type: 'message_type',
          label: facts.value,
          channel: facts.channel?.label ?? String(node.meta?.['channel'] ?? ''),
          ...(node.repo === '' ? {} : { service: node.repo }),
          producers: facts.producers.slice(0, MESSAGE_ENDS).map((producer) => producer.id),
          handlers: facts.selectors.filter((selector) => selector.unreached === undefined).slice(0, MESSAGE_ENDS).map((selector) => selector.consumer.id),
          sites: facts.producers.length + facts.selectors.length,
          ...(said === undefined ? {} : { unselected: said.said }),
        },
      ];
    })
    // The value asked for exactly first, then the shortest.
    .sort((a, b) => Number(b.label.toLowerCase() === wanted) - Number(a.label.toLowerCase() === wanted) || a.label.length - b.label.length || (a.id < b.id ? -1 : 1));
  return cut(rows, limit, offset);
};

const types: Finder = ({ db, text, service, limit, offset }) => {
  const wanted = text.toLowerCase();
  const rows = db
    .allTypes(service === undefined ? {} : { repo: service })
    .filter((entry) => entry.name.toLowerCase().includes(wanted) || entry.id.toLowerCase().includes(wanted))
    .sort((a, b) => a.name.length - b.name.length || (a.id < b.id ? -1 : 1))
    .map((entry): TypeHit => ({
      id: entry.id,
      type: 'type',
      label: entry.name,
      service: entry.declaredIn.split('#')[0] ?? '',
    }));
  return cut(rows, limit, offset);
};

const gapText = (row: AnchoredUnresolvedRow): string =>
  `${row.reason} ${row.file ?? ''} ${row.message}`.toLowerCase();

const gaps: Finder = ({ db, text, service, limit, offset, accepted }) => {
  const wanted = text.toLowerCase();
  const seen = new Set<string>();
  const rows: GapHit[] = [];
  // Rows reached from more ways in first, among themselves (P89), so the one
  // hit a file keeps is its busiest, and the hits are ranked the same way. A
  // finding before a note reached alike: a file holding a likely N+1 and a
  // per-item loop shares one gap id, and keeps the hit worth fixing (P130).
  const candidates = rankByReach(
    db.allUnresolved().filter((row) => (service === undefined || row.service === service) && gapText(row).includes(wanted)),
    waysInOf,
    (a, b) => Number(rowKindOf(a) === 'note') - Number(rowKindOf(b) === 'note'),
  );
  // Which entry took each row, as every other surface decides it (P80).
  const split = acceptedSplitOf(db, candidates, accepted);
  const byKey = new Map<string, GapHit>();
  const has = (id: string): boolean => db.node(id) !== undefined;
  candidates.forEach((row, index) => {
    const gapId = gapIdOf(row);
    const entry = split.byEntry[index];
    // One row per gap id: the same reason in one file is one thing to accept —
    // unless a route rule took some of that file's rows and not the others.
    const key = `${gapId}\u0000${entry === undefined ? '' : acceptedKeyOf(entry)}`;
    // Every place the hit stands for, not only its first (P94).
    const places = causePartsOf(row).flatMap((part) => part.samples).map((sample) => `${sample.file}:${sample.line}`);
    const known = byKey.get(key);
    if (known !== undefined) {
      known.sites += row.sites;
      for (const place of places) if (known.places.length < MAX_PLACES && !known.places.includes(place)) known.places.push(place);
      return;
    }
    const id = placeIdOf(
      {
        ...(row.service === null ? {} : { service: row.service }),
        file: row.file ?? '',
        line: row.line ?? 0,
        ...(row.node === null ? {} : { symbol: row.node }),
      },
      has,
    );
    const hit: GapHit = {
      ...(id === undefined ? {} : { id }),
      gapId,
      type: 'gap',
      reason: row.reason,
      kind: rowKindOf(row),
      ...(row.service === null ? {} : { service: row.service }),
      ...(row.file === null ? {} : { loc: row.line === null ? row.file : `${row.file}:${row.line}` }),
      message: row.message,
      ...(typeof row.meta?.['severity'] === 'string' ? { severity: row.meta['severity'] } : {}),
      ...(waysInOf(row) === undefined ? {} : { waysIn: waysInOf(row) }),
      ...(entry === undefined
        ? {}
        : {
            accepted: true as const,
            ...(entry.note === '' ? {} : { note: entry.note }),
            ...(isRule(entry) ? { acceptedBy: describeAccepted(entry) } : {}),
          }),
      sites: row.sites,
      places: [...new Set(places)].slice(0, MAX_PLACES),
    };
    byKey.set(key, hit);
    rows.push(hit);
  });
  // New gaps first: an accepted one is the least likely to be the question.
  rows.sort((a, b) => Number(a.accepted === true) - Number(b.accepted === true));
  return cut(rows, limit, offset);
};

/**
 * Ways in by what they can fail with: the exception's name or its status
 * (P68). One hit per route, naming the first answer that matched and how many
 * more did (P87).
 */
const fails: Finder = ({ db, text, service, limit, offset }) => {
  const wanted = text.toLowerCase();
  const rows: FailHit[] = [];
  for (const node of db.nodesByType('entry').filter(inService(service))) {
    // A helper's choices are what it can answer (P90): found by any of them.
    const said = (group: FailureGroup): string =>
      [
        group.status === undefined ? group.exception : `${group.status} ${group.exception}`,
        ...(group.chosenFrom ?? []).map((choice) => (choice.status === undefined ? choice.exception : `${choice.status} ${choice.exception}`)),
      ].join('\n');
    const matched = groupFailures(failuresOf(node)).filter((group) => said(group).toLowerCase().includes(wanted));
    const [first] = matched;
    if (first === undefined) continue;
    rows.push({
      id: node.id,
      type: 'entry',
      label: node.label,
      exception: first.exception,
      ...(first.status === undefined ? {} : { status: first.status }),
      ...(first.assumed === true ? { assumed: true as const } : {}),
      sites: first.sites,
      ...(matched.length > 1 ? { more: matched.length - 1 } : {}),
      service: node.repo,
    });
  }
  rows.sort((a, b) => (a.exception < b.exception ? -1 : a.exception > b.exception ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return cut(rows, limit, offset);
};


/**
 * Fields read and sent, by name (P368): each read written on a handler, a
 * guard or a middleware, placed on what it is read from, and each field a
 * publish or a request sends.
 */
const fields: Finder = ({ db, text, service, limit, offset }) => {
  const wanted = text.toLowerCase();
  const matches = (name: string): boolean => name.toLowerCase().includes(wanted);
  const hits = new Map<string, FieldHit>();
  const bump = (on: string, name: string, side: 'read' | 'sent'): void => {
    const key = `${on}\u0000${name}`;
    const hit = hits.get(key) ?? { id: on, type: 'field' as const, label: name, read: 0, sent: 0 };
    hit[side] += 1;
    hits.set(key, hit);
  };
  for (const node of db.allNodes()) {
    const reads = node.meta?.[FIELDS_READ_META];
    if (!Array.isArray(reads) || (service !== undefined && node.repo !== service)) continue;
    const rows = (reads as FieldRead[]).filter((row) => matches(topField(row.field)));
    if (rows.length === 0) continue;
    // What the code is handed the value from: a route, or a channel through a consumer.
    const routes = db.edgesTo(node.id, ['handles', 'guarded_by']).filter((edge) => db.node(edge.from)?.type === 'entry').map((edge) => edge.from);
    const channels = db
      .edgesTo(node.id, ['handles'])
      .filter((edge) => db.node(edge.from)?.type === 'consumer')
      .flatMap((edge) => db.edgesTo(edge.from, ['consumes']).map((into) => into.from));
    for (const row of rows) {
      const name = topField(row.field);
      for (const route of routes) bump(route, name, 'read');
      for (const channel of channels) {
        const typed = (row.when ?? []).map((value) => makeMessageTypeId(channel, value)).filter((id) => db.node(id) !== undefined);
        for (const on of typed.length === 0 ? [channel] : typed) bump(on, name, 'read');
      }
    }
  }
  for (const producer of db.nodesByType('producer')) {
    if (service !== undefined && producer.repo !== service) continue;
    const edges = db.edgesFrom(producer.id, ['emits']);
    const typed = edges.filter((edge) => isMessageTypeNode(db.node(edge.to)));
    for (const edge of typed.length === 0 ? edges : typed) {
      const value = db.node(edge.to)?.meta?.['messageType'];
      for (const name of shapeFields(db, edge.params?.[0], { type: typeof value === 'string' ? value : undefined, service: producer.repo }) ?? []) if (matches(name)) bump(edge.to, name, 'sent');
    }
  }
  for (const edge of db.allEdges()) {
    if (edge.type !== 'http_calls' || (service !== undefined && db.node(edge.from)?.repo !== service)) continue;
    for (const name of shapeFields(db, edge.params?.[0], { service: db.node(edge.from)?.repo }) ?? []) if (matches(name)) bump(edge.to, name, 'sent');
  }
  const rows = [...hits.values()].sort(
    (a, b) =>
      Number(b.label.toLowerCase() === wanted) - Number(a.label.toLowerCase() === wanted) ||
      b.read + b.sent - (a.read + a.sent) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : a.label < b.label ? -1 : 1),
  );
  return cut(rows, limit, offset);
};

const FINDERS: ReadonlyMap<SearchKind, Finder> = new Map<SearchKind, Finder>([
  ['routes', routes],
  ['channels', nodesOf(['channel'])],
  ['messages', messages],
  ['tables', nodesOf(['table'])],
  ['types', types],
  ['gaps', gaps],
  ['fails', fails],
  ['classes', nodesOf(CLASS_TYPES)],
  ['fields', fields],
]);

/**
 * A class's row that says where its requests land (P423) leads to the call
 * that says each method's route and the code handling it there, and to
 * nothing else: `impact` and `describe_for_prompt` added nothing to "which
 * service answers it" (P364 rule 4). Undefined for any other row.
 */
const landedHints = (row: (Identified & LandsSaid & { label?: string }) | undefined): string[] | undefined =>
  row === undefined || row.lands === undefined || row.type === 'method' || row.type === 'function' || row.label === undefined
    ? undefined
    : [callOf('find_symbol', { query: row.label })];

/**
 * The calls a hit leads to. A gap's are the code it is in and what reaches
 * that (P94), or, where the graph draws nothing around it, the gaps of its file.
 */
const hintsOfHit = (hit: Hit): string[] => {
  // A node's `type` is any string, so the narrowing is said rather than inferred.
  if (hit.type === 'field') {
    const found = hit as FieldHit;
    const node = found.id.startsWith('entry:') ? undefined : found.id;
    if (node === undefined) return [callOf('check_contract', { edge: found.id, field: found.label })];
    const type = found.id.includes('#') ? found.id.slice(found.id.lastIndexOf('#') + 1) : undefined;
    const channel = type === undefined ? found.id : found.id.slice(0, found.id.lastIndexOf('#'));
    return [callOf('who_consumes', { channel, type, field: found.label }), callOf('check_contract', { channel, type, field: found.label })];
  }
  if (hit.type === 'message_type') {
    const found = hit as MessageHit;
    const channel = found.id.slice(0, found.id.length - found.label.length - 1);
    return [callOf('who_consumes', { channel, type: found.label }), callOf('who_emits', { channel, type: found.label })];
  }
  if (hit.type !== 'gap') return landedHints(hit as Identified & LandsSaid & { label?: string }) ?? hintsFor(hit as Identified);
  // The gap as a prompt with how to close it, first (P122): what an agent acts on.
  const prompt = (hit as GapHit).gapId === undefined ? [] : [`describe_for_prompt({id: ${JSON.stringify((hit as GapHit).gapId)}})`];
  if (hit.id !== undefined) return [...prompt, `get_source({symbol: ${JSON.stringify(hit.id)}})`, `who_calls({symbol: ${JSON.stringify(hit.id)}})`];
  const file = hit.loc?.replace(/:\d+$/, '');
  return [...prompt, ...(file === undefined ? [] : [callOf('search', { query: file, kinds: ['gaps'] })])];
};

/** What search answers: per kind, how many match in all and one page of them. */
export const searchOutput = {
  query: z.string().optional(),
  counts: z.record(z.string(), z.number()).optional(),
  results: z.record(
    z.string(),
    z.array(
      z.object({
        id: z.string().optional(),
        gapId: z.string().optional(),
        type: z.string(),
        label: z.string().optional(),
        loc: z.string().optional(),
        endLine: z.number().optional(),
        service: z.string().optional(),
        kind: z.string().optional(),
        meta: z.record(z.string(), z.unknown()).optional(),
        reason: z.string().optional(),
        message: z.string().optional(),
        accepted: z.literal(true).optional(),
        note: z.string().optional(),
        acceptedBy: z.string().optional(),
        severity: z.string().optional(),
        waysIn: z.number().optional(),
        exception: z.string().optional(),
        status: z.number().optional(),
        assumed: z.literal(true).optional(),
        sites: z.number().optional(),
        places: z.array(z.string()).optional(),
        more: z.number().optional(),
        channel: z.string().optional(),
        producers: z.array(z.string()).optional(),
        handlers: z.array(z.string()).optional(),
        unselected: z.string().optional(),
        read: z.number().optional(),
        sent: z.number().optional(),
        ...reachOutput,
        /** Where a client's requests land (P423): a class's services, a method's routes. */
        lands: z.array(z.string()).optional(),
      }),
    ),
  ).optional(),
  // Found by the words of the query (P383), each row a node as a kind's row says it, with the words it holds.
  best: z.array(z.object({ id: z.string(), matched: z.array(z.string()) }).loose()).optional(),
  truncated: z.string().optional(),
  nextOffset: z.number().optional(),
  note: z.string().optional(),
  answers: answersOutput,
  ...completeOutput,
  next: nextOutput,
};

/**
 * Which nodes the kinds asked admit to the rows found by words (P383): a
 * route for `routes`, a channel for `channels`, a type of message for
 * `messages`, a table, a class; every node when no kind was asked, methods
 * and functions too, which no kind lists.
 */
const admitsOf = (kinds: readonly SearchKind[] | undefined): { admits?: (node: GraphNode) => boolean; withTypes: boolean; any: boolean } => {
  if (kinds === undefined || kinds.length === 0) return { withTypes: true, any: true };
  const asked = new Set(kinds);
  const classes = new Set<string>(CLASS_TYPES);
  const admits = (node: GraphNode): boolean =>
    (asked.has('routes') && node.type === 'entry') ||
    (asked.has('channels') && node.type === 'channel' && !isMessageTypeNode(node)) ||
    (asked.has('messages') && isMessageTypeNode(node)) ||
    (asked.has('tables') && node.type === 'table') ||
    (asked.has('classes') && classes.has(node.type));
  const any = ['routes', 'channels', 'messages', 'tables', 'classes', 'types'].some((kind) => asked.has(kind as SearchKind));
  return { admits, withTypes: asked.has('types'), any };
};

/**
 * A query written as a sentence or as words, not as one name: it holds a
 * space and is no route's path. Found by words beside the kinds' rows, since a
 * name holding the sentence whole is rarely what was meant.
 */
const isSentence = (text: string): boolean => /\s/.test(text) && pathQueryOf(text) === undefined;

/** The kinds whose rows are code `dead` judges, so each row says whether it runs (P364). */
const REACHED_KINDS: ReadonlySet<SearchKind> = new Set(['routes', 'channels', 'messages', 'classes', 'fails']);

export const runSearch = (
  db: GraphDb,
  input: { query: string; kinds?: readonly SearchKind[]; service?: string; limit: number; offset?: number },
  bounded: Bounded,
  accepted: AcceptedRead,
  reader?: ReachReader,
  lands?: LandsReader,
): {
  results: Partial<Record<SearchKind, Hit[]>>;
  counts: Partial<Record<SearchKind, number>>;
  next: string[];
  /** Kinds with rows past this page, and how many each has left. */
  more: Partial<Record<SearchKind, number>>;
  /**
   * The names holding the query's words, ranked (P383): found when no kind
   * matched the query as a name, or when it is a sentence.
   */
  best?: WordsFound;
} => {
  const text = input.query.trim();
  const offset = input.offset ?? 0;
  const kinds = input.kinds === undefined || input.kinds.length === 0 ? SEARCH_KINDS : input.kinds;
  const results: Partial<Record<SearchKind, Hit[]>> = {};
  const counts: Partial<Record<SearchKind, number>> = {};
  const more: Partial<Record<SearchKind, number>> = {};
  const hints: string[] = [];
  // Where a client's requests land (P423), on a class's row and a method's found by words.
  const landed = <T extends { id?: string | undefined }>(row: T): T => {
    if (lands === undefined || row.id === undefined) return row;
    const said = lands.of(db.node(row.id));
    return said.lands === undefined ? row : { ...row, ...said };
  };
  for (const kind of kinds) {
    const found = FINDERS.get(kind)!({ db, text, service: input.service, limit: input.limit, offset, bounded, accepted });
    if (found.total === 0) continue;
    const rows = reader === undefined || !REACHED_KINDS.has(kind) ? found.rows : found.rows.map((row) => reader.annotate(row));
    const shown = kind === 'classes' ? rows.map((row) => landed(row)) : rows;
    results[kind] = shown;
    counts[kind] = found.total;
    const left = found.total - Math.min(offset, found.total) - found.rows.length;
    if (left > 0) more[kind] = left;
    if (shown[0] !== undefined) hints.push(...hintsOfHit(shown[0]));
  }
  const scope = admitsOf(input.kinds);
  const words = scope.any && (Object.keys(counts).length === 0 || isSentence(text))
    ? byWords(db, text, { ...scope, service: input.service, limit: input.limit, offset, detail: bounded.detail, reader })
    : undefined;
  const found = words === undefined ? undefined : { ...words, rows: words.rows.map((row) => landed(row)) };
  const best = found === undefined || found.rows.length === 0 ? undefined : found;
  // A sentence's best rows lead: what it asked for is them more than a name holding it whole.
  if (best?.first !== undefined) {
    const shownFirst = best.rows.find((row) => row.id === best.first?.id) as (Identified & LandsSaid & { label?: string }) | undefined;
    hints.unshift(...(landedHints(shownFirst === undefined ? undefined : { ...shownFirst, type: best.first.type, label: best.first.label }) ?? hintsFor(best.first)));
  }
  const shown = [...Object.values(results).flat(), ...(best?.rows ?? [])] as RowShown[];
  return { results, counts, more, ...(best === undefined ? {} : { best }), next: withoutShown([...new Set(hints)], shown).slice(0, MAX_NEXT) };
};

/** The defaults a hint for the next page leaves out. */
const SEARCH_DEFAULTS: Readonly<Record<string, unknown>> = { limit: 10, detail: 1, maxNodes: 150, offset: 0 };

export const registerSearch = (server: McpServer, ctx: ToolContext): void => {
  server.registerTool(
    'search',
    {
      title: 'Search everything',
      description: "Any node by name or words (`kinds` narrows), a field read or sent, or a route by a client's path.",
      inputSchema: {
        query: z.string().min(1).optional(),
        queries: severalInput(),
        kinds: z.array(z.enum(SEARCH_KINDS)).optional(),
        limit: z.number().int().min(1).max(100).default(10).describe('rows per kind'),
        service: serviceInput,
        ...commonInput,
        ...pageInput,
      },
      outputSchema: searchOutput,
      annotations: READ_ONLY,
    },
    (input) =>
      withDb(ctx.handle, (db) => {
        const asked = askedOf(input.query, input.queries);
        if (asked.length === 0) return { error: 'ask with query or queries' };
        const bounded = bound(input);
        const accepted = readAccepted(ctx.handle.path);
        const limit = Math.min(input.limit, bounded.maxNodes);
        // Whether each row runs and where it is reached from (P364), one reader for every query.
        const reader = reachReader(db, ctx.handle, bounded.detail);
        // Where a client's requests land (P423), one reader for every query.
        const lands = landsReader(db);
        const one = (query: string): object => {
          const { results, counts, more, best, next } = runSearch(
            db,
            {
              query,
              ...(input.kinds === undefined ? {} : { kinds: input.kinds }),
              ...(input.service === undefined ? {} : { service: input.service }),
              limit,
              offset: input.offset,
            },
            bounded,
            accepted,
            reader,
            lands,
          );
          if (Object.keys(counts).length === 0 && best === undefined) return { error: `nothing matches ${JSON.stringify(query)}` };
          // An accepted.json that could not be read marks nothing accepted, and says so (P80).
          const notes = [
            ...(bounded.note === undefined ? [] : [bounded.note]),
            ...(accepted.problem === undefined || counts.gaps === undefined ? [] : [`${describeAcceptedProblem(accepted.problem)}.`]),
          ];
          // One offset pages every kind; the next page asks again for the kinds that have more.
          const cutKinds = Object.keys(more) as SearchKind[];
          const nextOffset = input.offset + limit;
          const paging =
            cutKinds.length === 0
              ? {}
              : {
                  truncated: `${cutKinds.map((kind) => `${kind} ${more[kind]!} more`).join(', ')}; next page offset ${nextOffset}`,
                  nextOffset,
                };
          const page =
            cutKinds.length === 0
              ? []
              : [
                  callOf(
                    'search',
                    { query: query, kinds: cutKinds, limit: input.limit, service: input.service, detail: input.detail, maxNodes: input.maxNodes, offset: nextOffset },
                    SEARCH_DEFAULTS,
                  ),
                ];
          return withNext(
            {
              query,
              ...(Object.keys(counts).length === 0 ? {} : { counts, results }),
              ...(best === undefined ? {} : { best: best.rows }),
              ...paging,
              ...completeOf([
                paging.truncated === undefined ? undefined : `page: ${paging.truncated}`,
                best === undefined ? undefined : wordsLeft(best, best.rows.length, input.offset),
                ...reader.left(),
              ]),
              ...(notes.length === 0 ? {} : { note: notes.join(' ') }),
            },
            [...page, ...next].slice(0, MAX_NEXT),
          );
        };
        if (asked.length === 1) return one(asked[0]!);
        return answerEach('query', asked, one);
      }),
  );
};
