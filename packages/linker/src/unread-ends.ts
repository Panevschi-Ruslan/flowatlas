import { CONSUMED_QUEUE_META, isOfUnknown, isOnUnknown, maskedCall, nameMark, takesUnread as isTakingUnread, valuesMarkOf, type GraphEdge, type GraphNode, type MessageCallsUnread, type RepoStats, type Unresolved } from '@flowatlas/core';
import { cmp } from './order.js';
import type { ServiceReport } from './report.js';
import { transportOf } from './transports.js';

/**
 * What may bring a message to where no read end does (R254).
 *
 * Two ends of a channel on two transports are parted only where nothing
 * unread could join them. A publish whose name was not read may be on any
 * channel of its transport, and so may a subscription; a service nothing was
 * read of may publish and take anything. And a service that takes a message
 * may hand it on, by another channel or by a request, to one that publishes
 * it again: so what a service reaches is walked through every service between.
 *
 * A call whose transport is not known is on one of those its service has: an end
 * drawn, or a library it imports or installs. Where its library is known to have
 * several, it carries a message from one transport to another only where the
 * service has both, or is handed what came by the first. Where nobody knows what
 * it is on, one of the two is enough, since the other may be behind it: a client
 * of a package nobody knows, one of the project's own, a parameter. A service with
 * neither carries nothing, and over several services each is asked for its own
 * two.
 *
 * A service may also hand on what it takes by a row of a table another reads.
 * Nothing read says that two services have one database, so a table of one name
 * is a step that may be there, and never one that is.
 *
 * Each thing not read is kept with its place, since what is joined only by it
 * is said to be a guess, and the note about it names it.
 */

/** A transport nobody read: it may be any. */
type Transport = string | undefined;

const isOne = (a: Transport, b: Transport): boolean => a === undefined || b === undefined || a === b;

/** One thing that was not read, or several alike where not every place was kept. */
export interface Mark {
  readonly service: string;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly what: string;
  readonly count: number;
  /** A call of a library of several transports, kept under each its service has. */
  readonly isOnSeveral?: true;
  /** Of a call a reader counted: its text alone, and those it is counted with, `groupOf`. */
  readonly call?: string;
  readonly group?: string;
  /** Of a call: that of the values its text is without, where it is known. */
  readonly valuesMark?: string | undefined;
  /** Of a table one service writes: the one that reads it, without which it is no step either. */
  readonly also?: string;
}

/** The services whose code a mark rests on. */
export const servicesOfMark = ({ service, also }: Mark): readonly string[] => (also === undefined ? [service] : [service, also]);

/** Rows about a publish or a subscription whose channel was not read, or was read in part. */
const NAME_UNREAD: ReadonlySet<string> = new Set([
  'channel-dynamic',
  'channel-from-config',
  'channel-from-environment',
  'channel-const-unresolved',
  'pattern-unreadable',
  'subscription-source-unread',
  'subscription-target-unread',
  'subscription-forward-unread',
  'bucket-notification-unread',
  'event-pattern-unread',
  'receiver-class-not-stated',
]);

/** Rows about a subscription only: the code takes something there. */
const TAKE_UNREAD: ReadonlySet<string> = new Set(['subscription-unread', 'consumer-handler-unresolved']);

/** Rows about code of a service that was not read, or a library whose messages are not, and what each says is not. */
const SERVICE_UNREAD: ReadonlyMap<string, string> = new Map([
  ['broker-library-unread', 'a library of messages that is not read'],
  ['service-read-nothing', 'nothing of it was read'],
  ['file-not-parsed', 'a file that could not be parsed'],
  ['application-root-unread', 'an application that was not read'],
  ['submodule-not-checked-out', 'a submodule that is not checked out'],
]);

const PUBLISH_UNREAD = 'a publish whose channel was not read';
const TAKING_UNREAD = 'a subscription whose channel was not read';

/** Producers that start something by its name and publish nothing. */
const STARTS: ReadonlySet<string> = new Set(['workflow', 'invoke']);

/** By transport, each under its place. */
type Marks = Map<Transport, Map<string, Mark>>;

interface Said {
  /** The transports what a service publishes is on: read by name, and not. */
  readonly gives: Set<Transport>;
  readonly givesUnread: Marks;
  readonly takes: Set<Transport>;
  readonly takesUnread: Marks;
  /** The transports it has an end or a library of; asked only of one with a call whose transport is not known. */
  readonly has: Set<Transport>;
  /** Its calls on something nobody knows, which may be on a transport it does not have as well. */
  readonly givesAny: Mark[];
  readonly takesAny: Mark[];
}

/**
 * A service a message got to, and whether by a transport it has: then a call of
 * it on something nobody knows may hand the message on by any other. The one
 * before it, and what was not read of the step from there.
 */
interface Reached {
  readonly service: string;
  readonly isByOwn: boolean;
  readonly before?: Reached;
  readonly marks: () => readonly Mark[];
}

/** One step from a service to another; its marks are made when a path by it is told, as most never are. */
type Step = Omit<Reached, 'before'>;

const NO_MARKS = (): readonly Mark[] => [];

const lazily = <T>(find: () => T): (() => T) => {
  let found: { readonly value: T } | undefined;
  return () => (found ??= { value: find() }).value;
};

/** A table a service writes, the first place it does, and who else reads one of its name. */
interface Written {
  readonly name: string;
  readonly query: GraphNode;
  readonly readers: ReadonlySet<string>;
}

const reachedKey = (service: string, isByOwn: boolean): string => `${service}\u0000${isByOwn ? 'own' : ''}`;

/** An end whose channel is named with a part not read: it may be on any channel of its family. */
interface Partly {
  readonly node: GraphNode;
  readonly names: (name: string) => boolean;
  readonly mark: Mark;
}

/** A part of a name nobody read, as a channel is labelled with it. */
const PART_UNREAD = '${…}';

const familyOf = (label: string): ((name: string) => boolean) => {
  const [head = '', ...tails] = label.split(PART_UNREAD);
  return (name) => {
    if (!name.startsWith(head)) return false;
    let at = head.length;
    for (const tail of tails) {
      const next = name.indexOf(tail, at);
      if (next < 0) return false;
      at = next + tail.length;
    }
    return true;
  };
};

/** Whether an edge says its channel is only what a setting is left out as: where it is set, the name is another. */
const isDefault = ({ meta }: GraphEdge): boolean => Array.isArray(meta?.['because']) && meta['because'].some((each) => typeof each === 'string' && each.startsWith('it is the default of'));

const placeOf = (service: string | undefined, file: string | undefined, line: number | undefined): string => `${service ?? ''}\u0000${file ?? ''}\u0000${line ?? ''}`;

const isBrokerEnd = (node: GraphNode | undefined): node is GraphNode =>
  node !== undefined && (node.type === 'producer' || node.type === 'consumer') && typeof node.meta?.['adapter'] === 'string' && !STARTS.has(node.kind ?? '');

export const markAt = ({ service = '', file, line }: { readonly service?: string | undefined; readonly file?: string | undefined; readonly line?: number | undefined }, what: string, count = 1): Mark => ({ service, file, line, what, count });

const markOf = ({ repo, file, line, type }: GraphNode, what = type === 'producer' ? PUBLISH_UNREAD : TAKING_UNREAD): Mark => markAt({ service: repo, file, line }, what);

/** What the calls counted together have in common. */
export const groupOf = ({ end, package: from, transport }: MessageCallsUnread): string => JSON.stringify([end, from, transport]);

/** The calls a reader counted, one each where its place was kept; the last stands for the rest. */
export const marksOf = (service: string, counted: MessageCallsUnread): Mark[] => {
  const { package: from, calls, at } = counted;
  return at.map((each, i) => {
    const { file, line } = each;
    // One of a graph made before a value was left out of a call says none here either.
    const call = maskedCall(each.call);
    return {
      ...markAt({ service, file, line }, from === undefined || call.includes(from) ? call : `${call} of ${from}`, i === at.length - 1 ? calls - i : 1),
      call,
      group: groupOf(counted),
      valuesMark: valuesMarkOf(each),
    };
  });
};

const put = (marks: Marks, transport: Transport, mark: Mark): void => {
  const known = marks.get(transport) ?? new Map<string, Mark>();
  // Two calls of one line are two; what two rows say of one end is one.
  const key = `${placeOf(mark.service, mark.file, mark.line)}\u0000${mark.group === undefined ? '' : `${mark.group} ${mark.call} ${mark.valuesMark ?? ''}`}`;
  if (!known.has(key)) known.set(key, mark);
  marks.set(transport, known);
};

/** What is marked for a transport, or for one that may be it. */
const on = (marks: Marks, transports: Iterable<Transport>): Mark[] => {
  const all = [...transports];
  return [...marks].flatMap(([each, found]) => (all.some((transport) => isOne(each, transport)) ? [...found.values()] : []));
};

export interface UnreadSources {
  readonly rows?: readonly Unresolved[];
  readonly services?: readonly Pick<ServiceReport, 'name' | 'skipped'>[];
}

/** A service an end of a channel is in, and what was not read of whether it is one. */
export interface Stop {
  readonly service: string;
  readonly marks: readonly Mark[];
}

interface Taker extends Stop {
  /** Taken by a call on something nobody knows, in a service that has nothing of the transport. */
  readonly isByOther?: true;
}

/** The services one hands what it takes to, and to which of them by a transport they have: by a message, and not by a request. */
type Handed = Map<string, boolean>;

export class UnreadEnds {
  readonly #services = new Map<string, Said>();
  readonly #next = new Map<string, Handed>();
  readonly #asksAnyone = new Map<string, Mark[]>();
  readonly #surely = new Map<string, ReadonlySet<string>>();
  readonly #perhaps = new Map<string, ReadonlyMap<string, Reached>>();
  readonly #stepsOf = new Map<string, readonly Step[]>();
  readonly #takersOn = new Map<Transport, readonly Taker[]>();
  /** The services with a publish, and with a subscription, that was not read: few of many. */
  readonly #giving = lazily(() => [...this.#services].filter(([, { givesUnread, givesAny }]) => givesUnread.size > 0 || givesAny.length > 0));
  readonly #taking = lazily(() => [...this.#services].filter(([, { takesUnread, takesAny }]) => takesUnread.size > 0 || takesAny.length > 0));
  /** By the service that writes them. */
  readonly #tables = new Map<string, Written[]>();
  readonly #partly: Partly[] = [];
  readonly #bindings: { readonly queue: unknown; readonly mark: Mark }[] = [];
  readonly #bridges: { readonly transports: ReadonlySet<Transport>; readonly nameMarks: ReadonlySet<string>; readonly mark: Mark }[] = [];

  constructor(nodes: ReadonlyMap<string, GraphNode>, edges: ReadonlyMap<string, GraphEdge>, { rows = [], services = [] }: UnreadSources = {}) {
    const joined = this.#ends(nodes, edges);
    this.#rows(nodes, edges);
    this.#named(nodes, joined, rows);
    for (const { name, skipped } of services) if (skipped !== undefined) this.#anything(markAt({ service: name }, 'nothing of it was read'));
    for (const { type, repo, meta } of nodes.values()) {
      // One with no end may be asked, and ask another.
      if (type === 'repo') this.#of(repo);
      const stats = type === 'repo' ? (meta?.['stats'] as Pick<RepoStats, 'messageCallsUnread' | 'messageTransports' | 'messageBridges'> | undefined) : undefined;
      for (const { transports, nameMarks, package: from, ...at } of stats?.messageBridges ?? []) {
        const mark: Mark = { ...markAt({ service: repo, file: at.file, line: at.line }, `${maskedCall(at.call)} of ${from}`), valuesMark: valuesMarkOf(at) };
        this.#bridges.push({ transports: new Set(transports.map(transportOf)), nameMarks: new Set(nameMarks), mark });
      }
      if (stats?.messageCallsUnread === undefined) continue;
      const { gives, givesUnread, takes, takesUnread, has, givesAny, takesAny } = this.#of(repo);
      for (const each of [...gives, ...takes, ...(stats.messageTransports ?? []).map(transportOf)]) has.add(each);
      for (const calls of stats.messageCallsUnread) {
        const isUnknown = isOnUnknown(calls);
        const isAny = isOfUnknown(calls);
        const transports = isUnknown ? has : [calls.transport];
        for (const mark of marksOf(repo, calls).map((each): Mark => (isUnknown && !isAny ? { ...each, isOnSeveral: true } : each))) {
          for (const transport of transports) {
            if (calls.end !== 'subscribe') put(givesUnread, transport, mark);
            if (calls.end !== 'publish') put(takesUnread, transport, mark);
          }
          if (!isAny || has.size === 0) continue;
          (calls.end === 'subscribe' ? takesAny : givesAny).push(mark);
        }
      }
    }
  }

  /** The bindings not read that may be one of a queue: not those a consumer of another queue has. */
  bindingsOf(queue: string): Mark[] {
    return this.#bindings.flatMap((each) => (typeof each.queue === 'string' && each.queue !== queue ? [] : [each.mark]));
  }

  /** The calls into a package that name both transports and, by its mark, the channel: which way it carries, and whether, is the package's to say. */
  bridging(channel: string, from: Transport, to: Transport): Mark[] {
    if (this.#bridges.length === 0) return [];
    const named = nameMark(channel);
    return this.#bridges.flatMap(({ transports, nameMarks, mark }) => (nameMarks.has(named) && transports.has(from) && transports.has(to) ? [mark] : []));
  }

  /**
   * What may publish on a channel of a transport and was not read by its name,
   * where what is taken from another comes to it by `takers`.
   */
  publishing(channel: string, { from, to }: { readonly from: Transport; readonly to: Transport }, takers: readonly Stop[]): Mark[] {
    const partly = this.#partlyOn(channel, to, 'producer').map(({ mark }) => mark);
    const onTheWay = lazily(() => [...takers, ...this.#takersOf(channel, from)].map((taker) => this.#perhapsFrom(taker)));
    const isReached = (service: string, isAny: boolean): boolean => {
      if ([...this.#of(service).has].some((each) => isOne(each, from))) return true;
      return onTheWay().some((reached) => reached.has(reachedKey(service, true)) || (!isAny && reached.has(reachedKey(service, false))));
    };
    const unread = this.#giving().flatMap(([service, { givesUnread, givesAny, has }]) => [
      ...on(givesUnread, [to]).filter((mark) => mark.isOnSeveral !== true || isReached(service, false)),
      ...(givesAny.length > 0 && ![...has].some((each) => isOne(each, to)) && isReached(service, true) ? givesAny : []),
    ]);
    return [...partly, ...unread];
  }

  /** Every publish of a service that was not read, wherever it may go. */
  unreadPublishesOf(service: string): Mark[] {
    const { givesUnread, givesAny } = this.#of(service);
    return [...new Set([...[...givesUnread.values()].flatMap((marks) => [...marks.values()]), ...givesAny])];
  }

  /**
   * The services a message on a channel may pass from those that take it to one
   * of these: by any path, where `carried` tells of one.
   */
  between(channel: string, transport: Transport, takers: readonly Stop[], ends: ReadonlySet<string>): ReadonlySet<string> {
    const found = new Set<string>();
    for (const taker of [...takers, ...this.#takersOf(channel, transport)]) {
      for (const { service, isByOwn } of this.#perhapsFrom(taker).values()) {
        if (found.has(service)) continue;
        const onward = this.#perhapsFrom({ service, ...(isByOwn ? {} : { isByOther: true }) });
        if ([...ends].some((end) => onward.has(reachedKey(end, true)) || onward.has(reachedKey(end, false)))) found.add(service);
      }
    }
    return found;
  }

  /** The tables one service writes and another reads under the same name, each at the first place it is written. */
  tablesTo(writer: string, reader: string): Mark[] {
    return (this.#tables.get(writer) ?? []).flatMap(({ name, query, readers }) => (readers.has(reader) ? [{ ...markOf(query, `the table ${name}, which it writes and ${reader} reads`), also: reader }] : []));
  }

  /** Everything of a service that was not read, but for the tables it writes: `tablesTo`. */
  unreadOf(service: string): Mark[] {
    const { givesUnread, takesUnread, givesAny, takesAny } = this.#of(service);
    const kept = [...givesUnread.values(), ...takesUnread.values()].flatMap((marks) => [...marks.values()]);
    const named = [...this.#partly, ...this.#bindings, ...this.#bridges].map(({ mark }) => mark).filter((mark) => mark.service === service);
    return [...new Set([...kept, ...givesAny, ...takesAny, ...(this.#asksAnyone.get(service) ?? []), ...named])];
  }

  /**
   * How what is published on a channel of a transport gets from the services
   * that take it to one of those that publish it on: `surely` by steps that
   * were all read, or by what was not. Empty where it does not.
   */
  carried(channel: string, transport: Transport, takers: readonly Stop[], onward: readonly Stop[]): 'surely' | readonly Mark[] {
    if (onward.length === 0) return [];
    const sure = onward.filter(({ marks }) => marks.length === 0);
    if (takers.some((taker) => taker.marks.length === 0 && sure.some(({ service }) => this.#surelyFrom(taker.service).has(service)))) return 'surely';
    const found = new Set<Mark>();
    for (const taker of [...takers, ...this.#takersOf(channel, transport)]) {
      const reached = this.#perhapsFrom(taker);
      for (const { service, marks } of onward) {
        let at = reached.get(reachedKey(service, true)) ?? reached.get(reachedKey(service, false));
        if (at === undefined) continue;
        for (const mark of [...taker.marks, ...marks]) found.add(mark);
        for (; at !== undefined; at = at.before) for (const mark of at.marks()) found.add(mark);
      }
    }
    return [...found];
  }

  /** The services that may take a channel of a transport without having been read to: the name of what they take was not. */
  #takersOf(channel: string, transport: Transport): Taker[] {
    const unread =
      this.#takersOn.get(transport) ??
      this.#taking().flatMap(([service, { takesUnread, takesAny }]): Taker[] => {
        const marks = on(takesUnread, [transport]);
        if (marks.length > 0) return [{ service, marks }];
        return takesAny.length === 0 ? [] : [{ service, marks: takesAny, isByOther: true }];
      });
    this.#takersOn.set(transport, unread);
    return [...unread, ...this.#partlyOn(channel, transport, 'consumer').map(({ node, mark }) => ({ service: node.repo, marks: [mark] }))];
  }

  #partlyOn(channel: string, transport: Transport, type: GraphNode['type']): Partly[] {
    return this.#partly.filter(({ node, names }) => node.type === type && names(channel) && isOne(transportOf(node.meta?.['adapter']), transport));
  }

  /** The services what one takes gets to by what was read, itself among them. */
  #surelyFrom(service: string): ReadonlySet<string> {
    const known = this.#surely.get(service);
    if (known !== undefined) return known;
    const seen = new Set([service]);
    // What is added while it is walked is walked too.
    for (const at of seen) for (const next of this.#next.get(at)?.keys() ?? []) seen.add(next);
    this.#surely.set(service, seen);
    return seen;
  }

  /** The services it may get to by any step, itself among them. */
  #perhapsFrom({ service, isByOther }: Omit<Taker, 'marks'>): ReadonlyMap<string, Reached> {
    const start: Reached = { service, isByOwn: isByOther !== true, marks: NO_MARKS };
    const key = reachedKey(service, start.isByOwn);
    const known = this.#perhaps.get(key);
    if (known !== undefined) return known;
    const seen = new Map([[key, start]]);
    // Whoever writes a table, the same services read it: one that was walked brings nothing more.
    const walked = new Set<ReadonlySet<string>>();
    for (const at of seen.values()) {
      for (const step of this.#stepsFrom(at)) {
        // By a transport it has it can hand on all that it can otherwise.
        const [to, own] = [reachedKey(step.service, step.isByOwn), reachedKey(step.service, true)];
        if (!seen.has(to) && !seen.has(own)) seen.set(to, { ...step, before: at });
      }
      for (const { readers } of this.#tables.get(at.service) ?? []) {
        if (walked.has(readers)) continue;
        walked.add(readers);
        for (const reader of readers) {
          const to = reachedKey(reader, false);
          if (!seen.has(to) && !seen.has(reachedKey(reader, true))) seen.set(to, { service: reader, isByOwn: false, marks: () => this.tablesTo(at.service, reader), before: at });
        }
      }
    }
    this.#perhaps.set(key, seen);
    return seen;
  }

  /**
   * Every step there may be from a service but for those by a table alone, that
   * by a transport it has before any other to the same. What it sends itself
   * brings it nothing new.
   */
  #stepsFrom({ service, isByOwn }: Reached): readonly Step[] {
    const key = reachedKey(service, isByOwn);
    const known = this.#stepsOf.get(key);
    if (known !== undefined) return known;
    const { givesUnread, givesAny } = this.#of(service);
    // One that sends nothing unread gets by what is not read only to one that takes something unread.
    const isOpen = givesUnread.size > 0 || givesAny.length > 0 || this.#asksAnyone.has(service);
    const others = isOpen ? this.#services.keys() : this.#taking().map(([each]) => each);
    const readers = new Set((this.#tables.get(service) ?? []).flatMap((table) => [...table.readers]));
    const all = new Set([...(this.#next.get(service)?.keys() ?? []), ...others]);
    all.delete(service);
    const steps = [...all].flatMap((to) => this.#steps({ service, isByOwn }, to, readers.has(to)).map((step): Step => ({ ...step, service: to })));
    this.#stepsOf.set(key, steps);
    return steps;
  }

  /** The steps there may be from one service to another, with what was not read of each: nothing where it was read. */
  #steps(from: Pick<Reached, 'service' | 'isByOwn'>, to: string, isByTable: boolean): Omit<Step, 'service'>[] {
    const read = this.#next.get(from.service)?.get(to);
    if (read === true) return [{ isByOwn: true, marks: NO_MARKS }];
    const { gives, givesUnread, givesAny } = this.#of(from.service);
    const { takes, takesUnread, takesAny } = this.#of(to);
    const taken = [...takes, ...takesUnread.keys()];
    const given = [...gives, ...givesUnread.keys()];
    const own = new Set([...on(givesUnread, taken), ...on(takesUnread, given), ...(from.isByOwn && taken.length > 0 ? givesAny : [])]);
    const other = read === false ? [] : [...(this.#asksAnyone.get(from.service) ?? []), ...(given.length > 0 ? takesAny : [])];
    const isByRow = read !== false && isByTable;
    return [
      ...(own.size === 0 ? [] : [{ isByOwn: true, marks: () => [...own] }]),
      ...(read === undefined && other.length === 0 && !isByRow ? [] : [{ isByOwn: false, marks: isByRow ? lazily(() => [...other, ...this.tablesTo(from.service, to)]) : () => other }]),
    ];
  }

  #of(service: string): Said {
    const known = this.#services.get(service);
    if (known !== undefined) return known;
    const said: Said = { gives: new Set(), givesUnread: new Map(), takes: new Set(), takesUnread: new Map(), has: new Set(), givesAny: [], takesAny: [] };
    this.#services.set(service, said);
    return said;
  }

  /** Which tables one service writes and another reads under the same name, each at the first place it is written. */
  #rows(nodes: ReadonlyMap<string, GraphNode>, edges: ReadonlyMap<string, GraphEdge>): void {
    const tables = new Map<string, { readonly name: string; readonly writers: Map<string, GraphNode>; readonly readers: Set<string> }>();
    for (const { type, from, to } of edges.values()) {
      const [query, table] = type === 'queries' ? [nodes.get(from), nodes.get(to)] : [];
      if (query === undefined || table?.type !== 'table') continue;
      const known = tables.get(table.label.toLowerCase()) ?? { name: table.label, writers: new Map<string, GraphNode>(), readers: new Set<string>() };
      tables.set(table.label.toLowerCase(), known);
      if (query.meta?.['op'] === 'read') known.readers.add(query.repo);
      if (query.meta?.['op'] === 'write' && !known.writers.has(query.repo)) known.writers.set(query.repo, query);
    }
    for (const { name, writers, readers } of tables.values()) {
      for (const [writer, query] of writers) {
        if ([...readers].every((reader) => reader === writer)) continue;
        const written = this.#tables.get(writer) ?? [];
        written.push({ name, query, readers });
        this.#tables.set(writer, written);
      }
    }
  }

  #anything(mark: Mark): void {
    const { givesUnread, takesUnread } = this.#of(mark.service);
    put(givesUnread, undefined, mark);
    put(takesUnread, undefined, mark);
  }

  #hands(from: string, to: string, isByOwn: boolean): void {
    if (from === to) return;
    const known: Handed = this.#next.get(from) ?? new Map();
    known.set(to, isByOwn || known.get(to) === true);
    this.#next.set(from, known);
  }

  /** What is read of the ends and the requests of every service; gives the ends drawn on a channel. */
  #ends(nodes: ReadonlyMap<string, GraphNode>, edges: ReadonlyMap<string, GraphEdge>): ReadonlyMap<string, boolean> {
    const joined = new Map<string, boolean>();
    const leaves = new Set<string>();
    const channels = new Map<string, { readonly from: GraphNode[]; readonly to: GraphNode[] }>();
    const endsOf = (channel: string): { readonly from: GraphNode[]; readonly to: GraphNode[] } => {
      const known = channels.get(channel) ?? { from: [], to: [] };
      channels.set(channel, known);
      return known;
    };
    for (const edge of edges.values()) {
      const end = edge.type === 'emits' ? edge.from : edge.type === 'consumes' ? edge.to : undefined;
      if (end !== undefined) {
        const node = nodes.get(end);
        if (node === undefined) continue;
        joined.set(end, (joined.get(end) ?? true) && !isDefault(edge));
        const channel = edge.type === 'emits' ? edge.to : edge.from;
        const label = nodes.get(channel)?.label ?? '';
        if (label.includes(PART_UNREAD) && isBrokerEnd(node)) this.#partly.push({ node, names: familyOf(label), mark: markOf(node, `${edge.type === 'emits' ? 'a publish to' : 'a subscription to'} ${label}`) });
        if (edge.type === 'emits') endsOf(channel).from.push(node);
        else endsOf(channel).to.push(node);
        continue;
      }
      leaves.add(edge.from);
      const [from, to] = [nodes.get(edge.from), nodes.get(edge.to)];
      if (from !== undefined && to?.type === 'entry') this.#hands(from.repo, to.repo, false);
    }
    for (const node of nodes.values()) {
      if (node.type === 'http_out' || node.type === 'ui_api_call') {
        const isRead = leaves.has(node.id) || typeof node.meta?.['host'] === 'string';
        if (!isRead) this.#asksAnyone.set(node.repo, [...(this.#asksAnyone.get(node.repo) ?? []), markOf(node, 'a request to a service that was not read')]);
      }
      if (!isBrokerEnd(node)) continue;
      const said = this.#of(node.repo);
      const isPublish = node.type === 'producer';
      const transport = transportOf(node.meta?.['adapter']);
      (isPublish ? said.gives : said.takes).add(transport);
      // Drawn on no channel, its name was not read; drawn as a guess, it may be another.
      const isRead = joined.get(node.id) ?? (isPublish && leaves.has(node.id));
      if (!isRead || isTakingUnread(node)) this.#unread(node);
    }
    for (const { from, to } of channels.values()) {
      for (const publisher of from) {
        for (const consumer of to) {
          if (publisher.repo !== consumer.repo && isOne(transportOf(publisher.meta?.['adapter']), transportOf(consumer.meta?.['adapter']))) this.#hands(publisher.repo, consumer.repo, true);
        }
      }
    }
    return joined;
  }

  /**
   * What the rows say was not read. A row about an end drawn is about that end
   * and its transport; one about an end that is not may be of any transport,
   * and of either end.
   */
  #named(nodes: ReadonlyMap<string, GraphNode>, joined: ReadonlyMap<string, boolean>, rows: readonly Unresolved[]): void {
    const at = new Map<string, GraphNode[]>();
    for (const node of nodes.values()) {
      if (!isBrokerEnd(node)) continue;
      const place = placeOf(node.repo, node.file, node.line);
      at.set(place, [...(at.get(place) ?? []), node]);
    }
    const about = new Map<string, Unresolved[]>();
    for (const row of rows) {
      const { reason, service = '' } = row;
      const whole = SERVICE_UNREAD.get(reason);
      if (whole !== undefined) this.#anything(markAt(row, reason === 'broker-library-unread' && row.symbol !== undefined ? `${row.symbol}, whose messages are not read` : whole));
      else if (reason === 'queue-binding-unread') {
        const consumer = at.get(placeOf(service, row.file, row.line))?.find(({ type }) => type === 'consumer');
        this.#bindings.push({ queue: consumer?.meta?.[CONSUMED_QUEUE_META], mark: markAt(row, 'a binding of a queue that was not read') });
      } else if (NAME_UNREAD.has(reason) || TAKE_UNREAD.has(reason)) {
        const end = row.symbol === undefined ? undefined : nodes.get(row.symbol);
        if (isBrokerEnd(end)) this.#unread(end);
        else {
          const place = placeOf(service, row.file, row.line);
          about.set(place, [...(about.get(place) ?? []), row]);
        }
      }
    }
    for (const [place, said] of about) {
      const drawn = (at.get(place) ?? []).filter((node) => joined.get(node.id) !== true || isTakingUnread(node));
      // Its messages are read by name, and only what takes them was not found.
      const named = said.filter(({ reason }) => reason !== 'consumer-handler-unresolved' || !(at.get(place) ?? []).some((node) => node.type === 'consumer' && joined.has(node.id)));
      if (named.length <= drawn.length) {
        for (const node of drawn) this.#unread(node);
        continue;
      }
      for (const row of named) {
        if (TAKE_UNREAD.has(row.reason)) put(this.#of(row.service ?? '').takesUnread, undefined, markAt(row, TAKING_UNREAD));
        else this.#anything(markAt(row, 'a publish or a subscription whose channel was not read'));
      }
    }
  }

  #unread(node: GraphNode): void {
    const { givesUnread, takesUnread } = this.#of(node.repo);
    put(node.type === 'producer' ? givesUnread : takesUnread, transportOf(node.meta?.['adapter']), markOf(node));
  }
}

/** How many places a note names before it counts the rest. */
const MOST_PLACES = 3;

/** Each once, by where it is. */
const inOrder = (marks: readonly Mark[]): Mark[] => {
  const places = new Map<string, Map<string, Mark>>();
  for (const mark of marks) {
    const key = `${placeOf(mark.service, mark.file, mark.line)}\u0000${mark.what}`;
    places.set(key, (places.get(key) ?? new Map<string, Mark>()).set(mark.valuesMark ?? '', mark));
  }
  // Calls of one line that read alike but for their values are said once, and counted.
  const once = [...places.values()].map((alike) => [...alike.values()].reduce((said, each) => ({ ...said, count: said.count + each.count })));
  return once.sort((a, b) => cmp(a.service, b.service) || cmp(a.file ?? '', b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || cmp(a.what, b.what));
};

/** Each thing not read with its place, `orders (src/push.ts:4): redis.publish`; one that stands for others says how many. */
export const markedCalls = (marks: readonly Mark[], ofOthers = true): string[] =>
  inOrder(marks).map(({ service, file, line, what, count }) => `${service}${file === undefined || file === '' ? '' : ` (${file}:${line ?? 0})`}: ${what}${ofOthers && count > 1 ? `, and ${count - 1} more alike` : ''}`);

/** The things not read, by where they are: the first of them, and how many more. */
export const markedPlaces = (marks: readonly Mark[]): string => {
  const named = markedCalls(marks, false).slice(0, MOST_PLACES);
  const more = inOrder(marks).reduce((sum, { count }) => sum + count, 0) - named.length;
  return named.join('; ') + (more > 0 ? `; and ${more} more` : '');
};
