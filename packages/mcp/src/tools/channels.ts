import {
  isMessageTypeNode,
  isPatternVia,
  isSubscriptionPattern,
  makeMessageTypeId,
  PATTERN_MAY_BE_FED_META,
  PATTERN_MAY_BE_FED_SCOPE_UNREAD_META,
  patternText,
  PUBLISHED_PATTERN_META,
  SUBSCRIBED_PATTERN_META,
  type GraphEdge,
  type GraphNode,
} from '@flowatlas/core';
import {
  messageTypeFacts,
  messageTypesOn,
  patternSelection,
  unselectedSaid,
  type GraphDb,
  type MessageTypeFacts,
  type UnselectedOpen,
} from '@flowatlas/linker';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { apartSaid } from '../query/apart.js';
import { z } from 'zod';
import { resolveChannelRef } from '../query/channel-ref.js';
import { projectDetail, truncate } from '../query/detail.js';
import { inPartLeft, reachedIn } from '../query/in-part.js';
import { nearNames } from '../query/names.js';
import { MAX_NEXT, nextFor, withNext, withoutShown } from '../query/next.js';
import { reachReader, type ReachReader } from '../query/ways-in.js';
import { consumerReading, fieldNames, producerSends, readsField, topField } from '../query/fields.js';
import { channelsCarrying } from './fields-contract.js';
import type { CompactNode } from '../query/types.js';
import {
  answerEach,
  answersOutput,
  askedOf,
  bound,
  callOf,
  commonInput,
  completeOf,
  inService,
  nextOutput,
  completeOutput,
  nodeOutput,
  pagedNext,
  pageInput,
  pageLeft,
  pageOutput,
  reachedNodeOutput,
  READ_ONLY,
  serviceInput,
  severalInput,
  withDb,
  type ToolContext,
} from './common.js';

/** A handler that selects one type, with where the choice was made (P358). */
const selectorOutput = reachedNodeOutput.extend({
  /** The consumer whose handler chose the type, where it is not this one. */
  selectedIn: z.string().optional(),
  /** How the choice is written: switch, if, guard, map, decorator, or filter (an operator in front of a subscription); `pattern` where a pattern joined it (P407). */
  via: z.string().optional(),
  /** How the choice is written where `via` is `pattern` (R204). */
  selectedVia: z.string().optional(),
  /** The pattern it subscribes by, where a pattern joined it to the channel (P407). */
  pattern: z.string().optional(),
  /** A pattern join resting on a part of the channel's name not read (P407). */
  maybe: z.boolean().optional(),
  /** Why it never runs, where nothing builds its class. */
  unreached: z.string().optional(),
  /** Where it reads the field asked about (P368): the function and the line. */
  readIn: z.array(z.object({ id: z.string(), line: z.number() })).optional(),
  /** The fields of the message it reads, at detail 2 (P368). */
  reads: z.array(z.string()).optional(),
  /** Handed nothing of the message (P405): its handler takes no parameter, so it reads none of its fields. */
  readsNothing: z.boolean().optional(),
});

/** A publish, with the fields it sends at detail 2 (P368). */
const producerOutput = reachedNodeOutput.extend({
  sends: z.array(z.string()).optional(),
  /** `pattern` where a publish sent to a pattern was joined to the channel (P407), the pattern, and a maybe. */
  via: z.string().optional(),
  pattern: z.string().optional(),
  maybe: z.boolean().optional(),
});

/** What who_emits and who_consumes answer: the channel, and one page of one end of it. */
const endsOutput = (key: 'producers' | 'consumers') => ({
  channel: nodeOutput.optional(),
  [key]: z.array(key === 'consumers' ? selectorOutput : producerOutput).optional(),
  ...pageOutput,
  total: pageOutput.total.optional(),
  /** Several channels asked together (P381): one answer each. */
  answers: answersOutput,
  ...completeOutput,
  /** The channel id answered for, when the name asked was written another way (`tenant:<id>:events`, P360). */
  channelUsed: z.string().optional(),
  /** The channels carrying the message type given as the channel (P393). */
  carriedBy: z.array(z.string()).optional(),
  /** The type of message asked about, where one was (P358). */
  type: z.string().optional(),
  /** The field asked about, where one was (P368): only the code that reads or sends it is listed. */
  field: z.string().optional(),
  /** The types of message read on the channel, where it carries several. */
  types: z.array(z.string()).optional(),
  /** A pattern's own channel (P407): the pattern, and each channel it selects with the ends found there. */
  pattern: z.string().optional(),
  selects: z
    .array(
      z.object({
        channel: z.string(),
        producers: z.array(z.string()).optional(),
        consumers: z.array(z.string()).optional(),
        more: z.number().optional(),
        maybe: z.boolean().optional(),
      }),
    )
    .optional(),
  /** "No code selects this type", with who receives the channel instead and how sure that is. */
  unselected: z.string().optional(),
  sureness: z.string().optional(),
  /**
   * Each consumer whose choice of type was not read (P403): where it is and
   * what was not read, so one Read settles "nothing selects it".
   */
  selectionUnread: z
    .array(
      z.object({
        id: z.string().optional(),
        loc: z.string().optional(),
        line: z.number().optional(),
        service: z.string().optional(),
        why: z.string(),
        /** The function the place is written in (P404). */
        in: z.string().optional(),
        /** The consumer taking every type that hands it there (P404). */
        handedBy: z.string().optional(),
      }),
    )
    .optional(),
  /**
   * The other channels the same type is sent on (P404), each with its
   * publishes or handlers counted, and with `field` the handlers reading it:
   * a type asked on one channel is often read on another.
   */
  alsoOn: z
    .array(
      z.object({
        channel: z.string(),
        count: z.number(),
        readers: z.array(z.object({ id: z.string(), line: z.number(), in: z.string().optional() })).optional(),
        senders: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  /** The other channels carrying the type with no code reading the field (or choosing the type), counted (P405). */
  alsoOnRest: z.string().optional(),
  /** With `field`: the handlers choosing the type that are handed nothing of the message, so read none of its fields (P405). */
  readsNothing: z.array(z.string()).optional(),
  /**
   * Publishes on the channel whose type was not read: any may send the type
   * asked about. On a pattern's own channel selecting nothing read (R184): the
   * publishes (listeners) of its scope whose name was not read, any of which
   * may feed it (be reached by it).
   */
  maybe: z.array(nodeOutput).optional(),
  note: z.string().optional(),
  next: nextOutput,
});

export const whoEmitsOutput = endsOutput('producers');
export const whoConsumesOutput = endsOutput('consumers');

/** `order.created` and `channel:order.created` are the same thing. */
const channelId = (ref: string): string => {
  const trimmed = ref.trim();
  return trimmed.startsWith('channel:') ? trimmed : `channel:${trimmed}`;
};

/** How many channels a name written with placeholders lists when it fits several. */
const MAX_FITTING = 8;

/** The most channels one answer about a type of message given as the channel covers. */
const MAX_CARRIERS = 3;

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The values of the types read on a channel, in order. */
const typeValues = (db: GraphDb, channel: string): string[] =>
  messageTypesOn(db, channel).map((node) => String(node.meta?.['messageType'] ?? node.label));

/** The most consumers `selectionUnread` names; the rest are counted in `left`. */
const MOST_UNREAD_NAMED = 10;

/** Why a consumer that passes every type on leaves the choice unread. */
const PASSES_ON = 'takes every type without choosing; what takes them past it is not read';

/**
 * The consumers of a channel whose choice of type was not read (P403), each
 * where it is - its handler's line, where the choice would be written, else
 * its own - and what was not read. "2 choose types the graph could not read
 * (A.f, B.g)" sent agents grepping across repositories; a file, a line and a
 * reason is one Read.
 */
const selectionUnreadOf = (db: GraphDb, facts: MessageTypeFacts): Array<{ id: string; loc?: string; why: string }> =>
  facts.receivers
    .filter((receiver) => receiver.unreached === undefined && receiver.takes !== 'selects')
    .map((receiver) => {
      const [handles] = db.edgesFrom(receiver.consumer.id, ['handles']);
      const handler = handles === undefined ? undefined : db.node(handles.to);
      const at = handler?.file !== undefined ? handler : receiver.consumer;
      const loc = at.file === undefined ? undefined : at.line === undefined ? at.file : `${at.file}:${at.line}`;
      return { id: receiver.consumer.id, ...(loc === undefined ? {} : { loc }), why: receiver.takes === 'generic' ? PASSES_ON : (receiver.why ?? 'its choice was not read') };
    });

/** A place a choice of a type may still be made, as `selectionUnread` lists it (P404). */
interface OpenRow {
  id?: string;
  loc?: string;
  service?: string;
  why: string;
  in?: string;
  handedBy?: string;
}

/** How many calls deep a consumer taking every type is followed to the code it hands the types to. */
const HAND_OFF_HOPS = 6;

/** The most functions one hand-off walk visits. */
const HAND_OFF_NODES = 400;

/** The method or function a line of a file is written in: the nearest one declared at or above it. */
const codeAt = (db: GraphDb, service: string, file: string, line: number): GraphNode | undefined => {
  let best: GraphNode | undefined;
  for (const type of ['method', 'function'] as const) {
    for (const node of db.nodesByType(type)) {
      if (node.repo !== service || node.file !== file || node.line === undefined || node.line > line) continue;
      if (best === undefined || (best.line ?? 0) < node.line) best = node;
    }
  }
  return best;
};

/** The code each consumer that takes every type hands it to, followed by its calls (P404). */
const handedTo = (db: GraphDb, facts: MessageTypeFacts): Map<string, string> => {
  const reached = new Map<string, string>();
  for (const receiver of facts.receivers) {
    if (receiver.takes !== 'generic' || receiver.unreached !== undefined) continue;
    let frontier = db.edgesFrom(receiver.consumer.id, ['handles']).map((edge) => edge.to);
    for (let hop = 0; hop <= HAND_OFF_HOPS && frontier.length > 0 && reached.size < HAND_OFF_NODES; hop += 1) {
      const next: string[] = [];
      for (const id of frontier) {
        if (reached.has(id)) continue;
        reached.set(id, receiver.consumer.id);
        for (const edge of db.edgesFrom(id, ['calls'])) if (!reached.has(edge.to)) next.push(edge.to);
      }
      frontier = next;
    }
  }
  return reached;
};

/** A loc's file and line. */
const LOC = /^(.*):(\d+)$/;

/**
 * The places a type no code selects may still be chosen (P404), as the
 * linker said them from where its name is written: each with the function
 * it is written in, and the consumer taking every type that hands it there
 * where its calls reach it.
 */
const openRowsOf = (db: GraphDb, facts: MessageTypeFacts, open: readonly UnselectedOpen[]): OpenRow[] => {
  let handed: Map<string, string> | undefined;
  return open.slice(0, MOST_UNREAD_NAMED).map((place) => {
    const at = place.loc === undefined ? null : LOC.exec(place.loc);
    const code = place.id !== undefined || at === null || place.service === undefined ? undefined : codeAt(db, place.service, at[1]!, Number(at[2]));
    const by = code === undefined ? undefined : (handed ??= handedTo(db, facts)).get(code.id);
    // A consumer is where its handler is written: where its choice would be.
    const [handles] = place.id === undefined ? [] : db.edgesFrom(place.id, ['handles']);
    const handler = handles === undefined ? undefined : db.node(handles.to);
    const loc = handler?.file === undefined ? place.loc : handler.line === undefined ? handler.file : `${handler.file}:${handler.line}`;
    return {
      ...(place.id === undefined ? {} : { id: place.id }),
      ...(loc === undefined ? {} : { loc }),
      ...(place.id === undefined && place.service !== undefined ? { service: place.service } : {}),
      why: place.why,
      ...(code === undefined ? {} : { in: code.id }),
      ...(by === undefined ? {} : { handedBy: by }),
    };
  });
};

/** What `left` says of the places a type may still be chosen: how many, and the first, the one to read (P404). */
const openLeft = (type: string, count: number, first: OpenRow): string =>
  `unsure: ${count} place${count === 1 ? '' : 's'} may still choose ${type}, the first ${first.loc ?? first.id ?? first.service ?? ''}${count > 1 ? '; verbose: true lists each' : ''}`;

/** The most code one `alsoOn` row names. */
const MOST_ALSO_NAMED = 3;

/** One other channel a type is sent on (P404, P405): its publishes or handlers counted, with a field the code there reading or sending it. */
interface AlsoOnRow {
  channel: string;
  count: number;
  /** The handlers there reading the field (P405): the consumer, the line of the read, and the function it is read in where that is another. */
  readers?: Array<{ id: string; line: number; in?: string }>;
  /** The publishes there sending the field (P405). */
  senders?: string[];
}

/**
 * The other channels a type is sent on (P404): each with its publishes
 * (who_emits) or the handlers choosing it (who_consumes) counted, and with a
 * field the code there reading (or sending) it, named with the line. Ranked
 * by the readers of the field, then by the handlers of the type (P405), and
 * never cut where a channel has any: a pilot asked who reads a field of a type
 * sent on five channels and was handed the first three by name, none reading
 * it, the one that did left out. The channels with none are counted in
 * `alsoOnRest`, one clause, not listed.
 */
const alsoCarriedOn = (
  db: GraphDb,
  asked: string,
  value: string,
  key: 'producers' | 'consumers',
  field: string | undefined,
): { rows: AlsoOnRow[]; rest?: string } => {
  const ranked = channelsCarrying(db, value)
    .filter((one) => one.channel !== asked)
    .flatMap((one): Array<AlsoOnRow & { handlers: number }> => {
      const typeNode = db.node(makeMessageTypeId(one.channel, one.type));
      if (typeNode === undefined) return [];
      const facts = messageTypeFacts(db, typeNode);
      if (key === 'producers') {
        const count = facts.producers.length;
        if (field === undefined) return [{ channel: one.channel, count, handlers: count }];
        const senders = facts.producers.filter((node) => producerSends(db, node, one.channel, one.type)?.includes(topField(field)) === true).map((node) => node.id).sort();
        return [{ channel: one.channel, count: senders.length, handlers: count, ...(senders.length === 0 ? {} : { senders: senders.slice(0, MOST_ALSO_NAMED) }) }];
      }
      const choosing = facts.selectors.filter((selector) => selector.unreached === undefined).map((selector) => selector.consumer);
      if (field === undefined) return [{ channel: one.channel, count: choosing.length, handlers: choosing.length }];
      // The handlers choosing it and those taking every type alike: either may read the field.
      const generic = facts.receivers.filter((receiver) => receiver.takes === 'generic' && receiver.unreached === undefined).map((receiver) => receiver.consumer);
      const takers = [...new Map([...choosing, ...generic].map((node) => [node.id, node])).values()].sort(byId);
      const readers = takers.flatMap((node) => {
        const site = consumerReading(db, node, one.type).reads.find((row) => readsField(row.field, field));
        if (site === undefined) return [];
        const handler = db.edgesFrom(node.id, ['handles'])[0]?.to;
        return [{ id: node.id, line: site.line, ...(site.id === handler || site.id === node.id ? {} : { in: site.id }) }];
      });
      return [{ channel: one.channel, count: readers.length, handlers: choosing.length, ...(readers.length === 0 ? {} : { readers: readers.slice(0, MOST_ALSO_NAMED) }) }];
    })
    .sort((a, b) => b.count - a.count || b.handlers - a.handlers || (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : 0));
  const rows = ranked.filter((row) => row.count > 0).map(({ handlers: _handlers, ...row }) => row);
  const none = ranked.length - rows.length;
  if (none === 0) return { rows };
  const without =
    field !== undefined
      ? key === 'producers'
        ? `no publish sending ${field}`
        : `no handler reading ${field}`
      : key === 'producers'
        ? 'no publish read'
        : 'no handler choosing it';
  return { rows, rest: `${rows.length === 0 ? '' : 'and '}${none} other channel${none === 1 ? '' : 's'} carr${none === 1 ? 'ies' : 'y'} ${value} with ${without}` };
};

/** A selector as listed: the consumer, and where and how the choice was made. */
const selectorRow = (
  db: GraphDb,
  facts: MessageTypeFacts,
  consumer: GraphNode,
  detail: Parameters<typeof projectDetail>[1],
  reader: ReachReader,
): CompactNode & { selectedIn?: string; via?: string; selectedVia?: string; pattern?: string; maybe?: true; unreached?: string } => {
  const found = facts.selectors.find((selector) => selector.consumer.id === consumer.id);
  const via = found?.edge.meta?.['via'];
  const selectedIn = found?.selectedBy === undefined ? undefined : (db.node(found.selectedBy)?.label ?? found.selectedBy);
  // Reached through a pattern (R204): the join to the channel is said, `via: pattern` and the pattern, and how the
  // choice is written moves to `selectedVia`. The join is the chooser's, where a dispatch drew the handler.
  const joined = facts.channel === undefined ? {} : patternJoinTo(db, facts.channel.id, found?.selectedBy ?? consumer.id);
  return reader.annotate({
    ...projectDetail(consumer, detail),
    ...(selectedIn === undefined ? {} : { selectedIn }),
    ...(joined.via === undefined ? (typeof via === 'string' ? { via } : {}) : { ...joined, ...(typeof via === 'string' ? { selectedVia: via } : {}) }),
    ...(found?.unreached === undefined ? {} : { unreached: found.unreached }),
  });
};

/** How a consumer was joined to a channel by a pattern (P407), from its `consumes` edge: nothing where it was not. */
const patternJoinTo = (db: GraphDb, channel: string, consumer: string): ReturnType<typeof patternJoinOf> => {
  const edge = db.edgesFrom(channel, ['consumes']).find((each) => each.to === consumer);
  return edge === undefined ? {} : patternJoinOf(edge);
};

/** How many ends `service` leaves out: those in other services (P381). */
const outsideService = (nodes: readonly GraphNode[], service: string | undefined): number =>
  service === undefined ? 0 : nodes.filter((node) => !inService(service)(node)).length;

/** What the service filter left out, said in `left` (P381): a filtered answer is never the whole one. */
const filterLeft = (count: number, key: 'producers' | 'consumers', service: string | undefined): string | undefined =>
  count === 0 ? undefined : `filter: ${count} ${key === 'producers' ? 'publish' : 'handler'}${count === 1 ? '' : key === 'producers' ? 'es' : 's'} in other services left out (service: ${service ?? ''})`;

/** How an end was joined to the channel by a pattern (P407), said on its row: nothing where it was not. */
const patternJoinOf = (edge: GraphEdge): { via?: string; pattern?: string; maybe?: true } => {
  const pattern = edge.meta?.['pattern'];
  const via = edge.meta?.['via'];
  if (!isPatternVia(via) || typeof via !== 'string' || typeof pattern !== 'string') return {};
  return { via, pattern, ...(edge.meta?.['maybe'] === true ? { maybe: true as const } : {}) };
};

/** The most channels a pattern's selection lists, and ends per channel. */
const MOST_SELECTED = 8;

/**
 * A pattern's own channel (P407): the channels it selects, each with the ends
 * the asked side finds there - who_emits of a subscription's pattern lists
 * the publishes of every channel it selects, grouped by channel; who_consumes
 * of a publish's pattern, the handlers of every channel it reaches.
 */
const selectedEnds = (
  db: GraphDb,
  channel: GraphNode,
  key: 'producers' | 'consumers',
  service: string | undefined,
): { pattern: string; selects: Array<{ channel: string; maybe?: true } & Record<string, unknown>>; left?: string } | undefined => {
  const ids = patternSelection(channel, key);
  if (ids.length === 0) return undefined;
  const pattern = channel.meta?.[key === 'producers' ? SUBSCRIBED_PATTERN_META : PUBLISHED_PATTERN_META];
  const text = isSubscriptionPattern(pattern) ? patternText(pattern) : channel.label;
  const rows = ids.flatMap((id) => {
    if (db.node(id) === undefined) return [];
    const ends = (key === 'producers' ? db.edgesTo(id, ['emits']).map((edge) => edge.from) : db.edgesFrom(id, ['consumes']).map((edge) => edge.to))
      .flatMap((end) => db.node(end) ?? [])
      .filter(inService(service))
      .map((end) => end.id)
      .sort();
    // The join of the pattern's own end to this channel: a maybe where a part of its name was not read.
    const joins = key === 'producers' ? db.edgesFrom(id, ['consumes']) : db.edgesTo(id, ['emits']);
    const maybe = joins.some((edge) => edge.meta?.['patternChannel'] === channel.id && edge.meta?.['maybe'] === true);
    return [{ channel: id, [key]: ends.slice(0, MOST_SELECTED), ...(ends.length > MOST_SELECTED ? { more: ends.length - MOST_SELECTED } : {}), ...(maybe ? { maybe: true as const } : {}) }];
  });
  const shown = rows.slice(0, MOST_SELECTED);
  return {
    pattern: text,
    selects: shown,
    ...(rows.length > shown.length ? { left: `page: the pattern selects ${rows.length - shown.length} more channels` } : {}),
  };
};

/** The most ends whose name was not read an answer names beside a pattern (R184). */
const MOST_MAYBE_FED = 3;

/**
 * A pattern's own channel that selects no channel read (R184): the ends of
 * its scope whose name was not read, which the linker marked it with - the
 * publishes for who_emits of a subscription's pattern, the listeners for
 * who_consumes of a publish's - and how the answer says them. Never "nothing
 * publishes": any of them may be on a name the pattern selects.
 */
const mayBeFedOf = (
  db: GraphDb,
  channel: GraphNode,
  key: 'producers' | 'consumers',
): { nodes: GraphNode[]; note: string; left: string } | undefined => {
  const pattern = channel.meta?.[key === 'producers' ? SUBSCRIBED_PATTERN_META : PUBLISHED_PATTERN_META];
  if (!isSubscriptionPattern(pattern)) return undefined;
  const type = key === 'producers' ? 'producer' : 'consumer';
  const endsAt = (meta: string): GraphNode[] => {
    const ids = channel.meta?.[meta];
    return Array.isArray(ids) ? ids.flatMap((id) => (typeof id === 'string' ? (db.node(id) ?? []) : [])).filter((node) => node.type === type) : [];
  };
  const inScope = endsAt(PATTERN_MAY_BE_FED_META);
  // Ends of its transport on an exchange not read, after those of its own scope: publishes (R195), listeners (R201).
  const scopeUnread = endsAt(PATTERN_MAY_BE_FED_SCOPE_UNREAD_META);
  const nodes = [...inScope, ...scopeUnread];
  if (nodes.length === 0) return undefined;
  const text = patternText(pattern);
  const endsOf = (count: number): string => (key === 'producers' ? `publish${count === 1 ? '' : 'es'}` : `listener${count === 1 ? '' : 's'}`);
  const parts = [
    ...(inScope.length === 0 ? [] : [`${inScope.length} ${endsOf(inScope.length)} whose name was not read`]),
    ...(scopeUnread.length === 0 ? [] : [`${scopeUnread.length} ${endsOf(scopeUnread.length)} on an exchange not read`]),
  ].join(' and ');
  const said =
    key === 'producers'
      ? `possibly fed by ${parts}: nothing read publishes on a channel ${text} selects, and any of them may`
      : `possibly reaches ${parts}: nothing read listens on a channel ${text} reaches, and any of them may`;
  const left = [
    ...(inScope.length === 0
      ? []
      : [`${inScope.length} ${endsOf(inScope.length)} of the pattern's scope whose name was not read may ${key === 'producers' ? 'feed it' : 'be reached by it'}`]),
    ...(scopeUnread.length === 0
      ? []
      : [`${scopeUnread.length} ${endsOf(scopeUnread.length)} of its transport on an exchange not read may ${key === 'producers' ? 'feed it' : 'be reached by it'}`]),
  ].join('; ');
  return { nodes, note: said, left: `unread: ${left}: maybe` };
};

/** What who_emits and who_consumes are asked of one channel. */
interface EndsAsked {
  channel: string;
  type?: string | undefined;
  field?: string | undefined;
  service?: string | undefined;
  detail: number;
  maxNodes: number;
  offset: number;
}

/** Publishes whose type was not read, said in `left`: any of them may send the type asked about. */
const unreadSaid = (count: number, channel: string, type: string): string | undefined =>
  count === 0 ? undefined : `unread: ${count} publish${count === 1 ? '' : 'es'} on ${channel} send${count === 1 ? 's' : ''} a type not read; any may be ${type}`;


/**
 * The fields each end reads or sends (P368). With `field`, only the ends that
 * read it (a consumer, each with where) or send it (a publish) are kept, and
 * an end the reading could not settle is said in `left`; without it, at
 * detail 2, each row says the fields it reads or sends.
 */
interface FieldsOfEnds {
  kept: GraphNode[];
  extra: Map<string, Record<string, unknown>>;
  left: string[];
  /** With a field: the consumers handed nothing of the message (P405). */
  nothing: string[];
}

const fieldsOfEnds = (
  db: GraphDb,
  key: 'producers' | 'consumers',
  nodes: readonly GraphNode[],
  channel: string,
  type: string | undefined,
  field: string | undefined,
  detail: number,
  roles?: ReadonlyMap<string, string>,
): FieldsOfEnds => {
  const extra = new Map<string, Record<string, unknown>>();
  if (field === undefined && detail < 2) return { kept: [...nodes], extra, left: [], nothing: [] };
  const kept: GraphNode[] = [];
  const left: string[] = [];
  const nothing: string[] = [];
  for (const node of nodes) {
    if (key === 'consumers') {
      const reading = consumerReading(db, node, type);
      if (field === undefined) {
        kept.push(node);
        if (reading.nothing === true) extra.set(node.id, { readsNothing: true });
        else if (reading.known) extra.set(node.id, { reads: fieldNames(reading) });
        continue;
      }
      // Handed nothing of the message (P405): settled for the field, and said, never "not read".
      if (reading.nothing === true) {
        nothing.push(node.id);
        continue;
      }
      // Why it may read the field at all (P404): it chooses the type, or takes every type.
      const role = roles?.get(node.id);
      if (!reading.known) left.push(`unread: ${node.label}${role === undefined ? '' : ` (${role})`} was not read for the fields it reads`);
      for (const use of reading.unread) left.push(`unsure: ${node.label}${role === undefined ? '' : ` (${role})`}: ${use.why}, line ${use.line}`);
      const sites = reading.reads.filter((row) => readsField(row.field, field));
      if (sites.length === 0) continue;
      kept.push(node);
      extra.set(node.id, { readIn: sites.map((row) => ({ id: row.id, line: row.line })) });
      continue;
    }
    const sends = producerSends(db, node, channel, type);
    if (field === undefined) {
      kept.push(node);
      if (sends !== undefined) extra.set(node.id, { sends });
      continue;
    }
    if (sends === undefined) left.push(`unsure: ${node.id} sends a shape not read`);
    else if (sends.includes(topField(field))) kept.push(node);
  }
  return { kept, extra, left, nothing };
};

export const registerChannels = (server: McpServer, ctx: ToolContext): void => {
  const ends = (
    name: 'who_emits' | 'who_consumes',
    title: string,
    description: string,
    key: 'producers' | 'consumers',
  ): void => {
    /** One channel's ends: the answer for each channel of several, too (P381). */
    const endsOf = (db: GraphDb, input: EndsAsked): object => {
      const { detail, maxNodes, note } = bound(input);
      const found = resolveChannelRef(db, input.channel);
      // A type of message given as the channel (P393, as check_contract takes it, P382): answered on the channel or
      // channels carrying it, `carriedBy` saying which.
      const carried = found === undefined && (input.type === undefined || input.type.trim() === '') ? channelsCarrying(db, input.channel) : [];
      if (carried.length === 1) {
        const { next, ...answer } = endsOf(db, { ...input, channel: carried[0]!.channel, type: carried[0]!.type }) as Record<string, unknown>;
        return { ...answer, carriedBy: [carried[0]!.channel], ...(next === undefined ? {} : { next }) };
      }
      if (carried.length > 1) {
        const shown = carried.slice(0, MAX_CARRIERS);
        const answers = shown.map((one) => endsOf(db, { ...input, channel: one.channel, type: one.type }) as { complete?: boolean; next?: string[] });
        return withNext(
          {
            type: carried[0]!.type,
            carriedBy: carried.map((one) => one.channel),
            answers: answers.map(({ next: _next, ...answer }, index) => ({ asked: shown[index]!.channel, ...answer })),
            ...completeOf([
              ...answers.flatMap((answer, index) => (answer.complete === false ? [`unsure: the answer on ${shown[index]!.channel} is not complete`] : [])),
              carried.length > shown.length && `page: ${carried.length - shown.length} more channels carry it`,
            ]),
          },
          [],
        );
      }
      if (found === undefined || 'candidates' in found) {
        // Written with placeholders and fitting several: each, as the call that takes it.
        const fitting = found?.candidates.slice(0, MAX_FITTING);
        // Otherwise the nearest names, each a call that takes it (P94): a
        // typo is one step from its channel, not a dead end.
        const near = fitting ?? nearNames(db.nodesByType('channel').filter((node) => !isMessageTypeNode(node)), input.channel.trim().replace(/^channel:/, ''), 5);
        return withNext(
          {
            error:
              found === undefined
                ? `no channel named ${JSON.stringify(channelId(input.channel))}`
                : `${JSON.stringify(input.channel.trim())} fits ${found.candidates.length} channels; ask for one of them`,
            suggestions: near.map((node) => projectDetail(node, 0)),
          },
          near.slice(0, MAX_NEXT).map((node) => `${name}({channel: ${JSON.stringify(node.id)}})`),
        );
      }
      const channel = found.node;
      const id = channel.id;
      // Whether each row runs and where it is reached from (P364).
      const reader = reachReader(db, ctx.handle, detail);
      // An end in a service read in part is in no graph (R265).
      const inPart = inPartLeft(db, reachedIn(db, [channel]), input.service);
      const other = key === 'producers' ? 'who_consumes' : 'who_emits';
      const used = found.channelUsed === undefined ? {} : { channelUsed: found.channelUsed };

      // A type of message asked about (P358): by `type`, or by its own id.
      const parent = isMessageTypeNode(channel) ? db.node(String(channel.meta?.['channel'] ?? '')) ?? channel : channel;
      const wanted = input.type?.trim() ?? (isMessageTypeNode(channel) ? String(channel.meta?.['messageType'] ?? '') : undefined);
      if (wanted !== undefined && wanted !== '') {
        const type = db.node(makeMessageTypeId(parent.id, wanted));
        const values = typeValues(db, parent.id);
        if (type === undefined) {
          const unread = db
            .edgesTo(parent.id, ['emits'])
            .flatMap((edge) => db.node(edge.from) ?? [])
            .filter((producer) => typeof producer.meta?.['messageTypeUnread'] === 'string');
          const near = nearNames(values.map((value): GraphNode => ({ id: value, label: value, type: 'channel', repo: '' })), wanted, 3);
          return withNext(
            {
              channel: projectDetail(parent, detail),
              [key]: [],
              total: 0,
              ...used,
              type: wanted,
              ...(values.length === 0 ? {} : { types: values }),
              ...(key === 'consumers' ? { unselected: `no code selects ${wanted} on ${parent.label}, and nothing read publishes it`, sureness: unread.length === 0 ? 'sure' : 'unsure' } : {}),
              note:
                `no type ${JSON.stringify(wanted)} is read on ${parent.label}` +
                (unread.length === 0 ? '' : `; ${unread.length} publish${unread.length === 1 ? '' : 'es'} on it send${unread.length === 1 ? 's' : ''} a type not read, which may be it`),
              ...(unread.length === 0 ? {} : { maybe: unread.slice(0, 3).map((producer) => projectDetail(producer, detail)) }),
              ...completeOf([unreadSaid(unread.length, parent.label, wanted), ...inPart]),
            },
            [
              ...near.map((value) => callOf(name, { channel: parent.id, type: value.id })),
              callOf(name, { channel: parent.id }),
            ].slice(0, MAX_NEXT),
          );
        }
        const facts = messageTypeFacts(db, type);
        const field = input.field?.trim() || undefined;
        const selected = key === 'producers' ? [...facts.producers] : facts.selectors.map((selector) => selector.consumer);
        // Asked for a field of a type nothing selects: the handlers that take every type read it, if any do.
        const candidates =
          field !== undefined && key === 'consumers' && selected.length === 0
            ? facts.receivers.filter((receiver) => receiver.takes === 'generic').map((receiver) => receiver.consumer)
            : selected;
        const elsewhere = outsideService(candidates, input.service);
        const roles = new Map<string, string>([
          ...facts.receivers.filter((receiver) => receiver.takes === 'generic').map((receiver) => [receiver.consumer.id, 'takes every type'] as const),
          ...selected.map((node) => [node.id, `chooses ${wanted}`] as const),
        ]);
        const ends = fieldsOfEnds(db, key, candidates.filter(inService(input.service)).sort(byId), parent.id, wanted, field, detail, roles);
        // The other channels the type is sent on (P404): the field may be read there and not here.
        const also = alsoCarriedOn(db, parent.id, wanted, key, field);
        const alsoOn = also.rows;
        const nodes = ends.kept;
        const { items, total, truncated, nextOffset } = truncate(nodes, maxNodes, input.offset);
        const said = key === 'consumers' ? unselectedSaid(facts) : undefined;
        // Where the build said where the type's name is written, the places a choice may still be made (P404).
        const selectionUnread: OpenRow[] = said?.sureness !== 'unsure' ? [] : said.open !== undefined ? openRowsOf(db, facts, said.open) : selectionUnreadOf(db, facts);
        const openCount = said?.open === undefined ? selectionUnread.length : (said.openCount ?? selectionUnread.length);
        const unreadNamed = selectionUnread.slice(0, MOST_UNREAD_NAMED);
        const maybe = key === 'producers' && facts.producers.length === 0 ? facts.unreadProducers : [];
        const args = { channel: parent.id, type: wanted, field, service: input.service, detail: input.detail, maxNodes };
        const rows = items.map((node) => ({
          ...(key === 'consumers' ? selectorRow(db, facts, node, detail, reader) : reader.annotate(projectDetail(node, detail))),
          ...ends.extra.get(node.id),
        }));
        return withNext(
          {
            channel: projectDetail(parent, detail),
            [key]: rows,
            total,
            ...(nextOffset === undefined ? {} : { truncated, nextOffset }),
            ...used,
            type: wanted,
            ...(field === undefined ? {} : { field }),
            ...(said === undefined ? {} : { unselected: said.said, sureness: said.sureness }),
            ...(unreadNamed.length === 0 ? {} : { selectionUnread: unreadNamed }),
            ...(alsoOn.length === 0 ? {} : { alsoOn }),
            ...(also.rest === undefined ? {} : { alsoOnRest: also.rest }),
            ...(ends.nothing.length === 0 ? {} : { readsNothing: ends.nothing.slice(0, MOST_UNREAD_NAMED) }),
            ...(key === 'producers' && facts.producers.length === 0
              ? {
                  note:
                    `nothing read publishes ${wanted} on ${parent.label}` +
                    (maybe.length === 0 ? '' : `; ${maybe.length} publish${maybe.length === 1 ? '' : 'es'} on it send${maybe.length === 1 ? 's' : ''} a type not read, which may be it`),
                }
              : note === undefined
                ? {}
                : { note }),
            ...(maybe.length === 0 ? {} : { maybe: maybe.slice(0, 3).map((producer) => projectDetail(producer, detail)) }),
            ...completeOf([
              pageLeft(total, items.length, input.offset, nextOffset),
              key === 'producers' && unreadSaid(facts.unreadProducers.length, parent.label, wanted),
              said?.sureness === 'unsure' &&
                (selectionUnread.length === 0
                  ? `unsure: ${said.said}`
                  : said.open !== undefined
                    ? openLeft(wanted, openCount, selectionUnread[0]!)
                    : `unsure: ${selectionUnread.length} consumer${selectionUnread.length === 1 ? '' : 's'} whose choice was not read: selectionUnread${selectionUnread.length > unreadNamed.length ? ` names ${unreadNamed.length}` : ''}`),
              filterLeft(elsewhere, key, input.service),
              ...ends.left,
              ...inPart,
              ...reader.left(),
            ]),
          },
          pagedNext(
            { tool: name, args, nextOffset },
            withoutShown(
              [
                ...(field === undefined ? [] : [callOf('check_contract', { channel: parent.id, type: wanted, field })]),
                callOf(other, { channel: parent.id, type: wanted, field }),
                ...(said === undefined ? [] : [callOf('who_consumes', { channel: parent.id })]),
                ...nextFor(items[0]),
              ],
              rows,
            ).slice(0, 4),
          ),
        );
      }

      // A publisher points at the channel; the channel points at a handler.
      const edges =
        key === 'producers' ? db.edgesTo(id, ['emits']) : db.edgesFrom(id, ['consumes']);
      const field = input.field?.trim() || undefined;
      const all = edges.map((edge) => db.node(key === 'producers' ? edge.from : edge.to)).filter((node) => node !== undefined);
      const elsewhere = outsideService(all, input.service);
      const ends = fieldsOfEnds(
        db,
        key,
        all.filter(inService(input.service)).sort(byId),
        id,
        undefined,
        field,
        detail,
      );
      const nodes = ends.kept;

      const { items, total, truncated, nextOffset } = truncate(nodes, maxNodes, input.offset);
      // An end joined by a pattern says so (P407): `via: pattern`, the pattern, and whether it is a maybe.
      const joinedBy = new Map(edges.map((edge) => [key === 'producers' ? edge.from : edge.to, patternJoinOf(edge)] as const));
      const rows = items.map((node) => ({ ...reader.annotate(projectDetail(node, detail)), ...ends.extra.get(node.id), ...joinedBy.get(node.id) }));
      const args = { channel: id, field, service: input.service, detail: input.detail, maxNodes };
      // The types it carries, each a question of its own (P358).
      const values = typeValues(db, id);
      // A pattern's own channel (P407): the other end is in the channels it selects, each with its ends.
      const selects = selectedEnds(db, channel, key, input.service);
      // A pattern selecting nothing read beside ends whose name was not read: possibly fed by them (R184).
      const mayBeFed = selects === undefined && total === 0 ? mayBeFedOf(db, channel, key) : undefined;
      const notes = [mayBeFed?.note, note, apartSaid(db, id)].filter((each) => each !== undefined);
      const said = notes.length === 0 ? undefined : notes.join('; ');
      return withNext(
        {
          channel: projectDetail(channel, detail),
          [key]: rows,
          total,
          ...(nextOffset === undefined ? {} : { truncated, nextOffset }),
          ...used,
          ...(field === undefined ? {} : { field }),
          ...(values.length === 0 ? {} : { types: values }),
          ...(selects === undefined ? {} : { pattern: selects.pattern, selects: selects.selects }),
          ...(mayBeFed === undefined ? {} : { maybe: mayBeFed.nodes.slice(0, MOST_MAYBE_FED).map((node) => reader.annotate(projectDetail(node, detail))) }),
          ...completeOf([
            pageLeft(total, items.length, input.offset, nextOffset),
            filterLeft(elsewhere, key, input.service),
            selects?.left,
            mayBeFed?.left,
            ...ends.left,
            ...inPart,
            ...reader.left(),
          ]),
          ...(said === undefined ? {} : { note: said }),
        },
        pagedNext(
          { tool: name, args, nextOffset },
          withoutShown(
            [
              ...(field === undefined ? [] : [callOf('check_contract', { channel: id, field })]),
              ...(values[0] === undefined ? [] : [callOf(name, { channel: id, type: values[0], field })]),
              callOf(other, { channel: id, field }),
              ...nextFor(items[0]),
            ],
            rows,
          ).slice(0, 4),
        ),
      );
    };

    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema: {
          channel: z.string().optional().describe('name or channel id'),
          channels: severalInput(),
          type: z.string().optional().describe('a message type on it'),
          field: z.string().optional(),
          service: serviceInput,
          ...commonInput,
          ...pageInput,
        },
        outputSchema: key === 'producers' ? whoEmitsOutput : whoConsumesOutput,
        annotations: READ_ONLY,
      },
      (asked) =>
        withDb(ctx.handle, (db) => {
          // Several channels in one call (P381), each answered as one is.
          const channels = askedOf(asked.channel, asked.channels);
          if (channels.length === 0) return { error: 'ask with channel or channels' };
          if (channels.length === 1) return endsOf(db, { ...asked, channel: channels[0]! });
          return answerEach('channel', channels, (channel) => endsOf(db, { ...asked, channel }));
        }),
    );
  };

  ends(
    'who_emits',
    'Who publishes to a channel',
    'What publishes on a channel or a message type. A name written as code (`tenant:<id>:events`, `{id}`, `:id`) answers for the channel it denotes (`channelUsed`); `type` keeps the publishes of one message type, `field` those sending it.',
    'producers',
  );
  ends(
    'who_consumes',
    'Who handles a channel',
    'What handles a channel or a message type; a name written as code answers for its channel (`channelUsed`). `type` keeps one message type\'s handlers (else `unselected`, `sureness`), `field` those reading it (`readIn`).',
    'consumers',
  );
};
