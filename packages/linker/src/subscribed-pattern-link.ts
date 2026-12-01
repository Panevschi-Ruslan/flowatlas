import {
  channelNameOf,
  CONSUMED_QUEUE_META,
  FANOUT_VIA,
  inProcessInstanceOf,
  isMaybeMatch,
  isMessageTypeNode,
  isSelected,
  isSubscriptionPattern,
  matchSubscription,
  PATTERN_MAY_BE_FED_META,
  PATTERN_MAY_BE_FED_SCOPE_UNREAD_META,
  PATTERN_SELECTS_META,
  PATTERN_VIA,
  patternLimit,
  patternProblem,
  patternText,
  PUBLISHED_PATTERN_META,
  scopeSaid,
  SUBSCRIBED_PATTERN_META,
  TOKEN_NAME_META,
  type GraphEdge,
  type GraphNode,
  type MatchHow,
  type PatternScope,
  type SubscriptionPattern,
  type Unresolved,
} from '@flowatlas/core';
import { cmp, edgeKey } from './order.js';

/**
 * Joins a consumer that subscribes by a pattern to every channel the pattern
 * selects, and a publish sent to a pattern to every channel it reaches (P407).
 *
 * A reader that sees `subscribe('order.*')` - on whichever transport - draws a
 * channel for the pattern as written and marks the consumer's edge from it
 * with the pattern, in core's neutral shape (`SUBSCRIBED_PATTERN_META`). Which
 * channels it selects is only known once every publish of the project has been
 * read, so it is settled here: each channel of the same scope whose name the
 * pattern selects gets a `consumes` edge to the consumer, `via: pattern`, the
 * pattern and why it matched on it. `static` where the name was read whole and
 * the reader is sure patterns are on; `heuristic` with `maybe` where a part of
 * the name was not read and some values of it fit while others do not; none
 * where no value fits.
 *
 * The scope is the pattern's own: the transport's name, and the exchange and
 * the service where the reader says them. A channel is in it where a producer
 * or a consumer at either end of it carries that transport (`meta.adapter`),
 * on that exchange (`meta.exchange`), in that service. Nothing else is
 * compared, so two transports carrying a channel of the same name are never
 * joined through a pattern.
 *
 * A consumer already joined to a channel by its name keeps that one edge; the
 * pattern is added to it under `alsoBy`. A pattern's own channel is never a
 * channel a pattern selects, but one: on a bus that walks a name once
 * (`walk: 'single-pass'`, P408), a publish sent to a pattern reaches a listener
 * registered under another pattern where the bus's walk says so, and the
 * listener is then fed. A symbol's channel is one segment no literal equals,
 * and a name read whole keeps its `*` as a character. A pattern selecting
 * nothing is one `info` row, and one that cannot be run - a regular expression
 * that does not compile, a listener the transport never registers or never
 * walks past - is one row too, never a throw. Selecting nothing is a claim
 * only while every publish of the scope has its name read: beside one whose
 * name was not read - a producer of the scope with no channel at its end -
 * the row says the pattern may be fed by it, and where it is (R184), and the
 * pattern's channel keeps the publishes under `PATTERN_MAY_BE_FED_META`.
 *
 * Runs after the filters (`joinChannelPatterns`) and every-channel subscribers
 * (`joinEveryChannel`), over the channels both may have drawn.
 */

/** One subscription (or publish) by a pattern, as the reader wrote it. */
interface Written {
  /** The consumer, or the producer. */
  readonly end: GraphNode;
  /** The channel drawn for the pattern. */
  readonly channel: GraphNode;
  readonly pattern: SubscriptionPattern;
  readonly file?: string;
  readonly line?: number;
}

/**
 * The pattern an edge onto (from) a channel subscribes (publishes) by: its
 * own, else the one its channel was drawn for - only for an end of the
 * pattern's own transport. A channel is named without its transport, so a
 * handler drawn on two transports (R194) may write `orders.*` as a pattern on
 * one and as a name on the other; the end that wrote a name keeps it.
 */
const patternOn = (edge: GraphEdge, channel: GraphNode | undefined, key: string, end: GraphNode | undefined): SubscriptionPattern | undefined => {
  const own = edge.meta?.[key];
  if (isSubscriptionPattern(own)) return own;
  const drawn = channel?.meta?.[key];
  if (!isSubscriptionPattern(drawn)) return undefined;
  const adapter = end?.meta?.['adapter'];
  return typeof adapter === 'string' && adapter !== drawn.scope.adapter ? undefined : drawn;
};

/** Whether a channel was drawn for a pattern, by what its reader marked: never by the characters of its name. */
export const isPatternChannel = (node: GraphNode): boolean =>
  node.meta?.[SUBSCRIBED_PATTERN_META] !== undefined || node.meta?.[PUBLISHED_PATTERN_META] !== undefined;

/**
 * The channels whose ends a pattern's channel shares (P407): for its
 * publishers (`producers`), the channels a subscription by it selects; for
 * its listeners (`consumers`), those a publish to it reaches. None for any
 * other channel, or before the join.
 */
export const patternSelection = (channel: GraphNode, end: 'producers' | 'consumers'): string[] => {
  const key = end === 'producers' ? SUBSCRIBED_PATTERN_META : PUBLISHED_PATTERN_META;
  const ids = channel.meta?.[PATTERN_SELECTS_META];
  if (channel.meta?.[key] === undefined || !Array.isArray(ids)) return [];
  return ids.filter((id): id is string => typeof id === 'string');
};

/**
 * The ends that place a channel in a scope: the transport, exchange and
 * service of each producer and consumer at it, and the emitter one class
 * keeps where the end is on that and not on its service's bus (R203) - the
 * channel's instance of it, where a caller tells one apart (R209).
 */
interface Carrier {
  readonly adapter: string;
  readonly exchange?: string;
  readonly service: string;
  readonly bus?: string;
  readonly instance?: string;
}

/** Whether two ends of one class's emitter may be on one instance of it (R209): the class's is every instance's. */
const instancesMeet = (a: string | undefined, b: string | undefined): boolean => a === undefined || b === undefined || a === b;

const carrierOf = (node: GraphNode | undefined): Carrier | undefined => {
  const adapter = node?.meta?.['adapter'];
  if (node === undefined || typeof adapter !== 'string' || (node.type !== 'producer' && node.type !== 'consumer')) return undefined;
  const exchange = node.meta?.['exchange'];
  const bus = node.meta?.['bus'];
  return { adapter, service: node.repo, ...(typeof exchange === 'string' ? { exchange } : {}), ...(typeof bus === 'string' ? { bus } : {}) };
};

/**
 * The exchange an end carries a channel on by one edge (R201): a consumer of
 * a queue takes each binding's channel on that binding's exchange (P417), and
 * the queue's own name on none - a queue is addressed by its name, never by a
 * key of an exchange its bindings name.
 */
const onEdge = (carrier: Carrier, channel: GraphNode, end: GraphNode, edge: GraphEdge): Carrier => {
  const binding = edge.meta?.['binding'];
  const { exchange: _own, ...rest } = carrier;
  if (binding !== null && typeof binding === 'object') {
    const exchange = (binding as Record<string, unknown>)['exchange'];
    return typeof exchange === 'string' ? { ...rest, exchange } : rest;
  }
  return end.meta?.[CONSUMED_QUEUE_META] === nameOf(channel) ? rest : carrier;
};

const inScope = (carriers: readonly Carrier[], scope: PatternScope): boolean =>
  carriers.some(
    (carrier) =>
      carrier.adapter === scope.adapter &&
      (scope.exchange === undefined || carrier.exchange === scope.exchange) &&
      // In a service, a class's own emitter is a bus of its own: the service's selects none of its channels (R203).
      // One instance of it apart from another (R209): an instance's pattern selects its own channels and the class's.
      (scope.service === undefined || (carrier.service === scope.service && carrier.bus === scope.bus && instancesMeet(carrier.instance, scope.instance))),
  );

const at = (written: Written): Pick<GraphEdge, 'file' | 'line'> => {
  const file = written.file ?? written.end.file;
  const line = written.line ?? written.end.line;
  return { ...(file === undefined ? {} : { file }), ...(line === undefined ? {} : { line }) };
};

/** The most ends whose name was not read a row names (R184); the rest are counted. */
const UNREAD_NAMED = 3;

/** Where an end is, for a row: its file and line, and its service where that is not the row's own. */
const placeSaid = (end: GraphNode, service: string): string =>
  `${end.file ?? end.id}${end.line === undefined ? '' : `:${end.line}`}${end.repo === service ? '' : ` in ${end.repo}`}`;

/**
 * The row of a pattern that selects no channel read while an end of its scope
 * has a name that was not read (R184): a publish (a listener) whose name may
 * be one the pattern selects. "No channel matches it" is a claim the graph
 * cannot make there, so the row says it may be fed by them, and where they are.
 */
const mayBeFedRow = (written: Written, unread: readonly GraphNode[], scopeUnread: readonly GraphNode[] = []): Unresolved => {
  const text = patternText(written.pattern);
  const producer = written.end.type === 'producer';
  const takes = producer ? 'publishes by' : 'takes messages by';
  const scope = scopeSaid(written.pattern.scope);
  const service = written.end.repo;
  const listOf = (ends: readonly GraphNode[]): string => {
    const named = ends.slice(0, UNREAD_NAMED).map((end) => placeSaid(end, service));
    return `${named.join(', ')}${ends.length > named.length ? ` and ${ends.length - named.length} more` : ''}`;
  };
  const endsOf = (count: number): string => (producer ? (count === 1 ? 'listener' : 'listeners') : count === 1 ? 'publish' : 'publishes');
  const verb = producer ? 'may reach' : 'may be fed by';
  // Those of its own scope first, then those of its transport on an exchange not read (R195).
  const said = [
    ...(unread.length === 0 ? [] : [`${unread.length} ${endsOf(unread.length)} ${scope} whose name was not read (${listOf(unread)})`]),
    ...(scopeUnread.length === 0
      ? []
      : [`${scopeUnread.length} ${endsOf(scopeUnread.length)} of ${written.pattern.scope.adapter} on an exchange not read (${listOf(scopeUnread)})`]),
  ].join(', and ');
  return {
    service,
    file: written.file ?? written.end.file ?? '',
    line: written.line ?? written.end.line ?? 0,
    reason: 'pattern-may-be-fed-by-unread',
    level: 'info',
    message:
      `${written.end.label} ${takes} the pattern ${text}; no channel ${scope} read in the configured services matches it, ` +
      `and it ${verb} ${said}`,
    hint: producer
      ? scopeUnread.length === 0
        ? 'Whether the pattern reaches those listeners depends on the names they listen on, which are not read. Write each name as a literal or a const, or annotate the handler with the channel it takes, and the pattern is matched against it.'
        : 'Whether the pattern reaches those listeners depends on the names and the exchanges they listen on, which are not all read. Write each as a literal or a const, and the pattern is matched against it.'
      : scopeUnread.length === 0
        ? 'Whether those publishes feed the pattern depends on the names they publish to, which are not read. Write each name as a literal or a const, or annotate the call with the channel it uses, and the pattern is matched against it.'
        : 'Whether those publishes feed the pattern depends on the names and the exchanges they publish to, which are not all read. Write each as a literal or a const, and the pattern is matched against it.',
    symbol: written.end.id,
    meta: {
      pattern: text,
      scope: written.pattern.scope,
      [PATTERN_MAY_BE_FED_META]: unread.map((end) => end.id),
      ...(scopeUnread.length === 0 ? {} : { [PATTERN_MAY_BE_FED_SCOPE_UNREAD_META]: scopeUnread.map((end) => end.id) }),
    },
  };
};

/** The rows a written pattern leaves: one it cannot run, or one that selects nothing. */
const rowOf = (written: Written, reason: 'pattern-unreadable' | 'pattern-selects-nothing', problem?: string): Unresolved => {
  const text = patternText(written.pattern);
  const takes = written.end.type === 'producer' ? 'publishes by' : 'takes messages by';
  const scope = scopeSaid(written.pattern.scope);
  return {
    service: written.end.repo,
    file: written.file ?? written.end.file ?? '',
    line: written.line ?? written.end.line ?? 0,
    reason,
    level: reason === 'pattern-unreadable' ? 'action' : 'info',
    message:
      reason === 'pattern-unreadable'
        ? `${written.end.label} ${takes} the pattern ${text}, which cannot be read: ${problem ?? 'unknown'}` +
          // Where patterns are only taken as on, the reason holds only if they are (P408).
          (written.pattern.assumed === undefined ? '' : ` (${written.pattern.assumed})`)
        : `${written.end.label} ${takes} the pattern ${text}, and no channel ${scope} in the configured services matches it`,
    hint:
      reason === 'pattern-unreadable'
        ? 'It is joined to no channel. Write the pattern the transport accepts; the transport refuses this one, or reads it in a way this reading does not.'
        : written.end.type === 'producer'
          ? 'Nothing read listens on a channel the pattern reaches. The listeners may be in a repository the configuration does not name, or the pattern reaches nothing yet.'
          : 'Nothing read publishes on a channel the pattern selects. The publishers may be in a repository the configuration does not name, or outside any. Nothing to fix if they are.',
    symbol: written.end.id,
    meta: { pattern: text, scope: written.pattern.scope },
  };
};

export const joinSubscribedPatterns = (nodes: Map<string, GraphNode>, edges: Map<string, GraphEdge>): Unresolved[] => {
  const subscribed: Written[] = [];
  const published: Written[] = [];
  const carriers = new Map<string, Carrier[]>();
  // The channels a publish (a listener) reaches by its own name: a pattern whose
  // own channel has one is fed (heard), whatever else it selects (P409).
  const named = { consumes: new Set<string>(), emits: new Set<string>() };
  const carry = (channel: GraphNode, node: GraphNode | undefined, edge: GraphEdge): void => {
    const carrier = carrierOf(node);
    if (carrier === undefined) return;
    const instance = inProcessInstanceOf(channel);
    const carried = onEdge(carrier, channel, node!, edge);
    carriers.set(channel.id, [...(carriers.get(channel.id) ?? []), instance === undefined ? carried : { ...carried, instance }]);
  };
  for (const edge of [...edges.values()].sort((a, b) => cmp(edgeKey(a), edgeKey(b)))) {
    if (edge.type === 'consumes') {
      const channel = nodes.get(edge.from);
      const end = nodes.get(edge.to);
      if (channel?.type !== 'channel' || end === undefined) continue;
      const pattern = patternOn(edge, channel, SUBSCRIBED_PATTERN_META, end);
      if (pattern !== undefined) subscribed.push({ end, channel, pattern, ...placeOf(edge) });
      else {
        carry(channel, end, edge);
        named.consumes.add(channel.id);
      }
    } else if (edge.type === 'emits') {
      const channel = nodes.get(edge.to);
      const end = nodes.get(edge.from);
      if (channel?.type !== 'channel' || end === undefined) continue;
      const pattern = patternOn(edge, channel, PUBLISHED_PATTERN_META, end);
      if (pattern !== undefined) published.push({ end, channel, pattern, ...placeOf(edge) });
      else {
        carry(channel, end, edge);
        named.emits.add(channel.id);
      }
    }
  }
  if (subscribed.length === 0 && published.length === 0) return [];

  // The publishes and listeners whose name was not read (R184): a producer
  // (consumer) of a transport with no channel at its end. A pattern of their
  // scope may select the name they are on, so it is never one selecting nothing.
  const joined = { producers: new Set<string>(), consumers: new Set<string>() };
  for (const edge of edges.values()) {
    if (edge.type === 'emits' && nodes.get(edge.to)?.type === 'channel') joined.producers.add(edge.from);
    else if (edge.type === 'consumes' && nodes.get(edge.from)?.type === 'channel') joined.consumers.add(edge.to);
  }
  const unreadEnds = { producers: [] as GraphNode[], consumers: [] as GraphNode[] };
  for (const node of [...nodes.values()].sort((a, b) => cmp(a.id, b.id))) {
    if (carrierOf(node) === undefined) continue;
    if (node.type === 'producer' && !joined.producers.has(node.id)) unreadEnds.producers.push(node);
    else if (node.type === 'consumer' && !joined.consumers.has(node.id)) unreadEnds.consumers.push(node);
  }
  /** The ends of a pattern's scope whose name was not read: publishes for a subscription, listeners for a publish. */
  const unreadIn = (written: Written, direction: 'consumes' | 'emits'): GraphNode[] =>
    (direction === 'consumes' ? unreadEnds.producers : unreadEnds.consumers).filter((end) => inScope([carrierOf(end)!], written.pattern.scope));

  // The publishes whose exchange was written and not read (R195): the reader
  // keeps `exchange: null` on them. One may be on the exchange a pattern is
  // scoped to, where its name - if read - is one the pattern may select.
  // A listener whose exchange was written and not read carries the same (R201),
  // and may be one a publish to a pattern scoped to an exchange reaches.
  const exchangeUnread = { producer: [] as GraphNode[], consumer: [] as GraphNode[] };
  for (const node of [...nodes.values()].sort((a, b) => cmp(a.id, b.id))) {
    if ((node.type === 'producer' || node.type === 'consumer') && node.meta?.['exchange'] === null && typeof node.meta?.['adapter'] === 'string') exchangeUnread[node.type].push(node);
  }
  /** The channels each such publish lands on by its name, and each such listener takes by its own. */
  const landedOn = new Map<string, GraphNode[]>();
  for (const edge of edges.values()) {
    const [end, at] = edge.type === 'emits' ? [edge.from, edge.to] : edge.type === 'consumes' ? [edge.to, edge.from] : [undefined, undefined];
    if (end === undefined || at === undefined) continue;
    const channel = nodes.get(at);
    if (channel?.type === 'channel') landedOn.set(end, [...(landedOn.get(end) ?? []), channel]);
  }
  /**
   * The publishes of a subscription's transport on an exchange not read that
   * may feed its pattern scoped to an exchange (R195) - or, for a publish to a
   * pattern, the listeners of its transport on an exchange not read it may
   * reach (R201): with no name read, or on a name the pattern selects or may
   * select. A read exchange that differs leaves an end out, as it always did.
   */
  const scopeUnreadIn = (written: Written, direction: 'consumes' | 'emits'): GraphNode[] => {
    const { scope } = written.pattern;
    if (scope.exchange === undefined) return [];
    const published = direction === 'emits';
    return exchangeUnread[published ? 'consumer' : 'producer'].filter((end) => {
      if (end.meta?.['adapter'] !== scope.adapter || (scope.service !== undefined && end.repo !== scope.service)) return false;
      // A listener's own pattern says nothing of the names a publish is sent to: only the names it takes count.
      const on = (landedOn.get(end.id) ?? []).filter((channel) => !published || !isPatternChannel(channel));
      if (on.length === 0) return true;
      return on.some((channel) => !isPatternChannel(channel) && isSelected(matchSubscription(nameOf(channel), written.pattern, { published, name: nameKindOf(channel) })));
    });
  };

  // A pattern's channel is marked as one, whoever wrote the mark first: it is
  // what `list_channels` shows, and what is never selected by a pattern.
  for (const written of subscribed) mark(written.channel, SUBSCRIBED_PATTERN_META, written.pattern);
  for (const written of published) mark(written.channel, PUBLISHED_PATTERN_META, written.pattern);
  const candidates = [...nodes.values()]
    .filter((node) => node.type === 'channel' && !isMessageTypeNode(node) && !isPatternChannel(node))
    .sort((a, b) => cmp(a.id, b.id));
  // A listener registered under a pattern, which a publish sent to a pattern
  // on a single-pass bus may reach (P408): each with its own pattern.
  const listening = new Map<string, SubscriptionPattern>();
  for (const written of subscribed) if (!listening.has(written.channel.id)) listening.set(written.channel.id, written.pattern);

  const rows: Unresolved[] = [];
  const selected = new Map<string, Set<string>>();
  /** The listeners' pattern channels a publish to a pattern reached: fed, whatever they select. */
  const reached = new Set<string>();
  /** The channels a pattern is matched against, each with how its name is read. */
  const targetsOf = (written: Written, direction: 'consumes' | 'emits'): Array<{ channel: GraphNode; how: MatchHow }> => {
    const published = direction === 'emits';
    const own = candidates
      .filter((channel) => inScope(carriers.get(channel.id) ?? [], written.pattern.scope))
      .map((channel) => ({ channel, how: { published, name: nameKindOf(channel) } }));
    if (!published || written.pattern.kind !== 'segments' || written.pattern.walk !== 'single-pass') return own;
    const sent = written.pattern;
    const patterns = [...listening]
      .filter(([id, pattern]) => id !== written.channel.id && sameBus(pattern, sent) && patternProblem(pattern) === undefined)
      .flatMap(([id]) => {
        const channel = nodes.get(id);
        return channel === undefined ? [] : [{ channel, how: { published, name: 'pattern' } as const }];
      });
    return [...own, ...patterns];
  };
  const join = (written: Written, direction: 'consumes' | 'emits'): void => {
    const problem = patternProblem(written.pattern, { published: direction === 'emits' });
    if (problem !== undefined) {
      rows.push(rowOf(written, 'pattern-unreadable', problem));
      return;
    }
    const text = patternText(written.pattern);
    let any = false;
    for (const { channel, how } of targetsOf(written, direction)) {
      // A listener's pattern is matched by its own text, a name by the name the code writes.
      const target = how.name === 'pattern' ? patternText(listening.get(channel.id)!) : nameOf(channel);
      const match = matchSubscription(target, written.pattern, how);
      if (!isSelected(match)) continue;
      if (how.name === 'pattern') reached.add(channel.id);
      any = true;
      const set = selected.get(written.channel.id) ?? new Set<string>();
      set.add(channel.id);
      selected.set(written.channel.id, set);
      const edge: GraphEdge =
        direction === 'consumes'
          ? { from: channel.id, to: written.end.id, type: 'consumes', confidence: 'static' }
          : { from: written.end.id, to: channel.id, type: 'emits', confidence: 'static' };
      const existing = edges.get(edgeKey(edge));
      if (existing !== undefined) {
        // Joined by its name already (or by an earlier pattern): one edge, the pattern said beside it.
        if (existing.meta?.['pattern'] === text) continue;
        const also = Array.isArray(existing.meta?.['alsoBy']) ? (existing.meta['alsoBy'] as string[]) : [];
        if (!also.includes(text)) existing.meta = { ...existing.meta, alsoBy: [...also, text].sort(cmp) };
        continue;
      }
      const maybe = isMaybeMatch(match);
      // A fan-out reads no name: the scope is the whole of why (P411).
      const why = written.pattern.via === FANOUT_VIA ? `every publish ${scopeSaid(written.pattern.scope)} reaches every binding of it, whatever its name` : match.because;
      const because = [why, ...(written.pattern.assumed === undefined ? [] : [written.pattern.assumed])];
      edges.set(edgeKey(edge), {
        ...edge,
        confidence: maybe || written.pattern.assumed !== undefined ? 'heuristic' : 'static',
        ...at(written),
        meta: { via: written.pattern.via ?? PATTERN_VIA, pattern: text, because, ...(maybe ? { maybe: true } : {}), patternChannel: written.channel.id },
      });
    }
    // A publish whose name has a part not read can land on the pattern's own
    // channel (`shop:${id}:orders` is `shop:*:orders`): joined by that name,
    // the pattern is not one selecting nothing (P409).
    const other = direction === 'consumes' ? named.emits : named.consumes;
    if (any || other.has(written.channel.id) || (direction === 'consumes' && reached.has(written.channel.id))) return;
    // A listener's pattern a single-pass walk never gets past says why it selects nothing (P408).
    const limit = direction === 'consumes' ? patternLimit(written.pattern) : undefined;
    if (limit !== undefined) {
      rows.push(rowOf(written, 'pattern-unreadable', limit));
      return;
    }
    // An end of its scope whose name was not read may be on a name it selects (R184);
    // a publish of its transport on an exchange not read may be on its exchange (R195).
    const unread = unreadIn(written, direction);
    const scopeUnread = scopeUnreadIn(written, direction);
    if (unread.length === 0 && scopeUnread.length === 0) {
      rows.push(rowOf(written, 'pattern-selects-nothing'));
      return;
    }
    rows.push(mayBeFedRow(written, unread, scopeUnread));
    const merged = (key: string, ends: readonly GraphNode[]): string[] => {
      const known = written.channel.meta?.[key];
      return [...new Set([...(Array.isArray(known) ? (known as string[]) : []), ...ends.map((end) => end.id)])].sort(cmp);
    };
    written.channel.meta = {
      ...written.channel.meta,
      ...(unread.length === 0 ? {} : { [PATTERN_MAY_BE_FED_META]: merged(PATTERN_MAY_BE_FED_META, unread) }),
      ...(scopeUnread.length === 0 ? {} : { [PATTERN_MAY_BE_FED_SCOPE_UNREAD_META]: merged(PATTERN_MAY_BE_FED_SCOPE_UNREAD_META, scopeUnread) }),
    };
  };
  // Publishes first: a listener's pattern one of them reaches is fed, and has no row for selecting nothing.
  for (const written of published) join(written, 'emits');
  for (const written of subscribed) join(written, 'consumes');
  for (const [id, set] of selected) {
    const channel = nodes.get(id);
    if (channel !== undefined) channel.meta = { ...channel.meta, [PATTERN_SELECTS_META]: [...set].sort(cmp) };
  }
  return rows;
};

/**
 * A channel's name as the graph keys it: its id without the prefix, the label
 * being free to name several; an in-process channel's own name, its service
 * apart (P408), since a pattern is written against the name the code writes.
 */
const nameOf = (channel: GraphNode): string => channelNameOf(channel);

/**
 * How a channel's name is read against a pattern (P408): a token compared by
 * identity (a symbol), or - by default - a name as written, each `${…}` in it
 * a part not read and every `*` a character the code wrote (R183).
 */
const nameKindOf = (channel: GraphNode): MatchHow['name'] => (channel.meta?.[TOKEN_NAME_META] !== undefined ? 'token' : 'written');

/** Whether two patterns are of one bus, spelled alike: a publish to one may reach a listener on the other. */
const sameBus = (listener: SubscriptionPattern, sent: SubscriptionPattern): boolean =>
  listener.kind === 'segments' &&
  sent.kind === 'segments' &&
  listener.walk === sent.walk &&
  listener.delimiter === sent.delimiter &&
  listener.one === sent.one &&
  listener.many === sent.many &&
  listener.scope.adapter === sent.scope.adapter &&
  listener.scope.service === sent.scope.service &&
  listener.scope.bus === sent.scope.bus &&
  instancesMeet(listener.scope.instance, sent.scope.instance) &&
  listener.scope.exchange === sent.scope.exchange;

const placeOf = (edge: GraphEdge): { file?: string; line?: number } => ({
  ...(edge.file === undefined ? {} : { file: edge.file }),
  ...(edge.line === undefined ? {} : { line: edge.line }),
});

const mark = (channel: GraphNode, key: string, pattern: SubscriptionPattern): void => {
  if (channel.meta?.[key] === undefined) channel.meta = { ...channel.meta, [key]: pattern };
};
