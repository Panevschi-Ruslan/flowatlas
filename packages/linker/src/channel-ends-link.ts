import {
  CONSUMED_QUEUE_META,
  exchangeFactsOf,
  isMessageTypeNode,
  isSelected,
  matchSubscription,
  NOT_REACHED_META,
  PERHAPS_REACHED_META,
  PERHAPS_REACHED_SAID,
  type ExchangeFacts,
  type GraphEdge,
  type GraphNode,
  type RecordedQueueBinding,
  type Unresolved,
} from '@flowatlas/core';
import { readingsOf } from './exchange-bindings-link.js';
import { cmp } from './order.js';
import { transportOf } from './transports.js';
import { markAt, markedPlaces, servicesOfMark, UnreadEnds, type Mark, type Stop, type UnreadSources } from './unread-ends.js';

/**
 * Says which ends of a channel no message passes between (R254).
 *
 * A channel is one node by its name, so two services that use one name on two
 * transports meet on it. Two ends are apart by what was read where
 *
 * - both are on a transport their description names, and the two differ. An
 *   end on a project's own bus, or on a client whose transport was not read,
 *   is joined to every other;
 * - or on one transport with exchanges, a publish is by a key to an exchange,
 *   the queue consumed is called as the key is, and no binding read of that
 *   queue brings it the publish, through another exchange either.
 *
 * Then what was not read decides (`unread-ends.ts`). Where a service that takes
 * the message gets it, by steps all read, to one that publishes it on the far
 * side, the two are joined. Where something not read may do so, they are
 * joined as a guess. Where nothing could, they are parted.
 *
 * Runs once every end is joined to its channel, by name or by a pattern. Each
 * channel with a pair parted, or joined by a guess, between two services is one
 * row for either.
 */

interface End {
  readonly node: GraphNode;
  readonly edge: GraphEdge;
  readonly transport: string | undefined;
}

type By = 'transport' | 'binding';

/** That what was read parts two ends, and what was not read of that itself. */
interface Apart {
  readonly by: By;
  readonly marks: readonly Mark[];
}

interface Judged extends Apart {
  /** The services whose code says that the two are apart, or are joined by a guess. */
  readonly through: () => ReadonlySet<string>;
}

interface Pair extends Judged {
  readonly publisher: End;
  readonly consumer: End;
}

type Answer = 'yes' | 'no' | 'unread';

interface PlacedBinding extends RecordedQueueBinding {
  readonly service: string;
}

/** What was read of the exchanges and of the queues bound to them, in every service. */
class Bindings {
  readonly #facts: readonly (ExchangeFacts & { readonly service: string })[];

  constructor(nodes: Iterable<GraphNode>) {
    this.#facts = [...nodes].flatMap((node) => {
      const facts = node.type === 'repo' ? exchangeFactsOf(node.meta) : undefined;
      return facts === undefined ? [] : [{ ...facts, service: node.repo }];
    });
  }

  /** The services anything was read of an exchange or a binding in: any of them may say how one is routed. */
  get services(): readonly string[] {
    return this.#facts.map(({ service }) => service);
  }

  /** The bindings read of a queue. */
  of(adapter: string, queue: string): PlacedBinding[] {
    return this.#facts.flatMap(({ bindings = [], service }) => bindings.filter((each) => each.adapter === adapter && each.queue === queue).map((each) => ({ ...each, service })));
  }

  /** Whether what is published to one exchange may come onto another, by the exchanges bound to one another: by which key is not kept. */
  #mayPass(adapter: string, from: string, to: string): boolean {
    const all = this.#facts.flatMap((facts) => (facts.between ?? []).filter((each) => each.adapter === adapter));
    // A name not read may be either of the two.
    if (all.some((each) => each.from === null && each.to === null)) return true;
    const seen = new Set<string>([from]);
    for (const at of seen) {
      if (at === to) return true;
      for (const each of all) {
        if (each.from !== null && each.from !== at) continue;
        if (each.to === null) return true;
        seen.add(each.to);
      }
    }
    return false;
  }

  /** Whether a binding brings its queue what is published by `key` to `exchange`. */
  brings(binding: RecordedQueueBinding, key: string, exchange: string): Answer {
    if (binding.exchange === null) return 'unread';
    if (binding.exchange !== exchange) return this.#mayPass(binding.adapter, exchange, binding.exchange) ? 'unread' : 'no';
    const boundBy = binding.key;
    if (boundBy === key) return 'yes';
    const declared = this.#facts.flatMap((facts) => facts.exchanges ?? []).filter((each) => each.adapter === binding.adapter && each.exchange === exchange);
    if (declared.some(({ route }) => route === 'every')) return 'yes';
    const spelling = this.#facts.flatMap((facts) => facts.spellings ?? []).find((each) => each.adapter === binding.adapter);
    if (boundBy === null || spelling === undefined || declared.length === 0) return 'unread';
    const answers = declared.map(({ route, type = '' }): Answer => {
      if (route !== 'exact' && route !== 'pattern') return 'unread';
      const readings = readingsOf(spelling, boundBy, exchange, { route, type, services: [] });
      return readings.some(({ pattern }) => pattern !== undefined && isSelected(matchSubscription(key, pattern))) ? 'yes' : 'no';
    });
    return (['yes', 'unread'] as const).find((each) => answers.includes(each)) ?? 'no';
  }
}

/** Whether the bindings of the queue one takes lead a key published to an exchange to it; undefined where they do, or where that is not what joins the two. */
const apartByBinding = (channel: GraphNode, publisher: End, consumer: End, bindings: Bindings, unread: UnreadEnds): readonly Mark[] | undefined => {
  const exchange = publisher.node.meta?.['exchange'];
  const adapter = consumer.node.meta?.['adapter'];
  if (exchange === '' || typeof adapter !== 'string') return undefined;
  if (consumer.node.meta?.[CONSUMED_QUEUE_META] !== channel.label) return undefined;
  const read = bindings.of(adapter, channel.label);
  // An edge that says how it was joined was joined by a binding, not by the name of the queue. A binding to another
  // exchange than the one published to says nothing of this publish.
  if (consumer.edge.meta !== undefined && (read.length === 0 || read.some((binding) => binding.exchange === exchange))) return undefined;
  const placed = ({ repo: service, file, line }: GraphNode, what: string): Mark => markAt({ service, file, line }, what);
  // Written and not read: it may be the one that leads a key to the queue of its name.
  if (exchange === null) return [placed(publisher.node, 'the exchange it publishes to was not read')];
  if (typeof exchange !== 'string') return undefined;
  const bound = read.map((binding) => ({ binding, brings: bindings.brings(binding, channel.label, exchange) }));
  if (bound.some(({ brings }) => brings === 'yes')) return undefined;
  return [
    ...(bound.length === 0 ? [placed(consumer.node, `no binding of the queue ${channel.label} was read`)] : []),
    ...bound.flatMap(({ binding, brings }) => (brings === 'unread' ? [markAt(binding, `a binding of the queue ${channel.label} that was read in part`)] : [])),
    ...unread.bindingsOf(channel.label),
  ];
};

const partedOn = (channel: GraphNode, publishers: readonly End[], consumers: readonly End[], bindings: Bindings, unread: UnreadEnds): Pair[] => {
  const apart = (publisher: End, consumer: End): Apart | undefined => {
    const { transport: from } = publisher;
    const { transport: to } = consumer;
    if (from === undefined || to === undefined) return undefined;
    if (from !== to) return { by: 'transport', marks: [] };
    const marks = apartByBinding(channel, publisher, consumer, bindings, unread);
    return marks === undefined ? undefined : { by: 'binding', marks };
  };
  // Ends alike are asked about once: a name may have hundreds of either.
  const kindOf = ({ node, transport, edge }: End): string =>
    JSON.stringify([node.repo, transport, node.meta?.['exchange'], node.meta?.[CONSUMED_QUEUE_META], node.meta?.['adapter'], node.type === 'consumer' && edge.meta === undefined]);
  const once = <T>(all: Map<string, T>, key: string, find: () => T): T => {
    const found = all.get(key) ?? find();
    all.set(key, found);
    return found;
  };
  const known = new Map<string, Judged | null>();
  const reaching = new Map<string, readonly Stop[]>();
  const taking = new Map<string, readonly Stop[]>();
  /** The services of the ends one is joined to; not of those it is surely apart from. */
  const joinedTo = (ends: readonly End[], from: (end: End) => Apart | undefined): Stop[] =>
    ends.flatMap((end) => {
      const said = from(end);
      return said === undefined || said.marks.length > 0 ? [{ service: end.node.repo, marks: said?.marks ?? [] }] : [];
    });
  const answer = (publisher: End, consumer: End, from: string, to: string): Judged | null => {
    const said = apart(publisher, consumer);
    if (said === undefined) return null;
    const onward = once(reaching, to, () => joinedTo(publishers, (each) => apart(each, consumer)));
    const takers = once(taking, from, () => joinedTo(consumers, (each) => apart(publisher, each)));
    const carried = unread.carried(channel.label, publisher.transport, takers, onward);
    if (carried === 'surely') return null;
    const bridging = said.by === 'transport' ? unread.bridging(channel.label, publisher.transport, consumer.transport) : [];
    const marks = [...new Set([...said.marks, ...unread.publishing(channel.label, { from: publisher.transport, to: consumer.transport }, takers), ...carried, ...bridging])];
    const through = (): ReadonlySet<string> => {
      const ends = [...onward.map(({ service }) => service), ...marks.flatMap(servicesOfMark)];
      return new Set([...ends, ...unread.between(channel.label, publisher.transport, takers, new Set(ends)), ...(said.by === 'binding' ? bindings.services : [])]);
    };
    return { by: said.by, marks, through };
  };
  return publishers.flatMap((publisher) =>
    consumers.flatMap((consumer): Pair[] => {
      const [from, to] = [kindOf(publisher), kindOf(consumer)];
      const said = once(known, `${from} ${to}`, () => answer(publisher, consumer, from, to));
      return said === null ? [] : [{ publisher, consumer, ...said }];
    }),
  );
};

const MOST_PLACES = 3;

const listed = (nodes: readonly GraphNode[]): string => {
  const places = [...new Set(nodes.map((node) => `${node.repo} (${node.file ?? '?'}:${node.line ?? 0})`))].sort(cmp);
  return places.slice(0, MOST_PLACES).join(', ') + (places.length > MOST_PLACES ? ` and ${places.length - MOST_PLACES} more` : '');
};

const adaptersOf = (nodes: readonly GraphNode[]): string => [...new Set(nodes.map((node) => String(node.meta?.['adapter'])))].sort(cmp).join(', ');

const HINTS: Readonly<Record<By, string>> = {
  transport:
    'Nothing to fix where the two are different things. Where a relay outside the services read here carries the messages over, add its repository to the configuration. A hand-over through a file is not looked at, nor is one inside an installed package unless the call names both transports and the channel.',
  binding:
    'Nothing to fix where the two are different things. Where the queue does receive what is published by that key, its binding is written where it was not read.',
};

const UNSURE_HINT =
  'Take the path between the two for a guess. Where what is named here has nothing to do with it, they are different things; to have that read, install the dependencies of the service, or name the client and the channel so that they can be followed.';

/** `uncounted` are the publishes not read of the services at the channel, which a row about ends that are apart names. */
const rowOf = (channel: GraphNode, by: By, pairs: readonly Pair[], isApart: boolean, uncounted: readonly Mark[]): Unresolved => {
  const nodesOf = (end: 'publisher' | 'consumer'): GraphNode[] =>
    [...new Map(pairs.map((each) => [each[end].node.id, each[end].node] as const)).values()].sort((a, b) => cmp(a.id, b.id));
  const publishers = nodesOf('publisher');
  const consumers = nodesOf('consumer');
  const [first] = consumers;
  const ends =
    by === 'transport'
      ? `${channel.label} is published with ${adaptersOf(publishers)} in ${listed(publishers)} and consumed with ${adaptersOf(consumers)} in ${listed(consumers)}`
      : `${channel.label} is a key published to an exchange in ${listed(publishers)} and the name of a queue consumed in ${listed(consumers)}`;
  const beside = uncounted.length === 0 ? '' : `. Not read and not counted, as nothing says that it leads from one to the other: ${markedPlaces(uncounted)}`;
  const parted = `${by === 'transport' ? ': one name on two transports, so no path is drawn from one to the other' : ', and no binding read leads from one to the other, so no path is drawn between them'}${beside}`;
  const unsure = `${by === 'transport' ? ': one name on two transports' : ', and no binding read leads from one to the other'}. They stay joined, as a guess, because something not read may carry the messages over: ${markedPlaces(pairs.flatMap(({ marks }) => marks))}`;
  return {
    service: first?.repo ?? channel.repo,
    file: first?.file ?? '',
    line: first?.line ?? 0,
    reason: isApart ? 'channel-ends-apart' : 'channel-ends-unsure',
    level: 'info',
    message: ends + (isApart ? parted : unsure),
    hint: isApart ? HINTS[by] : UNSURE_HINT,
    symbol: channel.id,
    meta: { by, publishers: publishers.map((node) => node.id), consumers: consumers.map((node) => node.id) },
  };
};

const namedIn = (edge: GraphEdge, key: string): readonly string[] => (edge.meta?.[key] as string[] | undefined) ?? [];

const mark = (edge: GraphEdge, key: string, far: string): void => {
  edge.meta = { ...edge.meta, [key]: [...new Set([...namedIn(edge, key), far])].sort(cmp) };
};

/** An edge that reaches no far end but by a guess is one. */
const lower = (edge: GraphEdge, far: readonly End[]): void => {
  const perhaps = namedIn(edge, PERHAPS_REACHED_META);
  if (edge.confidence === 'heuristic' || perhaps.length === 0) return;
  const others = new Set([...perhaps, ...namedIn(edge, NOT_REACHED_META)]);
  if (far.some(({ node }) => !others.has(node.id))) return;
  const because = edge.meta?.['because'];
  edge.confidence = 'heuristic';
  edge.meta = { ...edge.meta, because: [...(Array.isArray(because) ? because : []), PERHAPS_REACHED_SAID] };
};

/** A channel with an end of either kind, and every pair of them that what was read parts. */
interface ChannelRead {
  readonly channel: GraphNode;
  readonly publishers: readonly End[];
  readonly consumers: readonly End[];
  readonly pairs: readonly Pair[];
}

const readChannels = (nodes: ReadonlyMap<string, GraphNode>, edges: ReadonlyMap<string, GraphEdge>, unread: UnreadEnds): ChannelRead[] => {
  const publishersOf = new Map<string, End[]>();
  const consumersOf = new Map<string, End[]>();
  const put = (ends: Map<string, End[]>, channel: string, id: string, edge: GraphEdge): void => {
    const node = nodes.get(id);
    if (node === undefined) return;
    const known = ends.get(channel) ?? [];
    known.push({ node, edge, transport: transportOf(node.meta?.['adapter']) });
    ends.set(channel, known);
  };
  for (const edge of edges.values()) {
    if (edge.type === 'emits') put(publishersOf, edge.to, edge.from, edge);
    else if (edge.type === 'consumes') put(consumersOf, edge.from, edge.to, edge);
  }
  const bindings = new Bindings(nodes.values());
  return [...publishersOf]
    .sort(([a], [b]) => cmp(a, b))
    .flatMap(([id, publishers]) => {
      const channel = nodes.get(id);
      const consumers = consumersOf.get(id);
      return channel?.type !== 'channel' || consumers === undefined ? [] : [{ channel, publishers, consumers, pairs: partedOn(channel, publishers, consumers, bindings, unread) }];
    });
};

/** Two ends that what was read parts, and what was not read that may join them: nothing where they are parted. */
export interface PairRead {
  readonly channel: string;
  readonly publisher: string;
  readonly consumer: string;
  readonly marks: readonly Mark[];
  readonly through: () => ReadonlySet<string>;
}

/** An edge as it was before its ends were read to be parted, or joined by a guess. */
const unmarked = (edge: GraphEdge): GraphEdge => {
  if (edge.meta === undefined) return edge;
  const { [NOT_REACHED_META]: apart, [PERHAPS_REACHED_META]: perhaps, because, ...rest } = edge.meta;
  if (apart === undefined && perhaps === undefined) return edge;
  const others = Array.isArray(because) ? because.filter((each) => each !== PERHAPS_REACHED_SAID) : [];
  const { meta: _meta, ...bare } = edge;
  const meta = { ...rest, ...(others.length === 0 ? {} : { because: others }) };
  return Object.keys(meta).length === 0 ? bare : { ...bare, meta };
};

/** The same reading of a graph that is made, whatever it says of its ends itself, with what was not read of each service. */
export const readEnds = (nodes: ReadonlyMap<string, GraphNode>, edges: ReadonlyMap<string, GraphEdge>, sources: UnreadSources): { readonly pairs: readonly PairRead[]; readonly unread: Pick<UnreadEnds, 'unreadOf' | 'tablesTo'> } => {
  const bare = new Map([...edges].map(([key, edge]) => [key, unmarked(edge)] as const));
  const unread = new UnreadEnds(nodes, bare, sources);
  const pairs = readChannels(nodes, bare, unread).flatMap(({ channel, pairs: found }) => found.map(({ publisher, consumer, marks, through }) => ({ channel: channel.id, publisher: publisher.node.id, consumer: consumer.node.id, marks, through })));
  return { pairs, unread };
};

export const partChannelEnds = (nodes: ReadonlyMap<string, GraphNode>, edges: ReadonlyMap<string, GraphEdge>, sources: UnreadSources = {}): Unresolved[] => {
  const unread = new UnreadEnds(nodes, edges, sources);
  const rows: Unresolved[] = [];
  for (const { channel, publishers, consumers, pairs } of readChannels(nodes, edges, unread)) {
    for (const { publisher, consumer, marks } of pairs) {
      const key = marks.length === 0 ? NOT_REACHED_META : PERHAPS_REACHED_META;
      mark(publisher.edge, key, consumer.node.id);
      mark(consumer.edge, key, publisher.node.id);
    }
    for (const { edge } of publishers) lower(edge, consumers);
    for (const { edge } of consumers) lower(edge, publishers);
    // The types a channel carries are parted as it is, and are no row of their own.
    if (isMessageTypeNode(channel)) continue;
    for (const by of ['transport', 'binding'] as const) {
      // A service that takes a channel one way and publishes it another carries it over: that its own two ends are apart is no news.
      const here = pairs.filter((each) => each.by === by && each.publisher.node.repo !== each.consumer.node.repo);
      for (const isApart of [true, false]) {
        const alike = here.filter(({ marks }) => (marks.length === 0) === isApart);
        if (alike.length > 0) rows.push(rowOf(channel, by, alike, isApart, isApart ? [...new Set([...publishers, ...consumers].map(({ node }) => node.repo))].flatMap((service) => unread.unreadPublishesOf(service)) : []));
      }
    }
  }
  return rows;
};
