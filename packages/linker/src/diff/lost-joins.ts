/**
 * The joins one revision made and the next does not (P96).
 *
 * A diff of nodes and edges says a route went away; it does not say who was
 * still asking for it. That is the question a reviewer has, and the answer is
 * read from the end that is left behind: a request that joined a route on the
 * base side and joins nothing on the head side, a channel whose consumers are
 * still listening after its last producer went, or one still published after
 * its last consumer went - and a consumer the head side added to a channel
 * nothing publishes (P117).
 *
 * Two ends of a channel the head side reads to be apart are lost only where the
 * base side was sure of them (R254). What it joined by a guess is perhaps
 * broken: what may have carried the messages can be what was taken away. It is
 * settled only where all of that is read now in code that did not change, or
 * where an older base joined what its own content parts. An older base kept no
 * calls it could not read, so a service on the way that changed since may have
 * had one.
 *
 * Pure, two graphs in and a list out, so `flowatlas diff` stores it in
 * `diff.json` once and P117's check against a deployed graph calls the same
 * function on its own two sides.
 */
import { isMessageTypeNode, NOT_REACHED_META, notReachedOf, PERHAPS_REACHED_META, perhapsReachedOf, reachesEnd, rowKindOf, type GraphEdge, type GraphNode, type MessageCallsUnread, type RepoStats, type Unresolved } from '@flowatlas/core';
import { readEnds, type PairRead } from '../channel-ends-link.js';
import type { ServiceReport } from '../report.js';
import { groupOf, markedCalls, servicesOfMark, type Mark, type UnreadEnds } from '../unread-ends.js';
import { goneOfGroup } from './gone-calls.js';
import { PERHAPS_JOIN_KINDS, SETTLED_JOIN_KINDS, type JoinDiff, type LostJoin, type PerhapsJoin, type PerhapsJoinKind, type SettledJoin, type SettledJoinKind } from './types.js';

/** As much of a graph as this reads. */
export type JoinGraph = {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  unresolved: readonly Unresolved[];
  services?: readonly Pick<ServiceReport, 'name' | 'skipped'>[];
};

/**
 * Whether the code of a service is the same on both sides; false where nobody
 * can say. By `files` only the files that were read are asked about: enough to
 * know that no call was taken out, and not that each is read as it was.
 */
export type IsSameCode = (service: string, by?: 'files') => boolean;

/** The transports a package may carry a message on. */
export type TransportsOf = (packageName: string) => readonly string[];

/** What is known of the two sides beside their graphs. */
export interface JoinOptions {
  readonly isSameCode?: IsSameCode;
  readonly transportsOf?: TransportsOf;
}

/** The edges a request joins its route by: between services, and from a browser. */
export const REQUEST_JOIN_EDGES: readonly string[] = ['http_calls', 'hits'];

/** What a head side with no row about a caller is said to say. */
export const NO_EDGE = 'no-edge';

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const order = (a: LostJoin, b: LostJoin): number =>
  byText(a.kind, b.kind) || byText(a.caller, b.caller) || byText(a.target, b.target);

/** Edges of these types, by the node they leave. */
const edgesByFrom = (edges: readonly GraphEdge[], types: readonly string[]): Map<string, GraphEdge[]> => {
  const found = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    if (!types.includes(edge.type)) continue;
    found.set(edge.from, [...(found.get(edge.from) ?? []), edge]);
  }
  return found;
};

interface ChannelEnds {
  /** Each with the edge that joins it to the channel. */
  readonly producers: Map<string, GraphEdge>;
  readonly consumers: Map<string, GraphEdge>;
  /** The producers that reach no consumer, and the consumers no producer reaches: every one where the other end is missing (R254). */
  readonly unheard: Set<string>;
  readonly unfed: Set<string>;
}

/** Each channel's producers (`emits` into it) and consumers (`consumes` out of it). */
const channelEnds = (graph: JoinGraph): Map<string, ChannelEnds> => {
  const ends = new Map<string, ChannelEnds>();
  const channels = new Set(graph.nodes.filter((node) => node.type === 'channel').map((node) => node.id));
  const at = (id: string): ChannelEnds => {
    let found = ends.get(id);
    if (found === undefined) {
      found = { producers: new Map(), consumers: new Map(), unheard: new Set(), unfed: new Set() };
      ends.set(id, found);
    }
    return found;
  };
  const onto = graph.edges.filter((edge) => edge.type === 'emits' && channels.has(edge.to));
  const off = graph.edges.filter((edge) => edge.type === 'consumes' && channels.has(edge.from));
  for (const edge of onto) at(edge.to).producers.set(edge.from, edge);
  for (const edge of off) at(edge.from).consumers.set(edge.to, edge);
  for (const edge of onto) if (![...at(edge.to).consumers.keys()].some((id) => reachesEnd(edge, id))) at(edge.to).unheard.add(edge.from);
  for (const edge of off) if (![...at(edge.from).producers.keys()].some((id) => reachesEnd(edge, id))) at(edge.from).unfed.add(edge.to);
  return ends;
};

const pairKey = (channel: string, publisher: string, consumer: string): string => `${channel}\u0000${publisher}\u0000${consumer}`;

const isMarked = ({ meta }: GraphEdge): boolean => meta?.[NOT_REACHED_META] !== undefined || meta?.[PERHAPS_REACHED_META] !== undefined;

/** Something not read, by all but its line, which an edit above it moves. */
const markKey = ({ service, file, what, call = what }: Mark): string => `${service}\u0000${file ?? ''}\u0000${call}`;

/** Whether two that read alike had the same values left out of them; where that of one is not known, nothing says that they had not. */
const hasSameValues = (a: Mark, b: Mark): boolean => a.valuesMark === undefined || b.valuesMark === undefined || a.valuesMark === b.valuesMark;

/** What was not read on one side that may join two ends, read again by today's rule, whatever its edges say. */
class Unread {
  readonly #pairs: ReadonlyMap<string, PairRead>;
  readonly #unread: Pick<UnreadEnds, 'unreadOf' | 'tablesTo'>;
  readonly #calls: ReadonlyMap<string, readonly MessageCallsUnread[]>;
  /** What was not read of a service, or of a table between two, by `markKey`. */
  readonly #alike = new Map<string, ReadonlyMap<string, readonly Mark[]>>();
  readonly #gone = new Map<string, readonly Mark[]>();

  constructor({ nodes, edges, unresolved, services = [] }: JoinGraph) {
    const { pairs, unread } = readEnds(new Map(nodes.map((node) => [node.id, node])), new Map(edges.map((edge, i) => [String(i), edge])), { rows: unresolved, services });
    this.#pairs = new Map(pairs.map((pair) => [pairKey(pair.channel, pair.publisher, pair.consumer), pair]));
    this.#unread = unread;
    this.#calls = new Map(nodes.filter(({ type }) => type === 'repo').map(({ repo, meta }) => [repo, (meta?.['stats'] as Partial<RepoStats> | undefined)?.messageCallsUnread ?? []]));
  }

  /** The calls of a service its reader counted, as the graph keeps them. */
  callsOf(service: string): readonly MessageCallsUnread[] {
    return this.#calls.get(service) ?? [];
  }

  /** All on this side that read as one does. */
  #likeOf(mark: Mark): readonly Mark[] {
    const at = servicesOfMark(mark).join('\u0000');
    let known = this.#alike.get(at);
    if (known === undefined) {
      const found = new Map<string, Mark[]>();
      for (const each of mark.also === undefined ? this.#unread.unreadOf(mark.service) : this.#unread.tablesTo(mark.service, mark.also)) found.set(markKey(each), [...(found.get(markKey(each)) ?? []), each]);
      known = found;
      this.#alike.set(at, known);
    }
    return (known.get(markKey(mark)) ?? []).filter((each) => hasSameValues(each, mark));
  }

  /** Those of these that are not there on the other side of the comparison, which is one, each kind of call compared whole. */
  goneFrom(other: Unread, marks: readonly Mark[]): readonly Mark[] {
    const kinds = new Map(marks.flatMap(({ service, group }) => (group === undefined ? [] : [[`${service}\u0000${group}`, { service, group }] as const])));
    const calls = [...kinds].flatMap(([kind, { service, group }]) => {
      const known = this.#gone.get(kind);
      if (known !== undefined) return known;
      const mine = this.callsOf(service);
      const gone = mine.filter((each) => groupOf(each) === group).flatMap((each) => goneOfGroup(service, each, mine, other.callsOf(service)));
      this.#gone.set(kind, gone);
      return gone;
    });
    const others = new Map(marks.filter(({ group }) => group === undefined).map((mark) => [`${markKey(mark)}\u0000${mark.valuesMark ?? ''}`, mark] as const));
    const ends = [...others.values()].flatMap((mark): readonly Mark[] => {
      const alike = this.#likeOf(mark);
      const lost = alike.length - other.#likeOf(mark).length;
      if (lost <= 0) return [];
      return lost === alike.length ? alike : [{ service: mark.service, what: `${lost} of ${alike.length} in ${mark.file ?? ''}: ${mark.what}`, count: 1 }];
    });
    return [...calls, ...ends];
  }

  /** Undefined where what was read joins the two, none where nothing does. */
  of(channel: string, publisher: string, consumer: string): readonly Mark[] | undefined {
    return this.#pairs.get(pairKey(channel, publisher, consumer))?.marks;
  }

  /** The services whose code that rests on. */
  throughOf(channel: string, publisher: string, consumer: string): readonly string[] {
    return [...(this.#pairs.get(pairKey(channel, publisher, consumer))?.through() ?? [])];
  }

  has(mark: Mark): boolean {
    return this.#likeOf(mark).length > 0;
  }
}

const MAY_HAVE_HAD = 'a call it may have had';

/** The base side with a call nobody read in each of these services, on what it has a library or an end of, as an older flowatlas would not have said. */
const withCallsIn = (graph: JoinGraph, services: (name: string) => boolean, transportsOf: TransportsOf): JoinGraph => ({
  ...graph,
  nodes: graph.nodes.map((node) => {
    if (node.type !== 'repo' || !services(node.repo)) return node;
    const stats = node.meta?.['stats'] as Partial<RepoStats> | undefined;
    const messageCallsUnread: MessageCallsUnread[] = (['publish', 'subscribe'] as const).map((end) => ({ end, calls: 1, at: [{ file: '', line: 0, call: MAY_HAVE_HAD }] }));
    const messageTransports = Object.keys(stats?.skippedExternalCalls ?? {}).flatMap(transportsOf);
    return { ...node, meta: { ...node.meta, stats: { ...stats, messageCallsUnread, messageTransports } } };
  }),
});

const keptUnread = ({ nodes }: JoinGraph): boolean =>
  nodes.some(({ type, meta }) => type === 'repo' && (meta?.['stats'] as Partial<RepoStats> | undefined)?.messageCallsUnread !== undefined);

/** What the base side said of two ends that were both on the channel; `older` where it was made before two could be parted, and what it holds parts them. */
type Before = 'sure' | 'apart' | 'guess' | 'older';

/** Both sides of a comparison, channel by channel. */
class ChannelsOf {
  readonly before: ReadonlyMap<string, ChannelEnds>;
  readonly after: ReadonlyMap<string, ChannelEnds>;
  readonly #isOlder: boolean;
  #unreadBefore: Unread | undefined;
  #unreadAfter: Unread | undefined;
  #unkept: Unread | undefined;
  readonly isSameCode: IsSameCode;
  readonly #transportsOf: TransportsOf;

  constructor(
    private readonly base: JoinGraph,
    private readonly head: JoinGraph,
    { isSameCode = () => false, transportsOf = () => [] }: JoinOptions = {},
  ) {
    this.isSameCode = isSameCode;
    this.#transportsOf = transportsOf;
    this.before = channelEnds(base);
    this.after = channelEnds(head);
    // One that says it of some pair was made with the rule, and means every other.
    this.#isOlder = !base.edges.some(isMarked);
  }

  get unreadBefore(): Unread {
    return (this.#unreadBefore ??= new Unread(this.base));
  }

  get unreadAfter(): Unread {
    return (this.#unreadAfter ??= new Unread(this.head));
  }

  /** The services that changed since an older base was made and may have joined the two by a call it did not keep. */
  unkept(channel: string, publisher: string, consumer: string): readonly string[] {
    if (!this.#isOlder || keptUnread(this.base)) return [];
    this.#unkept ??= new Unread(withCallsIn(this.base, (name) => !this.isSameCode(name, 'files'), this.#transportsOf));
    const marks = this.#unkept.of(channel, publisher, consumer) ?? [];
    return [...new Set(marks.filter(({ what }) => what === MAY_HAVE_HAD).map(({ service }) => service))].sort(byText);
  }

  /** Undefined where the base side did not have both. */
  said(channel: string, publisher: string, consumer: string): Before | undefined {
    const was = this.before.get(channel);
    const from = was?.producers.get(publisher);
    const to = was?.consumers.get(consumer);
    if (from === undefined || to === undefined) return undefined;
    if (!reachesEnd(from, consumer) || !reachesEnd(to, publisher)) return 'apart';
    if (perhapsReachedOf(from).includes(consumer) || perhapsReachedOf(to).includes(publisher)) return 'guess';
    const marks = this.#isOlder ? this.unreadBefore.of(channel, publisher, consumer) : undefined;
    return marks === undefined ? 'sure' : marks.length === 0 ? 'older' : 'guess';
  }
}

/** Whether a message passed from some producer of a channel to some consumer. */
const isJoined = ({ consumers, unfed }: ChannelEnds): boolean => consumers.size > unfed.size;

/**
 * Requests that joined on the base side and join nothing on the head side.
 *
 * Only a request still in the head graph: one removed with its method went
 * with what called it, and nobody is left to notice. A request that joins
 * some other route now was retargeted, which is a change and not a loss.
 */
const lostRequests = (base: JoinGraph, head: JoinGraph): LostJoin[] => {
  const before = edgesByFrom(base.edges, REQUEST_JOIN_EDGES);
  const after = edgesByFrom(head.edges, REQUEST_JOIN_EDGES);
  const headNodes = new Map(head.nodes.map((node) => [node.id, node]));
  const baseNodes = new Map(base.nodes.map((node) => [node.id, node]));
  // What the head side wrote about the caller instead: a gap or a finding
  // before a note, which says how a join was made rather than why none was.
  const said = new Map<string, string>();
  for (const row of [...head.unresolved].sort((a, b) => Number(rowKindOf(a) === 'note') - Number(rowKindOf(b) === 'note'))) {
    if (row.symbol !== undefined && !said.has(row.symbol)) said.set(row.symbol, row.reason);
  }
  const lost: LostJoin[] = [];
  for (const [caller, edges] of before) {
    const still = headNodes.get(caller);
    if (still === undefined || (after.get(caller)?.length ?? 0) > 0) continue;
    for (const edge of edges) {
      lost.push({
        kind: 'target-gone',
        caller,
        target: edge.to,
        edge: edge.type,
        service: still.repo,
        targetService: baseNodes.get(edge.to)?.repo ?? null,
        now: said.get(caller) ?? NO_EDGE,
        targetRemoved: !headNodes.has(edge.to),
      });
    }
  }
  return lost;
};

/**
 * Channels that had both ends on the base side and only one on the head side,
 * one row per end left behind. A channel with neither end left went away
 * whole, with nobody left to notice. Where the other end is there and is read
 * to be apart now, the row is written only if the base side was sure of it.
 */
const lostChannelEnds = (channels: ChannelsOf, head: JoinGraph): LostJoin[] => {
  const { before, after } = channels;
  const headNodes = new Map(head.nodes.map((node) => [node.id, node]));
  const lost: LostJoin[] = [];
  for (const [channel, was] of before) {
    if (!isJoined(was)) continue;
    const now = after.get(channel);
    if (now === undefined) continue;
    const left = (ids: readonly string[], kind: LostJoin['kind'], edge: string): void => {
      for (const id of [...ids].sort(byText)) {
        lost.push({
          kind,
          caller: id,
          target: channel,
          edge,
          service: headNodes.get(id)?.repo ?? '',
          targetService: null,
          now: kind,
          targetRemoved: !headNodes.has(channel),
        });
      }
    };
    type Others = ReadonlyMap<string, GraphEdge>;
    // One the base side did not have waits for nobody only where nobody is left.
    const isLost = (id: string, had: Others, others: Others, othersNow: Others, said: (other: string) => Before | undefined): boolean =>
      had.has(id)
        ? [...others.keys()].some((other) => {
            const before = said(other);
            return othersNow.has(other) ? before === 'sure' : before !== 'apart';
          })
        : othersNow.size === 0;
    left([...now.unfed].filter((id) => isLost(id, was.consumers, was.producers, now.producers, (other) => channels.said(channel, other, id))), 'no-producer', 'consumes');
    left([...now.unheard].filter((id) => isLost(id, was.producers, was.consumers, now.consumers, (other) => channels.said(channel, id, other))), 'no-consumer', 'emits');
  }
  return lost;
};

/** What may have joined two ends and does not any more; `left` where another call still may. */
interface Ended {
  readonly calls: readonly Mark[];
  readonly how?: 'still' | 'left' | 'unkept';
  /** Where `how` is `unkept`, in place of the calls. */
  readonly services?: readonly string[];
}

/** Undefined where the change did not part the two: all a guess rested on is read now in code that is what it was, or an older base has nothing that joined them. */
const endedBy = (channels: ChannelsOf, before: Before, ends: readonly [channel: string, publisher: string, consumer: string]): Ended | undefined => {
  if (before === 'guess') {
    const marks = channels.unreadBefore.of(...ends) ?? [];
    // One that stands for others does not say where they are, so nothing says that they are read.
    // A step that was read counts too: where one goes, what is read now of the others leads nowhere for that alone.
    const isSame = (): boolean => [channels.unreadBefore, channels.unreadAfter].every((side) => side.throughOf(...ends).every((service) => channels.isSameCode(service)));
    const isRead = marks.length > 0 && marks.every((mark) => !channels.unreadAfter.has(mark) && mark.count === 1) && isSame();
    if (!isRead) {
      const gone = channels.unreadBefore.goneFrom(channels.unreadAfter, marks);
      return gone.length > 0 || marks.length === 0 ? { calls: gone } : { calls: marks, how: 'still' };
    }
  }
  const services = channels.unkept(...ends);
  return services.length === 0 ? undefined : { calls: [], how: 'unkept', services };
};

/**
 * What nobody can say of two ends because one side joins them by a guess
 * (R254): the guess ended and what it was may be gone, or part of what it was
 * is gone and the rest still makes one, or there is one now where the two were
 * joined for sure, or apart.
 */
const perhapsEnds = (channels: ChannelsOf, head: JoinGraph): PerhapsJoin[] => {
  type Row = { readonly kind: PerhapsJoinKind; readonly channel: string; readonly how: Ended['how']; readonly publishers: Set<string>; readonly consumers: Set<string>; readonly calls: Mark[]; readonly services: Set<string> };
  const found = new Map<string, Row>();
  const add = (kind: PerhapsJoinKind, channel: string, publisher: string, consumer: string, { calls, how, services = [] }: Ended): void => {
    const key = `${kind} ${how ?? ''} ${channel}`;
    const row = found.get(key) ?? { kind, channel, how, publishers: new Set(), consumers: new Set(), calls: [], services: new Set() };
    row.publishers.add(publisher);
    row.consumers.add(consumer);
    row.calls.push(...calls);
    for (const service of services) row.services.add(service);
    found.set(key, row);
  };
  const types = new Set(head.nodes.filter(isMessageTypeNode).map(({ id }) => id));
  for (const [channel, now] of channels.after) {
    if (!channels.before.has(channel) || types.has(channel)) continue;
    for (const [publisher, edge] of now.producers) {
      for (const consumer of notReachedOf(edge)) {
        const before = now.consumers.has(consumer) ? channels.said(channel, publisher, consumer) : undefined;
        if (before !== 'guess' && before !== 'older') continue;
        const ended = endedBy(channels, before, [channel, publisher, consumer]);
        if (ended !== undefined) add('broken', channel, publisher, consumer, ended);
      }
      for (const consumer of perhapsReachedOf(edge)) {
        const before = now.consumers.has(consumer) ? channels.said(channel, publisher, consumer) : undefined;
        if (before === 'guess') {
          const marks = (channels.unreadBefore.of(channel, publisher, consumer) ?? []).filter((mark) => !servicesOfMark(mark).every((service) => channels.isSameCode(service)));
          const calls = channels.unreadBefore.goneFrom(channels.unreadAfter, marks);
          if (calls.length > 0) add('broken', channel, publisher, consumer, { calls, how: 'left' });
          continue;
        }
        if (before !== 'sure' && before !== 'apart') continue;
        const marks = channels.unreadAfter.of(channel, publisher, consumer) ?? [];
        const added = marks.filter((mark) => !channels.unreadBefore.has(mark));
        add(before === 'sure' ? 'weaker' : 'guessed', channel, publisher, consumer, { calls: added.length === 0 ? marks : added });
      }
    }
  }
  return [...found.values()]
    .sort((a, b) => PERHAPS_JOIN_KINDS.indexOf(a.kind) - PERHAPS_JOIN_KINDS.indexOf(b.kind) || byText(a.channel, b.channel) || byText(a.how ?? '', b.how ?? ''))
    .map(({ kind, channel, how, publishers, consumers, calls, services }) => ({
      kind,
      channel,
      publishers: [...publishers].sort(byText),
      consumers: [...consumers].sort(byText),
      calls: how === 'unkept' ? [...services].sort(byText) : markedCalls(calls),
      ...(how === undefined ? {} : { [how]: true as const }),
    }));
};

/**
 * The ends of each channel that are apart, or alone, on the head side and that
 * this change did not part (R254): one row for all of a channel that are so for
 * one reason. An end left alone by one it never reached is among them, so that
 * what is gone is named.
 */
const settledEnds = (channels: ChannelsOf, head: JoinGraph): SettledJoin[] => {
  type Row = { readonly kind: SettledJoinKind; readonly channel: string; readonly publishers: Set<string>; readonly consumers: Set<string>; readonly gone: Set<string> };
  const found = new Map<string, Row>();
  const add = (kind: SettledJoinKind, channel: string, publisher: string, consumer: string, gone?: string): void => {
    const key = `${kind} ${channel}`;
    const row = found.get(key) ?? { kind, channel, publishers: new Set(), consumers: new Set(), gone: new Set() };
    row.publishers.add(publisher);
    row.consumers.add(consumer);
    if (gone !== undefined) row.gone.add(gone);
    found.set(key, row);
  };
  // The types a channel carries are parted as it is.
  const types = new Set(head.nodes.filter(isMessageTypeNode).map(({ id }) => id));
  for (const [channel, now] of channels.after) {
    const was = channels.before.get(channel);
    if (was === undefined || types.has(channel)) continue;
    for (const [publisher, edge] of now.producers) {
      for (const consumer of notReachedOf(edge)) {
        const before = now.consumers.has(consumer) ? channels.said(channel, publisher, consumer) : undefined;
        if ((before === 'guess' || before === 'older') && endedBy(channels, before, [channel, publisher, consumer]) === undefined) add(before, channel, publisher, consumer);
      }
    }
    const wentFrom = (was: ReadonlyMap<string, GraphEdge>, still: ReadonlyMap<string, GraphEdge>): string[] => [...was.keys()].filter((id) => !still.has(id));
    for (const publisher of wentFrom(was.producers, now.producers)) for (const consumer of now.unfed) if (channels.said(channel, publisher, consumer) === 'apart') add('gone', channel, publisher, consumer, publisher);
    for (const consumer of wentFrom(was.consumers, now.consumers)) for (const publisher of now.unheard) if (channels.said(channel, publisher, consumer) === 'apart') add('gone', channel, publisher, consumer, consumer);
  }
  return [...found.values()]
    .map(({ kind, channel, publishers, consumers, gone }) => ({
      kind,
      channel,
      publishers: [...publishers].sort(byText),
      consumers: [...consumers].sort(byText),
      ...(gone.size === 0 ? {} : { gone: [...gone].sort(byText) }),
    }))
    .sort((a, b) => SETTLED_JOIN_KINDS.indexOf(a.kind) - SETTLED_JOIN_KINDS.indexOf(b.kind) || byText(a.channel, b.channel));
};

/** What `now` says of a consumer the head side added to a channel nothing produces (P117). */
export const NEVER_PRODUCED = 'never-produced';

/**
 * Consumers the head side added to a channel nothing on the head side
 * publishes (P117): a join the base side never made, and one the head side
 * cannot make. Written as `no-producer` with `now` `never-produced`, so a
 * reader that knows the three kinds reads it. Shipping a handler for an event
 * whose publisher runs nowhere yet is the case `check --env` exists for:
 * against a staging that has the publisher it joins, against a production
 * that has not, it waits for something that never comes.
 *
 * A channel that had both ends and lost its producer is `lostChannelEnds`'
 * already, every consumer left listed there; a consumer the base side
 * already had is no change.
 */
const unproducedConsumers = ({ before, after }: ChannelsOf, head: JoinGraph): LostJoin[] => {
  const headNodes = new Map(head.nodes.map((node) => [node.id, node]));
  const lost: LostJoin[] = [];
  for (const [channel, now] of after) {
    const was = before.get(channel);
    // Its last producer went: `lostChannelEnds` lists every consumer left.
    if (now.producers.size === 0 && was !== undefined && isJoined(was)) continue;
    for (const id of [...now.unfed].sort(byText)) {
      if (was?.consumers.has(id) === true) continue;
      lost.push({
        kind: 'no-producer',
        caller: id,
        target: channel,
        edge: 'consumes',
        service: headNodes.get(id)?.repo ?? '',
        targetService: null,
        now: NEVER_PRODUCED,
        targetRemoved: false,
      });
    }
  }
  return lost;
};

/** Every join the base side made that the head side does not, by kind, then caller, then target. */
const lostBy = (channels: ChannelsOf, base: JoinGraph, head: JoinGraph): LostJoin[] =>
  [...lostRequests(base, head), ...lostChannelEnds(channels, head), ...unproducedConsumers(channels, head)].sort(order);

export const lostJoins = (base: JoinGraph, head: JoinGraph): LostJoin[] => lostBy(new ChannelsOf(base, head), base, head);

/** The ends of a channel that are apart now and that this change did not part, a guess that ended first. */
export const settledJoins = (base: JoinGraph, head: JoinGraph, options?: JoinOptions): SettledJoin[] => settledEnds(new ChannelsOf(base, head, options), head);

/** The ends of a channel nobody can speak for, one that may be broken first. */
export const perhapsJoins = (base: JoinGraph, head: JoinGraph, options?: JoinOptions): PerhapsJoin[] => perhapsEnds(new ChannelsOf(base, head, options), head);

const MOST_NAMED = 5;

const named = (ids: readonly string[]): string => {
  const all = [...new Set(ids)];
  return all.slice(0, MOST_NAMED).map((id) => `\`${id}\``).join(', ') + (all.length > MOST_NAMED ? ` and ${all.length - MOST_NAMED} more` : '');
};

const SETTLED_SAY: Readonly<Record<SettledJoinKind, (rows: readonly SettledJoin[]) => string>> = {
  guess: (rows) => `a guess is settled: on ${named(rows.map(({ channel }) => channel))} two ends were joined only because something was not read, which is read now in code that did not change, and it does not lead from one to the other`,
  older: (rows) => `not known to be broken by this change: on ${named(rows.map(({ channel }) => channel))} the base graph, made by an older flowatlas, joins two ends of one name, and what it holds of them parts them as well`,
  gone: (rows) => `${named(rows.flatMap(({ gone = [] }) => gone))} ${rows.flatMap(({ gone = [] }) => gone).length === 1 ? 'is' : 'are'} gone from ${named(rows.map(({ channel }) => channel))}, and what is left there was read before as not reached by it`,
};

/** What a report says of them: one line for each reason there is. */
export const settledSaid = (rows: readonly SettledJoin[] = []): string[] =>
  SETTLED_JOIN_KINDS.flatMap((kind) => {
    const alike = rows.filter((row) => row.kind === kind);
    return alike.length === 0 ? [] : [SETTLED_SAY[kind](alike)];
  });

const PERHAPS_SAY: Readonly<Record<PerhapsJoinKind, (calls: string, row: PerhapsJoin) => string>> = {
  broken: (calls, { still, left, unkept, calls: { length } }) => {
    if (left === true) return `are still joined by a guess, and part of what it rested on is not there any more: ${calls} ${length === 1 ? 'is' : 'are'} gone or changed. If ${length === 1 ? 'it' : 'one of them'} carried the messages, this breaks them`;
    // The calls are services here.
    if (unkept === true) return `are apart now, and the base graph joined them: an older flowatlas made it, which did not keep the calls it could not read. The code of ${calls} is not known to be what it was: if a call was taken out there that carried the messages, this breaks them`;
    const were = 'were joined by a guess and are apart now';
    if (length === 0) return `${were}, and what the guess rested on is not known: if it carried the messages, this breaks them`;
    if (still === true) return `${were}: ${calls} still ${length === 1 ? 'stands' : 'stand'} there, and nothing leads from one to the other by it any more. If it carried the messages, this breaks them`;
    return `${were}: ${calls} ${length === 1 ? 'is' : 'are'} gone or changed. If ${length === 1 ? 'it' : 'one of them'} carried the messages, this breaks them`;
  },
  weaker: (calls) => `were joined by what was read, and are only by a guess now, because of ${calls === '' ? 'something not read' : calls}. If it does not carry the messages, this breaks them`,
  guessed: (calls) => `were apart, and are joined by a guess now, because of ${calls === '' ? 'something not read' : calls}`,
};

/** What a report says of them: one line for each channel and what the guess rests on, the first of each kind. */
export const perhapsSaid = (rows: readonly PerhapsJoin[] = []): string[] =>
  PERHAPS_JOIN_KINDS.flatMap((kind) => {
    const alike = rows.filter((row) => row.kind === kind);
    const lines = alike.slice(0, MOST_NAMED).map((row) => `${kind === 'guessed' ? '' : 'perhaps broken: '}on \`${row.channel}\`, ${named(row.publishers)} and ${named(row.consumers)} ${PERHAPS_SAY[kind](named(row.calls), row)}`);
    const more = alike.length - lines.length;
    return more === 0 ? lines : [...lines, `${more} more ${more === 1 ? 'channel' : 'channels'} ${kind === 'guessed' ? 'with two ends that are joined by a guess now' : 'perhaps broken in the same way'}, listed in diff.json under joins.perhaps`];
  });

/** Those a verdict cannot pass over: messages may have passed there that do not any more. */
export const perhapsBroken = (rows: readonly PerhapsJoin[] = []): PerhapsJoin[] => rows.filter(({ kind }) => kind !== 'guessed');

/** All of them, as a report has them. */
export const joinDiff = (base: JoinGraph, head: JoinGraph, options?: JoinOptions): JoinDiff => {
  const channels = new ChannelsOf(base, head, options);
  const settled = settledEnds(channels, head);
  const perhaps = perhapsEnds(channels, head);
  return { lost: lostBy(channels, base, head), ...(settled.length === 0 ? {} : { settled }), ...(perhaps.length === 0 ? {} : { perhaps }) };
};
