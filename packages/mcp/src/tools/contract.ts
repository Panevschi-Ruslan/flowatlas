import { BUILD_AGAIN_META, declaredOf, LEADS_TO_UNREAD_META, PERHAPS_REACHED_SAID, perhapsReachedOf, reachesEnd, readingsOf, isEntryId, isMessageTypeNode, shapeHashOf, type GraphEdge } from '@flowatlas/core';
import type { GraphDb } from '@flowatlas/linker';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { resolveChannelRef } from '../query/channel-ref.js';
import { inPartLeft, reachedIn } from '../query/in-part.js';
import { nearNames } from '../query/names.js';
import { MAX_NEXT, withNext } from '../query/next.js';
import { CLASS_TYPES, requestNodesFrom } from '../query/requests.js';
import { readsField, topField } from '../query/fields.js';
import { loadObserved } from '../query/observed.js';
import { isResolved, resolveEntryRef } from '../query/entry-ref.js';
import { reachReader } from '../query/ways-in.js';
import { answerOf } from '../query/answer-fields.js';
import { bodyReadsOf, channelContract, channelsCarrying, requestFields } from './fields-contract.js';
import { unreadFieldsNote } from './types.js';
import {
  callOf,
  commonInput,
  completeOf,
  READ_ONLY,
  withDb,
  type ContractFinding,
  type ToolContext,
  type TrafficSideSaid,
} from './common.js';

/**
 * A finding as it goes out (P93): what disagrees and how. The checker's own
 * finding names the edge, its key and both parties on every row, and the
 * answer names the edge once at the top.
 */
export const wireFinding = (finding: ContractFinding): ContractFinding => ({
  severity: finding.severity,
  kind: finding.kind,
  direction: finding.direction,
  field: finding.field,
  expected: finding.expected,
  actual: finding.actual,
  message: finding.message,
  ...(finding.ignored === true ? { ignored: true } : {}),
});

/** One difference traffic showed (P113), as it goes out: the field, how often it was carried, and the sentence. */
const wireTrafficDiff = (diff: TrafficSideSaid['diffs'][number]) => ({
  severity: diff.severity,
  kind: diff.kind,
  field: diff.path,
  expected: diff.expected,
  actual: diff.actual,
  seenIn: diff.seenIn,
  of: diff.of,
  message: diff.message,
});

/** What traffic carried into an entry, against what its code declares (P113). */
export interface TrafficAnswer {
  /** Exchanges read for shapes. */
  samples: number;
  /** The hours the shapes were seen over. */
  window: { from: string | null; to: string | null };
  /** The declared types compared against, by direction. */
  against?: { request?: string; response?: string };
  request?: ReturnType<typeof wireTrafficDiff>[];
  responses?: Record<string, ReturnType<typeof wireTrafficDiff>[]>;
  /** What was not compared, and why: `request: no-declared-type`, `response 500: status-not-declared`. */
  unchecked?: string[];
}

/**
 * What traffic carried into `entry` against its code (P113): nothing when the
 * observed file holds no shapes of it or no checker was handed in. `caller`
 * is the call being checked, whose expected answer stands in for a route
 * that declares none.
 */
export const trafficFor = (ctx: ToolContext, entry: string, caller?: GraphEdge): TrafficAnswer | undefined => {
  const observed = loadObserved(ctx.handle.path);
  const shapes = observed?.shapes?.[entry];
  if (observed === undefined || shapes === undefined || ctx.trafficChecker === undefined) return undefined;
  const compared = ctx.trafficChecker({ entry, shapes, ...(caller === undefined ? {} : { caller }) });
  if (compared === undefined) return undefined;
  const responses = Object.entries(compared.responses ?? {});
  const response = responses[0]?.[1].against.typeId;
  return {
    samples: compared.samples,
    window: { from: observed.window.from, to: observed.window.to },
    ...(compared.request === undefined && response === undefined
      ? {}
      : {
          against: {
            ...(compared.request === undefined ? {} : { request: compared.request.against.typeId }),
            ...(response === undefined ? {} : { response }),
          },
        }),
    ...(compared.request === undefined ? {} : { request: compared.request.diffs.map(wireTrafficDiff) }),
    ...(responses.length === 0
      ? {}
      : { responses: Object.fromEntries(responses.map(([status, side]) => [status, side.diffs.map(wireTrafficDiff)])) }),
    ...(compared.unchecked.length === 0
      ? {}
      : {
          unchecked: compared.unchecked.map(
            (row) => `${row.direction}${row.status === undefined ? '' : ` ${row.status}`}: ${row.reason}`,
          ),
        }),
  };
};

/** Whether traffic into an entry differs from its code (P113): what `get_flow` hints `check_contract` on. */
export const trafficDiffers = (ctx: ToolContext, entry: string): boolean => {
  const observed = loadObserved(ctx.handle.path);
  const shapes = observed?.shapes?.[entry];
  return shapes !== undefined && (ctx.trafficChecker?.({ entry, shapes })?.differs ?? 0) > 0;
};

/**
 * How well the two ends of an edge agree about what crosses it.
 *
 * `shared` means neither end owns the declaration: both import it from a
 * package the project shares, so they cannot drift apart. `identical` means two
 * separate declarations that happen to have the same shape today.
 */
export type ContractStatus = 'shared' | 'identical' | 'hash_differs' | 'unchecked';

/** One direction of the exchange, and how well the two ends agree about it. */
export interface ContractSide {
  status: ContractStatus;
  left?: string;
  right?: string;
  note?: string;
}

/** A type id, as opposed to a bare `string` or `object` the reader wrote down. */
const isTypeId = (value: string | undefined): value is string => value?.startsWith('type:') === true;

export const classify = (
  db: GraphDb,
  left: string | undefined,
  right: string | undefined,
): ContractSide => {
  const both = { ...(left === undefined ? {} : { left }), ...(right === undefined ? {} : { right }) };
  if (!isTypeId(left) || !isTypeId(right)) {
    const missing = !isTypeId(left) ? 'sending' : 'receiving';
    return {
      status: 'unchecked',
      ...both,
      note: `the ${missing} side declares no named type`,
    };
  }
  const others = left === right ? readingsOf(db.type(left)) : [];
  if (others.length > 0) {
    // One id, and to these services something else than to the rest (R256); `flowatlas contracts` compares each end's own.
    return { status: 'unchecked', ...both, note: `${others.flatMap((other) => other.in).join(', ')} ${others.flatMap((other) => other.in).length === 1 ? 'has' : 'have'} another type of that name from the package` };
  }
  const a = db.type(left);
  const b = db.type(right);
  // The rest of it was compared, and this part of it was not.
  const inPart = [...new Set([unreadFieldsNote(a), unreadFieldsNote(b)])].filter((each) => each !== undefined);
  const noted = (...said: string[]): { note?: string } => (said.length + inPart.length === 0 ? {} : { note: [...said, ...inPart].join('; ') });
  // One file that the two services, or some with the package, read in two states (R262).
  const [one, other] = [declaredOf(a), declaredOf(b)];
  const states = left === right ? (a?.meta?.[BUILD_AGAIN_META] as string[] | undefined) : one?.behind?.of === other?.behind?.of && one?.reading !== other?.reading ? one?.behind?.in : undefined;
  if (states !== undefined && (left === right || (a !== undefined && b !== undefined && shapeHashOf(a) === shapeHashOf(b)))) {
    return { status: 'unchecked', ...both, ...noted(`${a?.name} was read in more than one state of its file; build ${states.join(', ')} again`) };
  }
  if (left === right) {
    const shared = a?.meta?.['sharedPackage'];
    return typeof shared === 'string'
      ? { status: 'shared', ...both, ...noted(`both sides import it from ${shared}`) }
      : { status: 'identical', ...both, ...noted() };
  }
  if (a === undefined || b === undefined) {
    return { status: 'unchecked', ...both, note: 'a type id on the edge is not in the registry' };
  }
  if (shapeHashOf(a) !== shapeHashOf(b)) return { status: 'hash_differs', ...both, ...noted() };
  // Alike as far as the hash goes, which says nothing of what neither end was read for (R259).
  if ([a, b].some(({ meta }) => meta?.[LEADS_TO_UNREAD_META] === true)) {
    return { status: 'unchecked', ...both, ...noted('the two ends are alike as far as they were read, and one leads to a type that was not read any further') };
  }
  return { status: 'identical', ...both, ...noted() };
};

/** The worse of two verdicts, so one number says whether to look closer; the page reads the same order (P134). */
export const CONTRACT_STATUS_RANK: Readonly<Record<ContractStatus, number>> = {
  shared: 0,
  identical: 1,
  unchecked: 2,
  hash_differs: 3,
};

const RANK = CONTRACT_STATUS_RANK;

const worse = (a: ContractStatus, b: ContractStatus): ContractStatus => (RANK[a] >= RANK[b] ? a : b);

/**
 * What crosses the edge, in both directions.
 *
 * A request has two halves and they fail differently: the caller can send a
 * body the handler cannot read, and the handler can answer with a shape the
 * caller does not expect. Both are checked, because fixing one says nothing
 * about the other.
 */
const sidesOf = (
  db: GraphDb,
  edge: GraphEdge,
): { request: ContractSide; response: ContractSide } => {
  const handler = db.edgesFrom(edge.to, ['handles'])[0];
  return {
    request: classify(db, edge.params?.[0], handler?.params?.[0]),
    response: classify(db, edge.returns, handler?.returns),
  };
};

/**
 * One crossing from one service into another (P94): a request that reaches an
 * entry of the other, or a publish onto a channel the other handles, with its
 * verdict and the call that checks it in full.
 */
export interface Crossing {
  from: string;
  to: string;
  type: string;
  /** The channel a publish crosses through. */
  via?: string;
  /** Why it is a guess that the publish crosses there at all (R254). */
  because?: string;
  status: ContractStatus;
  check: string;
}

/** The edges that cross by a request, from a call site to an entry. */
export const REQUEST_EDGES = ['http_calls', 'hits'] as const;

/**
 * The verdict on one crossing: a request edge by both halves, as
 * `check_contract` judges it, or a publish by what the publisher sends
 * against what the consumer's subscription (`consumed`) reads. The page
 * ships it for the crossings it lists (P134), since it holds no registry.
 */
export const crossingStatusOf = (db: GraphDb, edge: GraphEdge, consumed?: GraphEdge): ContractStatus => {
  if (consumed !== undefined) return classify(db, edge.params?.[0], consumed.params?.[0]).status;
  const { request, response } = sidesOf(db, edge);
  return worse(request.status, response.status);
};

const byWorstThenId = (a: Crossing, b: Crossing): number =>
  RANK[b.status] - RANK[a.status] || (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0);

/**
 * Every crossing from service `a` into service `b`, worst verdict first.
 *
 * Requests are judged as `check_contract` judges one edge, both halves; a
 * publish by what the publisher sends against what the handler's subscription
 * reads, which is unchecked where either side names no type.
 */
export const crossingsBetween = (db: GraphDb, a: string, b: string): Crossing[] => {
  const serviceOf = (id: string): string | undefined => db.node(id)?.repo;
  const crossings: Crossing[] = [];
  for (const edge of db.allEdges()) {
    const isRequest = (REQUEST_EDGES as readonly string[]).includes(edge.type);
    if ((!isRequest && edge.type !== 'emits') || serviceOf(edge.from) !== a) continue;
    if (isRequest) {
      const target = db.node(edge.to);
      if (target?.type !== 'entry' || target.repo !== b) continue;
      crossings.push({
        from: edge.from,
        to: edge.to,
        type: edge.type,
        status: crossingStatusOf(db, edge),
        check: callOf('check_contract', { from: edge.from, to: edge.to }),
      });
    } else if (edge.type === 'emits') {
      for (const consumed of db.edgesFrom(edge.to, ['consumes'])) {
        if (serviceOf(consumed.to) !== b || !reachesEnd(edge, consumed.to)) continue;
        crossings.push({
          from: edge.from,
          to: consumed.to,
          type: 'emits',
          via: edge.to,
          status: crossingStatusOf(db, edge, consumed),
          ...(perhapsReachedOf(edge).includes(consumed.to) ? { because: PERHAPS_REACHED_SAID } : {}),
          check: callOf('check_contract', { from: edge.from, to: edge.to }),
        });
      }
    }
  }
  return crossings.sort(byWorstThenId);
};

/** Two names that are services and not nodes: a question about every crossing between them. */
const asServices = (db: GraphDb, from: string, to: string): boolean => {
  if (db.node(from) !== undefined || db.node(to) !== undefined) return false;
  const names = new Set(db.services().map((service) => service.name));
  return names.has(from) && names.has(to);
};

/** `from -type-> to`, the way an edge is named when one is asked for by hand. */
const parseEdgeRef = (ref: string): { from: string; type?: string; to: string } | undefined => {
  const arrow = /^(.*?)\s*-([a-z_]+)->\s*(.*)$/.exec(ref.trim());
  if (arrow !== null) {
    return { from: (arrow[1] ?? '').trim(), type: arrow[2], to: (arrow[3] ?? '').trim() };
  }
  const plain = ref.split('->');
  if (plain.length !== 2) return undefined;
  return { from: (plain[0] ?? '').trim(), to: (plain[1] ?? '').trim() };
};

/**
 * A route or entry that names nothing in the graph (P382): the nearest ways
 * in, each as the call that checks it, or the search that finds a route by
 * its path; never a bare "no entry" that sends the agent to grep.
 */
const noEntry = (db: GraphDb, asked: string, field: string | undefined): object => {
  // An entry id is looked for by its route as said aloud: `entry:shop:http:GET:/x` as `GET /x`.
  const route = /^entry:[^:]+:http:([A-Z]+):(.*)$/.exec(asked.trim());
  const aloud = route === null ? asked.trim() : `${route[1]} ${route[2]}`;
  const near = nearNames(db.nodesByType('entry'), aloud, 3);
  return withNext(
    { error: `no way in matches ${JSON.stringify(asked.trim())}`, ...(near.length === 0 ? {} : { near: near.map((node) => node.id) }) },
    near.length > 0
      ? near.slice(0, MAX_NEXT).map((node) => callOf('check_contract', { edge: node.id, field }))
      : [callOf('search', { query: aloud, kinds: ['routes'] })],
  );
};

/**
 * The calls that would answer, where none was named (P382): for one end
 * alone that is no way in, each call it makes to a route or each call into
 * it; otherwise the first route something calls and the first channel with a
 * publish, so the agent sees the inputs filled in rather than a rule.
 */
const exampleCalls = (db: GraphDb, field: string | undefined, end: string | undefined): string[] => {
  const node = end === undefined ? undefined : db.node(end.trim());
  if (node !== undefined) {
    const calls = [
      // A handler: the route it handles, checked as a route.
      ...db.edgesTo(node.id, ['handles']).flatMap((edge) => (isEntryId(edge.from) ? [callOf('check_contract', { edge: edge.from, field })] : [])),
      ...db.edgesFrom(node.id, [...REQUEST_EDGES]).map((edge) => callOf('check_contract', { from: edge.from, to: edge.to, field })),
      ...db.edgesTo(node.id, [...REQUEST_EDGES]).map((edge) => callOf('check_contract', { from: edge.from, to: edge.to, field })),
    ];
    if (calls.length > 0) return calls.slice(0, MAX_NEXT);
  }
  const called = db.allEdges().find((edge) => (REQUEST_EDGES as readonly string[]).includes(edge.type) && isEntryId(edge.to));
  const published = db.nodesByType('channel').find((channel) => !isMessageTypeNode(channel) && db.edgesTo(channel.id, ['emits']).length > 0);
  return [
    ...(called === undefined ? [] : [callOf('check_contract', { edge: db.node(called.to)?.label ?? called.to, field })]),
    ...(published === undefined ? [] : [callOf('check_contract', { channel: published.id, field })]),
  ];
};

/**
 * A type of message several channels carry, asked as the channel (P382):
 * each channel's answer for that type, in one answer, as several symbols
 * are answered; the whole answer only when each is.
 */
const severalChannels = (
  db: GraphDb,
  reader: ReturnType<typeof reachReader>,
  carried: ReadonlyArray<{ channel: string; type: string }>,
  field: string | undefined,
  maxNodes: number,
): object => {
  const shown = carried.slice(0, MAX_CARRIERS);
  const answers = shown.map((one) => channelContract(db, reader, { channel: one.channel, type: one.type, field, maxNodes }) as { complete?: boolean; next?: string[] });
  return withNext(
    {
      type: carried[0]!.type,
      carriedBy: carried.map((one) => one.channel),
      answers: answers.map(({ next: _next, ...answer }) => answer),
      ...completeOf([
        ...answers.flatMap((answer, index) => (answer.complete === false ? [`unsure: the answer on ${shown[index]!.channel} is not complete`] : [])),
        carried.length > shown.length && `page: ${carried.length - shown.length} more channels carry it`,
      ]),
    },
    [],
  );
};

/** The most channels one answer about a type of message covers. */
const MAX_CARRIERS = 3;

/**
 * The most callers a route's answer compares in itself (P428). A pilot asked
 * the route, was told `callers: 1, complete: true` and the call that compares
 * it, and spent a second call on what the first could hold. Past three the
 * pair calls stay in `next`, as an answer about many crossings would be long.
 */
const INLINE_CALLERS = 3;

/** The most callers a route's answer reads the body of to count the ones that differ, past the ones it compares. */
const MOST_COUNTED = 20;

/** A request's comparison with the route it reaches: what `check_contract` answers on the pair, and what is left unsettled. */
interface Pair {
  status: ContractStatus;
  request: ContractSide;
  response: ContractSide;
  findings: ContractFinding[];
  cut?: string;
  traffic?: TrafficAnswer;
  fields?: NonNullable<ReturnType<typeof requestFields>>;
  answer?: NonNullable<ReturnType<typeof answerOf>>;
  /** The types the two ends name, each as the call that reads it. */
  typeCalls: string[];
  /** Why no difference was found and the two ends are still not known to agree (P428). */
  unsettled?: string;
}

/** A finding about `field`, or anything under it; one naming no field is kept. */
const aboutField = (finding: ContractFinding, field: string | undefined): boolean =>
  field === undefined || finding.field === '' || readsField(finding.field, field) || finding.field.endsWith(`.${field}`);

/**
 * One request against the route it reaches, both halves: the types each end
 * names, the checker's findings (those about `field`, where one is given), the
 * body's fields sent against read on the route's path (P368), what the
 * request's client reads of the answer (P391), and traffic where observed.
 */
const pairOf = (db: GraphDb, ctx: ToolContext, edge: GraphEdge, field: string | undefined, maxNodes: number): Pair => {
  const { request, response } = sidesOf(db, edge);
  const status = worse(request.status, response.status);
  const hash = (id?: string): { id: string; structuralHash: string } | undefined =>
    id === undefined ? undefined : { id, structuralHash: db.type(id)?.structuralHash ?? '' };
  const findings = (
    ctx.contractChecker?.({
      edge: { from: edge.from, to: edge.to, type: edge.type },
      ...(hash(response.left) === undefined ? {} : { left: hash(response.left)! }),
      ...(hash(response.right) === undefined ? {} : { right: hash(response.right)! }),
    }) ?? []
  ).filter((finding) => aboutField(finding, field));
  const shown = findings.slice(0, maxNodes).map(wireFinding);
  const route = isEntryId(edge.to);
  const traffic = route ? trafficFor(ctx, edge.to, edge) : undefined;
  const fields = route ? requestFields(db, { id: edge.from, params: edge.params }, edge.to, field) : undefined;
  const answer = route ? answerOf(db, edge.to, field, edge.from) : undefined;
  const shapes = [request.left, request.right, response.left, response.right].filter((id): id is string => isTypeId(id));
  const differences = findings.length + (fields?.missing.length ?? 0) + (fields?.unused.length ?? 0) + (answer?.answer.missing.length ?? 0);
  const agreed = status === 'identical' || status === 'shared';
  const unsettled =
    differences > 0
      ? undefined
      : status === 'hash_differs'
        ? 'the two ends name types of different shapes, and no field that differs was read'
        : !agreed && fields === undefined && answer === undefined
          ? ([request, response].find((side) => side.status === 'unchecked' && isTypeId(side.left) && isTypeId(side.right))?.note ?? 'no named type on both ends, and no field read on either')
          : undefined;
  return {
    status,
    request,
    response,
    findings: shown,
    ...(findings.length === shown.length ? {} : { cut: `${findings.length - shown.length} more finding(s); raise maxNodes` }),
    ...(traffic === undefined ? {} : { traffic }),
    ...(fields === undefined ? {} : { fields }),
    ...(answer === undefined ? {} : { answer }),
    typeCalls: [...new Set(shapes)].slice(0, 2).map((id) => `get_type({type: ${JSON.stringify(id)}})`),
    ...(unsettled === undefined ? {} : { unsettled }),
  };
};

/**
 * One caller's comparison, as a route's answer holds it (P428): what the pair
 * answer says that the route's does not. The route is not named again, a
 * field the route's `reads` already places is said by its name alone, and a
 * field sent by this caller alone is not said to be sent by it.
 */
const comparedRow = (edge: GraphEdge, pair: Pair, reads: ReadonlyArray<{ field: string; id: string; line: number }>, traffic: TrafficAnswer | undefined): object => {
  const placed = (row: { field: string; id: string; line: number }): boolean =>
    reads.some((read) => topField(read.field) === row.field && read.id === row.id && read.line === row.line);
  const missing = (pair.fields?.missing ?? []).map((row) => {
    if (!placed(row)) return row;
    const { id: _id, line: _line, ...rest } = row;
    return rest;
  });
  const unused = (pair.fields?.unused ?? []).map((row) => (row.sentBy.length === 1 && row.sentBy[0] === edge.from ? { field: row.field } : row));
  // A half where neither end names anything (a request with no body) says nothing; the verdict is the halves'.
  const named = (side: ContractSide): boolean => side.left !== undefined || side.right !== undefined;
  return {
    from: edge.from,
    ...(edge.confidence === undefined || edge.confidence === 'static' ? {} : { confidence: edge.confidence }),
    ...(named(pair.request) ? { request: pair.request } : {}),
    ...(named(pair.response) ? { response: pair.response } : {}),
    ...(pair.findings.length === 0 ? {} : { findings: pair.findings }),
    ...(pair.cut === undefined ? {} : { cut: pair.cut }),
    ...(pair.traffic === undefined || JSON.stringify(pair.traffic) === JSON.stringify(traffic) ? {} : { traffic: pair.traffic }),
    ...(missing.length + unused.length === 0 ? {} : { fields: { missing, unused } }),
    ...(pair.unsettled === undefined ? {} : { unsettled: pair.unsettled }),
  };
};

/** Each caller once, by the call site: two edges from one call into one route are one comparison. */
const uniqueCallers = (edges: readonly GraphEdge[]): GraphEdge[] => {
  const seen = new Set<string>();
  return edges.filter((edge) => !seen.has(edge.from) && seen.add(edge.from) !== undefined);
};

/**
 * Past the callers compared in the answer (P428): how many send a body whose
 * fields differ from what the route's path reads, where each body is cheap
 * to read; never guessed. The ones that differ come first in `next`.
 */
const differingCallers = (
  db: GraphDb,
  entry: string,
  callers: readonly GraphEdge[],
  field: string | undefined,
): { said: string; first: GraphEdge[] } | undefined => {
  if (callers.length > MOST_COUNTED) return undefined;
  const differs: GraphEdge[] = [];
  const agree: GraphEdge[] = [];
  const unsure: GraphEdge[] = [];
  for (const edge of callers) {
    const fields = requestFields(db, { id: edge.from, params: edge.params }, entry, field);
    const count = fields === undefined ? 0 : fields.missing.length + fields.unused.length;
    if (count > 0) differs.push(edge);
    else if (fields !== undefined && fields.left.length === 0) agree.push(edge);
    else unsure.push(edge);
  }
  if (differs.length + agree.length === 0) return undefined;
  const unsureSaid = unsure.length === 0 ? '' : `; ${unsure.length} not compared, a body or a read not read`;
  return {
    said: `by the body's fields, ${differs.length} of ${callers.length} callers differ from what the route reads${unsureSaid}`,
    first: [...differs, ...unsure, ...agree],
  };
};

/** `from` and `to` given beside a route, each trimmed, an empty one as none. */
const besideOf = (from: string | undefined, to: string | undefined): { from?: string; to?: string } => {
  const said = { from: from?.trim() || undefined, to: to?.trim() || undefined };
  return { ...(said.from === undefined ? {} : { from: said.from }), ...(said.to === undefined ? {} : { to: said.to }) };
};

/** The service a name beside a route says: a service's name, or a way in's id, whose service it is. */
const serviceNamed = (db: GraphDb, name: string): string | undefined => {
  if (db.services().some((service) => service.name === name)) return name;
  const node = db.node(name);
  return node?.type === 'entry' ? node.repo : undefined;
};

/** The ways in a route said aloud names in any service: the one it resolves to, or the ones it could mean. */
const servedAnywhere = (db: GraphDb, asked: string): string[] => {
  if (isEntryId(asked.trim())) return db.node(asked.trim()) === undefined ? [] : [asked.trim()];
  const ref = resolveEntryRef(db, asked);
  return isResolved(ref) ? [ref.id] : ref.candidates.map((node) => node.id);
};

/** A `to` beside a route that names no service (P428): said, with the services that serve the route, never all of them. */
const noService = (db: GraphDb, to: string, edge: string, field: string | undefined): object => {
  const served = servedAnywhere(db, edge);
  return withNext(
    {
      error: `${JSON.stringify(to)} names no service`,
      ...(served.length === 0 ? {} : { servedBy: served.slice(0, 5) }),
    },
    served.length === 0 ? [callOf('search', { query: edge, kinds: ['routes'] })] : served.slice(0, MAX_NEXT).map((id) => callOf('check_contract', { edge: id, field })),
  );
};

/** A route `to` does not serve (P428): the services that do serve it, each as the call that checks it there. */
const notServedBy = (db: GraphDb, asked: string, service: string, field: string | undefined): object => {
  const served = servedAnywhere(db, asked);
  if (served.length === 0) return noEntry(db, asked, field);
  return withNext(
    { error: `no route of ${service} answers ${JSON.stringify(asked.trim())}`, servedBy: served.slice(0, 5) },
    served.slice(0, MAX_NEXT).map((id) => callOf('check_contract', { edge: id, field })),
  );
};

/**
 * The callers of a route `from` keeps (P428): those in a service of that
 * name, a call site by its id, or the requests a method, function or class
 * sends. Where it keeps none, `none` says so and where the callers are; no
 * silent fallback to every caller.
 */
const callersFrom = (db: GraphDb, all: readonly GraphEdge[], from: string): { edges: GraphEdge[]; none?: string } => {
  const node = db.node(from);
  let keep: ((edge: GraphEdge) => boolean) | undefined;
  if (db.services().some((service) => service.name === from)) keep = (edge) => db.node(edge.from)?.repo === from;
  else if (node !== undefined) {
    const code = CLASS_TYPES.has(node.type) ? db.nodesByType('method').filter((method) => method.id.startsWith(`${node.id}.`)) : [node];
    const ids = new Set([node.id, ...code.flatMap((each) => requestNodesFrom(db, each).map((request) => request.id))]);
    keep = (edge) => ids.has(edge.from);
  }
  if (keep === undefined) return { edges: [], none: `${JSON.stringify(from)} names no service, call site or symbol` };
  const edges = all.filter(keep);
  if (edges.length > 0 || all.length === 0) return { edges };
  const where = new Map<string, number>();
  for (const edge of uniqueCallers(all)) {
    const repo = db.node(edge.from)?.repo ?? '?';
    where.set(repo, (where.get(repo) ?? 0) + 1);
  }
  const said = [...where].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([repo, count]) => `${repo} (${count})`);
  return { edges, none: `none of its callers is ${node === undefined ? `in ${from}` : from}: they are in ${said.join(', ')}` };
};

/** Every entry the requests of `from` land on: its own, and a method's or a class's requests through its own code. */
const reachedFrom = (db: GraphDb, from: string): ReadonlySet<string> => {
  const ids = [from, ...requestNodesFrom(db, db.node(from)).map((request) => request.id)];
  return new Set(ids.flatMap((id) => db.edgesFrom(id, [...REQUEST_EDGES]).map((edge) => edge.to)));
};

/**
 * A route said aloud as the receiving end beside a call site or a method (R228): `{from: <call site>, to: "PATCH
 * /orders/:id/cancel"}` is the entry that route names, as it is said beside `edge` (P428). Where the route names
 * several (two services serving the address), the one the caller's requests land on; where the most specific route
 * is not the one the caller reaches, the one it reaches among those answering the address. Undefined where `to` is
 * an id or no route said aloud; a list where the caller reaches none or several of the routes it could mean.
 */
const spokenTo = (db: GraphDb, from: string, to: string): { id: string } | { candidates: string[] } | undefined => {
  const trimmed = to.trim();
  if (db.node(trimmed) !== undefined || isEntryId(trimmed)) return undefined;
  const ref = resolveEntryRef(db, trimmed);
  const could = isResolved(ref) ? [ref.id, ...(ref.alsoAnswers ?? [])] : ref.candidates.map((node) => node.id);
  if (could.length === 0) return undefined;
  const reached = reachedFrom(db, from);
  const landed = could.filter((id) => reached.has(id));
  if (landed.length === 1) return { id: landed[0]! };
  // The route the address spells exactly, where the caller reaches it among others answering it (`/orders/latest`
  // beside `/orders/:param`), or where it reaches none of them.
  if (isResolved(ref) && (landed.length === 0 || landed.includes(ref.id))) return { id: ref.id };
  return { candidates: landed.length > 0 ? landed : could };
};

export const registerContract = (server: McpServer, ctx: ToolContext): void => {
  server.registerTool(
    'check_contract',
    {
      title: 'Check a contract',
      description:
        'Whether one side of a crossing sends what the other expects. A route (`edge`: "GET /x" or id): body fields read on its path, guards too, and answer fields clients read; a `channel` and `type`, or a type alone: fields read, not sent (`missing`), sent, never read (`unused`). `field` keeps one.',
      inputSchema: {
        edge: z.string().optional().describe('a route, or "<from> -http_calls-> <to>"'),
        from: z.string().optional(),
        to: z.string().optional(),
        channel: z.string().optional(),
        type: z.string().optional(),
        field: z.string().optional(),
        // `maxNodes` only. This answers about one crossing, so there is no tree
        // to thin and `detail` had nothing to apply itself to — it was declared,
        // ignored, and answered `detail: 3` with a note saying the level had
        // been clamped. A knob accepted and not read is worse than one absent.
        maxNodes: commonInput.maxNodes,
      },
      annotations: READ_ONLY,
    },
    (input) =>
      withDb(ctx.handle, (db) => {
        const field = input.field?.trim() || undefined;
        // A channel, or one type of message on it (P368): what each end sends and reads.
        if (input.channel !== undefined) {
          const reader = reachReader(db, ctx.handle, 1);
          // A type of message given as the channel (P382): answered on the channel or channels carrying it.
          const carried = resolveChannelRef(db, input.channel) === undefined && input.type === undefined ? channelsCarrying(db, input.channel) : [];
          if (carried.length === 1) return channelContract(db, reader, { channel: carried[0]!.channel, type: carried[0]!.type, field, maxNodes: input.maxNodes });
          if (carried.length > 1) return severalChannels(db, reader, carried, field, input.maxNodes);
          return channelContract(db, reader, { channel: input.channel, type: input.type, field, maxNodes: input.maxNodes });
        }
        // One end alone, `{to: entry}` or `{from: entry}`: the entry it names, as `edge` would (P382).
        const alone = input.edge === undefined && (input.from === undefined) !== (input.to === undefined) ? (input.from ?? input.to) : undefined;
        const edgeAsked = input.edge ?? alone;
        // The services given beside a route (P428): `to` picks the route among the services serving that spelling,
        // `from` keeps the callers in that service. Dropped silently, they left the agent a second call to make.
        const beside = input.edge !== undefined && parseEdgeRef(input.edge) === undefined ? besideOf(input.from, input.to) : {};
        const toService = beside.to === undefined ? undefined : serviceNamed(db, beside.to);
        if (beside.to !== undefined && toService === undefined) return noService(db, beside.to, input.edge as string, field);
        // An entry said aloud, `PATCH /orders/:id/cancel`, is the entry it names (P368).
        const said = edgeAsked !== undefined && parseEdgeRef(edgeAsked) === undefined && !isEntryId(edgeAsked.trim()) ? resolveEntryRef(db, edgeAsked, toService) : undefined;
        if (said !== undefined && !isResolved(said) && said.candidates.length === 0 && toService !== undefined) {
          return notServedBy(db, edgeAsked as string, toService, field);
        }
        if (said !== undefined && !isResolved(said)) {
          if (said.candidates.length > 0) {
            return withNext(
              { error: `${JSON.stringify(edgeAsked)} names no one entry`, candidates: said.candidates.slice(0, 5).map((node) => node.id) },
              said.candidates.slice(0, 2).map((node) => callOf('check_contract', { edge: node.id, field })),
            );
          }
          if (alone === undefined) return noEntry(db, edgeAsked as string, field);
        }
        const entryAsked = said !== undefined && isResolved(said) ? said.id : edgeAsked?.trim();
        // An entry on its own (P113): what traffic carried into it against its code, and the calls into it.
        if (entryAsked !== undefined && parseEdgeRef(entryAsked) === undefined && isEntryId(entryAsked)) {
          const entry = entryAsked;
          const node = db.node(entry);
          if (node === undefined) return noEntry(db, entry, field);
          // An entry id with another service beside it is not that service's route: said, never answered for the other.
          if (toService !== undefined && node.repo !== toService) return notServedBy(db, entry, toService, field);
          const all = db
            .edgesTo(entry, [...REQUEST_EDGES])
            .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
          const kept = beside.from === undefined ? undefined : callersFrom(db, all, beside.from);
          const into = kept === undefined ? all : kept.edges;
          const traffic = trafficFor(ctx, entry);
          // What the code on the request's path reads of the body (P368).
          const body = bodyReadsOf(db, entry, field);
          // What each client reads of the answer, and where that and the answer disagree (P391); one caller kept, its own.
          const only = kept !== undefined && into.length === 1 ? into[0]!.from : undefined;
          const answer = kept !== undefined && into.length === 0 ? undefined : answerOf(db, entry, field, only);
          // A few callers (P428): each one's comparison in this answer, so the question is one call, not one a caller.
          const callers = uniqueCallers(into);
          const inline = callers.length > 0 && callers.length <= INLINE_CALLERS;
          // What a caller's comparison could not read beyond the route's own path (a body whose shape was not read) is
          // that row's, `unsettled`: the route's rows are as whole as before, and the whole is not settled.
          const routeLeft = new Set([...body.left, ...(answer?.left ?? [])]);
          const compared = (inline ? callers.map((edge) => ({ edge, pair: pairOf(db, ctx, edge, field, input.maxNodes) })) : []).map(({ edge, pair }) => {
            const own = (pair.fields?.left ?? []).filter((said) => !routeLeft.has(said)).map((said) => said.replace(/^unsure: /, '').split(edge.from).join('it'));
            return { edge, pair: own.length === 0 || pair.unsettled !== undefined ? pair : { ...pair, unsettled: own.join('; ') } };
          });
          const differ = !inline && callers.length > INLINE_CALLERS ? differingCallers(db, entry, callers, field) : undefined;
          const unsettled = compared.filter(({ pair }) => pair.unsettled !== undefined);
          return withNext(
            {
              entry,
              ...(field === undefined ? {} : { field }),
              ...(beside.from === undefined ? {} : { from: beside.from }),
              reads: body.reads,
              ...(traffic === undefined
                ? field === undefined
                  ? { note: 'no body shapes of this entry: flowatlas observe --shapes reads them from a HAR or @nestjs/observe batches' }
                  : {}
                : { traffic }),
              ...(answer === undefined ? {} : { answer: answer.answer }),
              callers: into.length,
              ...(kept?.none === undefined ? {} : { none: kept.none }),
              ...(compared.length === 0 ? {} : { compared: compared.map(({ edge, pair }) => comparedRow(edge, pair, body.reads, traffic)) }),
              ...(differ === undefined ? {} : { differ: differ.said }),
              // `callers` counts those read; one in a service read in part is not among them (R265). With `from`, only
              // where that is the service: a call site or symbol named there was read.
              ...completeOf([...body.left, ...(answer?.left ?? []), ...inPartLeft(db, reachedIn(db, [node]), beside.from)]),
            },
            kept?.none !== undefined
              ? [callOf('check_contract', { edge: entry, field })]
              : inline
                ? // What each comparison could not settle is a type to read, not the caller's call again.
                  [...new Set(unsettled.flatMap(({ pair }) => pair.typeCalls))].slice(0, MAX_NEXT)
                : (differ?.first ?? callers).slice(0, MAX_NEXT).map((edge) => callOf('check_contract', { from: edge.from, to: edge.to, field })),
          );
        }
        const parsed =
          input.edge !== undefined
            ? parseEdgeRef(input.edge)
            : input.from !== undefined && input.to !== undefined
              ? { from: input.from, to: input.to }
              : undefined;
        if (parsed === undefined) {
          // Nothing to check named (P382): the calls that would be, written out, never a rule to guess from.
          return withNext(
            { error: alone === undefined ? 'name what to check: a route, a channel, or both ends of a call' : `${JSON.stringify(alone)} is one end and no route: give the route it handles or both ends of its call` },
            exampleCalls(db, field, alone),
          );
        }

        // Two service names (a node of either name wins, as before): every
        // crossing between them, each with the call that checks it (P94).
        if (parsed.type === undefined && asServices(db, parsed.from, parsed.to)) {
          const all = crossingsBetween(db, parsed.from, parsed.to);
          const shown = all.slice(0, input.maxNodes);
          const byStatus: Partial<Record<ContractStatus, number>> = {};
          for (const crossing of all) byStatus[crossing.status] = (byStatus[crossing.status] ?? 0) + 1;
          const back = all.length === 0 ? crossingsBetween(db, parsed.to, parsed.from).length : 0;
          return withNext(
            {
              services: { from: parsed.from, to: parsed.to },
              crossings: shown,
              total: all.length,
              byStatus,
              ...(shown.length === all.length ? {} : { truncated: `${all.length - shown.length} more crossing(s); raise maxNodes` }),
              ...(all.length > 0
                ? {}
                : { note: `nothing crosses from ${parsed.from} to ${parsed.to}${back > 0 ? `; ${back} crossing(s) go the other way` : ''}` }),
            },
            all.length > 0
              ? shown.slice(0, MAX_NEXT).map((crossing) => crossing.check)
              : back > 0
                ? [callOf('check_contract', { from: parsed.to, to: parsed.from })]
                : [],
          );
        }

        const spoken = parsed.type === undefined ? spokenTo(db, parsed.from, parsed.to) : undefined;
        if (spoken !== undefined && 'candidates' in spoken) {
          return withNext(
            { error: `${JSON.stringify(parsed.to)} names no one entry`, candidates: spoken.candidates.slice(0, 5) },
            spoken.candidates.slice(0, 2).map((id) => callOf('check_contract', { from: parsed.from, to: id, field })),
          );
        }
        if (spoken !== undefined) parsed.to = spoken.id;

        const direct = db
          .edgesFrom(parsed.from)
          .filter((edge) => edge.to === parsed.to)
          .filter((edge) => parsed.type === undefined || edge.type === parsed.type);
        // A method named as the sending end (P406): the request it makes to `to`, itself or through a helper of its
        // own class. A pilot named the client's method and was told "no call from" it, then asked twice more.
        const candidates =
          direct.length > 0
            ? direct
            : requestNodesFrom(db, db.node(parsed.from))
                .flatMap((request) => db.edgesFrom(request.id, [...REQUEST_EDGES]))
                .filter((edge) => edge.to === parsed.to);
        const edge = candidates[0];
        if (edge === undefined) {
          // The calls there are, from the one end or into the other (P382): each the call that checks it.
          const into = isEntryId(parsed.to) && db.node(parsed.to) !== undefined ? [callOf('check_contract', { edge: parsed.to, field })] : [];
          const from = db
            .edgesFrom(parsed.from, [...REQUEST_EDGES])
            .slice(0, MAX_NEXT)
            .map((found) => callOf('check_contract', { from: found.from, to: found.to, field }));
          return withNext({ error: `no call from ${parsed.from} to ${parsed.to}` }, [...into, ...from].slice(0, MAX_NEXT));
        }

        const pair = pairOf(db, ctx, edge, field, input.maxNodes);
        return withNext(
          {
            edge: { from: edge.from, to: edge.to, type: edge.type, confidence: edge.confidence },
            status: pair.status,
            request: pair.request,
            response: pair.response,
            findings: pair.findings,
            ...(pair.cut === undefined ? {} : { cut: pair.cut }),
            ...(pair.traffic === undefined ? {} : { traffic: pair.traffic }),
            // Where each field the caller sends is read (R226), beside the differences.
            ...(pair.fields === undefined || pair.fields.missing.length + pair.fields.unused.length + pair.fields.read.length === 0
              ? {}
              : {
                  fields: {
                    missing: pair.fields.missing,
                    unused: pair.fields.unused,
                    ...(pair.fields.read.length === 0 ? {} : { read: pair.fields.read.map((row) => ({ ...row, by: db.node(row.id)?.label ?? row.id })) }),
                  },
                }),
            ...(pair.answer === undefined ? {} : { answer: pair.answer.answer }),
            ...(pair.fields === undefined && pair.answer === undefined ? {} : completeOf([...(pair.fields?.left ?? []), ...(pair.answer?.left ?? [])])),
          },
          pair.typeCalls,
        );
      }),
  );
};
