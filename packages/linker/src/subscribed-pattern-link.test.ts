import {
  IN_PROCESS_CHANNEL_META,
  makeInProcessChannelId,
  PATTERN_MAY_BE_FED_META,
  PATTERN_MAY_BE_FED_SCOPE_UNREAD_META,
  PATTERN_SELECTS_META,
  PUBLISHED_PATTERN_META,
  SUBSCRIBED_PATTERN_META,
  TOKEN_NAME_META,
  type GraphEdge,
  type GraphNode,
  type PatternScope,
  type SegmentsPattern,
  type SubscriptionPattern,
} from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { edgeKey } from './order.js';
import { joinSubscribedPatterns } from './subscribed-pattern-link.js';
import { surveyChannels } from './survey.js';

const channel = (name: string, meta?: Record<string, unknown>): GraphNode => ({
  id: `channel:${name}`,
  type: 'channel',
  label: name,
  repo: 'shop',
  ...(meta === undefined ? {} : { meta }),
});
const producer = (name: string, repo = 'shop', adapter = 'shop-bus', extra: Record<string, unknown> = {}): GraphNode => ({
  id: `producer:${repo}#src/${name}.ts:1:1`,
  type: 'producer',
  label: name,
  repo,
  meta: { adapter, ...extra },
});
const consumer = (name: string, repo = 'shop', adapter = 'shop-bus'): GraphNode => ({
  id: `consumer:${repo}#src/listeners.ts:Listeners.${name}`,
  type: 'consumer',
  label: `Listeners.${name}`,
  repo,
  file: 'src/listeners.ts',
  line: 10,
  meta: { adapter },
});
const emits = (from: GraphNode, to: GraphNode, meta?: Record<string, unknown>): GraphEdge => ({
  from: from.id,
  to: to.id,
  type: 'emits',
  confidence: 'static',
  ...(meta === undefined ? {} : { meta }),
});
const consumes = (from: GraphNode, to: GraphNode, meta?: Record<string, unknown>): GraphEdge => ({
  from: from.id,
  to: to.id,
  type: 'consumes',
  confidence: 'static',
  file: 'src/listeners.ts',
  line: 12,
  ...(meta === undefined ? {} : { meta }),
});

/** The in-process emitter's spelling: `.`, `*` one, `**` several anywhere. */
const dotted = (text: string, scope: PatternScope = { adapter: 'shop-bus', service: 'shop' }): SubscriptionPattern => ({
  kind: 'segments',
  text,
  delimiter: '.',
  one: '*',
  many: '**',
  manyAt: 'anywhere',
  manyMayBeEmpty: false,
  scope,
});

const run = (nodes: GraphNode[], given: GraphEdge[]) => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = new Map<string, GraphEdge>(given.map((edge) => [edgeKey(edge), edge]));
  const rows = joinSubscribedPatterns(byId, edges);
  const said = (type: 'consumes' | 'emits') =>
    [...edges.values()]
      .filter((edge) => edge.type === type && edge.meta?.['via'] === 'pattern')
      .map((edge) => `${edge.from} -> ${edge.to} ${edge.confidence}${edge.meta?.['maybe'] === true ? ' maybe' : ''}`)
      .sort();
  return { byId, edges, rows, consumes: said('consumes'), emits: said('emits') };
};

describe('joinSubscribedPatterns (P407)', () => {
  // The probe: one service emits three events; handlers listen to `order.*`, `order.created` and `**`.
  const created = channel('order.created');
  const shipped = channel('order.shipped');
  const refunded = channel('payment.refunded');
  const anyOrder = dotted('order.*');
  const everything = dotted('**');
  const orderPattern = channel('order.*', { [SUBSCRIBED_PATTERN_META]: anyOrder });
  const allPattern = channel('**', { [SUBSCRIBED_PATTERN_META]: everything });
  const publish = producer('orders');
  const pay = producer('payments');
  const onCreated = consumer('created');
  const onAnyOrder = consumer('anyOrder');
  const onEverything = consumer('everything');
  const probe = (): { nodes: GraphNode[]; edges: GraphEdge[] } => ({
    nodes: [created, shipped, refunded, orderPattern, allPattern, publish, pay, onCreated, onAnyOrder, onEverything].map((node) => ({
      ...node,
      ...(node.meta === undefined ? {} : { meta: { ...node.meta } }),
    })),
    edges: [
      emits(publish, created),
      emits(publish, shipped),
      emits(pay, refunded),
      consumes(created, onCreated),
      consumes(orderPattern, onAnyOrder, { [SUBSCRIBED_PATTERN_META]: anyOrder }),
      consumes(allPattern, onEverything, { [SUBSCRIBED_PATTERN_META]: everything }),
    ],
  });

  it('joins each pattern to every channel it selects, and the survey says no channel is missing its other half', () => {
    const { nodes, edges: given } = probe();
    const { byId, edges, rows, consumes: joined } = run(nodes, given);
    expect(rows).toEqual([]);
    expect(joined).toEqual([
      `channel:order.created -> ${onAnyOrder.id} static`,
      `channel:order.created -> ${onEverything.id} static`,
      `channel:order.shipped -> ${onAnyOrder.id} static`,
      `channel:order.shipped -> ${onEverything.id} static`,
      `channel:payment.refunded -> ${onEverything.id} static`,
    ]);
    const edge = edges.get(`channel:order.shipped consumes ${onAnyOrder.id}`);
    expect(edge?.meta).toMatchObject({ via: 'pattern', pattern: 'order.*', because: ['"order.shipped" fits order.*'], patternChannel: 'channel:order.*' });
    expect(edge?.file).toBe('src/listeners.ts');
    expect(byId.get('channel:order.*')?.meta?.[PATTERN_SELECTS_META]).toEqual(['channel:order.created', 'channel:order.shipped']);

    const survey = surveyChannels(byId.values(), edges.values());
    expect(survey).toEqual({ total: 5, linked: 5, byPattern: 4, noConsumers: [], noProducers: [] });
  });

  it('before the join the probe reads as the false table: two with no handler, two with no publisher', () => {
    const { nodes, edges } = probe();
    const survey = surveyChannels(nodes, edges);
    expect(survey).toEqual({
      total: 5,
      linked: 1,
      noConsumers: ['channel:order.shipped', 'channel:payment.refunded'],
      noProducers: ['channel:**', 'channel:order.*'],
    });
  });

  it('keeps one edge where a consumer is joined by name too, the pattern said under alsoBy', () => {
    const both = consumer('both');
    const { edges, consumes: joined } = run(
      [created, shipped, orderPattern, publish, both],
      [emits(publish, created), emits(publish, shipped), consumes(created, both), consumes(orderPattern, both, { [SUBSCRIBED_PATTERN_META]: anyOrder })],
    );
    expect(joined).toEqual([`channel:order.shipped -> ${both.id} static`]);
    const direct = edges.get(`channel:order.created consumes ${both.id}`);
    expect(direct?.meta).toEqual({ alsoBy: ['order.*'] });
  });

  it('never joins across transports or across the services of an in-process bus', () => {
    // Same channel name, carried by another transport: not in the scope.
    const otherBus = producer('audit', 'shop', 'other-bus');
    const audit = channel('order.audited');
    // Same transport in another service: the bus is in-process.
    const elsewhere = producer('billing', 'billing');
    const billed = channel('order.billed');
    const { consumes: joined, rows } = run(
      [audit, billed, orderPattern, otherBus, elsewhere, onAnyOrder],
      [emits(otherBus, audit), emits(elsewhere, billed), consumes(orderPattern, onAnyOrder, { [SUBSCRIBED_PATTERN_META]: anyOrder })],
    );
    expect(joined).toEqual([]);
    expect(rows.map((row) => `${row.reason}:${row.level}`)).toEqual(['pattern-selects-nothing:info']);
    expect(rows[0]?.message).toBe('Listeners.anyOrder takes messages by the pattern order.*, and no channel of shop-bus in service shop in the configured services matches it');
  });

  it('compares the exchange where the reader names one', () => {
    const topic = (exchange: string): SubscriptionPattern => ({
      kind: 'segments',
      text: 'order.#',
      delimiter: '.',
      one: '*',
      many: '#',
      manyAt: 'anywhere',
      manyMayBeEmpty: true,
      scope: { adapter: 'topic-bus', exchange },
    });
    const onOrders = consumer('onOrders', 'shop', 'topic-bus');
    const sendOrders = producer('orders', 'shop', 'topic-bus', { exchange: 'orders' });
    const sendAudit = producer('audit', 'shop', 'topic-bus', { exchange: 'audit' });
    const placed = channel('order.placed');
    const audited = channel('order.audited');
    const pattern = channel('order.#', { [SUBSCRIBED_PATTERN_META]: topic('orders') });
    const { consumes: joined } = run(
      [placed, audited, pattern, sendOrders, sendAudit, onOrders],
      [emits(sendOrders, placed), emits(sendAudit, audited), consumes(pattern, onOrders, { [SUBSCRIBED_PATTERN_META]: topic('orders') })],
    );
    expect(joined).toEqual([`channel:order.placed -> ${onOrders.id} static`]);
  });

  it('a fan-out joins every channel published on its exchange, whatever the name, saying the fan-out (P411)', () => {
    const fanout: SubscriptionPattern = {
      kind: 'segments',
      text: '#',
      delimiter: '.',
      one: '*',
      many: '#',
      manyAt: 'anywhere',
      manyMayBeEmpty: true,
      scope: { adapter: 'topic-bus', exchange: 'audit' },
      via: 'fanout',
    };
    const onAudit = consumer('onAudit', 'shop', 'topic-bus');
    const login = producer('login', 'shop', 'topic-bus', { exchange: 'audit' });
    const hole = producer('anything', 'shop', 'topic-bus', { exchange: 'audit' });
    const placed = producer('placed', 'shop', 'topic-bus', { exchange: 'orders' });
    const logins = channel('audit.login');
    const anything = channel('audit.*');
    const orders = channel('order.placed');
    const pattern = channel('# (exchange audit)', { [SUBSCRIBED_PATTERN_META]: fanout });
    const { byId, edges, rows } = run(
      [logins, anything, orders, pattern, login, hole, placed, onAudit],
      [emits(login, logins), emits(hole, anything), emits(placed, orders), consumes(pattern, onAudit, { [SUBSCRIBED_PATTERN_META]: fanout })],
    );
    expect(rows).toEqual([]);
    const joined = [...edges.values()].filter((edge) => edge.meta?.['via'] === 'fanout').map((edge) => `${edge.from} ${edge.confidence}`).sort();
    expect(joined).toEqual(['channel:audit.* static', 'channel:audit.login static']);
    expect(edges.get(`channel:audit.login consumes ${onAudit.id}`)?.meta).toMatchObject({
      via: 'fanout',
      pattern: '#',
      because: ['every publish of topic-bus on exchange audit reaches every binding of it, whatever its name'],
    });
    // Counted as a pattern join: neither channel is left without a handler.
    expect(surveyChannels(byId.values(), edges.values()).noConsumers).toEqual(['channel:order.placed']);
  });

  it('a producer name with a part not read is a maybe, never read as a pattern', () => {
    // `order.${x}`, written `order.${…}` by the broker reader (R183): a hole, not a subscription.
    const hole = channel('order.${…}');
    const late = channel('order.created.late');
    const deep = dotted('order.created.*');
    const pattern = channel('order.created.*', { [SUBSCRIBED_PATTERN_META]: deep });
    const onDeep = consumer('deep');
    const { consumes: joined, edges } = run(
      [hole, late, pattern, publish, onDeep],
      [emits(publish, hole), emits(publish, late), consumes(pattern, onDeep, { [SUBSCRIBED_PATTERN_META]: deep })],
    );
    expect(joined).toEqual([`channel:order.\${…} -> ${onDeep.id} heuristic maybe`, `channel:order.created.late -> ${onDeep.id} static`]);
    expect(edges.get(`channel:order.\${…} consumes ${onDeep.id}`)?.meta?.['because']).toEqual([
      'a part of "order.${…}" is not read (${…}); some values of it fit order.created.* and some do not',
    ]);
  });

  // `publish('order.*')` and `subscribe('order.*')` land on one node: the
  // publish is joined by that name, so the pattern selects nothing else and
  // is still no pattern selecting nothing (P409).
  it('says nothing of a pattern whose own channel a publish reaches by its name', () => {
    const pattern = channel('order.*', { [SUBSCRIBED_PATTERN_META]: anyOrder });
    const { consumes: joined, rows } = run(
      [pattern, publish, onAnyOrder],
      [emits(publish, pattern), consumes(pattern, onAnyOrder, { [SUBSCRIBED_PATTERN_META]: anyOrder })],
    );
    expect(joined).toEqual([]);
    expect(rows).toEqual([]);
    const alone = run([pattern, onAnyOrder], [consumes(pattern, onAnyOrder, { [SUBSCRIBED_PATTERN_META]: anyOrder })]);
    expect(alone.rows.map((row) => row.reason)).toEqual(['pattern-selects-nothing']);
  });

  it('a pattern channel is never selected by another pattern', () => {
    const { consumes: joined } = run(
      [orderPattern, allPattern, onAnyOrder, onEverything],
      [
        consumes(orderPattern, onAnyOrder, { [SUBSCRIBED_PATTERN_META]: anyOrder }),
        consumes(allPattern, onEverything, { [SUBSCRIBED_PATTERN_META]: everything }),
      ],
    );
    expect(joined).toEqual([]);
  });

  it('says where the reader is not sure patterns are on, and joins heuristic', () => {
    const assumed = { ...anyOrder, assumed: 'the setting that turns wildcards on is not read' };
    const pattern = channel('order.*', { [SUBSCRIBED_PATTERN_META]: assumed });
    const { consumes: joined, edges } = run(
      [shipped, pattern, publish, onAnyOrder],
      [emits(publish, shipped), consumes(pattern, onAnyOrder, { [SUBSCRIBED_PATTERN_META]: assumed })],
    );
    expect(joined).toEqual([`channel:order.shipped -> ${onAnyOrder.id} heuristic`]);
    expect(edges.get(`channel:order.shipped consumes ${onAnyOrder.id}`)?.meta?.['because']).toContain('the setting that turns wildcards on is not read');
  });

  it('joins a publish sent to a pattern to every channel it reaches', () => {
    const broadcast = dotted('order.*');
    const pattern = channel('order.*', { [PUBLISHED_PATTERN_META]: broadcast });
    const shout = producer('broadcast');
    const onShipped = consumer('shipped');
    const { byId, edges, emits: joined, rows } = run(
      [created, shipped, refunded, pattern, shout, onCreated, onShipped, onEverything],
      [emits(shout, pattern, { [PUBLISHED_PATTERN_META]: broadcast }), consumes(created, onCreated), consumes(shipped, onShipped), consumes(refunded, onEverything)],
    );
    expect(rows).toEqual([]);
    expect(joined).toEqual([`${shout.id} -> channel:order.created static`, `${shout.id} -> channel:order.shipped static`]);
    const survey = surveyChannels(byId.values(), edges.values());
    expect(survey.noConsumers).toEqual([]);
    expect(survey.noProducers).toEqual(['channel:payment.refunded']);
  });

  it('a regular expression that does not compile is a row, never a throw', () => {
    const broken: SubscriptionPattern = { kind: 'regex', source: 'order.(', flags: '', scope: { adapter: 'shop-bus' } };
    const pattern = channel('order.(', { [SUBSCRIBED_PATTERN_META]: broken });
    const { consumes: joined, rows } = run(
      [created, pattern, publish, onAnyOrder],
      [emits(publish, created), consumes(pattern, onAnyOrder, { [SUBSCRIBED_PATTERN_META]: broken })],
    );
    expect(joined).toEqual([]);
    expect(rows.map((row) => row.reason)).toEqual(['pattern-unreadable']);
  });
});

describe('a pattern selecting nothing read beside an end whose name was not read (R184)', () => {
  const topic = (text: string, exchange: string): SubscriptionPattern => ({
    kind: 'segments',
    text,
    delimiter: '.',
    one: '*',
    many: '#',
    manyAt: 'anywhere',
    manyMayBeEmpty: true,
    scope: { adapter: 'topic-bus', exchange },
  });
  const anyAlert = topic('alert.#', 'alerts');
  const onAlerts = consumer('onAlerts', 'notifier', 'topic-bus');
  const alertPattern = (): GraphNode => channel('alert.#', { [SUBSCRIBED_PATTERN_META]: anyAlert });
  /** A publish whose key a helper returns: the exchange read, the key not, so no channel at its end. */
  const unreadOn = (exchange: string, repo = 'shop'): GraphNode => ({
    ...producer(`send-${exchange}`, repo, 'topic-bus', { exchange, channelVia: 'unresolved' }),
    file: 'src/events.service.ts',
    line: 27,
  });

  it('says the pattern may be fed by the publish, where it is, and marks the pattern channel with it', () => {
    const pattern = alertPattern();
    const sender = unreadOn('alerts');
    const { byId, rows, consumes: joined } = run([pattern, sender, onAlerts], [consumes(pattern, onAlerts, { [SUBSCRIBED_PATTERN_META]: anyAlert })]);
    expect(joined).toEqual([]);
    expect(rows.map((row) => `${row.reason}:${row.level}`)).toEqual(['pattern-may-be-fed-by-unread:info']);
    expect(rows[0]?.message).toBe(
      'Listeners.onAlerts takes messages by the pattern alert.#; no channel of topic-bus on exchange alerts read in the configured services matches it, ' +
        'and it may be fed by 1 publish of topic-bus on exchange alerts whose name was not read (src/events.service.ts:27 in shop)',
    );
    expect(rows[0]?.message).not.toContain('no channel of topic-bus on exchange alerts in the configured services matches it');
    expect(rows[0]?.meta).toMatchObject({ pattern: 'alert.#', [PATTERN_MAY_BE_FED_META]: [sender.id] });
    expect(byId.get(pattern.id)?.meta?.[PATTERN_MAY_BE_FED_META]).toEqual([sender.id]);
  });

  it('a publish on another exchange, or another transport, leaves the original row', () => {
    const pattern = alertPattern();
    const elsewhere = unreadOn('billing');
    const otherBus = { ...unreadOn('alerts'), id: 'producer:shop#src/other.ts:1:1', meta: { adapter: 'other-bus', exchange: 'alerts' } };
    const { byId, rows } = run([pattern, elsewhere, otherBus, onAlerts], [consumes(pattern, onAlerts, { [SUBSCRIBED_PATTERN_META]: anyAlert })]);
    expect(rows.map((row) => row.reason)).toEqual(['pattern-selects-nothing']);
    expect(byId.get(pattern.id)?.meta?.[PATTERN_MAY_BE_FED_META]).toBeUndefined();
  });

  it('a publish whose read part rules the pattern out leaves the original row', () => {
    // `delivery.${kind}` on the same exchange: read in part, drawn `delivery.*`, and no value of it is `alert.…`.
    const pattern = alertPattern();
    const partly = producer('delivery', 'shop', 'topic-bus', { exchange: 'alerts' });
    const hole = channel('delivery.*');
    const { rows, consumes: joined } = run(
      [pattern, partly, hole, onAlerts],
      [emits(partly, hole), consumes(pattern, onAlerts, { [SUBSCRIBED_PATTERN_META]: anyAlert })],
    );
    expect(joined).toEqual([]);
    expect(rows.map((row) => row.reason)).toEqual(['pattern-selects-nothing']);
  });

  it('a publish whose read part may fit is joined as a maybe, with no row', () => {
    const pattern = alertPattern();
    const partly = producer('alert', 'shop', 'topic-bus', { exchange: 'alerts' });
    const hole = channel('alert.*');
    const { rows, consumes: joined } = run(
      [pattern, partly, hole, onAlerts],
      [emits(partly, hole), consumes(pattern, onAlerts, { [SUBSCRIBED_PATTERN_META]: anyAlert })],
    );
    expect(joined).toEqual([`channel:alert.* -> ${onAlerts.id} static`]);
    expect(rows).toEqual([]);
  });

  it('names three publishes and counts the rest', () => {
    const pattern = alertPattern();
    const senders = ['a', 'b', 'c', 'd'].map((repo) => unreadOn('alerts', repo));
    const { rows } = run([pattern, ...senders, onAlerts], [consumes(pattern, onAlerts, { [SUBSCRIBED_PATTERN_META]: anyAlert })]);
    expect(rows[0]?.message).toContain('may be fed by 4 publishes');
    expect(rows[0]?.message).toContain('(src/events.service.ts:27 in a, src/events.service.ts:27 in b, src/events.service.ts:27 in c and 1 more)');
  });

  it('a regular expression selecting nothing read is fed the same way', () => {
    const regex: SubscriptionPattern = { kind: 'regex', source: '^alert\\.', flags: '', scope: { adapter: 'topic-bus', exchange: 'alerts' } };
    const pattern = channel('/^alert\\./', { [SUBSCRIBED_PATTERN_META]: regex });
    const sender = unreadOn('alerts');
    const { rows } = run([pattern, sender, onAlerts], [consumes(pattern, onAlerts, { [SUBSCRIBED_PATTERN_META]: regex })]);
    expect(rows.map((row) => row.reason)).toEqual(['pattern-may-be-fed-by-unread']);
  });

  it('a publish sent to a pattern may reach a listener whose name was not read', () => {
    const broadcast = dotted('order.*');
    const pattern = channel('order.*', { [PUBLISHED_PATTERN_META]: broadcast });
    const shout = producer('broadcast');
    const unheard = consumer('unread');
    const { byId, rows } = run([pattern, shout, unheard], [emits(shout, pattern, { [PUBLISHED_PATTERN_META]: broadcast })]);
    expect(rows.map((row) => row.reason)).toEqual(['pattern-may-be-fed-by-unread']);
    expect(rows[0]?.message).toBe(
      'broadcast publishes by the pattern order.*; no channel of shop-bus in service shop read in the configured services matches it, ' +
        'and it may reach 1 listener of shop-bus in service shop whose name was not read (src/listeners.ts:10)',
    );
    expect(byId.get(pattern.id)?.meta?.[PATTERN_MAY_BE_FED_META]).toEqual([unheard.id]);
  });
});

describe('a pattern scoped to an exchange beside a publish whose exchange was not read (R195)', () => {
  const anyAlert: SubscriptionPattern = {
    kind: 'segments',
    text: 'alert.#',
    delimiter: '.',
    one: '*',
    many: '#',
    manyAt: 'anywhere',
    manyMayBeEmpty: true,
    scope: { adapter: 'topic-bus', exchange: 'alerts' },
  };
  const onAlerts = consumer('onAlerts', 'notifier', 'topic-bus');
  const alertPattern = (): GraphNode => channel('alert.#', { [SUBSCRIBED_PATTERN_META]: anyAlert });
  /** A publish whose exchange a setting holds: kept `exchange: null` by the reader. */
  const sendOn = (name: string, exchange: string | null, line: number): GraphNode => ({
    ...producer(name, 'shop', 'topic-bus', { exchange }),
    file: 'src/events.service.ts',
    line,
  });
  const given = (pattern: GraphNode, ...more: GraphEdge[]): GraphEdge[] => [consumes(pattern, onAlerts, { [SUBSCRIBED_PATTERN_META]: anyAlert }), ...more];

  it('says it may be fed by a publish on an exchange not read, its key unread or one the pattern selects, and marks the channel apart', () => {
    const pattern = alertPattern();
    const keyUnread = sendOn('anywhere', null, 30);
    const raised = channel('alert.raised');
    const keyRead = sendOn('raise', null, 31);
    const { byId, rows, consumes: joined } = run([pattern, keyUnread, raised, keyRead, onAlerts], given(pattern, emits(keyRead, raised)));
    // Never joined: whether either is on `alerts` is not read.
    expect(joined).toEqual([]);
    expect(rows.map((row) => row.reason)).toEqual(['pattern-may-be-fed-by-unread']);
    expect(rows[0]?.message).toBe(
      'Listeners.onAlerts takes messages by the pattern alert.#; no channel of topic-bus on exchange alerts read in the configured services matches it, ' +
        'and it may be fed by 2 publishes of topic-bus on an exchange not read (src/events.service.ts:30 in shop, src/events.service.ts:31 in shop)',
    );
    expect(byId.get(pattern.id)?.meta?.[PATTERN_MAY_BE_FED_SCOPE_UNREAD_META]).toEqual([keyUnread.id, keyRead.id].sort());
    expect(byId.get(pattern.id)?.meta?.[PATTERN_MAY_BE_FED_META]).toBeUndefined();
  });

  it('says those of its own scope first, then those on an exchange not read', () => {
    const pattern = alertPattern();
    const inScope = { ...sendOn('helper', 'alerts', 27), meta: { adapter: 'topic-bus', exchange: 'alerts', channelVia: 'unresolved' } };
    const offScope = sendOn('anywhere', null, 30);
    const { rows } = run([pattern, inScope, offScope, onAlerts], given(pattern));
    expect(rows[0]?.message).toContain(
      'it may be fed by 1 publish of topic-bus on exchange alerts whose name was not read (src/events.service.ts:27 in shop), ' +
        'and 1 publish of topic-bus on an exchange not read (src/events.service.ts:30 in shop)',
    );
  });

  it('leaves out a publish on a read exchange that differs, and one whose read key the pattern rules out', () => {
    const pattern = alertPattern();
    const billing = sendOn('bill', 'billing', 30);
    const paid = channel('payment.settled');
    const offKey = sendOn('pay', null, 31);
    const { rows } = run([pattern, billing, paid, offKey, onAlerts], given(pattern, emits(offKey, paid), emits(billing, channel('alert.billed'))));
    expect(rows.map((row) => row.reason)).toEqual(['pattern-selects-nothing']);
  });
});

describe('a publish to a pattern scoped to an exchange beside a listener whose exchange was not read (R201)', () => {
  const toAlerts: SubscriptionPattern = { ...(dotted('alert.*', { adapter: 'topic-bus', exchange: 'alerts' }) as SegmentsPattern) };
  const sent = producer('raise', 'shop', 'topic-bus');
  const sentTo = (): GraphNode => channel('alert.*', { [PUBLISHED_PATTERN_META]: toAlerts });
  /** A listener whose exchange a setting holds: kept `exchange: null` by the reader. */
  const listener = (name: string, exchange: string | null): GraphNode => {
    const made = consumer(name, 'notifier', 'topic-bus');
    return { ...made, meta: { ...made.meta, exchange } };
  };

  it('says it may reach a listener on an exchange not read, its name unread or one the pattern reaches, and leaves out one the pattern does not', () => {
    const pattern = sentTo();
    const nameUnread = listener('anywhere', null);
    const raised = channel('alert.raised');
    const nameRead = listener('onRaised', null);
    const paid = channel('payment.settled');
    const offName = listener('onPaid', null);
    const { byId, rows } = run(
      [pattern, sent, nameUnread, raised, nameRead, paid, offName],
      [emits(sent, pattern, { [PUBLISHED_PATTERN_META]: toAlerts }), consumes(raised, nameRead), consumes(paid, offName)],
    );
    expect(rows.map((row) => row.reason)).toEqual(['pattern-may-be-fed-by-unread']);
    expect(rows[0]?.message).toBe(
      'raise publishes by the pattern alert.*; no channel of topic-bus on exchange alerts read in the configured services matches it, ' +
        'and it may reach 2 listeners of topic-bus on an exchange not read (src/listeners.ts:10 in notifier, src/listeners.ts:10 in notifier)',
    );
    expect(byId.get(pattern.id)?.meta?.[PATTERN_MAY_BE_FED_SCOPE_UNREAD_META]).toEqual([nameUnread.id, nameRead.id].sort());
  });
});

describe('joinSubscribedPatterns on a bus that lives in one process (P408)', () => {
  /** A channel of the in-process bus in one service: the service in its id, the name and the service apart on the node. */
  const own = (name: string, repo: string, meta: Record<string, unknown> = {}): GraphNode => ({
    id: makeInProcessChannelId(name, repo),
    type: 'channel',
    label: name,
    repo,
    meta: { [IN_PROCESS_CHANNEL_META]: { service: repo, name }, ...meta },
  });
  const many = (text: string, service: string): SubscriptionPattern => ({ ...(dotted(text, { adapter: 'event-emitter', service }) as SegmentsPattern), manyMayBeEmpty: true });

  it('two services each emitting order.created have two channels, and a pattern in one never selects the other', () => {
    const shopCreated = own('order.created', 'shop');
    const billingCreated = own('order.created', 'billing');
    const everything = many('**', 'shop');
    const allPattern = own('**', 'shop', { [SUBSCRIBED_PATTERN_META]: everything });
    const shopPublish = producer('orders', 'shop', 'event-emitter');
    const billingPublish = producer('invoices', 'billing', 'event-emitter');
    const onEverything = consumer('everything', 'shop', 'event-emitter');
    const onBooked = consumer('book', 'billing', 'event-emitter');
    expect(shopCreated.id).toBe('channel:order.created@shop');
    expect(billingCreated.id).not.toBe(shopCreated.id);
    const { consumes: joined, byId, edges } = run(
      [shopCreated, billingCreated, allPattern, shopPublish, billingPublish, onEverything, onBooked],
      [
        emits(shopPublish, shopCreated),
        emits(billingPublish, billingCreated),
        consumes(billingCreated, onBooked),
        consumes(allPattern, onEverything, { [SUBSCRIBED_PATTERN_META]: everything }),
      ],
    );
    // Matched on the name the code writes, the service apart, and only in its own service.
    expect(joined).toEqual([`channel:order.created@shop -> ${onEverything.id} static`]);
    const survey = surveyChannels(byId.values(), edges.values());
    expect(survey.noConsumers).toEqual([]);
    expect(survey.noProducers).toEqual([]);
  });

  /** The emitter's spelling as P408 D1 settled it: walked once. */
  const once = (text: string, service = 'shop'): SubscriptionPattern => ({ ...(many(text, service) as SegmentsPattern), walk: 'single-pass' });

  it('reads a channel addressed by a symbol as one segment no literal equals, whatever its name spells', () => {
    const symbol = own('Symbol(stock.low)', 'shop', { [TOKEN_NAME_META]: 'a symbol' });
    const everything = once('**');
    const stockAny = once('stock.*');
    const allPattern = own('**', 'shop', { [SUBSCRIBED_PATTERN_META]: everything });
    const stockPattern = own('stock.*', 'shop', { [SUBSCRIBED_PATTERN_META]: stockAny });
    const publish = producer('stock', 'shop', 'event-emitter');
    const onEverything = consumer('everything', 'shop', 'event-emitter');
    const onStock = consumer('stock', 'shop', 'event-emitter');
    const { consumes: joined, rows } = run(
      [symbol, allPattern, stockPattern, publish, onEverything, onStock],
      [
        emits(publish, symbol),
        consumes(allPattern, onEverything, { [SUBSCRIBED_PATTERN_META]: everything }),
        consumes(stockPattern, onStock, { [SUBSCRIBED_PATTERN_META]: stockAny }),
      ],
    );
    // `**` takes it; `stock.*` never does, though the symbol's description reads stock.low.
    expect(joined).toEqual([`channel:Symbol(stock.low)@shop -> ${onEverything.id} static`]);
    expect(rows.map((row) => `${row.reason} ${row.meta?.['pattern']}`)).toEqual(['pattern-selects-nothing stock.*']);
  });

  it('joins a publish to a pattern to the listeners registered under patterns it reaches, which are then fed', () => {
    const sentTo = once('order.*');
    const sentPattern = own('order.*', 'shop', { [PUBLISHED_PATTERN_META]: sentTo });
    const deep = once('order.**');
    const deepPattern = own('order.**', 'shop', { [SUBSCRIBED_PATTERN_META]: deep });
    const pay = once('payment.*');
    const payPattern = own('payment.*', 'shop', { [SUBSCRIBED_PATTERN_META]: pay });
    const created = own('order.created', 'shop');
    const publish = producer('orders', 'shop', 'event-emitter');
    const onDeep = consumer('deep', 'shop', 'event-emitter');
    const onCreated = consumer('created', 'shop', 'event-emitter');
    const onPay = consumer('pay', 'shop', 'event-emitter');
    const { emits: sent, consumes: joined, rows, byId } = run(
      [sentPattern, deepPattern, payPattern, created, publish, onDeep, onCreated, onPay],
      [
        emits(publish, sentPattern, { [PUBLISHED_PATTERN_META]: sentTo }),
        consumes(created, onCreated),
        consumes(deepPattern, onDeep, { [SUBSCRIBED_PATTERN_META]: deep }),
        consumes(payPattern, onPay, { [SUBSCRIBED_PATTERN_META]: pay }),
      ],
    );
    expect(sent).toEqual([`${publish.id} -> channel:order.**@shop static`, `${publish.id} -> channel:order.created@shop static`]);
    // The listener under order.** takes what order.* reaches by name too, and has no row: it is fed.
    expect(joined).toEqual([`channel:order.created@shop -> ${onDeep.id} static`]);
    expect(rows.map((row) => `${row.reason} ${row.meta?.['pattern']}`)).toEqual(['pattern-selects-nothing payment.*']);
    expect(byId.get('channel:order.*@shop')?.meta?.[PATTERN_SELECTS_META]).toEqual(['channel:order.**@shop', 'channel:order.created@shop']);
  });

  it('says why a listener the walk never gets past, or the transport never registers, is joined to nothing', () => {
    const stuck = once('**.*.shipped');
    // Drawn with patterns only taken as on: the row says so beside the reason.
    const twice = { ...once('order.**.**'), assumed: 'patterns taken as on: no maker read' };
    const stuckPattern = own('**.*.shipped', 'shop', { [SUBSCRIBED_PATTERN_META]: stuck });
    const twicePattern = own('order.**.**', 'shop', { [SUBSCRIBED_PATTERN_META]: twice });
    const shipped = own('order.shipped', 'shop');
    const publish = producer('orders', 'shop', 'event-emitter');
    const onStuck = consumer('stuck', 'shop', 'event-emitter');
    const onTwice = consumer('twice', 'shop', 'event-emitter');
    const { consumes: joined, rows } = run(
      [stuckPattern, twicePattern, shipped, publish, onStuck, onTwice],
      [
        emits(publish, shipped),
        consumes(stuckPattern, onStuck, { [SUBSCRIBED_PATTERN_META]: stuck }),
        consumes(twicePattern, onTwice, { [SUBSCRIBED_PATTERN_META]: twice }),
      ],
    );
    // The plain reading would join both to order.shipped.
    expect(joined).toEqual([]);
    expect(rows.map((row) => [row.reason, row.level, row.meta?.['pattern']])).toEqual([
      ['pattern-unreadable', 'action', '**.*.shipped'],
      ['pattern-unreadable', 'action', 'order.**.**'],
    ]);
    expect(rows[0]?.message).toContain('never reached');
    expect(rows[1]?.message).toContain('never registers');
    expect(rows[1]?.message).toContain('(patterns taken as on: no maker read)');
  });

  it('reads a `*` in a name as the character it is, and a `${…}` as a part not read (R183)', () => {
    const anyOrder = once('order.*');
    const orderPattern = own('order.*', 'shop', { [SUBSCRIBED_PATTERN_META]: anyOrder });
    const starred = own('order.cr*', 'shop');
    const templated = own('order.x${…}', 'shop');
    const publish = producer('orders', 'shop', 'event-emitter');
    const onAny = consumer('anyOrder', 'shop', 'event-emitter');
    const { consumes: joined } = run(
      [orderPattern, starred, templated, publish, onAny],
      [emits(publish, starred), emits(publish, templated), consumes(orderPattern, onAny, { [SUBSCRIBED_PATTERN_META]: anyOrder })],
    );
    expect(joined).toEqual([`channel:order.cr*@shop -> ${onAny.id} static`, `channel:order.x\${…}@shop -> ${onAny.id} heuristic maybe`]);
  });
});

describe("a channel's pattern is its own transport's (R194)", () => {
  it('never lends a pattern drawn on a channel to an end of another transport that wrote the same text as a name', () => {
    const scope: PatternScope = { adapter: 'subjects' };
    const anyOrder = dotted('orders.*', scope);
    const created = channel('orders.created');
    const pattern = channel('orders.*', { [SUBSCRIBED_PATTERN_META]: anyOrder });
    const publish = producer('orders', 'shop', 'subjects');
    const onSubjects = consumer('onOrderSubjects', 'shop', 'subjects');
    const onTopics = consumer('onOrderTopics', 'shop', 'topics');
    const { consumes: joined } = run(
      [created, pattern, publish, onSubjects, onTopics],
      // The second transport's edge carries no pattern: it is a name there.
      [emits(publish, created), consumes(pattern, onSubjects), consumes(pattern, onTopics)],
    );
    expect(joined).toEqual([`channel:orders.created -> ${onSubjects.id} static`]);
  });
});
