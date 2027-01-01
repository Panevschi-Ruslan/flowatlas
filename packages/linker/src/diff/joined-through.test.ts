/**
 * A guess rests on every service on the way (R254): one that writes a table and
 * one that reads it, and one whose own step was read. It is settled only where
 * all of them are the code they were.
 */
import { messageCallKey, nameMark, valuesMarkOf, type GraphEdge, type GraphNode, type MessageBridge, type MessageCallAt, type MessageCallsUnread, type Unresolved } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { partChannelEnds } from '../channel-ends-link.js';
import { edgeKey } from '../order.js';
import { perhapsJoins, settledJoins, type JoinGraph } from './lost-joins.js';

const [KAFKA, REDIS] = ['nestjs-kafka', 'redis-pubsub'];

type Part = readonly [nodes: readonly GraphNode[], edges: readonly GraphEdge[]];

const at = (repo: string, line: number): Pick<GraphNode, 'repo' | 'file' | 'line'> => ({ repo, file: 'src/a.ts', line });
const channelOf = (label: string): GraphNode => ({ id: `channel:${label}`, type: 'channel', label, repo: '' });
const gives = (repo: string, adapter: string, channel?: string, line = 1): Part => {
  const node: GraphNode = { id: `producer:${repo}#src/a.ts:${line}:1`, type: 'producer', label: channel ?? '?', ...at(repo, line), meta: { adapter } };
  return channel === undefined ? [[node], []] : [[node, channelOf(channel)], [{ from: node.id, to: `channel:${channel}`, type: 'emits', confidence: 'static' }]];
};
const takes = (repo: string, adapter: string, channel: string, line = 2): Part => {
  const node: GraphNode = { id: `consumer:${repo}#src/a.ts:On.at${line}`, type: 'consumer', label: channel, ...at(repo, line), meta: { adapter } };
  return [[node, channelOf(channel)], [{ from: `channel:${channel}`, to: node.id, type: 'consumes', confidence: 'static' }]];
};
const query = (repo: string, op: 'read' | 'write', table: string): Part => {
  const node: GraphNode = { id: `db_query:${repo}#src/a.ts:5:1`, type: 'db_query', label: `${op} ${table}`, ...at(repo, 5), meta: { op } };
  const row: GraphNode = { id: `table:${repo}#${table}`, type: 'table', label: table, repo };
  return [[node, row], [{ from: node.id, to: row.id, type: 'queries', confidence: 'static' }]];
};
const service = (repo: string, unread?: MessageCallsUnread): Part => [[{ id: `repo:${repo}`, type: 'repo', label: repo, repo, meta: { stats: unread === undefined ? {} : { messageCallsUnread: [unread] } } }], []];

/** The graph of these, with its ends read as a build reads them. */
const made = (...parts: readonly Part[]): JoinGraph => {
  const nodes = new Map(parts.flatMap(([each]) => each).map((node) => [node.id, structuredClone(node)]));
  const edges = new Map(parts.flatMap(([, each]) => each).map((edge) => [edgeKey(edge), structuredClone(edge)]));
  const unresolved: Unresolved[] = partChannelEnds(nodes, edges);
  return { nodes: [...nodes.values()], edges: [...edges.values()], unresolved };
};

/** What is said of what `shop` publishes. */
const compared = (base: JoinGraph, head: JoinGraph, ...changed: readonly string[]) => {
  const options = { isSameCode: (name: string) => !changed.includes(name) };
  const isOfShop = ({ publishers }: { readonly publishers: readonly string[] }): boolean => publishers.some((id) => id.startsWith('producer:shop#'));
  return { settled: settledJoins(base, head, options).filter(isOfShop).map(({ kind }) => kind), perhaps: perhapsJoins(base, head, options).filter(isOfShop).map(({ kind, calls }) => [kind, ...calls]) };
};

const TWO = [gives('shop', KAFKA, 'stock'), takes('screens', REDIS, 'stock'), takes('intake', KAFKA, 'stock'), gives('outbox', REDIS, 'stock')];

describe('a guess by a table one service writes and another reads', () => {
  const [written, readBack] = [query('intake', 'write', 'outgoing'), query('outbox', 'read', 'outgoing')];
  const base = made(...TWO, written, readBack);
  const GONE = [['broken', 'intake (src/a.ts:5): the table outgoing, which it writes and outbox reads']];

  it.each<[string, string, readonly Part[]]>([
    ['the one that reads it reads it no more', 'outbox', [written]],
    ['the one that reads it reads another', 'outbox', [written, query('outbox', 'read', 'other')]],
    ['the one that writes it writes it no more', 'intake', [readBack]],
    ['the one that writes it writes another', 'intake', [query('intake', 'write', 'other'), readBack]],
  ])('is perhaps broken where %s', (_, changed, left) => {
    expect(compared(base, made(...TWO, ...left), changed)).toEqual({ settled: [], perhaps: GONE });
  });

  it('is settled where neither changed, and is what it was where nothing did', () => {
    expect(compared(base, made(...TWO, written))).toEqual({ settled: ['guess'], perhaps: [] });
    expect(compared(base, base)).toEqual({ settled: [], perhaps: [] });
  });

  it('says so too where another guess still joins the two', () => {
    const relay = [takes('relay', KAFKA, 'stock', 7), gives('relay', REDIS, undefined, 8)];
    expect(compared(made(...TWO, written, readBack, ...relay), made(...TWO, written, ...relay), 'outbox')).toEqual({ settled: [], perhaps: GONE });
  });
});

describe('a guess with a step that was read', () => {
  // `intake` publishes on what was not read, which is `bills` in truth; `outbox` takes `bills` and publishes `stock`.
  const base = made(...TWO, gives('intake', KAFKA, undefined, 7), takes('outbox', KAFKA, 'bills', 8));
  const read = gives('intake', KAFKA, 'bills', 7);

  it('is perhaps broken where that step is taken out as the other is read', () => {
    expect(compared(base, made(...TWO, read), 'outbox')).toMatchObject({ settled: [], perhaps: [['broken', 'intake (src/a.ts:7): a publish whose channel was not read']] });
  });

  it('is settled where a service that is not on the way changed', () => {
    const other = gives('intake', KAFKA, 'prices', 7);
    const aside = [gives('aside', KAFKA, 'aside')];
    const bills = takes('outbox', KAFKA, 'bills', 8);
    expect(compared(made(...TWO, gives('intake', KAFKA, undefined, 7), bills, ...aside), made(...TWO, other, bills), 'aside')).toEqual({ settled: ['guess'], perhaps: [] });
  });
});

describe('a call that differs by a value in it', () => {
  type Written = Pick<MessageCallAt, 'call' | 'valuesMark'>;
  const markOf = (call: string): string => valuesMarkOf({ call })!;
  /** As it is kept now, and as it was before a value was left out. */
  const now = (value: string): Written => ({ call: 'open("…").publish', valuesMark: markOf(`open("${value}").publish`) });
  const before = (value: string): Written => ({ call: `open("${value}").publish` });
  const unmarked: Written = { call: 'open("…").publish' };
  const calls = (all: readonly Written[], hasOthers = true): MessageCallsUnread => {
    const at = all.map((each, i): MessageCallAt => ({ file: 'src/p.ts', line: i + 1, ...each }));
    return { end: 'publish', transport: REDIS, calls: at.length, at: at.slice(0, 3), ...(at.length > 3 && hasOthers ? { others: at.slice(3).map(messageCallKey).sort() } : {}) };
  };
  const madeOf = (all: readonly Written[], hasOthers?: boolean): JoinGraph => made(...TWO, service('intake', calls(all, hasOthers)));
  const NOTHING = { settled: [], perhaps: [] };
  const gone = (what: unknown) => ({ settled: [], perhaps: [['broken', what]] });
  const ONE = gone("intake (src/p.ts:1): open('…').publish");

  it('is told from one that does not, whichever side kept the text as it was written', () => {
    for (const [had, has] of [[now, now], [before, now], [now, before], [before, before]] as const) {
      expect(compared(madeOf([had('stock')]), madeOf([has('prices')]), 'intake')).toEqual(ONE);
      expect(compared(madeOf([had('stock')]), madeOf([has('stock')]), 'intake')).toEqual(NOTHING);
    }
  });

  it('is told also past the third of those alike, and where its place among them is another', () => {
    const [a, b, c, stock, prices] = ['a', 'b', 'c', 'stock', 'prices'].map(now);
    expect(compared(madeOf([a!, b!, c!, stock!]), madeOf([a!, b!, c!, prices!]), 'intake')).toEqual(gone('intake: 1 of 4 calls that were not read, of which only the first 3 are kept by their place'));
    expect(compared(madeOf([a!, b!, c!, stock!]), madeOf([prices!, b!, c!, stock!]), 'intake')).toEqual(ONE);
    expect(compared(madeOf([a!, b!, c!, stock!]), madeOf([stock!, c!, b!, a!]), 'intake')).toEqual(NOTHING);
    // A base without keys has the number of those past the third alone.
    expect(compared(madeOf(['a', 'b', 'c', 'stock'].map(before), false), madeOf([a!, b!, c!, stock!]), 'intake')).toEqual(NOTHING);
  });

  it('is not told where one side has neither the values nor their mark, and names no call for that', () => {
    expect(compared(madeOf([unmarked]), madeOf([now('stock')]), 'intake')).toEqual(NOTHING);
    expect(compared(madeOf([now('stock')]), madeOf([unmarked]), 'intake')).toEqual(NOTHING);
    // One of them is gone for all that.
    expect(compared(madeOf([unmarked, unmarked]), madeOf([now('stock')]), 'intake')).toEqual(gone("intake: 1 of 2 in src/p.ts: open('…').publish"));
  });

  it('is told of a call into a package that carries a channel over', () => {
    const bridged = (value: string): Part => {
      const bridge: MessageBridge = { package: 'house-relay', file: 'src/b.ts', line: 9, ...now(value), transports: [KAFKA, REDIS], nameMarks: [nameMark('stock')] };
      return [[{ id: 'repo:intake', type: 'repo', label: 'intake', repo: 'intake', meta: { stats: { messageBridges: [bridge] } } }], []];
    };
    expect(compared(made(...TWO, bridged('a')), made(...TWO, bridged('b')), 'intake')).toEqual(gone("intake (src/b.ts:9): open('…').publish of house-relay"));
    expect(compared(made(...TWO, bridged('a')), made(...TWO, bridged('a')), 'intake')).toEqual(NOTHING);
  });

  it('is said without the value, also of a base that kept it', () => {
    const base = madeOf([before('hunter2')]);
    expect(JSON.stringify(base.unresolved)).not.toContain('hunter2');
    expect(compared(base, made(...TWO), 'intake')).toEqual(ONE);
  });
});
