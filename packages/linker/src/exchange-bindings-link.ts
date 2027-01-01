import {
  CONSUMED_QUEUE_META,
  EXCHANGE_UNDECLARED_BESIDE_META,
  EXCHANGE_UNDECLARED_META,
  exchangeFactsOf,
  FANOUT_VIA,
  guessMarksOf,
  makeChannelId,
  metaOfMarks,
  SUBSCRIBED_PATTERN_META,
  TAKES_UNREAD_META,
  undeclaredBindingsOf,
  UNREAD_PART,
  isSubscriptionPattern,
  type DeclaredExchange,
  type ExchangeFacts,
  type ExchangeRouteOf,
  type GraphEdge,
  type GraphNode,
  type KeySpelling,
  type RecordedQueueBinding,
  type SegmentsPattern,
  type Unresolved,
} from '@flowatlas/core';
import { cmp, edgeKey } from './order.js';

/**
 * Joins what a broker routing through exchanges does across services (R201).
 *
 * A reader reads, inside one repository, the type an exchange is declared
 * with and the bindings of a queue to an exchange (P411, P417), and keeps
 * both on the repository's node (`EXCHANGE_FACTS_META`). Both are the
 * broker's, not the repository's: a setup service declares the exchange and
 * binds the queue, a worker consumes the queue, a publisher declares the
 * exchange it publishes to. Read here, where every service is:
 *
 * - A binding read in service A of a queue a consumer in service B reads by
 *   its name joins that consumer to what the binding routes, read by the
 *   exchange's type exactly as the reader reads a binding in one repository:
 *   on a topic exchange a pattern scoped to the exchange, drawn on
 *   `<key> (exchange <name>)`; on a direct one the key; on a fanout one every
 *   publish to the exchange; on a headers one the key, with a row. The edge's
 *   `binding` says the service and the place it was read at. Every service's
 *   bindings of the queue apply, as they do on the broker; the consumer's own
 *   were joined by its reader already.
 * - A binding (a decorator's, or a queue's) on an exchange its own service
 *   declares nowhere was read as a guess: its key a name, and a pattern only
 *   heuristically (`EXCHANGE_UNDECLARED_META`). Where other services declare
 *   the exchange with one type, the guess is taken back and the key read by
 *   that type; where they disagree, or a type is not read, the guess stays,
 *   its reason now saying so. A service's own declaration always wins for its
 *   own bindings. Taking a guess back takes back what the guess drew alone:
 *   an edge another reading drew too stays as that reading drew it (R208).
 * - A queue's binding whose key is not read, on such an exchange, joined
 *   nothing in its reader (R208). Where the other services declare the
 *   exchange fanout the key does not matter: the consumer is joined to every
 *   publish to it and the reader's row taken back; on any other type its row
 *   stays, saying the type and who declares it.
 *
 * The same broker is assumed, as the linker assumes it for a channel's name;
 * each join says where the fact it rests on was read, in a note row.
 * Runs before the patterns are joined, so the patterns drawn here are joined
 * as any reader's are.
 */

/** What is read of an exchange's type for one binding: the route, or why it is a guess. */
type TypeRead =
  | { readonly route: ExchangeRouteOf; readonly type: string; readonly services: readonly string[] }
  | { readonly why: string };

/** One channel a binding's key is drawn on, and the pattern where the key is one. */
interface Reading {
  readonly name: string;
  readonly pattern?: SegmentsPattern;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The address a key names on its exchange: the key, or the exchange itself where the key is empty (P411). */
const keyAddress = (key: string, exchange: string | null): string | undefined => {
  if (key.trim() !== '') return key;
  return exchange !== null && exchange.trim() !== '' ? exchange : undefined;
};

/** The channel a pattern on an exchange of a known type is drawn on, as the reader names it (P411). */
const boundName = (key: string, exchange: string): string => `${key} (exchange ${exchange})`;

/** A key in a transport's spelling as a pattern, where a whole word of it is a wildcard. */
const patternOf = (spelling: KeySpelling, text: string, exchange: string | null, assumed?: string): SegmentsPattern | undefined => {
  if (text.includes(UNREAD_PART)) return undefined;
  const wildcard = text.split(spelling.delimiter).some((word) => word === spelling.one || word === spelling.many);
  if (!wildcard) return undefined;
  return {
    kind: 'segments',
    text,
    delimiter: spelling.delimiter,
    one: spelling.one,
    ...(spelling.many === undefined ? {} : { many: spelling.many }),
    manyAt: spelling.manyAt,
    manyMayBeEmpty: spelling.manyMayBeEmpty,
    ...(spelling.hiddenFirst === undefined ? {} : { hiddenFirst: spelling.hiddenFirst }),
    scope: { adapter: spelling.adapter, ...(exchange === null ? {} : { exchange }) },
    ...(assumed === undefined ? {} : { assumed }),
  };
};

/**
 * What one binding's key is read as (P411), by its exchange's type: the
 * channels it is drawn on. A guess keeps the key's own channel, a pattern
 * only where a word is a wildcard, saying why.
 */
export const readingsOf = (spelling: KeySpelling, key: string, exchange: string | null, read: TypeRead): Reading[] => {
  if (exchange !== null && 'route' in read && read.route === 'every') {
    const every = spelling.many ?? spelling.one;
    return [
      {
        name: boundName(every, exchange),
        pattern: {
          kind: 'segments',
          text: every,
          delimiter: spelling.delimiter,
          one: spelling.one,
          many: every,
          manyAt: 'anywhere',
          manyMayBeEmpty: true,
          scope: { adapter: spelling.adapter, exchange },
          via: FANOUT_VIA,
        },
      },
    ];
  }
  const address = keyAddress(key, exchange);
  if (address === undefined) return [];
  if (!('route' in read)) {
    const pattern = patternOf(spelling, address, exchange, read.why);
    return [{ name: address, ...(pattern === undefined ? {} : { pattern }) }];
  }
  if (read.route !== 'pattern' || exchange === null) return [{ name: address }];
  const pattern = patternOf(spelling, address, exchange);
  return [pattern === undefined ? { name: address } : { name: boundName(address, exchange), pattern }];
};

/** The services named in a sentence: `a`, `a and b`, `a, b and c`. */
const listed = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The facts every service's reader kept, by service. */
const factsByService = (nodes: Map<string, GraphNode>): Map<string, ExchangeFacts> => {
  const facts = new Map<string, ExchangeFacts>();
  for (const node of [...nodes.values()].sort((a, b) => cmp(a.id, b.id))) {
    if (node.type !== 'repo') continue;
    const found = exchangeFactsOf(node.meta);
    if (found !== undefined) facts.set(node.repo, found);
  }
  return facts;
};

/**
 * `readerRows` are the readers' rows: a row about a key not read on an
 * exchange declared nowhere in its service is taken back where the exchange
 * is fanout, and says the type another service declares it with otherwise (R208).
 */
export const joinExchangeBindings = (nodes: Map<string, GraphNode>, edges: Map<string, GraphEdge>, readerRows: Unresolved[] = []): Unresolved[] => {
  const facts = factsByService(nodes);
  if (facts.size === 0) return [];
  const services = [...facts.keys()].sort(cmp);

  const spellingOf = (adapter: string): KeySpelling | undefined => {
    for (const service of services) {
      const found = facts.get(service)?.spellings?.find((each) => each.adapter === adapter);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const declaredIn = (service: string, adapter: string, exchange: string): DeclaredExchange | undefined =>
    facts.get(service)?.exchanges?.find((each) => each.adapter === adapter && each.exchange === exchange);

  /** A service's own declaration of an exchange, read as the reader reads it. */
  const ownType = (service: string, adapter: string, exchange: string): TypeRead | undefined => {
    const declared = declaredIn(service, adapter, exchange);
    if (declared === undefined) return undefined;
    if (declared.type === undefined) return { why: `the type of the exchange ${exchange} is not read: ${declared.why ?? 'no type is written'}` };
    if (declared.route === undefined) return { why: `the exchange ${exchange} is of the type ${declared.type}, which routes in a way this does not read` };
    return { route: declared.route, type: declared.type, services: [service] };
  };

  /**
   * The type the services other than `besides` declare an exchange with: one
   * type every one of them agrees on and reads, else why it is a guess.
   * Undefined where none of them declares it.
   */
  const othersType = (adapter: string, exchange: string, besides: ReadonlySet<string>, own: string): TypeRead | undefined => {
    const declarations = services.flatMap((service) => {
      if (besides.has(service)) return [];
      const declared = declaredIn(service, adapter, exchange);
      return declared === undefined ? [] : [{ service, declared }];
    });
    if (declarations.length === 0) return undefined;
    const unread = declarations.find((each) => each.declared.type === undefined);
    if (unread !== undefined) {
      return { why: `the type of the exchange ${exchange} is not read: ${own} declares it nowhere, and ${unread.service} declares it so that ${unread.declared.why ?? 'no type is written'}` };
    }
    const types = [...new Set(declarations.map((each) => each.declared.type!))].sort(cmp);
    if (types.length > 1) {
      const said = types.map((type) => `${type} in ${listed(declarations.filter((each) => each.declared.type === type).map((each) => each.service))}`);
      return { why: `the type of the exchange ${exchange} is not read: ${own} declares it nowhere, and it is declared as ${listed(said)}` };
    }
    const [first] = declarations;
    if (first?.declared.route === undefined) return { why: `the exchange ${exchange} is of the type ${types[0]}, which routes in a way this does not read` };
    return { route: first.declared.route, type: first.declared.type!, services: declarations.map((each) => each.service) };
  };

  const rows: Unresolved[] = [];
  const rowAt = (consumer: GraphNode, row: Pick<Unresolved, 'reason' | 'message' | 'hint'> & { meta?: Record<string, unknown> }): void => {
    rows.push({
      service: consumer.repo,
      file: consumer.file ?? '',
      line: consumer.line ?? 0,
      level: 'info',
      symbol: consumer.label,
      ...(typeof consumer.meta?.['adapter'] === 'string' ? { adapter: consumer.meta['adapter'] } : {}),
      ...row,
    });
  };
  const headersRow = (consumer: GraphNode, exchange: string): void =>
    rowAt(consumer, {
      reason: 'exchange-by-headers',
      message: `${consumer.label} is bound on the exchange ${exchange}, which routes by the message's headers: it is joined by its key as written.`,
      hint: "Which messages reach the handler is decided by the headers a publish sets and the binding's arguments, not by the key; check them where the join matters.",
    });

  /**
   * Draws one reading of a binding onto a consumer: its channel, where none
   * is, and the edge, where none is. With `merge`, an edge another reading
   * drew already takes what this one says that it does not (R208), a guess
   * on it kept apart as the reader keeps one.
   */
  const draw = (consumer: GraphNode, spelling: KeySpelling, reading: Reading, meta: Record<string, unknown>, merge = false): boolean => {
    let id: string;
    try {
      id = makeChannelId(reading.name);
    } catch {
      return false;
    }
    const adapter = spelling.adapter;
    const known = nodes.get(id);
    if (known === undefined) {
      nodes.set(id, {
        id,
        type: 'channel',
        label: reading.name,
        repo: consumer.repo,
        ...(consumer.file === undefined ? {} : { file: consumer.file }),
        ...(consumer.line === undefined ? {} : { line: consumer.line }),
        meta: { channelKind: spelling.channelKind, adapters: [adapter], ...(reading.pattern === undefined ? {} : { [SUBSCRIBED_PATTERN_META]: reading.pattern }) },
      });
    } else {
      const adapters = Array.isArray(known.meta?.['adapters']) ? (known.meta['adapters'] as string[]) : [];
      known.meta = {
        ...known.meta,
        ...(adapters.includes(adapter) ? {} : { adapters: [...adapters, adapter] }),
        ...(reading.pattern === undefined || known.meta?.[SUBSCRIBED_PATTERN_META] !== undefined ? {} : { [SUBSCRIBED_PATTERN_META]: reading.pattern }),
      };
    }
    const edge: GraphEdge = {
      from: id,
      to: consumer.id,
      type: 'consumes',
      confidence: 'static',
      ...(consumer.file === undefined ? {} : { file: consumer.file }),
      ...(consumer.line === undefined ? {} : { line: consumer.line }),
      meta: { ...(reading.pattern === undefined ? {} : { [SUBSCRIBED_PATTERN_META]: reading.pattern }), ...meta },
    };
    const existing = edges.get(edgeKey(edge));
    if (existing !== undefined) {
      if (!merge) return false;
      const before = existing.meta ?? {};
      const marks = guessMarksOf(before);
      const guess = edge.meta?.[EXCHANGE_UNDECLARED_META];
      const kept = before[EXCHANGE_UNDECLARED_BESIDE_META];
      const beside = isObject(kept) ? kept : undefined;
      if (typeof guess === 'string') {
        // A guess onto an edge another reading drew: that reading kept beside
        // it (R208). Onto one another guess drew: a mark of its own (R212).
        if (marks.length === 0) existing.meta = { ...edge.meta, ...before, [EXCHANGE_UNDECLARED_BESIDE_META]: before };
        else if (!marks.some((mark) => mark.exchange === guess)) existing.meta = metaOfMarks([...marks, { exchange: guess, meta: edge.meta ?? {} }], beside);
        return false;
      }
      // A reading that is no guess onto an edge a guess holds is kept beside
      // it, so that taking the guess back leaves the edge as this drew it (R212).
      existing.meta = marks.length === 0 ? { ...edge.meta, ...before } : metaOfMarks(marks, { ...edge.meta, ...beside });
      return false;
    }
    edges.set(edgeKey(edge), edge);
    return true;
  };

  /**
   * The channels a guess was drawn on, once the guess is taken back: gone
   * where nothing else touches them, else no longer marked with the guessed
   * pattern where no edge onto them is by a pattern any more.
   */
  const tidy = (channels: ReadonlySet<string>): void => {
    if (channels.size === 0) return;
    const touched = new Map<string, GraphEdge[]>();
    for (const edge of edges.values()) {
      for (const end of [edge.from, edge.to]) if (channels.has(end)) touched.set(end, [...(touched.get(end) ?? []), edge]);
    }
    for (const id of channels) {
      const channel = nodes.get(id);
      if (channel === undefined) continue;
      const at = touched.get(id) ?? [];
      if (at.length === 0) {
        nodes.delete(id);
        continue;
      }
      const mark = channel.meta?.[SUBSCRIBED_PATTERN_META];
      const byPattern = at.some((edge) => edge.type === 'consumes' && edge.meta?.[SUBSCRIBED_PATTERN_META] !== undefined);
      if (isSubscriptionPattern(mark) && mark.assumed !== undefined && !byPattern) {
        const { [SUBSCRIBED_PATTERN_META]: _gone, ...rest } = channel.meta ?? {};
        channel.meta = rest;
      }
    }
  };

  /** A consumer's exchange or exchanges, with `exchanges` beside its own; null where none is read and one is not (P417, R201). */
  const withExchanges = (consumer: GraphNode, exchanges: ReadonlySet<string>, exchangeUnread: boolean): void => {
    const own = consumer.meta?.['exchange'];
    const owned = Array.isArray(consumer.meta?.['exchanges']) ? (consumer.meta['exchanges'] as string[]) : typeof own === 'string' ? [own] : [];
    const all = [...new Set([...owned, ...exchanges])].sort(cmp);
    const { exchange: _one, exchanges: _many, ...meta } = consumer.meta ?? {};
    consumer.meta =
      all.length === 0
        ? exchangeUnread || own === null
          ? { ...meta, exchange: null }
          : meta
        : all.length === 1
          ? { ...meta, exchange: all[0] }
          : { ...meta, exchanges: all };
  };

  /** The reader's row about a binding it read no key of, on an exchange its service declares nowhere (R208): its index, or -1. */
  const keyUnreadRowOf = (consumer: GraphNode, exchange: string, at: string | undefined): number =>
    at === undefined
      ? -1
      : readerRows.findIndex(
          (row) =>
            row.reason === 'queue-binding-unread' &&
            (row.service ?? consumer.repo) === consumer.repo &&
            row.meta?.['consumer'] === consumer.id &&
            row.meta[EXCHANGE_UNDECLARED_META] === exchange &&
            row.meta['at'] === at,
        );

  const consumers = [...nodes.values()].filter((node) => node.type === 'consumer' && typeof node.meta?.['adapter'] === 'string').sort((a, b) => cmp(a.id, b.id));

  // A binding read as a guess on an exchange its service declares nowhere,
  // read by the type the other services declare it with.
  for (const consumer of consumers) {
    const guessed = undeclaredBindingsOf(consumer.meta);
    if (guessed.length === 0) continue;
    const adapter = consumer.meta!['adapter'] as string;
    const spelling = spellingOf(adapter);
    if (spelling === undefined) continue;
    const settled: string[] = [];
    const fanned = new Set<string>();
    for (const exchange of [...new Set(guessed.map((each) => each.exchange))].sort(cmp)) {
      const read = othersType(adapter, exchange, new Set([consumer.repo]), consumer.repo);
      if (read === undefined) continue;
      const every = 'route' in read && read.route === 'every';
      // Only what the guess drew is taken back: an edge another reading drew
      // too stays, as that reading drew it (R208), and one another guess drew
      // too keeps that guess's mark (R212).
      const left = new Set<string>();
      for (const [key, edge] of edges) {
        if (edge.type !== 'consumes' || edge.to !== consumer.id) continue;
        const marks = guessMarksOf(edge.meta);
        if (!marks.some((mark) => mark.exchange === exchange)) continue;
        left.add(edge.from);
        const kept = edge.meta?.[EXCHANGE_UNDECLARED_BESIDE_META];
        const beside = isObject(kept) ? kept : undefined;
        const others = marks.filter((mark) => mark.exchange !== exchange);
        if (others.length === 0 && beside === undefined) {
          edges.delete(key);
          continue;
        }
        const { meta: _guessed, ...rest } = edge;
        const meta = metaOfMarks(others, beside);
        edges.set(key, meta === undefined ? rest : { ...rest, meta });
      }
      tidy(left);
      let keyed = false;
      for (const binding of guessed.filter((each) => each.exchange === exchange)) {
        // A key not read (R208): every publish where the exchange is fanout, else nothing, its row saying why.
        if (binding.key === null) {
          const index = keyUnreadRowOf(consumer, exchange, binding.at);
          if (every) {
            for (const reading of readingsOf(spelling, '', exchange, read)) {
              draw(consumer, spelling, reading, { ...(binding.queue === undefined ? {} : { binding: { queue: binding.queue, exchange } }), exchangeDeclaredIn: read.services }, true);
            }
            fanned.add(exchange);
            if (index >= 0) readerRows.splice(index, 1);
            continue;
          }
          const row = readerRows[index];
          if (row === undefined) continue;
          readerRows[index] =
            'route' in read
              ? {
                  ...row,
                  message: `${row.message}; ${exchange} is a ${read.type} exchange, as ${listed(read.services)} declare${read.services.length === 1 ? 's' : ''} it, so the key decides what reaches the queue`,
                  meta: { ...row.meta, type: read.type, declaredIn: [...read.services] },
                }
              : { ...row, message: `${row.message}; ${read.why}` };
          continue;
        }
        keyed = true;
        for (const reading of readingsOf(spelling, binding.key, exchange, read)) {
          draw(
            consumer,
            spelling,
            reading,
            {
              ...(binding.queue === undefined ? {} : { binding: { queue: binding.queue, exchange, ...(every ? {} : { key: binding.key }) } }),
              ...('route' in read ? { exchangeDeclaredIn: read.services } : { [EXCHANGE_UNDECLARED_META]: exchange }),
            },
            true,
          );
        }
      }
      if (!('route' in read)) continue;
      settled.push(exchange);
      // A key not read on an exchange whose key decides is said in its own row alone.
      if (!keyed && !every) continue;
      if (read.route === 'headers') headersRow(consumer, exchange);
      rowAt(consumer, {
        reason: 'exchange-type-in-another-service',
        message:
          `${consumer.label} is bound on the exchange ${exchange}, which ${consumer.repo} declares nowhere; ` +
          `it is read as ${read.type}, as ${listed(read.services)} declare${read.services.length === 1 ? 's' : ''} it, the same broker assumed`,
        hint: 'An exchange is the broker\'s, so its type is taken from the service that declares it. Declare the exchange in this service too, with the same type, if the two may run against different brokers.',
        meta: { exchange, type: read.type, declaredIn: [...read.services] },
      });
    }
    if (settled.length > 0) {
      const rest = guessed.filter((each) => !settled.includes(each.exchange));
      const { [EXCHANGE_UNDECLARED_META]: _settled, ...meta } = consumer.meta ?? {};
      consumer.meta = rest.length === 0 ? meta : { ...meta, [EXCHANGE_UNDECLARED_META]: rest };
    }
    if (fanned.size > 0) withExchanges(consumer, fanned, false);
    // What comes by a key not read is not known, but where the exchange sends everything.
    if (guessed.some(({ key, exchange }) => key === null && !fanned.has(exchange))) consumer.meta = { ...consumer.meta, [TAKES_UNREAD_META]: true };
  }

  // A consumer of a queue joined to the bindings of the queue read in other services.
  const bindingsOf = new Map<string, Array<{ service: string; binding: RecordedQueueBinding }>>();
  for (const service of services) {
    for (const binding of facts.get(service)?.bindings ?? []) {
      const key = `${binding.adapter} ${binding.queue}`;
      bindingsOf.set(key, [...(bindingsOf.get(key) ?? []), { service, binding }]);
    }
  }
  for (const consumer of consumers) {
    const queue = consumer.meta?.[CONSUMED_QUEUE_META];
    if (typeof queue !== 'string') continue;
    const adapter = consumer.meta!['adapter'] as string;
    const found = (bindingsOf.get(`${adapter} ${queue}`) ?? [])
      .filter((each) => each.service !== consumer.repo)
      .sort((a, b) => cmp(a.service, b.service) || cmp(a.binding.file, b.binding.file) || a.binding.line - b.binding.line);
    if (found.length === 0) continue;
    const spelling = spellingOf(adapter);
    if (spelling === undefined) continue;
    const exchanges = new Set<string>();
    let exchangeUnread = false;
    const joined: Array<{ service: string; place: string }> = [];
    for (const { service, binding } of found) {
      const place = `${binding.file}:${binding.line} in ${service}`;
      const unread = (what: string): void =>
        rowAt(consumer, {
          reason: 'queue-binding-unread',
          message: `${consumer.label} consumes the queue ${queue}, which ${place} binds ${what}`,
          hint: "Write the binding's exchange and key as literals or consts, so what the binding routes to the queue is read by the exchange's type.",
        });
      const at = { queue, service, file: binding.file, line: binding.line };
      if (binding.exchange === null) {
        if (binding.key === null) {
          unread(`on the exchange ${binding.exchangeText} by the key ${binding.keyText}, neither of which is read: it is joined to nothing`);
          continue;
        }
        exchangeUnread = true;
        unread(`on the exchange ${binding.exchangeText}, which is not read: its key is joined as a name, and as a pattern only as a guess`);
        const read = { why: `the exchange the queue ${queue} is bound on in ${service} (${binding.exchangeText}) is not read` };
        let drew = false;
        for (const reading of readingsOf(spelling, binding.key, null, read)) drew = draw(consumer, spelling, reading, { binding: { ...at, key: binding.key } }) || drew;
        if (drew) joined.push({ service, place });
        continue;
      }
      const exchange = binding.exchange;
      const read: TypeRead = ownType(service, adapter, exchange) ??
        ownType(consumer.repo, adapter, exchange) ??
        othersType(adapter, exchange, new Set([service, consumer.repo]), service) ?? {
          why: `the type of the exchange ${exchange} is not read: it is declared nowhere in the configured services`,
        };
      const every = 'route' in read && read.route === 'every';
      if (!every && binding.key === null) {
        unread(`on the exchange ${exchange} by the key ${binding.keyText}, which is not read: it is joined to nothing`);
        continue;
      }
      exchanges.add(exchange);
      if ('route' in read && read.route === 'headers') headersRow(consumer, exchange);
      let drew = false;
      for (const reading of readingsOf(spelling, binding.key ?? '', exchange, read)) {
        drew =
          draw(consumer, spelling, reading, {
            binding: { ...at, exchange, ...(every || binding.key === null ? {} : { key: binding.key }) },
            ...('route' in read && !read.services.includes(service) ? { exchangeDeclaredIn: read.services } : {}),
          }) || drew;
      }
      if (drew) joined.push({ service, place });
    }
    withExchanges(consumer, exchanges, exchangeUnread);
    if (joined.length === 0) continue;
    const bound = [...new Set(joined.map((each) => each.service))];
    rowAt(consumer, {
      reason: 'queue-bound-in-another-service',
      message:
        `${consumer.label} consumes the queue ${queue}, which ${listed(bound)} bind${bound.length === 1 ? 's' : ''} ` +
        `(${joined.map((each) => each.place).join(', ')}): it is joined to what those bindings route, the same broker assumed`,
      hint: "A queue's bindings are the broker's, so a binding written in a setup or publishing service feeds the consumer of the queue wherever it is. Nothing to fix; the edges carry the binding and the service it was read in.",
      meta: { queue, boundIn: bound },
    });
  }
  return rows;
};
