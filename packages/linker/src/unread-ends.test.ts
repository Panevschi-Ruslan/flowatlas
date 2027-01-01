import {
  CONSUMED_QUEUE_META,
  EXCHANGE_FACTS_META,
  NOT_REACHED_META,
  parseConfig,
  PERHAPS_REACHED_META,
  PERHAPS_REACHED_SAID,
  SCHEMA_VERSION,
  type ExchangeFacts,
  type GraphEdge,
  type GraphNode,
  type MessageCallsUnread,
  type RecordedQueueBinding,
  type RepoGraph,
  type Unresolved,
  nameMark,
} from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { partChannelEnds } from './channel-ends-link.js';
import { linkGraphs } from './link.js';
import { edgeKey } from './order.js';
import type { UnreadSources } from './unread-ends.js';

/**
 * Two ends of a channel are parted only where nothing unread could join them
 * (R254), and joined as a guess where something could: `shop` publishes `stock`
 * with Kafka and `screens` takes it with Redis, and each case adds what may be
 * the missing end.
 */

const channel = (label: string): GraphNode => ({ id: `channel:${label}`, type: 'channel', label, repo: '' });
const end = (type: 'producer' | 'consumer', repo: string, adapter: string, meta: Record<string, unknown> = {}): GraphNode => ({
  id: `${type}:${repo}:${adapter}`,
  type,
  label: 'stock',
  repo,
  file: 'src/a.ts',
  line: 3,
  meta: { adapter, ...meta },
});
const from = (repo: string, adapter: string, meta?: Record<string, unknown>) => end('producer', repo, adapter, meta);
const to = (repo: string, adapter: string, meta?: Record<string, unknown>) => end('consumer', repo, adapter, meta);
const emits = (node: GraphNode, label: string, meta?: Record<string, unknown>): GraphEdge => ({ from: node.id, to: `channel:${label}`, type: 'emits', confidence: 'static', ...(meta === undefined ? {} : { meta }) });
const consumes = (label: string, node: GraphNode, meta?: Record<string, unknown>): GraphEdge => ({ from: `channel:${label}`, to: node.id, type: 'consumes', confidence: 'static', ...(meta === undefined ? {} : { meta }) });
const service = (name: string, meta: Record<string, unknown>): GraphNode => ({ id: `repo:${name}`, type: 'repo', label: name, repo: name, meta });
const row = (reason: string, repo: string, more: Partial<Unresolved> = {}): Unresolved => ({ service: repo, file: 'src/a.ts', line: 3, reason, level: 'info', ...more });

const SHOP = from('shop', 'nestjs-kafka');
const SCREENS = to('screens', 'redis-pubsub');

const joinedWith = (nodes: readonly GraphNode[], edges: readonly GraphEdge[], sources: UnreadSources = {}) => {
  const all = [SHOP, SCREENS, channel('stock'), ...nodes];
  const drawn = [emits(SHOP, 'stock'), consumes('stock', SCREENS), ...edges].map((edge) => [edgeKey(edge), edge] as const);
  const kept = new Map(drawn);
  const rows = partChannelEnds(new Map(all.map((node) => [node.id, node])), kept, sources);
  return { rows, edges: [...kept.values()] };
};

/** What becomes of the two: apart, joined as a guess, or joined as before. */
const outcome = (...given: Parameters<typeof joinedWith>): 'parted' | 'perhaps' | 'joined' => {
  const [edge] = joinedWith(...given).edges.filter(({ from: at }) => at === SHOP.id);
  const names = (key: string): boolean => (edge?.meta?.[key] as string[] | undefined)?.includes(SCREENS.id) === true;
  return names(NOT_REACHED_META) ? 'parted' : names(PERHAPS_REACHED_META) ? 'perhaps' : 'joined';
};

describe('a publish or a subscription whose name was not read may be the missing end (R254)', () => {
  it('parts the two where everything was read', () => {
    const own = to('relay', 'nestjs-kafka');
    expect(outcome([], [])).toBe('parted');
    expect(outcome([own], [consumes('stock', own)])).toBe('parted');
  });

  it('joins them as before where a service surely carries the name over', () => {
    const [taken, given] = [to('relay', 'nestjs-kafka'), from('relay', 'redis-pubsub')];
    const { rows } = joinedWith([taken, given], [consumes('stock', taken), emits(given, 'stock')], { rows: [row('file-not-parsed', 'other')] });
    expect(outcome([taken, given], [consumes('stock', taken), emits(given, 'stock')], { rows: [row('file-not-parsed', 'other')] })).toBe('joined');
    expect(rows).toEqual([]);
  });

  it('joins them as a guess where a service takes the name and publishes one nobody read', () => {
    const [taken, given] = [to('relay', 'nestjs-kafka'), from('relay', 'redis-pubsub')];
    expect(outcome([taken, given], [consumes('stock', taken)])).toBe('perhaps');
    expect(outcome([taken, given], [consumes('stock', taken)], { rows: [row('channel-dynamic', 'relay', { symbol: given.id })] })).toBe('perhaps');
  });

  it('says so in one note that names what was not read, and lowers the edge nothing sure is at', () => {
    const [taken, given] = [to('relay', 'nestjs-kafka'), from('relay', 'redis-pubsub')];
    const { rows, edges } = joinedWith([taken, given], [consumes('stock', taken)]);
    expect(rows).toMatchObject([{ reason: 'channel-ends-unsure', symbol: 'channel:stock', meta: { by: 'transport', publishers: [SHOP.id], consumers: [SCREENS.id] } }]);
    expect(rows[0]!.message).toContain('relay (src/a.ts:3): a publish whose channel was not read');
    const of = (id: string) => edges.find((edge) => edge.from === id || edge.to === id);
    // The publish surely reaches the relay.
    expect(of(SHOP.id)).toMatchObject({ confidence: 'static', meta: { [PERHAPS_REACHED_META]: [SCREENS.id] } });
    expect(of(SCREENS.id)).toMatchObject({ confidence: 'heuristic', meta: { [PERHAPS_REACHED_META]: [SHOP.id], because: [PERHAPS_REACHED_SAID] } });
  });

  it('names a few of them and counts the rest', () => {
    const unread = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ ...from('relay', 'redis-pubsub'), id: `producer:${name}`, file: `src/${name}.ts` }));
    const [note] = joinedWith(unread, []).rows;
    expect(note!.message).toContain('relay (src/a.ts:3): a publish whose channel was not read; relay (src/b.ts:3): ');
    expect(note!.message).toMatch(/; and 2 more$/);
  });

  it('joins them as a guess where the subscription is the end whose name was not read', () => {
    const [taken, given] = [to('relay', 'nestjs-kafka'), from('relay', 'redis-pubsub')];
    expect(outcome([taken, given], [emits(given, 'stock')])).toBe('perhaps');
    // Its name is what a setting is left out as, and where it is set it is another.
    expect(outcome([taken, given, channel('')], [emits(given, 'stock'), consumes('', taken, { because: ['it is the default of STOCK_TOPIC'] })])).toBe('perhaps');
  });

  it('counts a name read in part for the names it may be', () => {
    const given = from('relay', 'redis-pubsub');
    const partly = (label: string) => outcome([given, channel(label)], [emits(given, label)]);
    expect(partly('st${…}')).toBe('perhaps');
    expect(partly('price.${…}')).toBe('parted');
  });

  it('counts an unread end on the far transport alone, and one of no known transport on any', () => {
    const other = from('relay', 'nats');
    const own = from('relay', 'house-bus');
    expect(outcome([other], [])).toBe('parted');
    expect(outcome([own], [])).toBe('perhaps');
  });

  it('takes a row about a name for the end drawn at its place, and where none is for an end of any transport', () => {
    const drawn = { ...from('relay', 'nats'), line: 9 };
    for (const reason of ['channel-dynamic', 'channel-from-environment', 'channel-const-unresolved', 'subscription-target-unread']) {
      expect([reason, outcome([drawn], [], { rows: [row(reason, 'relay', { line: 9 })] })]).toEqual([reason, 'parted']);
      expect([reason, outcome([drawn], [], { rows: [row(reason, 'relay', { line: 20 })] })]).toEqual([reason, 'perhaps']);
    }
    // A subscription alone publishes nothing, so it is the missing end only with a publish on the far side.
    const given = { ...from('relay', 'redis-pubsub'), line: 9 };
    const taking = { rows: [row('subscription-unread', 'relay', { line: 20 })] };
    expect(outcome([], [], taking)).toBe('parted');
    expect(outcome([given], [emits(given, 'stock')], taking)).toBe('perhaps');
  });

  it('follows a longer chain, by names read and not', () => {
    const taken = to('first', 'nestjs-kafka');
    const passed = from('first', 'nats');
    const next = to('second', 'nats');
    const given = from('second', 'redis-pubsub');
    const chain = [taken, passed, next, given];
    const ends = [consumes('stock', taken), emits(given, 'stock')];
    expect(outcome([...chain, channel('inner')], [...ends, emits(passed, 'inner'), consumes('inner', next)])).toBe('joined');
    expect(outcome(chain, ends)).toBe('perhaps');
    expect(outcome([...chain, channel('a'), channel('b')], [...ends, emits(passed, 'a'), consumes('b', next)])).toBe('parted');
  });

  it('follows a chain through a request, read or not', () => {
    const taken = to('first', 'nestjs-kafka');
    const given = from('second', 'redis-pubsub');
    const ends = [consumes('stock', taken), emits(given, 'stock')];
    const ask: GraphNode = { id: 'http_out:first', type: 'http_out', label: 'POST', repo: 'first' };
    const route: GraphNode = { id: 'entry:second:http:POST:/stock', type: 'entry', kind: 'http', label: 'POST /stock', repo: 'second' };
    const asked: GraphEdge = { from: ask.id, to: route.id, type: 'http_calls', confidence: 'static' };
    expect(outcome([taken, given, ask, route], [...ends, asked])).toBe('joined');
    expect(outcome([taken, given, ask], ends)).toBe('perhaps');
    expect(outcome([taken, given, { ...ask, meta: { host: 'mail.example.com' } }], ends)).toBe('parted');
  });

  it('counts a gateway that forwards to browsers by a name it is handed', () => {
    const taken = to('gateway', 'nestjs-kafka');
    const forwarded = from('gateway', 'socketio', { kind: 'forward' });
    const page = to('page', 'socketio');
    const nodes = [taken, forwarded, page, channel('stock')];
    const kept = new Map([emits(SHOP, 'stock'), consumes('stock', taken), consumes('stock', page)].map((edge) => [edgeKey(edge), edge] as const));
    partChannelEnds(new Map([SHOP, ...nodes].map((node) => [node.id, node])), kept);
    expect([...kept.values()].filter((edge) => edge.from === SHOP.id).flatMap((edge) => (edge.meta?.[NOT_REACHED_META] as string[] | undefined) ?? [])).not.toContain(page.id);
  });
});

describe('a service whose messages were not read at all may be the missing end (R254)', () => {
  it('counts one that was not read', () => {
    const services = [{ name: 'relay', extractor: null, skipped: 'no reader for it' }] as unknown as UnreadSources['services'];
    expect(outcome([], [], { services })).toBe('perhaps');
    expect(joinedWith([], [], { services }).rows[0]!.message).toContain('relay: nothing of it was read');
    for (const reason of ['broker-library-unread', 'service-read-nothing', 'file-not-parsed']) expect([reason, outcome([], [], { rows: [row(reason, 'relay')] })]).toEqual([reason, 'perhaps']);
    expect(outcome([], [], { rows: [row('query-in-loop', 'relay')] })).toBe('parted');
  });

  const calls = (more: Partial<MessageCallsUnread>, messageTransports?: readonly string[], repo = 'relay') =>
    service(repo, { stats: { messageCallsUnread: [{ end: 'publish', calls: 1, at: [{ file: 'src/b.ts', line: 7, call: 'client.publish' }], ...more }], ...(messageTransports === undefined ? {} : { messageTransports }) } });
  const BOTH = ['nestjs-kafka', 'redis-pubsub'];
  const severalCalls = (transports?: readonly string[], repo?: string) => calls({ package: 'house-client', transport: '*' }, transports, repo);

  it('counts a table of one name, that a service which takes the message writes and one that publishes it reads', () => {
    const [taken, given] = [to('intake', 'nestjs-kafka'), from('outbox', 'redis-pubsub')];
    const query = (repo: string, op: string, name: string): readonly [GraphNode[], GraphEdge[]] => {
      const at: GraphNode = { id: `db_query:${repo}:${op}:${name}`, type: 'db_query', label: `${op} ${name}`, repo, file: 'src/rows.ts', line: 5, meta: { op } };
      const table: GraphNode = { id: `table:${repo}#${name}`, type: 'table', label: name, repo };
      return [[at, table], [{ from: at.id, to: table.id, type: 'queries', confidence: 'static' }]];
    };
    const through = (written: ReturnType<typeof query>, readBack: ReturnType<typeof query>) =>
      [[taken, given, ...written[0], ...readBack[0]], [consumes('stock', taken), emits(given, 'stock'), ...written[1], ...readBack[1]]] as const;
    const handed = through(query('intake', 'write', 'outgoing'), query('outbox', 'read', 'outgoing'));
    expect(outcome(...handed)).toBe('perhaps');
    expect(joinedWith(...handed).rows.find(({ reason }) => reason === 'channel-ends-unsure')?.message).toContain('intake (src/rows.ts:5): the table outgoing, which it writes and outbox reads');
    expect(outcome(...through(query('intake', 'write', 'outgoing'), query('outbox', 'read', 'prices')))).toBe('parted');
    expect(outcome(...through(query('intake', 'read', 'outgoing'), query('outbox', 'write', 'outgoing')))).toBe('parted');
    expect(outcome(...through(query('intake', 'delete', 'outgoing'), query('outbox', 'read', 'outgoing')))).toBe('parted');
  });

  it('counts a subscription that takes one channel by its name and another that was not read, on its transport alone', () => {
    const relay = (adapter: string, meta?: Record<string, unknown>) => [to('relay', adapter, meta), from('relay', 'redis-pubsub')] as const;
    const handed = (adapter: string, meta?: Record<string, unknown>) => {
      const [taken, given] = relay(adapter, meta);
      return outcome([taken, given, channel('quiet')], [consumes('quiet', taken), emits(given, 'stock')], { rows: meta === undefined ? [] : [row('channel-dynamic', 'relay')] });
    };
    expect(handed('nestjs-kafka')).toBe('parted');
    expect(handed('nestjs-kafka', { takesUnread: true })).toBe('perhaps');
    expect(handed('nats', { takesUnread: true })).toBe('parted');
  });

  it('counts a call into a package that names both transports and the channel, and no other', () => {
    const bridge = (names: readonly string[], ...transports: readonly string[]) => service('relay', { stats: { messageBridges: [{ package: 'house-relay', file: 'src/b.ts', line: 7, call: 'bridge', transports, nameMarks: names.map(nameMark) }] } });
    expect(outcome([bridge(['stock'], 'nestjs-kafka', 'redis-pubsub')], [])).toBe('perhaps');
    expect(joinedWith([bridge(['stock'], 'nestjs-kafka', 'redis-pubsub')], []).rows[0]!.message).toContain('bridge of house-relay');
    expect(outcome([bridge(['orders'], 'nestjs-kafka', 'redis-pubsub')], [])).toBe('parted');
    expect(outcome([bridge(['stock'], 'nestjs-kafka', 'nats')], [])).toBe('parted');
  });

  it('counts a call its reader could not follow, on the transport it is on and at the end it is', () => {
    expect(outcome([calls({}, BOTH)], [])).toBe('perhaps');
    expect(outcome([calls({ package: 'ioredis', transport: 'redis-pubsub' })], [])).toBe('perhaps');
    expect(outcome([calls({ package: 'nats', transport: 'nats' })], [])).toBe('parted');
    expect(outcome([calls({ end: 'subscribe' }, BOTH)], [])).toBe('parted');
    expect(outcome([calls({ end: 'either', package: 'zeromq' })], [])).toBe('perhaps');
    expect(outcome([service('relay', { stats: { skippedExternalCalls: { ioredis: 2 } } })], [])).toBe('parted');
  });

  it('counts one on a client nobody could follow where its service has one of the two, and in no other', () => {
    expect(outcome([calls({})], [])).toBe('parted');
    for (const only of BOTH) {
      expect([only, outcome([calls({}, [only])], [])]).toEqual([only, 'perhaps']);
      expect([only, outcome([calls({ package: 'house-bus' }, [only])], [])]).toEqual([only, 'perhaps']);
    }
    expect(joinedWith([calls({}, ['nestjs-kafka'])], []).rows[0]!.message).toContain('relay (src/b.ts:7): client.publish');
    expect(outcome([calls({}, ['nats'])], [])).toBe('parted');
    expect(outcome([calls({}, ['nats', 'nestjs-rabbitmq'])], [])).toBe('parted');
  });

  it('counts a subscription nobody could follow in the same way', () => {
    const given = from('relay', 'redis-pubsub');
    const other = from('relay', 'nats');
    const takes = calls({ end: 'subscribe' });
    expect(outcome([takes, given], [emits(given, 'stock')])).toBe('perhaps');
    // It has neither, and what it publishes on a third gets to no one.
    expect(outcome([takes, other, channel('sales')], [emits(other, 'sales')])).toBe('parted');
  });

  it('hands nothing from a service to itself, which would give one with neither what it does not have', () => {
    const own = to('relay', 'nats');
    const both = service('relay', { stats: { messageCallsUnread: (['publish', 'subscribe'] as const).map((side, i) => ({ end: side, calls: 1, at: [{ file: 'src/b.ts', line: 7 + i, call: `client.${side}` }] })) } });
    expect(outcome([both, own, channel('sales')], [consumes('sales', own)])).toBe('parted');
  });

  it('counts one of a library of several transports only where its service has both, by an end drawn or a library', () => {
    expect(outcome([severalCalls()], [])).toBe('parted');
    for (const only of BOTH) expect([only, outcome([severalCalls([only])], [])]).toEqual([only, 'parted']);
    expect(outcome([severalCalls(['nats'])], [])).toBe('parted');
    // It takes another name with Kafka and has a client of Redis, and the other way round.
    const [taken, given] = [to('relay', 'nestjs-kafka'), from('relay', 'redis-pubsub')];
    expect(outcome([severalCalls(['redis-pubsub']), taken, channel('sales')], [consumes('sales', taken)])).toBe('perhaps');
    expect(outcome([severalCalls(['nestjs-kafka']), given, channel('sales')], [emits(given, 'sales')])).toBe('perhaps');
    // A library that may be on any, or an end whose transport nobody read.
    expect(outcome([severalCalls(['*'])], [])).toBe('perhaps');
    const own = to('relay', 'nestjs-tcp');
    expect(outcome([severalCalls(), own, channel('sales')], [consumes('sales', own)])).toBe('perhaps');
  });

  it('and over two services where each of them can do its part', () => {
    const taken = to('first', 'nestjs-kafka');
    const passed = [to('second', 'nats'), channel('passed')];
    const between = [consumes('stock', taken), consumes('passed', passed[0]!)];
    const chain = (made: typeof severalCalls, first: readonly string[], second: readonly string[]) => outcome([made(first, 'first'), taken, made(second, 'second'), ...passed], between);
    expect(chain(severalCalls, ['nats'], ['redis-pubsub'])).toBe('perhaps');
    expect(chain(severalCalls, ['nestjs-kafka'], ['redis-pubsub'])).toBe('parted');
    expect(chain(severalCalls, ['nats'], ['nestjs-rabbitmq'])).toBe('parted');
    // Of the two a service is between, it has the one it takes: the other may be behind what nobody could follow.
    const followed: typeof severalCalls = (transports, repo) => calls({}, transports, repo);
    expect(chain(followed, ['nestjs-kafka'], ['nestjs-rabbitmq'])).toBe('perhaps');
    expect(outcome([taken, followed(['nestjs-rabbitmq'], 'second'), passed[0]!, passed[1]!], between)).toBe('parted');
  });

  it('and not where its service has neither and is only asked by a request', () => {
    const taken = to('first', 'nestjs-kafka');
    const ask: GraphNode = { id: 'http_out:first', type: 'http_out', label: 'POST', repo: 'first' };
    const route: GraphNode = { id: 'entry:second:http:POST:/stock', type: 'entry', kind: 'http', label: 'POST /stock', repo: 'second' };
    const asked: GraphEdge = { from: ask.id, to: route.id, type: 'http_calls', confidence: 'static' };
    const second = (transport: string) => outcome([taken, ask, route, calls({}, [transport], 'second')], [consumes('stock', taken), asked]);
    expect(second('nats')).toBe('parted');
    expect(second('redis-pubsub')).toBe('perhaps');
  });

  it('is named by the row of two that are parted where it did not count', () => {
    const own = to('relay', 'nestjs-kafka');
    const [note] = joinedWith([own, severalCalls(['nestjs-kafka'])], [consumes('stock', own)]).rows;
    expect(note).toMatchObject({ reason: 'channel-ends-apart' });
    expect(note!.message).toContain('Not read and not counted, as nothing says that it leads from one to the other: relay (src/b.ts:7): client.publish of house-client');
    // One of a service that is not at the channel is none of its business.
    expect(joinedWith([severalCalls(['nestjs-kafka'])], []).rows[0]!.message).not.toContain('Not read and not counted');
  });

  it('names the call, its package and how many more there are', () => {
    const [note] = joinedWith([calls({ package: 'ioredis', transport: 'redis-pubsub', calls: 4 })], []).rows;
    expect(note!.message).toContain('relay (src/b.ts:7): client.publish of ioredis; and 3 more');
  });

  it('counts two of one line that differ in nothing but a value', () => {
    const at = ['0a', '1b', '2c', '3d'].map((valuesMark) => ({ file: 'src/b.ts', line: 7, call: "open('…').publish", valuesMark }));
    const [note] = joinedWith([calls({ package: 'ioredis', transport: 'redis-pubsub', calls: 4, at })], []).rows;
    expect(note!.message).toContain("relay (src/b.ts:7): open('…').publish of ioredis; and 3 more");
  });
});

describe('a binding that was not read may lead a key to its queue (R254)', () => {
  const RABBIT = 'nestjs-rabbitmq';
  const bound = (exchange: string): RecordedQueueBinding => ({ adapter: RABBIT, queue: 'orders', exchange, exchangeText: exchange, key: 'orders', keyText: 'orders', file: 'src/setup.ts', line: 1 });
  const parts = (facts: ExchangeFacts, rows: Unresolved[] = []): string | undefined => {
    const ends = [{ ...from('shop', RABBIT, { exchange: 'sales' }), label: 'orders' }, { ...to('billing', RABBIT, { [CONSUMED_QUEUE_META]: 'orders' }), label: 'orders' }];
    const edges = new Map([emits(ends[0]!, 'orders'), consumes('orders', ends[1]!)].map((edge) => [edgeKey(edge), edge] as const));
    const found = partChannelEnds(new Map([channel('orders'), ...ends, service('setup', { [EXCHANGE_FACTS_META]: facts })].map((node) => [node.id, node])), edges, { rows });
    return found[0]?.reason;
  };
  const [APART, UNSURE] = ['channel-ends-apart', 'channel-ends-unsure'];

  it('parts them where every binding was read', () => {
    expect(parts({ bindings: [bound('returns')] })).toBe(APART);
  });

  it('joins them as a guess where a binding was not read, or none was found', () => {
    expect(parts({ bindings: [bound('returns')] }, [row('queue-binding-unread', 'setup')])).toBe(UNSURE);
    expect(parts({ bindings: [{ ...bound('returns'), exchange: null }] })).toBe(UNSURE);
    expect(parts({})).toBe(UNSURE);
  });

  it('joins them as a guess where the exchange is bound to that of the queue, itself or through another', () => {
    const between = (...pairs: Array<readonly [string | null, string | null]>) => ({ bindings: [bound('returns')], between: pairs.map(([a, b]) => ({ adapter: RABBIT, from: a, to: b })) });
    expect(parts(between(['sales', 'returns']))).toBe(UNSURE);
    expect(parts(between(['sales', 'middle'], ['middle', 'returns']))).toBe(UNSURE);
    expect(parts(between(['sales', null]))).toBe(UNSURE);
    expect(parts(between([null, 'returns']))).toBe(UNSURE);
    expect(parts(between(['returns', 'sales']))).toBe(APART);
    expect(parts(between(['sales', 'elsewhere']))).toBe(APART);
  });
});

describe('the build parts the ends of a channel (R254)', () => {
  const graph = (repo: string, node: GraphNode, edge: GraphEdge, unresolved: Unresolved[] = []): RepoGraph => ({
    schemaVersion: SCHEMA_VERSION,
    repo,
    generatedAt: '2026-01-01T00:00:00.000Z',
    nodes: [{ ...channel('stock'), repo }, node],
    edges: [edge],
    types: {},
    unresolved,
  });
  const built = (unresolved: Unresolved[] = []) =>
    linkGraphs(
      [graph('shop', SHOP, emits(SHOP, 'stock'), unresolved), graph('screens', SCREENS, consumes('stock', SCREENS))],
      parseConfig({ services: ['shop', 'screens'].map((name) => ({ name, repo: `./${name}`, type: 'nestjs' })) } as Parameters<typeof parseConfig>[0]),
      { builtAt: '2026-01-01T00:00:00.000Z' },
    );

  it('marks both edges, says so in a row, and counts the channel as joined at neither end', () => {
    const { project, report } = built();
    expect(project.edges.filter(({ type }) => type === 'emits' || type === 'consumes').map(({ meta }) => meta?.[NOT_REACHED_META])).toEqual(expect.arrayContaining([[SCREENS.id], [SHOP.id]]));
    expect(project.unresolved.map(({ reason }) => reason)).toContain('channel-ends-apart');
    expect(report.channels).toMatchObject({ linked: 0, noConsumers: ['channel:stock'], noProducers: ['channel:stock'] });
  });

  it('hands the rule the rows the readers wrote', () => {
    expect(built([row('file-not-parsed', 'shop')]).report.channels.linked).toBe(1);
  });
});
