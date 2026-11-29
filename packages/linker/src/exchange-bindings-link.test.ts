import {
  CONSUMED_QUEUE_META,
  EXCHANGE_FACTS_META,
  EXCHANGE_UNDECLARED_META,
  SUBSCRIBED_PATTERN_META,
  type DeclaredExchange,
  type ExchangeFacts,
  type GraphEdge,
  type GraphNode,
  type KeySpelling,
  type RecordedQueueBinding,
  type SegmentsPattern,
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

const run = (nodes: GraphNode[], given: GraphEdge[] = []) => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = new Map(given.map((each) => [edgeKey(each), each]));
  const rows = joinExchangeBindings(byId, edges);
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
