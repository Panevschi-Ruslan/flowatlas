import {
  CONSUMED_QUEUE_META,
  EXCHANGE_UNDECLARED_BESIDE_META,
  EXCHANGE_FACTS_META,
  EXCHANGE_UNDECLARED_MARKS_META,
  EXCHANGE_UNDECLARED_META,
  guessMarksOf,
  SUBSCRIBED_PATTERN_META,
  takesUnread,
  type DeclaredExchange,
  type ExchangeFacts,
  type GraphEdge,
  type GraphNode,
  type KeySpelling,
  type RecordedQueueBinding,
  type SegmentsPattern,
  type Unresolved,
} from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { joinExchangeBindings, readingsOf } from './exchange-bindings-link.js';
import { edgeKey } from './order.js';
import { joinSubscribedPatterns } from './subscribed-pattern-link.js';

/**
 * A broker's exchanges and queue bindings joined across services (R201): a
 * binding read in one service feeds the consumer of its queue in another, and
 * a binding on an exchange its service declares nowhere is read by the type
 * another service declares it with. Graphs written by hand in the shape the
 * reader keeps; the transport is a made-up one spelled as a topic exchange is.
 */

const BUS = 'topic-bus';
const spelling: KeySpelling = { adapter: BUS, channelKind: 'exchange', delimiter: '.', one: '*', many: '#', manyAt: 'anywhere', manyMayBeEmpty: true };

const declared = (exchange: string, type?: string, route?: DeclaredExchange['route'], why?: string): DeclaredExchange => ({
  adapter: BUS,
  exchange,
  ...(type === undefined ? {} : { type }),
  ...(route === undefined ? {} : { route }),
  ...(why === undefined ? {} : { why }),
});
const bound = (queue: string, exchange: string | null, key: string | null, line = 5): RecordedQueueBinding => ({
  adapter: BUS,
  queue,
  exchange,
  exchangeText: exchange ?? 'settings.exchange',
  key,
  keyText: key ?? 'settings.key',
  file: 'src/main.ts',
  line,
});
const repo = (name: string, facts: ExchangeFacts): GraphNode => ({
  id: `repo:${name}`,
  type: 'repo',
  label: name,
  repo: name,
  meta: { [EXCHANGE_FACTS_META]: { spellings: [spelling], ...facts } },
});
const consumer = (name: string, meta: Record<string, unknown>, repoName = 'billing'): GraphNode => ({
  id: `consumer:${repoName}#src/worker.ts:Worker.${name}`,
  type: 'consumer',
  label: `Worker.${name}`,
  repo: repoName,
  file: 'src/worker.ts',
  line: 20,
  meta: { adapter: BUS, ...meta },
});
const channel = (name: string, repoName: string, meta: Record<string, unknown> = {}): GraphNode => ({
  id: `channel:${name}`,
  type: 'channel',
  label: name,
  repo: repoName,
  meta: { channelKind: 'exchange', adapters: [BUS], ...meta },
});
const producer = (name: string, exchange: string, repoName = 'shop'): GraphNode => ({
  id: `producer:${repoName}#src/main.ts:${name}`,
  type: 'producer',
  label: name,
  repo: repoName,
  meta: { adapter: BUS, exchange },
});
const edge = (from: GraphNode, type: 'emits' | 'consumes', to: GraphNode, meta?: Record<string, unknown>): GraphEdge => ({
  from: from.id,
  to: to.id,
  type,
  confidence: 'static',
  ...(meta === undefined ? {} : { meta }),
});

const run = (nodes: GraphNode[], given: GraphEdge[] = [], readerRows: Unresolved[] = []) => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = new Map(given.map((each) => [edgeKey(each), each]));
  const rows = joinExchangeBindings(byId, edges, readerRows);
  const into = (id: string) =>
    [...edges.values()]
      .filter((each) => each.type === 'consumes' && each.to === id)
      .map((each) => each.from)
      .sort();
  return { byId, edges, rows, into };
};

describe('a binding read in another service (R201)', () => {
  const setup = (bindings: RecordedQueueBinding[], exchanges: DeclaredExchange[] = []): GraphNode => repo('setup', { bindings, ...(exchanges.length === 0 ? {} : { exchanges }) });
  const shop = repo('shop', { exchanges: [declared('orders', 'topic', 'pattern'), declared('broadcasts', 'fanout', 'every')] });
  const onEvent = (): GraphNode => consumer('onEvent', { [CONSUMED_QUEUE_META]: 'billing.events' });

  it('joins the consumer of a queue to a pattern on a topic exchange another service declares, and the pattern to the publish it selects', () => {
    const worker = onEvent();
    const created = channel('order.created', 'shop');
    const publish = producer('orderCreated', 'orders');
    const { byId, edges, rows, into } = run([setup([bound('billing.events', 'orders', 'order.*')]), shop, worker, created, publish], [edge(publish, 'emits', created)]);
    expect(into(worker.id)).toEqual(['channel:order.* (exchange orders)']);
    const joined = edges.get(`channel:order.* (exchange orders) consumes ${worker.id}`);
    expect(joined?.meta?.['binding']).toEqual({ queue: 'billing.events', service: 'setup', file: 'src/main.ts', line: 5, exchange: 'orders', key: 'order.*' });
    expect(joined?.meta?.['exchangeDeclaredIn']).toEqual(['shop']);
    const pattern = joined?.meta?.[SUBSCRIBED_PATTERN_META] as SegmentsPattern;
    expect(pattern.scope).toEqual({ adapter: BUS, exchange: 'orders' });
    expect(pattern.assumed).toBeUndefined();
    expect(byId.get(worker.id)?.meta?.['exchange']).toBe('orders');
    expect(rows.map((row) => row.reason)).toEqual(['queue-bound-in-another-service']);
    expect(rows[0]?.message).toBe(
      'Worker.onEvent consumes the queue billing.events, which setup binds (src/main.ts:5 in setup): it is joined to what those bindings route, the same broker assumed',
    );
    // The pattern drawn here is joined as a reader's is.
    joinSubscribedPatterns(byId, edges);
    const selected = edges.get(`channel:order.created consumes ${worker.id}`);
    expect(selected?.confidence).toBe('static');
    expect(selected?.meta?.['via']).toBe('pattern');
  });

  it('reads a key on a direct exchange the binding service declares as a name, and every publish to a fanout one', () => {
    const worker = onEvent();
    const { byId, into } = run([
      setup([bound('billing.events', 'payments', 'payment.settled'), bound('billing.events', 'broadcasts', '')], [declared('payments', 'direct', 'exact')]),
      shop,
      worker,
    ]);
    expect(into(worker.id)).toEqual(['channel:# (exchange broadcasts)', 'channel:payment.settled']);
    expect((byId.get('channel:# (exchange broadcasts)')?.meta?.[SUBSCRIBED_PATTERN_META] as SegmentsPattern).via).toBe('fanout');
    expect(byId.get(worker.id)?.meta?.['exchanges']).toEqual(['broadcasts', 'payments']);
  });

  it("never puts the queue's own name on the exchange a binding names: a fan-out selects the publishes, not the queue", () => {
    const worker = consumer('onAudit', { [CONSUMED_QUEUE_META]: 'billing.audit' });
    const queue = channel('billing.audit', 'billing');
    const login = channel('audit.login', 'shop');
    const publish = producer('auditLogin', 'broadcasts');
    const { byId, edges } = run([setup([bound('billing.audit', 'broadcasts', '')]), shop, worker, queue, login, publish], [edge(queue, 'consumes', worker), edge(publish, 'emits', login)]);
    expect(byId.get(worker.id)?.meta?.['exchange']).toBe('broadcasts');
    joinSubscribedPatterns(byId, edges);
    expect(edges.get(`channel:audit.login consumes ${worker.id}`)?.meta?.['via']).toBe('fanout');
    expect(edges.get(`channel:billing.audit consumes ${worker.id}`)?.meta).toBeUndefined();
  });

  it('keeps a key on an exchange not read as a name and a guess, says so, and gives the consumer exchange: null', () => {
    const worker = onEvent();
    const { byId, rows, into, edges } = run([setup([bound('billing.events', null, 'refund.*'), bound('billing.events', null, null, 9)]), worker]);
    expect(into(worker.id)).toEqual(['channel:refund.*']);
    expect((edges.get(`channel:refund.* consumes ${worker.id}`)?.meta?.[SUBSCRIBED_PATTERN_META] as SegmentsPattern).assumed).toBe(
      'the exchange the queue billing.events is bound on in setup (settings.exchange) is not read',
    );
    expect(byId.get(worker.id)?.meta?.['exchange']).toBeNull();
    expect(rows.map((row) => `${row.reason}: ${row.message}`)).toEqual([
      'queue-binding-unread: Worker.onEvent consumes the queue billing.events, which src/main.ts:5 in setup binds on the exchange settings.exchange, which is not read: its key is joined as a name, and as a pattern only as a guess',
      'queue-binding-unread: Worker.onEvent consumes the queue billing.events, which src/main.ts:9 in setup binds on the exchange settings.exchange by the key settings.key, neither of which is read: it is joined to nothing',
      'queue-bound-in-another-service: Worker.onEvent consumes the queue billing.events, which setup binds (src/main.ts:5 in setup): it is joined to what those bindings route, the same broker assumed',
    ]);
  });

  it('reads a key on an exchange declared nowhere as a guess saying so, and a headers exchange with its row', () => {
    const worker = onEvent();
    const { rows, edges } = run([setup([bound('billing.events', 'stock', 'stock.*'), bound('billing.events', 'legacy', 'invoice.created')], [declared('legacy', 'headers', 'headers')]), worker]);
    expect((edges.get(`channel:stock.* consumes ${worker.id}`)?.meta?.[SUBSCRIBED_PATTERN_META] as SegmentsPattern).assumed).toBe(
      'the type of the exchange stock is not read: it is declared nowhere in the configured services',
    );
    expect(edges.has(`channel:invoice.created consumes ${worker.id}`)).toBe(true);
    expect(rows.map((row) => row.reason)).toEqual(['exchange-by-headers', 'queue-bound-in-another-service']);
  });

  it("leaves a binding of the consumer's own service to its reader, and a queue nobody else binds alone", () => {
    const worker = onEvent();
    const other = consumer('onOther', { [CONSUMED_QUEUE_META]: 'billing.other' });
    const { rows, into } = run([repo('billing', { bindings: [bound('billing.events', 'orders', 'order.*')] }), shop, worker, other]);
    expect(into(worker.id)).toEqual([]);
    expect(into(other.id)).toEqual([]);
    expect(rows).toEqual([]);
  });
});

describe('a binding on an exchange its service declares nowhere (R201)', () => {
  /** What the reader draws for `order.*` on `orders`, declared nowhere in billing: the key's own channel, a guess. */
  const guess: SegmentsPattern = {
    kind: 'segments',
    text: 'order.*',
    delimiter: '.',
    one: '*',
    many: '#',
    manyAt: 'anywhere',
    manyMayBeEmpty: true,
    scope: { adapter: BUS, exchange: 'orders' },
    assumed: 'the type of the exchange orders is not read: it is declared nowhere this reads',
  };
  const guessed = () => {
    const worker = consumer('onOrder', { exchange: 'orders', [EXCHANGE_UNDECLARED_META]: [{ exchange: 'orders', key: 'order.*' }] });
    const own = channel('order.*', 'billing', { [SUBSCRIBED_PATTERN_META]: guess });
    return { worker, own, edges: [edge(own, 'consumes', worker, { [SUBSCRIBED_PATTERN_META]: guess, [EXCHANGE_UNDECLARED_META]: 'orders' })] };
  };

  it('takes the guess back and reads the key by the type another service declares, saying so in a note', () => {
    const { worker, own, edges: given } = guessed();
    const { byId, rows, into, edges } = run([repo('billing', {}), repo('shop', { exchanges: [declared('orders', 'topic', 'pattern')] }), worker, own], given);
    expect(into(worker.id)).toEqual(['channel:order.* (exchange orders)']);
    expect(byId.has(own.id)).toBe(false);
    const joined = edges.get(`channel:order.* (exchange orders) consumes ${worker.id}`);
    expect((joined?.meta?.[SUBSCRIBED_PATTERN_META] as SegmentsPattern).assumed).toBeUndefined();
    expect(joined?.meta?.['exchangeDeclaredIn']).toEqual(['shop']);
    expect(byId.get(worker.id)?.meta?.[EXCHANGE_UNDECLARED_META]).toBeUndefined();
    expect(rows.map((row) => `${row.reason}: ${row.message}`)).toEqual([
      'exchange-type-in-another-service: Worker.onOrder is bound on the exchange orders, which billing declares nowhere; it is read as topic, as shop declares it, the same broker assumed',
    ]);
  });

  it('keeps a channel something else touches, without the guessed mark', () => {
    const { worker, own, edges: given } = guessed();
    const publish = producer('literal', 'orders');
    const { byId } = run([repo('billing', {}), repo('shop', { exchanges: [declared('orders', 'topic', 'pattern')] }), worker, own, publish], [...given, edge(publish, 'emits', own)]);
    expect(byId.has(own.id)).toBe(true);
    expect(byId.get(own.id)?.meta?.[SUBSCRIBED_PATTERN_META]).toBeUndefined();
  });

  it('keeps a guess where the other services disagree, its reason naming them', () => {
    const { worker, own, edges: given } = guessed();
    const { rows, edges } = run(
      [repo('billing', {}), repo('shop', { exchanges: [declared('orders', 'topic', 'pattern')] }), repo('stock', { exchanges: [declared('orders', 'direct', 'exact')] }), worker, own],
      given,
    );
    expect(rows).toEqual([]);
    const kept = edges.get(`channel:order.* consumes ${worker.id}`);
    expect((kept?.meta?.[SUBSCRIBED_PATTERN_META] as SegmentsPattern).assumed).toBe(
      'the type of the exchange orders is not read: billing declares it nowhere, and it is declared as direct in stock and topic in shop',
    );
    expect(kept?.meta?.[EXCHANGE_UNDECLARED_META]).toBe('orders');
  });

  it('leaves the guess as it is where no service declares the exchange', () => {
    const { worker, own, edges: given } = guessed();
    const { rows, edges } = run([repo('billing', {}), repo('shop', {}), worker, own], given);
    expect(rows).toEqual([]);
    expect(edges.get(`channel:order.* consumes ${worker.id}`)).toBe(given[0]);
  });
});

describe('a key not read, on an exchange its service declares nowhere (R208)', () => {
  /** What the reader keeps of `bindQueue('billing.wire', exchange, settings.key)` in billing: the binding with no key, and its row. */
  const unreadKey = (exchange: string) => {
    const worker = consumer('onWire', { [CONSUMED_QUEUE_META]: 'billing.wire', [EXCHANGE_UNDECLARED_META]: [{ exchange, key: null, keyText: 'settings.key', at: 'src/worker.ts:12', queue: 'billing.wire' }] });
    const row: Unresolved = {
      service: 'billing',
      file: 'src/worker.ts',
      line: 13,
      level: 'info',
      sites: 1,
      symbol: 'Worker.start',
      reason: 'queue-binding-unread',
      message: `Worker.start consumes the queue billing.wire, which src/worker.ts:12 binds on the exchange ${exchange} by the key settings.key, which is not read: it is joined to nothing`,
      meta: { [EXCHANGE_UNDECLARED_META]: exchange, at: 'src/worker.ts:12', consumer: worker.id },
    };
    // Another row of the same reason, about something else, which is left alone.
    const other: Unresolved = { ...row, message: 'Worker.start consumes the queue billing.lost, which is bound elsewhere', meta: { [EXCHANGE_UNDECLARED_META]: exchange, at: 'src/worker.ts:30', consumer: worker.id } };
    return { worker, readerRows: [other, row] };
  };
  const shop = repo('shop', { exchanges: [declared('broadcasts', 'fanout', 'every'), declared('orders', 'topic', 'pattern')] });

  it('joins the consumer to every publish to an exchange another service declares fanout, and takes the row back', () => {
    const { worker, readerRows } = unreadKey('broadcasts');
    const login = channel('audit.login', 'shop');
    const publish = producer('auditLogin', 'broadcasts');
    const { byId, edges, rows, into } = run([repo('billing', {}), shop, worker, login, publish], [edge(publish, 'emits', login)], readerRows);
    expect(into(worker.id)).toEqual(['channel:# (exchange broadcasts)']);
    const joined = edges.get(`channel:# (exchange broadcasts) consumes ${worker.id}`);
    expect(joined?.meta?.['binding']).toEqual({ queue: 'billing.wire', exchange: 'broadcasts' });
    expect(joined?.meta?.['exchangeDeclaredIn']).toEqual(['shop']);
    expect(byId.get(worker.id)?.meta?.['exchange']).toBe('broadcasts');
    expect(byId.get(worker.id)?.meta?.[EXCHANGE_UNDECLARED_META]).toBeUndefined();
    expect(takesUnread(byId.get(worker.id)!)).toBe(false);
    expect(readerRows.map((row) => row.message)).toEqual(['Worker.start consumes the queue billing.lost, which is bound elsewhere']);
    expect(rows.map((row) => `${row.reason}: ${row.message}`)).toEqual([
      'exchange-type-in-another-service: Worker.onWire is bound on the exchange broadcasts, which billing declares nowhere; it is read as fanout, as shop declares it, the same broker assumed',
    ]);
    joinSubscribedPatterns(byId, edges);
    expect(edges.get(`channel:audit.login consumes ${worker.id}`)?.meta?.['via']).toBe('fanout');
  });

  it('keeps the row on an exchange whose key decides, now saying the type and who declares it', () => {
    const { worker, readerRows } = unreadKey('orders');
    const { byId, rows, into } = run([repo('billing', {}), shop, worker], [], readerRows);
    expect(into(worker.id)).toEqual([]);
    expect(rows).toEqual([]);
    expect(readerRows[1]?.message).toBe(
      'Worker.start consumes the queue billing.wire, which src/worker.ts:12 binds on the exchange orders by the key settings.key, which is not read: it is joined to nothing; orders is a topic exchange, as shop declares it, so the key decides what reaches the queue',
    );
    expect(readerRows[1]?.meta).toMatchObject({ type: 'topic', declaredIn: ['shop'] });
    expect(takesUnread(byId.get(worker.id)!)).toBe(true);
    expect(readerRows[0]?.message).toBe('Worker.start consumes the queue billing.lost, which is bound elsewhere');
    expect(byId.get(worker.id)?.meta?.[EXCHANGE_UNDECLARED_META]).toBeUndefined();
  });

  it('keeps the row and the guess where the services disagree, and the row as it is where nobody declares the exchange', () => {
    const disagreeing = unreadKey('broadcasts');
    const stock = repo('stock', { exchanges: [declared('broadcasts', 'topic', 'pattern')] });
    const { byId, into } = run([repo('billing', {}), shop, stock, disagreeing.worker], [], disagreeing.readerRows);
    expect(into(disagreeing.worker.id)).toEqual([]);
    expect(disagreeing.readerRows[1]?.message).toMatch(
      /which is not read: it is joined to nothing; the type of the exchange broadcasts is not read: billing declares it nowhere, and it is declared as fanout in shop and topic in stock$/,
    );
    expect(byId.get(disagreeing.worker.id)?.meta?.[EXCHANGE_UNDECLARED_META]).toHaveLength(1);

    const nobody = unreadKey('broadcasts');
    const before = nobody.readerRows.map((row) => row.message);
    const alone = run([repo('billing', {}), repo('shop', {}), nobody.worker], [], nobody.readerRows);
    for (const [graph, { id }] of [[byId, disagreeing.worker], [alone.byId, nobody.worker]] as const) expect(takesUnread(graph.get(id)!)).toBe(true);
    expect(nobody.readerRows.map((row) => row.message)).toEqual(before);
  });
});

describe('taking a guess back takes back only what the guess drew (R208)', () => {
  /** `consume('billing.feed')` and `bindQueue('billing.feed', 'broadcasts', 'billing.feed')`, `broadcasts` declared nowhere in billing: one edge, two readings. */
  const shared = (beside: Record<string, unknown>) => {
    const worker = consumer('onFeed', { [CONSUMED_QUEUE_META]: 'billing.feed', [EXCHANGE_UNDECLARED_META]: [{ exchange: 'broadcasts', key: 'billing.feed', queue: 'billing.feed' }] });
    const queue = channel('billing.feed', 'billing');
    const both = edge(queue, 'consumes', worker, {
      binding: { queue: 'billing.feed', exchange: 'broadcasts', key: 'billing.feed' },
      [EXCHANGE_UNDECLARED_META]: 'broadcasts',
      [EXCHANGE_UNDECLARED_BESIDE_META]: beside,
    });
    return { worker, queue, both };
  };

  it("keeps an edge another reading drew too, as that reading drew it, beside the fan-out the guess becomes", () => {
    const { worker, queue, both } = shared({});
    const send = producer('feedItem', 'billing.feed');
    const { byId, edges, into } = run([repo('billing', {}), repo('shop', { exchanges: [declared('broadcasts', 'fanout', 'every')] }), worker, queue, send], [both, edge(send, 'emits', queue)]);
    expect(into(worker.id)).toEqual(['channel:# (exchange broadcasts)', 'channel:billing.feed']);
    const kept = edges.get(`channel:billing.feed consumes ${worker.id}`);
    expect(kept?.meta).toBeUndefined();
    expect(kept?.confidence).toBe('static');
    expect(byId.has(queue.id)).toBe(true);
  });

  it("keeps the other reading's meta, and adds what the key says once read by the type another service declares", () => {
    const { worker, queue, both } = shared({ binding: { queue: 'billing.feed', exchange: 'payments', key: 'billing.feed' } });
    const { edges, into } = run([repo('billing', {}), repo('shop', { exchanges: [declared('broadcasts', 'direct', 'exact')] }), worker, queue], [both]);
    expect(into(worker.id)).toEqual(['channel:billing.feed']);
    const kept = edges.get(`channel:billing.feed consumes ${worker.id}`);
    expect(kept?.meta?.['binding']).toEqual({ queue: 'billing.feed', exchange: 'payments', key: 'billing.feed' });
    expect(kept?.meta?.['exchangeDeclaredIn']).toEqual(['shop']);
    expect(kept?.meta?.[EXCHANGE_UNDECLARED_META]).toBeUndefined();
    expect(kept?.meta?.[EXCHANGE_UNDECLARED_BESIDE_META]).toBeUndefined();
  });

  it('still removes an edge only the guess drew', () => {
    const { worker, queue } = shared({});
    const alone = edge(queue, 'consumes', worker, { [EXCHANGE_UNDECLARED_META]: 'broadcasts' });
    const { byId, into } = run([repo('billing', {}), repo('shop', { exchanges: [declared('broadcasts', 'fanout', 'every')] }), worker, queue], [alone]);
    expect(into(worker.id)).toEqual(['channel:# (exchange broadcasts)']);
    expect(byId.has(queue.id)).toBe(false);
  });
});

describe('several guesses on one edge each keep their own mark (R212)', () => {
  /**
   * `bindQueue('billing.feed', 'alerts', 'billing.feed')` and the same on
   * `broadcasts`, neither declared in billing: one edge onto the queue's name,
   * a mark per guess, `alerts` first. `beside` is what another reading drew it
   * with, where one did.
   */
  const binding = (exchange: string) => ({ queue: 'billing.feed', exchange, key: 'billing.feed' });
  const mark = (exchange: string) => ({ exchange, meta: { binding: binding(exchange), [EXCHANGE_UNDECLARED_META]: exchange } });
  const twice = (beside?: Record<string, unknown>) => {
    const worker = consumer('onFeed', {
      [CONSUMED_QUEUE_META]: 'billing.feed',
      [EXCHANGE_UNDECLARED_META]: [
        { exchange: 'alerts', key: 'billing.feed', queue: 'billing.feed' },
        { exchange: 'broadcasts', key: 'billing.feed', queue: 'billing.feed' },
      ],
    });
    const queue = channel('billing.feed', 'billing');
    const both = edge(queue, 'consumes', worker, {
      binding: binding('alerts'),
      [EXCHANGE_UNDECLARED_META]: 'alerts',
      [EXCHANGE_UNDECLARED_MARKS_META]: [mark('alerts'), mark('broadcasts')],
      ...(beside === undefined ? {} : { [EXCHANGE_UNDECLARED_BESIDE_META]: beside }),
    });
    return { worker, queue, both };
  };
  const keptOn = (edges: Map<string, GraphEdge>, worker: GraphNode) => edges.get(`channel:billing.feed consumes ${worker.id}`);

  it('takes back the second guess first and keeps the first one’s mark, as it drew the edge', () => {
    const { worker, queue, both } = twice();
    const { edges, into, byId } = run([repo('billing', {}), repo('shop', { exchanges: [declared('broadcasts', 'fanout', 'every')] }), worker, queue], [both]);
    expect(into(worker.id)).toEqual(['channel:# (exchange broadcasts)', 'channel:billing.feed']);
    expect(keptOn(edges, worker)?.meta).toEqual({ binding: binding('alerts'), [EXCHANGE_UNDECLARED_META]: 'alerts' });
    expect(byId.get(worker.id)?.meta?.[EXCHANGE_UNDECLARED_META]).toEqual([{ exchange: 'alerts', key: 'billing.feed', queue: 'billing.feed' }]);
  });

  it('takes back the first guess and keeps the second one’s mark', () => {
    const { worker, queue, both } = twice();
    const { edges, into } = run([repo('billing', {}), repo('shop', { exchanges: [declared('alerts', 'fanout', 'every')] }), worker, queue], [both]);
    expect(into(worker.id)).toEqual(['channel:# (exchange alerts)', 'channel:billing.feed']);
    expect(keptOn(edges, worker)?.meta).toEqual({ binding: binding('broadcasts'), [EXCHANGE_UNDECLARED_META]: 'broadcasts' });
  });

  it('removes the edge once every guess is taken back and nothing else drew it, and keeps it where something did', () => {
    const declaredBoth = repo('shop', { exchanges: [declared('alerts', 'fanout', 'every'), declared('broadcasts', 'fanout', 'every')] });
    const alone = twice();
    const gone = run([repo('billing', {}), declaredBoth, alone.worker, alone.queue], [alone.both]);
    expect(gone.into(alone.worker.id)).toEqual(['channel:# (exchange alerts)', 'channel:# (exchange broadcasts)']);
    expect(gone.byId.has(alone.queue.id)).toBe(false);
    const beside = twice({});
    const kept = run([repo('billing', {}), declaredBoth, beside.worker, beside.queue], [beside.both]);
    expect(kept.into(beside.worker.id)).toEqual(['channel:# (exchange alerts)', 'channel:# (exchange broadcasts)', 'channel:billing.feed']);
    expect(keptOn(kept.edges, beside.worker)?.meta).toBeUndefined();
  });

  it('keeps a reading a guess settles onto the edge beside the other guess, so that taking that one back leaves the reading', () => {
    // `broadcasts` is direct in shop: its key, `billing.feed`, is drawn again
    // onto the same edge, which `alerts`'s guess still holds; `alerts` is
    // fanout in stock and is taken back after.
    const { worker, queue, both } = twice();
    const { edges, into } = run(
      [repo('billing', {}), repo('shop', { exchanges: [declared('broadcasts', 'direct', 'exact')] }), repo('stock', { exchanges: [declared('alerts', 'fanout', 'every')] }), worker, queue],
      [both],
    );
    expect(into(worker.id)).toEqual(['channel:# (exchange alerts)', 'channel:billing.feed']);
    const kept = keptOn(edges, worker);
    expect(kept?.meta?.['binding']).toEqual(binding('broadcasts'));
    expect(kept?.meta?.['exchangeDeclaredIn']).toEqual(['shop']);
    expect(kept?.meta?.[EXCHANGE_UNDECLARED_META]).toBeUndefined();
    expect(kept?.meta?.[EXCHANGE_UNDECLARED_MARKS_META]).toBeUndefined();
  });

  it('keeps a reading settled onto an edge another guess holds, where that guess stays', () => {
    const { worker, queue, both } = twice();
    const { edges } = run([repo('billing', {}), repo('shop', { exchanges: [declared('broadcasts', 'direct', 'exact')] }), worker, queue], [both]);
    const kept = keptOn(edges, worker);
    expect(kept?.meta?.[EXCHANGE_UNDECLARED_META]).toBe('alerts');
    expect(kept?.meta?.[EXCHANGE_UNDECLARED_MARKS_META]).toBeUndefined();
    expect(kept?.meta?.[EXCHANGE_UNDECLARED_BESIDE_META]).toEqual({ binding: binding('broadcasts'), exchangeDeclaredIn: ['shop'] });
  });

  it('reads the marks an edge carries, one where a single guess drew it', () => {
    expect(guessMarksOf({ binding: binding('alerts'), [EXCHANGE_UNDECLARED_META]: 'alerts', [EXCHANGE_UNDECLARED_BESIDE_META]: {} })).toEqual([mark('alerts')]);
    expect(guessMarksOf({ [EXCHANGE_UNDECLARED_MARKS_META]: [mark('alerts'), mark('broadcasts')] }).map((each) => each.exchange)).toEqual(['alerts', 'broadcasts']);
    expect(guessMarksOf({ binding: binding('alerts') })).toEqual([]);
  });
});

describe('what a key is read as (R201, as P411 reads it)', () => {
  it('reads each route as the reader does', () => {
    const typed = (route: 'pattern' | 'exact' | 'every' | 'headers') => ({ route, type: route, services: ['shop'] });
    expect(readingsOf(spelling, 'order.*', 'orders', typed('pattern')).map((each) => each.name)).toEqual(['order.* (exchange orders)']);
    expect(readingsOf(spelling, 'order.created', 'orders', typed('pattern'))).toEqual([{ name: 'order.created' }]);
    expect(readingsOf(spelling, 'order.*', 'orders', typed('exact'))).toEqual([{ name: 'order.*' }]);
    expect(readingsOf(spelling, 'ignored', 'audit', typed('every')).map((each) => each.name)).toEqual(['# (exchange audit)']);
    expect(readingsOf(spelling, '', 'audit', typed('headers'))).toEqual([{ name: 'audit' }]);
    expect(readingsOf(spelling, '', null, { why: 'not read' })).toEqual([]);
  });
});
