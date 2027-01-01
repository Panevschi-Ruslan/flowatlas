import { NOT_REACHED_META, PERHAPS_REACHED_META, type GraphEdge, type GraphNode, type MessageCallsUnread } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { joinDiff, lostJoins, perhapsJoins, perhapsSaid, settledJoins, settledSaid, type JoinGraph, type JoinOptions } from './lost-joins.js';

/**
 * A channel whose ends are read to be apart in the head and were joined in the
 * base (R254): by a guess, or by an older flowatlas that said neither. A guess
 * that ended is settled only where what made it is read now in the same code;
 * what is gone may have carried the messages. An end that is gone is gone all
 * the same.
 */
const ORDERS = 'channel:orders';
type Mark = typeof NOT_REACHED_META | typeof PERHAPS_REACHED_META;

const publisher = (service: string): string => `producer:${service}#src/app.ts:1:1`;
const consumer = (service: string): string => `consumer:${service}#src/app.ts:On.take`;

interface Ends {
  /** By service, the adapter of each. */
  readonly from?: Readonly<Record<string, string>>;
  readonly to?: Readonly<Record<string, string>>;
  readonly marks?: readonly (readonly [from: string, to: string, mark: Mark])[];
  /** By service, the calls of it that were not read, each at a line of `src/push.ts`. */
  readonly unread?: Readonly<Record<string, readonly (readonly [line: number, call: string, more?: Partial<MessageCallsUnread>])[]>>;
}

const KAFKA = 'nestjs-kafka';
const REDIS = 'redis-pubsub';

const graphOf = ({ from = {}, to = {}, marks = [], unread = {} }: Ends): JoinGraph => {
  const node = (id: string, type: GraphNode['type'], repo: string, adapter?: string): GraphNode => ({ id, type, label: id, repo, file: 'src/app.ts', line: 1, meta: { adapter } });
  const edge = (type: GraphEdge['type'], a: string, b: string, far: (mark: Mark) => string[]): GraphEdge => {
    const meta = Object.fromEntries([NOT_REACHED_META, PERHAPS_REACHED_META].map((mark) => [mark, far(mark as Mark)] as const).filter(([, ids]) => ids.length > 0));
    return { from: a, to: b, type, confidence: 'static', ...(Object.keys(meta).length === 0 ? {} : { meta }) };
  };
  const services = Object.entries(unread).map(([name, calls]): GraphNode => {
    const messageCallsUnread = calls.map(([line, call, more]): MessageCallsUnread => ({ end: 'publish', calls: 1, at: [{ file: 'src/push.ts', line, call }], ...more }));
    return { id: `repo:${name}`, type: 'repo', label: name, repo: name, meta: { stats: { messageCallsUnread, messageTransports: [REDIS] } } };
  });
  return {
    nodes: [
      node(ORDERS, 'channel', 'shop'),
      ...Object.entries(from).map(([name, adapter]) => node(publisher(name), 'producer', name, adapter)),
      ...Object.entries(to).map(([name, adapter]) => node(consumer(name), 'consumer', name, adapter)),
      ...services,
    ],
    edges: [
      ...Object.keys(from).map((name) => edge('emits', publisher(name), ORDERS, (mark) => marks.filter(([a, , said]) => a === name && said === mark).map(([, b]) => consumer(b)))),
      ...Object.keys(to).map((name) => edge('consumes', ORDERS, consumer(name), (mark) => marks.filter(([, b, said]) => b === name && said === mark).map(([a]) => publisher(a)))),
    ],
    unresolved: [],
  };
};

const TWO = { from: { shop: KAFKA }, to: { screens: REDIS } };
const PARTED: Ends = { ...TWO, marks: [['shop', 'screens', NOT_REACHED_META]] };
const parted = graphOf(PARTED);
const GUESSED: Ends = { ...TWO, marks: [['shop', 'screens', PERHAPS_REACHED_META]], unread: { relay: [[4, 'redis.publish']] } };
const guessed = graphOf(GUESSED);
const ENDS = { channel: ORDERS, publishers: [publisher('shop')], consumers: [consumer('screens')] };
const lost = (base: JoinGraph, head: JoinGraph): string[] => lostJoins(base, head).map(({ kind, caller }) => `${kind} ${caller}`);
const same: JoinOptions = { isSameCode: () => true };

describe('a guess that ended (R254)', () => {
  const CALL = 'relay (src/push.ts:4): redis.publish';

  it('may have been right where what it rested on is gone, or is read in code that changed', () => {
    expect(lost(guessed, parted)).toEqual([]);
    expect(settledJoins(guessed, parted)).toEqual([]);
    expect(perhapsJoins(guessed, parted)).toEqual([{ kind: 'broken', ...ENDS, calls: [CALL] }]);
    expect(perhapsJoins(guessed, parted, { isSameCode: (service) => service !== 'relay' })).toHaveLength(1);
    expect(perhapsSaid(perhapsJoins(guessed, parted))).toEqual([
      `perhaps broken: on \`${ORDERS}\`, \`${publisher('shop')}\` and \`${consumer('screens')}\` were joined by a guess and are apart now: \`${CALL}\` is gone or changed. If it carried the messages, this breaks them`,
    ]);
  });

  it('is settled where all it rested on is read now, in the same code', () => {
    expect(perhapsJoins(guessed, parted, same)).toEqual([]);
    expect(settledJoins(guessed, parted, same)).toEqual([{ kind: 'guess', ...ENDS }]);
    const [said] = settledSaid(settledJoins(guessed, parted, same));
    expect(said).toContain('a guess is settled');
    expect(said).not.toMatch(/nothing broke/i);
  });

  it('is not settled where one of two is still not read, or stands for others nobody named', () => {
    const two = graphOf({ ...GUESSED, unread: { relay: [[4, 'redis.publish'], [9, 'out.publish', { package: 'house-bus' }]] } });
    // The one that is left is in a service that has neither transport any more.
    const left = { ...parted, nodes: [...parted.nodes, ...graphOf({ unread: { relay: [[12, 'out.publish', { package: 'house-bus', transport: 'nats' }]] } }).nodes.slice(1)] };
    expect(settledJoins(two, left, same)).toEqual([]);
    expect(perhapsJoins(two, left, same)).toMatchObject([{ kind: 'broken', calls: [CALL] }]);
    const more = graphOf({ ...GUESSED, unread: { relay: [[4, 'redis.publish', { calls: 5 }]] } });
    expect(perhapsJoins(more, parted, same)).toMatchObject([{ kind: 'broken', calls: [`${CALL}, and 4 more alike`] }]);
  });

  it('says that the call still stands where it only leads there no more', () => {
    const still = { ...parted, nodes: [...parted.nodes, ...graphOf({ unread: { relay: [[7, 'redis.publish', { transport: 'nats' }]] } }).nodes.slice(1)] };
    expect(perhapsJoins(guessed, still, same)).toEqual([{ kind: 'broken', ...ENDS, calls: [CALL], still: true }]);
    expect(perhapsSaid(perhapsJoins(guessed, still, same))[0]).toContain('still stands there, and nothing leads from one to the other by it any more');
  });

  it('names nothing where nobody can say what it rested on', () => {
    const base = graphOf({ ...TWO, marks: [['shop', 'screens', PERHAPS_REACHED_META]] });
    expect(perhapsJoins(base, parted, same)).toEqual([{ kind: 'broken', ...ENDS, calls: [] }]);
    expect(perhapsSaid(perhapsJoins(base, parted, same))[0]).toContain('what the guess rested on is not known');
  });

  it('is one line for all of a channel', () => {
    const many = { from: { shop: KAFKA, admin: KAFKA }, to: { screens: REDIS, tills: REDIS } };
    const all = ['shop', 'admin'].flatMap((a) => ['screens', 'tills'].map((b) => [a, b] as const));
    const marked = (mark: Mark, unread: Ends['unread'] = {}) => graphOf({ ...many, unread, marks: all.map(([a, b]) => [a, b, mark]) });
    const rows = perhapsJoins(marked(PERHAPS_REACHED_META, GUESSED.unread), marked(NOT_REACHED_META));
    expect(rows).toEqual([{ kind: 'broken', channel: ORDERS, publishers: [publisher('admin'), publisher('shop')], consumers: [consumer('screens'), consumer('tills')], calls: [CALL] }]);
    expect(perhapsSaid(rows)).toHaveLength(1);
  });

  it('is said where the listener has another publisher too', () => {
    const three = { from: { shop: KAFKA, admin: REDIS }, to: { screens: REDIS } };
    const [before, after] = [PERHAPS_REACHED_META, NOT_REACHED_META].map((mark) => graphOf({ ...three, unread: mark === PERHAPS_REACHED_META ? GUESSED.unread! : {}, marks: [['shop', 'screens', mark as Mark]] }));
    expect(perhapsJoins(before!, after!)).toMatchObject([{ kind: 'broken', publishers: [publisher('shop')] }]);
  });
});

describe('a guess that stands, part of which is gone (R254)', () => {
  type Calls = NonNullable<Ends['unread']>[string];
  const guess = (relay: Calls): JoinGraph => graphOf({ ...GUESSED, unread: { relay } });
  const goneOf = (before: Calls, after: Calls, options?: JoinOptions): string[] => perhapsJoins(guess(before), guess(after), options).flatMap(({ calls }) => calls);
  const [push, more]: Calls = [[4, 'redis.publish'], [9, 'out.publish']];
  /** Calls alike, of which the first three are kept by their place. */
  const alike = (calls: number, ...at: readonly (readonly [file: string, line: number, call: string])[]): JoinGraph =>
    graphOf({ ...GUESSED, unread: { relay: [[0, '', { calls, at: at.map(([file, line, call]) => ({ file, line, call })) }]] } });
  const goneAlike = (before: JoinGraph, after: JoinGraph): string[] => perhapsJoins(before, after).flatMap(({ calls }) => calls);

  it('names the call, though another keeps the two joined', () => {
    const rows = perhapsJoins(guess([push!, more!]), guess([more!]));
    expect(rows).toEqual([{ kind: 'broken', ...ENDS, calls: ['relay (src/push.ts:4): redis.publish'], left: true }]);
    expect(perhapsSaid(rows)[0]).toMatch(/^perhaps broken: .* are still joined by a guess.*`relay \(src\/push\.ts:4\): redis\.publish` is gone or changed\. If it carried the messages, this breaks them$/);
    expect(settledJoins(guess([push!, more!]), guess([more!]))).toEqual([]);
  });

  it('says nothing of one that only moved in its file, is of a package that is known now, or is read in the same code', () => {
    expect(goneOf([push!, more!], [[40, 'redis.publish'], [2, 'out.publish']])).toEqual([]);
    expect(goneOf([push!, more!], [[4, 'redis.publish', { package: 'ioredis', transport: REDIS }], more!])).toEqual([]);
    expect(goneOf([push!, more!], [more!], same)).toEqual([]);
    expect(goneOf([push!], [push!, more!])).toEqual([]);
  });

  it('counts two that read alike in one file', () => {
    expect(goneOf([[0, '', { calls: 2, at: [{ file: 'src/push.ts', line: 4, call: 'redis.publish' }, { file: 'src/push.ts', line: 9, call: 'redis.publish' }] }]], [push!])).toEqual(['relay: 1 of 2 in src/push.ts: redis.publish']);
  });

  it('has two of one line as two', () => {
    const [first, second]: Calls = [[4, 'bus.publish', { package: 'house-bus' }], [4, 'line.publish', { package: 'house-line' }]];
    expect(goneOf([first!, second!], [first!])).toEqual(['relay (src/push.ts:4): line.publish of house-line']);
    expect(goneOf([first!, second!], [second!])).toEqual(['relay (src/push.ts:4): bus.publish of house-bus']);
  });

  it('asks all of those alike, and not only the ones that are named', () => {
    const [a, b, c, d] = [['src/a.ts', 1, 'a.publish'], ['src/b.ts', 1, 'b.publish'], ['src/c.ts', 1, 'c.publish'], ['src/d.ts', 1, 'd.publish']] as const;
    // One of those not named is gone.
    expect(goneAlike(alike(5, a, b, c), alike(4, a, b, c))).toEqual(['relay: 1 of 5 calls that were not read, of which only the first 3 are kept by their place']);
    // One that is named is gone, and the next of them is named in its place.
    expect(goneAlike(alike(5, a, b, c), alike(4, b, c, d))).toEqual(['relay (src/a.ts:1): a.publish']);
    // One before them is new, and pushes one out.
    expect(goneAlike(alike(3, b, c, d), alike(4, a, b, c))).toEqual([]);
    // One before them is new and one is gone: the number is what it was.
    expect(goneAlike(alike(5, b, c, d), alike(5, a, b, c))).toEqual(['relay: 1 of 5 calls that were not read, of which only the first 3 are kept by their place']);
    expect(goneAlike(alike(5, a, b, c), alike(5, a, b, c))).toEqual([]);
    expect(goneAlike(alike(5, a, b, c), alike(6, a, b, c))).toEqual([]);
  });

  it('asks an end that was drawn without its name as well', () => {
    const drawn = (...lines: number[]): JoinGraph => {
      const graph = guess([more!]);
      const ends = lines.map((line): GraphNode => ({ id: `producer:relay:${line}`, type: 'producer', label: '?', repo: 'relay', file: 'src/out.ts', line, meta: { adapter: REDIS } }));
      return { ...graph, nodes: [...graph.nodes, ...ends] };
    };
    expect(goneAlike(drawn(3), drawn())).toEqual(['relay (src/out.ts:3): a publish whose channel was not read']);
    expect(goneAlike(drawn(3, 8), drawn(3))).toEqual(['relay: 1 of 2 in src/out.ts: a publish whose channel was not read']);
    expect(goneAlike(drawn(3), drawn(5))).toEqual([]);
  });
});

describe('a base made by an older flowatlas, which joins every two ends of one name (R254)', () => {
  /** A graph with the nodes of its services, none of which says what was not read. */
  const olderOf = (ends: Ends, ...services: string[]): JoinGraph => {
    const graph = graphOf(ends);
    return { ...graph, nodes: [...graph.nodes, ...services.map((name): GraphNode => ({ id: `repo:${name}`, type: 'repo', label: name, repo: name, meta: { stats: {} } }))] };
  };

  it('is not broken by the change where what it holds of the two parts them, and no file that was read changed', () => {
    const older = olderOf(TWO, 'shop', 'screens');
    expect(lost(older, parted)).toEqual([]);
    const files: JoinOptions = { isSameCode: (_service, by) => by === 'files' };
    expect(settledJoins(older, parted, files)).toEqual([{ kind: 'older', ...ENDS }]);
    expect(perhapsJoins(older, parted, files)).toEqual([]);
  });

  it('may be broken where a service on the way changed: it did not keep a call it could not read', () => {
    const older = olderOf(TWO, 'shop', 'screens', 'docs');
    const but = (...changed: string[]): JoinOptions => ({ isSameCode: (service) => !changed.includes(service) });
    expect(settledJoins(older, parted, but('shop'))).toEqual([]);
    expect(lost(older, parted)).toEqual([]);
    expect(perhapsJoins(older, parted, but('shop'))).toEqual([{ kind: 'broken', ...ENDS, calls: ['shop'], unkept: true }]);
    expect(perhapsSaid(perhapsJoins(older, parted, but('shop')))[0]).toMatch(/^perhaps broken: .*did not keep the calls it could not read\. The code of `shop` is not known to be what it was/);
    // It has no messages at all.
    expect(settledJoins(older, parted, but('docs'))).toEqual([{ kind: 'older', ...ENDS }]);
  });

  it('may be broken where one with no end changed and called a library of messages', () => {
    const older = olderOf(TWO, 'shop', 'screens');
    const calling = (name: string): JoinGraph => ({ ...older, nodes: [...older.nodes, { id: 'repo:docs', type: 'repo', label: 'docs', repo: 'docs', meta: { stats: { skippedExternalCalls: { [name]: 1 } } } }] });
    const options: JoinOptions = { isSameCode: (service) => service !== 'docs', transportsOf: (name) => (name === 'ioredis' ? [REDIS] : []) };
    expect(perhapsJoins(calling('ioredis'), parted, options)).toMatchObject([{ calls: ['docs'], unkept: true }]);
    expect(perhapsJoins(calling('express'), parted, options)).toEqual([]);
  });

  it('is not asked for what it did not keep where it kept some', () => {
    const newer = graphOf({ ...TWO, from: { shop: KAFKA }, unread: { docs: [[3, 'out.publish', { transport: 'nats' }]] } });
    const rows = settledJoins(newer, parted);
    expect(rows).toEqual([{ kind: 'older', ...ENDS }]);
    // The publisher may have changed, and an older version have read it wrong: only what the graph holds is said (R242).
    expect(settledSaid(rows)).toEqual([`not known to be broken by this change: on \`${ORDERS}\` the base graph, made by an older flowatlas, joins two ends of one name, and what it holds of them parts them as well`]);
  });

  it('is asked as any other where what it holds says that they may be joined', () => {
    const { marks: _marks, ...unmarked } = GUESSED;
    const older = graphOf(unmarked);
    expect(lost(older, parted)).toEqual([]);
    expect(settledJoins(older, parted)).toEqual([]);
    expect(perhapsJoins(older, parted)).toMatchObject([{ kind: 'broken', calls: ['relay (src/push.ts:4): redis.publish'] }]);
    expect(settledJoins(older, parted, same)).toMatchObject([{ kind: 'guess' }]);
  });

  it('says nothing of a guess there is now, which it could not make', () => {
    expect(joinDiff(graphOf(TWO), guessed)).toEqual({ lost: [] });
  });
});

describe('a guess that is new (R254)', () => {
  const CALL = 'relay (src/push.ts:4): redis.publish';

  it('is said, with the call it rests on, where the two were apart', () => {
    const rows = perhapsJoins(parted, guessed);
    expect(rows).toEqual([{ kind: 'guessed', ...ENDS, calls: [CALL] }]);
    expect(perhapsSaid(rows)).toEqual([`on \`${ORDERS}\`, \`${publisher('shop')}\` and \`${consumer('screens')}\` were apart, and are joined by a guess now, because of \`${CALL}\``]);
    expect(perhapsJoins(guessed, guessed)).toEqual([]);
  });

  it('names what the base did not have, and all of it where it had each', () => {
    const [had, more] = [[4, 'redis.publish', { transport: 'nats' }] as const, [9, 'out.publish'] as const];
    const base = { ...parted, nodes: [...parted.nodes, ...graphOf({ unread: { relay: [had] } }).nodes.slice(1)] };
    expect(perhapsJoins(base, graphOf({ ...GUESSED, unread: { relay: [[5, 'redis.publish'], more] } }))).toMatchObject([{ calls: ['relay (src/push.ts:9): out.publish'] }]);
    expect(perhapsJoins(base, guessed)).toMatchObject([{ calls: [CALL] }]);
  });

  it('may have broken them where they were surely joined', () => {
    const relayed = { from: { shop: KAFKA, relay: REDIS }, to: { relay: KAFKA, screens: REDIS } };
    const before = graphOf({ ...relayed, marks: [['relay', 'relay', NOT_REACHED_META]] });
    const rows = perhapsJoins(before, guessed);
    expect(rows).toEqual([{ kind: 'weaker', ...ENDS, calls: [CALL] }]);
    expect(perhapsSaid(rows)[0]).toMatch(/^perhaps broken: .* and are only by a guess now, because of .*If it does not carry the messages, this breaks them$/);
  });
});

describe('a pair that was joined for sure and is parted (R254)', () => {
  it('is broken: one end went to another transport', () => {
    const one = graphOf({ from: { shop: REDIS }, to: { screens: REDIS } });
    expect(lost(one, parted)).toEqual([`no-consumer ${publisher('shop')}`, `no-producer ${consumer('screens')}`]);
    expect(joinDiff(one, parted, same)).not.toHaveProperty('settled');
    expect(joinDiff(one, parted, same)).not.toHaveProperty('perhaps');
  });

  it('or what carried the messages over is gone', () => {
    const relayed = { from: { shop: KAFKA, relay: REDIS }, to: { relay: KAFKA, screens: REDIS } };
    const before = graphOf({ ...relayed, marks: [['relay', 'relay', NOT_REACHED_META]] });
    expect(lost(before, parted)).toEqual([`no-consumer ${publisher('shop')}`, `no-producer ${consumer('screens')}`]);
  });
});

describe('an end that is gone is named (R254)', () => {
  const alone = graphOf({ to: { screens: REDIS } });
  const unheard = graphOf({ from: { shop: KAFKA } });

  it.each([
    ['joined as a guess', guessed],
    ['joined by an older flowatlas', graphOf(TWO)],
  ])('where the two were %s', (_, base) => {
    expect(lost(base, alone)).toEqual([`no-producer ${consumer('screens')}`]);
    expect(lost(base, unheard)).toEqual([`no-consumer ${publisher('shop')}`]);
  });

  it('where the two were parted, as nothing that broke', () => {
    expect(lost(parted, alone)).toEqual([]);
    expect(settledJoins(parted, alone)).toEqual([{ kind: 'gone', ...ENDS, gone: [publisher('shop')] }]);
    expect(settledJoins(parted, unheard)).toEqual([{ kind: 'gone', ...ENDS, gone: [consumer('screens')] }]);
    expect(settledSaid(settledJoins(parted, alone))).toEqual([expect.stringContaining(`\`${publisher('shop')}\` is gone from \`${ORDERS}\``)]);
  });

  it('where another publisher is still there and does not reach the listener', () => {
    const before = graphOf({ from: { shop: KAFKA, admin: REDIS }, to: { screens: REDIS }, marks: [['shop', 'screens', NOT_REACHED_META]] });
    expect(lost(before, parted)).toEqual([`no-producer ${consumer('screens')}`]);
  });
});
