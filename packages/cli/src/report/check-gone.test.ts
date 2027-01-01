import { MESSAGE_TYPE_KIND, type GraphEdge, type GraphNode, type Unresolved } from '@flowatlas/core';
import type { LostJoin } from '@flowatlas/linker';
import { describe, expect, it } from 'vitest';
import { compareCrossings, type Comparison, type SideGraph } from './check-gone.js';
import type { Crossing } from './check-open.js';

/** A publish of a method to one channel, which one consumer takes. */
interface Publish {
  method: string;
  file: string;
  line: number;
  isExcused?: boolean;
  channel?: string;
  /** The type of message it sends, which is a channel of its own beside the other. */
  kind?: string;
  service?: string;
}
interface Side {
  publishes: Publish[];
  /** The method that takes them. */
  to?: string;
  /** Methods that are there and publish nothing. */
  others?: Array<[file: string, method: string]>;
  /** Who calls whom, by id; both are there for it. */
  calls?: Array<[from: string, to: string]>;
  gaps?: Unresolved[];
}

const consumer = (method = 'Alerts.on'): string => `consumer:alerts#src/alerts.ts:${method}`;
const node = (id: string, file: string, repo = 'shop'): GraphNode => ({ id, type: 'method', label: id, repo, file });
const idOf = ({ file, line, service = 'shop' }: Publish): string => `producer:${service}#${file}:${line}:4`;
const edge = (from: string, type: GraphEdge['type'], to: string): GraphEdge => ({ from, type, to, confidence: 'static' });
const channelsOf = ({ channel = 'channel:sold', kind }: Publish): string[] => (kind === undefined ? [channel] : [channel, `${channel}#${kind}`]);

const nodeOf = (id: string): GraphNode => {
  const [repo = '', rest = ''] = id.split('#');
  return node(id, rest.slice(0, rest.indexOf(':')), repo);
};

const graphOf = ({ publishes, to, others = [], calls = [], gaps = [] }: Side): SideGraph => ({
  nodes: [
    node(consumer(to), 'src/alerts.ts', 'alerts'),
    ...publishes.flatMap((each) => [node(idOf(each), each.file, each.service), node(`${each.service ?? 'shop'}#${each.file}:${each.method}`, each.file, each.service)]),
    ...publishes.flatMap((each) => (each.kind === undefined ? [] : [{ ...node(channelsOf(each)[1]!, each.file), type: 'channel' as const, kind: MESSAGE_TYPE_KIND }])),
    ...others.map(([file, method]) => node(`shop#${file}:${method}`, file)),
    ...calls.flat().map(nodeOf),
  ],
  edges: [
    ...publishes.flatMap((each) => channelsOf(each).flatMap((channel) => [edge(idOf(each), 'emits', channel), edge(channel, 'consumes', consumer(to))])),
    ...calls.map(([from, called]) => edge(from, 'calls', called)),
  ],
  unresolved: gaps,
});
const crossingsOf = ({ publishes, to }: Side): Crossing[] =>
  publishes.map((each) => ({
    exchange: { edge: { from: idOf(each), to: consumer(to), type: 'emits' }, symbols: [`${each.service ?? 'shop'}#${each.file}:${each.method}`, consumer(to)] },
    isExcused: each.isExcused === true,
  }));

const compare = (deployed: Side, candidate: Side): Comparison =>
  compareCrossings({ deployed: crossingsOf(deployed), candidate: crossingsOf(candidate) }, { deployed: graphOf(deployed), candidate: graphOf(candidate) }, []);
const cast = (file: string, line: number, method: string, call = '(this.bus as any).publish'): Unresolved => ({ service: 'shop', file, line, reason: 'call-dynamic-receiver', level: 'info', symbol: `${method} -> ${call}` });

const goneIn = (compared: Comparison): string[] => compared.gone.map(({ crossing }) => crossing.exchange.edge.from);
/** What each new gap is taken for the place of. */
const placesIn = (compared: Comparison): Array<string | undefined> => compared.gaps.map((gap) => compared.at(gap, new Set())?.crossing.exchange.edge.from);

const A = 'src/a.ts';
const B = 'src/b.ts';
const C = 'src/c.ts';
const place = { method: 'Orders.place', file: A, line: 9 };
const again = { method: 'Orders.again', file: A, line: 20 };

describe('the crossings that run and are not in what ships', () => {
  it.each<[name: string, deployed: Side, candidate: Side, gone: string[]]>([
    ['none, on another line', { publishes: [place] }, { publishes: [{ ...place, line: 30 }] }, []],
    ['none, in a file of another name', { publishes: [place] }, { publishes: [{ ...place, file: B }] }, []],
    ['none, by another name', { publishes: [place] }, { publishes: [{ ...place, method: 'Orders.sell' }] }, []],
    // The other file had the method before, and the old one still has it: neither is a move.
    ['one, where its namesake elsewhere is still there', { publishes: [place, { ...place, file: B }] }, { publishes: [{ ...place, file: B }], others: [[A, 'Orders.place']] }, [idOf(place)]],
    ['one, where its method is still there and another gains one', { publishes: [place] }, { publishes: [{ ...place, file: B }], others: [[A, 'Orders.place']] }, [idOf(place)]],
    ['one, where its method is still there and a new one gains one', { publishes: [place] }, { publishes: [again], others: [[A, 'Orders.place']] }, [idOf(place)]],
    ['one, where the method that gains one was there', { publishes: [place], others: [[A, 'Orders.again']] }, { publishes: [again] }, [idOf(place)]],
    ['one, where its method goes over another channel', { publishes: [place] }, { publishes: [{ ...place, channel: 'channel:held' }] }, [idOf(place)]],
    ['one of two in a method, the one whose line is not there', { publishes: [place, { ...place, line: 10 }] }, { publishes: [{ ...place, line: 10 }] }, [idOf(place)]],
    ['one, where its method moved without it and another is new', { publishes: [place] }, { publishes: [{ ...place, method: 'Orders.sell' }], others: [[B, 'Orders.place']] }, [idOf(place)]],
    ['one, where the method that gains one moved here', { publishes: [place], others: [[C, 'Orders.sell']] }, { publishes: [{ ...place, method: 'Orders.sell' }] }, [idOf(place)]],
    ['one, where another service gains one in a method of that name', { publishes: [place] }, { publishes: [{ ...place, service: 'stock' }] }, [idOf(place)]],
    ['none, where the consumer and the type it takes are renamed', { publishes: [{ ...place, kind: 'Sold' }] }, { publishes: [{ ...place, kind: 'ItemSold' }], to: 'Alerts.onSold' }, []],
    ['the one in the file that lost it, with the consumer renamed', { publishes: [place, { ...place, file: B }] }, { publishes: [{ ...place, file: B }], others: [[A, 'Orders.keep']], to: 'Alerts.onSold' }, [idOf(place)]],
    ['the one that is not in the class under its new name', { publishes: [place, again] }, { publishes: [{ ...again, method: 'Sales.again', line: 40 }] }, [idOf(place)]],
    ['one renamed beside a namesake that stays', { publishes: [place, { ...place, file: B }] }, { publishes: [{ ...place, method: 'Orders.sell' }, { ...place, file: B }] }, []],
    ['none, where the one that is gone is excused', { publishes: [place, { ...place, line: 10, isExcused: true }] }, { publishes: [place] }, []],
    ['the other one, where an excused one is still there', { publishes: [place, { ...place, line: 10, isExcused: true }] }, { publishes: [{ ...place, line: 12, isExcused: true }] }, [idOf(place)]],
    ['the other one, where nothing says which is still there', { publishes: [place, { ...place, line: 10, isExcused: true }] }, { publishes: [{ ...place, line: 12 }] }, [idOf(place)]],
  ])('%s', (_name, deployed, candidate, gone) => {
    expect(goneIn(compare(deployed, candidate))).toEqual(gone);
  });

  it('is one, where another consumer takes it and the first is still there', () => {
    const deployed: Side = { publishes: [place] };
    const candidate: Side = { publishes: [place], to: 'Alerts.other' };
    const graph = graphOf(candidate);
    const still = { ...graph, nodes: [...graph.nodes, node(consumer(), 'src/alerts.ts', 'alerts')] };
    expect(goneIn(compareCrossings({ deployed: crossingsOf(deployed), candidate: crossingsOf(candidate) }, { deployed: graphOf(deployed), candidate: still }, []))).toEqual([idOf(place)]);
  });

  it('counts no channel with one end', () => {
    const alone = (edge: Crossing['exchange']['edge']): Crossing => ({ exchange: { edge, symbols: [] }, isExcused: false });
    const side = graphOf({ publishes: [place] });
    const compared = compareCrossings({ deployed: [alone({ from: idOf(place), to: 'channel:sold', type: 'emits' })], candidate: crossingsOf({ publishes: [place] }) }, { deployed: side, candidate: side }, []);
    expect(compared.gone).toEqual([]);
  });

  it.each(['', '@2'])('is the join that was lost, whose end is on another line now: %j after the place (R253)', (query) => {
    const at = (line: number): string => `db_query:shop#${A}:${line}:4${query}`;
    const target = 'table:alerts#sold';
    const crossing: Crossing = { exchange: { edge: { from: at(5), to: target, type: 'queries' }, symbols: [`shop#${A}:Orders.place`, target] }, isExcused: false };
    const lost: LostJoin = { kind: 'target-gone', caller: at(9), target, edge: 'queries', service: 'shop', targetService: 'alerts', now: 'no-edge', targetRemoved: false };
    const compared = compareCrossings(
      { deployed: [crossing], candidate: [] },
      { deployed: { nodes: [node(at(5), A)], edges: [edge(at(5), 'queries', target)], unresolved: [] }, candidate: { nodes: [node(at(9), A)], edges: [], unresolved: [] } },
      [lost],
    );
    expect(compared.gone.map((each) => each.isLost)).toEqual([true]);
  });
});

const PLACE = `shop#${A}:Orders.place`;
const TELL = `shop#${A}:Orders.tell`;
const tell = { method: 'Orders.tell', file: A, line: 40 };
const list = `shop#${A}:Orders.list`;

describe('a crossing handed over by a call', () => {
  const none: Side = { publishes: [] };
  it.each<[name: string, deployed: Side, candidate: Side, gone: string[]]>([
    ['is there in a method the old one calls', { publishes: [place] }, { publishes: [tell], calls: [[PLACE, TELL]] }, []],
    ['is there two calls down', { publishes: [place] }, { publishes: [tell], calls: [[PLACE, list], [list, TELL]] }, []],
    ['is there for two methods at once', { publishes: [place, again] }, { publishes: [tell], calls: [[PLACE, TELL], [`shop#${A}:Orders.again`, TELL]] }, []],
    ['is there in one that published before and is called now', { publishes: [place, tell] }, { publishes: [tell], calls: [[PLACE, TELL]] }, []],
    ['is there in one that was called before and publishes now', { publishes: [place], calls: [[PLACE, TELL]] }, { publishes: [tell], calls: [[PLACE, TELL]] }, []],
    ['is gone where the one it calls published before', { publishes: [place, tell], calls: [[PLACE, TELL]] }, { publishes: [tell], calls: [[PLACE, TELL]] }, [idOf(place)]],
    ['is gone where it led there before, over another method', { publishes: [place, tell], calls: [[PLACE, TELL]] }, { publishes: [tell], calls: [[PLACE, list], [list, TELL]] }, [idOf(place)]],
    ['is gone where nothing calls the new one', { publishes: [place] }, { publishes: [tell], others: [[A, 'Orders.place']] }, [idOf(place)]],
    ['is gone where the new one calls it', { publishes: [place] }, { publishes: [tell], calls: [[TELL, PLACE]] }, [idOf(place)]],
    ['is gone where the new one publishes to another channel', { publishes: [place] }, { publishes: [{ ...tell, channel: 'channel:held' }], calls: [[PLACE, TELL]] }, [idOf(place)]],
    ['is gone where the new one is excused', { publishes: [place] }, { publishes: [{ ...tell, isExcused: true }], calls: [[PLACE, TELL]] }, [idOf(place)]],
    ['is gone for one of two of a method', { publishes: [place, { ...place, line: 10 }] }, { publishes: [tell], calls: [[PLACE, TELL]] }, [idOf({ ...place, line: 10 })]],

    ['is back in the method that called the old one', { publishes: [tell], calls: [[PLACE, TELL]] }, { publishes: [place] }, []],
    ['is back over a method that is gone too', { publishes: [tell], calls: [[PLACE, list], [list, TELL]] }, { publishes: [place] }, []],
    ['is gone where the old one is still there', { publishes: [tell], calls: [[PLACE, TELL]] }, { publishes: [place], others: [[A, 'Orders.tell']] }, [idOf(tell)]],
    ['is gone where one of two that called it has none', { publishes: [tell], calls: [[PLACE, TELL], [list, TELL]] }, { publishes: [place], others: [[A, 'Orders.list']] }, [idOf(tell)]],
    ['is gone where the one that called it published before', { publishes: [tell, place], calls: [[PLACE, TELL]] }, { publishes: [place] }, [idOf(tell)]],
    ['is gone with every method that led to it', { publishes: [tell], calls: [[PLACE, TELL]] }, none, [idOf(tell)]],
    ['is gone where methods that are gone called each other', { publishes: [tell], calls: [[list, TELL], [TELL, list]] }, none, [idOf(tell)]],
    ['is back in a renamed class', { publishes: [tell, again], calls: [[PLACE, TELL]] }, { publishes: [{ ...place, method: 'Sales.place' }, { ...again, method: 'Sales.again' }] }, []],

    [
      'is there in one that a method of a renamed class calls now',
      { publishes: [place, again, { method: 'tell', file: B, line: 4 }] },
      { publishes: [{ ...again, method: 'Sales.again' }, { method: 'tell', file: B, line: 4 }], calls: [[`shop#${A}:Sales.place`, `shop#${B}:tell`]] },
      [],
    ],

    // The new method was taken for the renamed one of another that is gone, which nothing says it is.
    ['leaves a method that is gone, gone', { publishes: [place, again] }, { publishes: [tell], calls: [[PLACE, TELL]] }, [idOf(again)]],
    ['leaves a method renamed that its callers call', { publishes: [place, again], calls: [[list, `shop#${A}:Orders.again`]] }, { publishes: [tell], calls: [[PLACE, TELL], [list, TELL]] }, []],
  ])('%s', (_name, deployed, candidate, gone) => {
    expect(goneIn(compare(deployed, candidate))).toEqual(gone);
  });

  const alerts = (method: string): string => `alerts#src/alerts.ts:${method}`;
  const toBoth: Array<[string, string]> = [[alerts('Alerts.handle'), alerts('Alerts.on')]];
  it.each<[name: string, deployed: Side, candidate: Side, gone: string[]]>([
    ['is there where the new one calls the old', { publishes: [place] }, { publishes: [place], to: 'Alerts.handle', calls: toBoth }, []],
    ['is there where the old one called the new', { publishes: [place], to: 'Alerts.handle', calls: toBoth }, { publishes: [place] }, []],
    ['is gone where neither calls the other', { publishes: [place] }, { publishes: [place], to: 'Alerts.handle', calls: [[alerts('Alerts.other'), alerts('Alerts.on')]] }, [idOf(place)]],
    ['is gone where the old one is still there and called the new', { publishes: [place], to: 'Alerts.handle', calls: toBoth }, { publishes: [place], calls: [[alerts('Alerts.handle'), alerts('Alerts.page')]] }, [idOf(place)]],
    ['is gone for one of two publishes of a method', { publishes: [place, { ...place, line: 10 }] }, { publishes: [place], to: 'Alerts.handle', calls: toBoth }, [idOf({ ...place, line: 10 })]],
  ])('at the end that takes it, %s', (_name, deployed, candidate, gone) => {
    expect(goneIn(compare(deployed, candidate))).toEqual(gone);
  });

  // The handler is wrapped in the same deploy: each end is asked by itself (R246).
  const wrapped = (publishes: Publish[], calls: Array<[string, string]> = [], more: Partial<Side> = {}): Side => ({ publishes, to: 'Alerts.handle', calls: [...calls, ...toBoth], ...more });
  const led: Array<[string, string]> = [[PLACE, TELL]];
  it.each<[name: string, deployed: Side, candidate: Side, gone: string[]]>([
    ['is gone where the one it calls published before', { publishes: [place, tell], calls: led }, wrapped([tell], led), [idOf(place)]],
    ['is gone where the one it calls published before, on another line now', { publishes: [place, tell], calls: led }, wrapped([{ ...tell, line: 38 }], led), [idOf(place)]],
    ['is gone where the one that called it published before', { publishes: [tell, place], calls: led }, wrapped([place]), [idOf(tell)]],
    ['is there in a method the old one calls', { publishes: [place] }, wrapped([tell], led), []],
    ['is there where the one it calls has both now', { publishes: [place, tell], calls: led }, wrapped([tell, { ...tell, line: 44 }], led), []],
    ['is there for both that publish still', { publishes: [place, tell], calls: led }, wrapped([place, tell], led), []],
    ['is gone where the one it calls sends another type, as before', { publishes: [{ ...place, kind: 'Sold' }, { ...tell, kind: 'Held' }], calls: led }, wrapped([{ ...tell, kind: 'Held' }], led), [idOf(place)]],
    ['is gone where the one it calls published before, and hands that on', { publishes: [place, again], calls: [[PLACE, `shop#${A}:Orders.again`]] }, wrapped([tell], [[PLACE, `shop#${A}:Orders.again`], [`shop#${A}:Orders.again`, TELL]]), [idOf(place)]],
    ['is there where the one it calls hands on both', { publishes: [place, again], calls: [[PLACE, `shop#${A}:Orders.again`]] }, wrapped([tell, { ...tell, line: 44 }], [[PLACE, `shop#${A}:Orders.again`], [`shop#${A}:Orders.again`, TELL]]), []],
    ['is there where both call a new one', { publishes: [place, again], calls: [[PLACE, `shop#${A}:Orders.again`]] }, wrapped([tell], [[PLACE, `shop#${A}:Orders.again`], [`shop#${A}:Orders.again`, TELL], [PLACE, TELL]]), []],
    ['is there where the one it calls sends its type now as well', { publishes: [{ ...place, kind: 'Sold' }, { ...tell, kind: 'Held' }], calls: led }, wrapped([{ ...tell, kind: 'Held', line: 50 }, { ...tell, kind: 'Sold' }], led), []],
    ['is there in a method of another name', { publishes: [place] }, wrapped([{ ...place, method: 'Orders.sell' }]), []],
    ['is there for both in methods of other names', { publishes: [place, again] }, wrapped([{ ...place, method: 'Orders.sell' }, { ...again, method: 'Orders.repeat' }]), []],
    ['is gone in a method of another name, where the new handler does not call the old', { publishes: [place] }, { publishes: [{ ...place, method: 'Orders.sell' }], to: 'Alerts.handle', calls: [[alerts('Alerts.other'), alerts('Alerts.on')]] }, [idOf(place)]],
    ['is gone where the other name was there', { publishes: [place], others: [[A, 'Orders.sell']] }, wrapped([{ ...place, method: 'Orders.sell' }]), [idOf(place)]],
    ['is gone for one of two where one method has another name', { publishes: [place, again] }, wrapped([{ ...place, method: 'Orders.sell' }]), [idOf(again)]],
    // As without the wrapped handler: the new method is what the other one calls, and nothing says that it is the renamed one.
    ['is gone with its method, where the new one is what another calls', { publishes: [place, again] }, wrapped([tell], led), [idOf(again)]],
    ['is there in a method of another name that its callers call', { publishes: [place, again], calls: [[list, `shop#${A}:Orders.again`]] }, wrapped([tell], [...led, [list, TELL]]), []],
  ])('with the handler wrapped as well, %s', (_name, deployed, candidate, gone) => {
    expect(goneIn(compare(deployed, candidate))).toEqual(gone);
  });

  it('is gone at the end that takes it, where the publish moved into a new method as well', () => {
    const [on, log] = [consumer('Alerts.on'), consumer('Alerts.log')];
    const calls: Array<[string, string]> = [[alerts('Alerts.log'), alerts('Alerts.on')]];
    const sideOf = (publish: Publish, takers: string[], more: Array<[string, string]> = []) => {
      const graph = graphOf({ publishes: [publish], calls: [...calls, ...more] });
      const crossings = takers.map((to): Crossing => ({ exchange: { edge: { from: idOf(publish), to, type: 'emits' }, symbols: [`shop#${A}:${publish.method}`, to] }, isExcused: false }));
      return { crossings, graph: { ...graph, nodes: [...graph.nodes, node(log, 'src/alerts.ts', 'alerts')], edges: [...graph.edges.filter((each) => each.type !== 'consumes'), ...takers.map((to) => edge('channel:sold', 'consumes', to))] } };
    };
    const was = sideOf(place, [on, log]);
    for (const now of [sideOf(place, [log]), sideOf(tell, [log], led)]) {
      const compared = compareCrossings({ deployed: was.crossings, candidate: now.crossings }, { deployed: was.graph, candidate: now.graph }, []);
      expect(compared.gone.map(({ crossing }) => crossing.exchange.edge.to)).toEqual([on]);
    }
  });

  it('is gone at the end that takes it, where the other handler called that one before and is wrapped', () => {
    const [on, log, handle] = ['Alerts.on', 'Alerts.log', 'Alerts.handle'];
    const sideOf = (takers: string[], calls: Array<[string, string]>) => {
      const graph = graphOf({ publishes: [place], calls: calls.map(([from, to]) => [alerts(from), alerts(to)]) });
      const crossings = takers.map((to): Crossing => ({ exchange: { edge: { from: idOf(place), to: consumer(to), type: 'emits' }, symbols: [PLACE, consumer(to)] }, isExcused: false }));
      return { crossings, graph: { ...graph, edges: [...graph.edges.filter((each) => each.type !== 'consumes'), ...takers.map((to) => edge('channel:sold', 'consumes', consumer(to)))] } };
    };
    const goneTo = (was: ReturnType<typeof sideOf>, now: ReturnType<typeof sideOf>): string[] =>
      compareCrossings({ deployed: was.crossings, candidate: now.crossings }, { deployed: was.graph, candidate: now.graph }, []).gone.map(({ crossing }) => crossing.exchange.edge.to);
    const was = sideOf([on, log], [[on, log]]);
    expect(goneTo(was, sideOf([handle], [[handle, on], [on, log]]))).toEqual([consumer(log)]);
    expect(goneTo(was, sideOf([handle], [[handle, on], [on, log], [handle, log]]))).toEqual([]);
    expect(goneTo(was, sideOf([handle, 'Alerts.page'], [[handle, on], [on, log], ['Alerts.page', log]]))).toEqual([]);
  });

  // The new one calls the one that stays, so it is not the other under a new name (R246).
  it.each<[name: string, stays: string, went: string, calls: Array<[string, string]>, before: Array<[string, string]>, gone: string[]]>([
    ['the one it does not call', 'Alerts.on', 'Alerts.log', [['Alerts.handle', 'Alerts.on']], [], ['Alerts.log']],
    ['the one it does not call, the other way round', 'Alerts.log', 'Alerts.on', [['Alerts.handle', 'Alerts.log']], [], ['Alerts.on']],
    ['neither, where it calls both', 'Alerts.on', 'Alerts.log', [['Alerts.handle', 'Alerts.on'], ['Alerts.on', 'Alerts.log']], [], []],
    ['the one that stays, where the other called it before and may be the new one', 'Alerts.on', 'Alerts.log', [['Alerts.handle', 'Alerts.on']], [['Alerts.log', 'Alerts.on']], ['Alerts.on']],
  ])('is gone at the end that takes it, where one of two handlers is wrapped and the other dropped: %s', (_name, stays, went, calls, before, gone) => {
    const sideOf = (publish: Publish, takers: string[], pairs: Array<[string, string]>) => {
      const graph = graphOf({ publishes: [publish], to: takers[0]!, calls: pairs.map(([from, to]) => [alerts(from), alerts(to)]) });
      const crossings = takers.map((to): Crossing => ({ exchange: { edge: { from: idOf(publish), to: consumer(to), type: 'emits' }, symbols: [`shop#${A}:${publish.method}`, consumer(to)] }, isExcused: false }));
      return { crossings, graph: { ...graph, nodes: [...graph.nodes, ...takers.map((to) => node(consumer(to), 'src/alerts.ts', 'alerts'))], edges: [...graph.edges.filter((each) => each.type !== 'consumes'), ...takers.map((to) => edge('channel:sold', 'consumes', consumer(to)))] } };
    };
    const was = sideOf(place, [stays, went], before);
    for (const publish of [place, { ...place, method: 'Orders.sell' }]) {
      const now = sideOf(publish, ['Alerts.handle'], calls);
      const compared = compareCrossings({ deployed: was.crossings, candidate: now.crossings }, { deployed: was.graph, candidate: now.graph }, []);
      expect(compared.gone.map(({ crossing }) => crossing.exchange.edge.to)).toEqual(gone.map(consumer));
    }
  });

  // Before and after the other by name, which is the order they are asked in.
  it.each(['Alerts.add', 'Alerts.on'])('is gone with its handler %s, where the one it called takes it as before, and is there where that one took none', (on) => {
    const log = 'Alerts.log';
    const sideOf = (takers: string[], calls: Array<[string, string]>) => {
      const graph = graphOf({ publishes: [place], to: takers[0]!, calls: calls.map(([from, to]) => [alerts(from), alerts(to)]) });
      const crossings = takers.map((to): Crossing => ({ exchange: { edge: { from: idOf(place), to: consumer(to), type: 'emits' }, symbols: [PLACE, consumer(to)] }, isExcused: false }));
      return { crossings, graph: { ...graph, edges: [...graph.edges.filter((each) => each.type !== 'consumes'), ...takers.map((to) => edge('channel:sold', 'consumes', consumer(to)))] } };
    };
    const now = sideOf([log], []);
    const goneFrom = (was: ReturnType<typeof sideOf>): string[] =>
      compareCrossings({ deployed: was.crossings, candidate: now.crossings }, { deployed: was.graph, candidate: now.graph }, []).gone.map(({ crossing }) => crossing.exchange.edge.to);
    expect(goneFrom(sideOf([on, log], [[on, log]]))).toEqual([consumer(on)]);
    expect(goneFrom(sideOf([on], [[on, log]]))).toEqual([]);
  });

  it.each<[name: string, deployed: Side, candidate: Side, places: Array<string | undefined>]>([
    ['in the old method, with the handler wrapped as well', { publishes: [place, tell], calls: led }, wrapped([tell], led, { gaps: [cast(A, 9, 'Orders.place')] }), [idOf(place)]],
    ['in a new method, with the publish in another new one and the handler wrapped', { publishes: [place] }, wrapped([{ ...place, method: 'Orders.sell' }], [], { gaps: [cast(A, 30, 'Orders.offer')] }), [idOf(place)]],
    ['in the old method, which is asked about', { publishes: [place] }, { publishes: [tell], calls: [[PLACE, TELL]], gaps: [cast(A, 9, 'Orders.place')] }, [idOf(place)]],
    ['in another method it calls now', { publishes: [place] }, { publishes: [tell], calls: [[PLACE, TELL], [PLACE, list]], gaps: [cast(A, 50, 'Orders.list')] }, [idOf(place)]],
    ['in the method that has it, or another', { publishes: [place], others: [[A, 'Orders.list']] }, { publishes: [tell], calls: [[PLACE, TELL]], gaps: [cast(A, 41, 'Orders.tell'), cast(A, 50, 'Orders.list')] }, [undefined, undefined]],
    ['in the file, and in no method', { publishes: [place] }, { publishes: [tell], calls: [[PLACE, TELL]], gaps: [{ ...cast(A, 1, ''), symbol: 'LEDGER' }] }, [idOf(place)]],
    ['of a crossing that is gone, in a method the old one calls elsewhere', { publishes: [place] }, { publishes: [], calls: [[PLACE, `shop#${B}:tell`]], gaps: [cast(B, 4, 'tell')] }, [idOf(place)]],
    ['of a crossing that is gone, back in a method elsewhere', { publishes: [tell], calls: [[`shop#${B}:run`, TELL]] }, { publishes: [], others: [[A, 'Orders.list']], gaps: [cast(B, 4, 'run')], calls: [] }, [idOf(tell)]],
  ])('and a new gap %s', (_name, deployed, candidate, places) => {
    expect(placesIn(compare(deployed, candidate))).toEqual(places);
  });

  it('takes an old gap along, and asks about it only where its method lost a crossing', () => {
    const gap = cast(A, 9, 'Orders.place', '(this.log as any).add');
    const moved = cast(A, 41, 'Orders.tell', '(this.log as any).add');
    const kept = compare({ publishes: [place], gaps: [gap] }, { publishes: [tell], calls: [[PLACE, TELL]], gaps: [moved] });
    expect([kept.gone, kept.gaps.map((each) => [each.isGuess, kept.at(each, new Set())])]).toEqual([[], [[true, undefined]]]);
    const apart = compare({ publishes: [place], gaps: [gap] }, { publishes: [tell], calls: [[PLACE, TELL], [PLACE, list]], gaps: [{ ...moved, symbol: 'Orders.list -> (this.log as any).add' }] });
    expect(placesIn(apart)).toEqual([undefined]);
    const lost = compare({ publishes: [place], gaps: [gap] }, { publishes: [], calls: [[PLACE, TELL]], gaps: [moved] });
    expect(placesIn(lost)).toEqual([idOf(place)]);
    const other = compare({ publishes: [again], others: [[A, 'Orders.again']], gaps: [gap] }, { publishes: [], others: [[A, 'Orders.again']], calls: [[PLACE, TELL]], gaps: [moved] });
    expect([goneIn(other), placesIn(other)]).toEqual([[idOf(again)], [undefined]]);
  });
});

describe('many publishers merged into one while the handlers are wrapped', () => {
  /** How often a map or a set was asked, which no slow machine changes. */
  const lookupsOf = (run: () => void): number => {
    const { get } = Map.prototype;
    const { has } = Set.prototype;
    let count = 0;
    Map.prototype.get = function (key: unknown): unknown {
      count += 1;
      return get.call(this, key);
    };
    Set.prototype.has = function (value: unknown): boolean {
      count += 1;
      return has.call(this, value);
    };
    try {
      run();
    } finally {
      Map.prototype.get = get;
      Set.prototype.has = has;
    }
    return count;
  };
  type Calls = Array<[from: string, to: string]>;
  const shop = (method: string): string => `shop#${A}:${method}`;
  const alerts = (method: string): string => `alerts#src/alerts.ts:${method}`;
  const sideOf = (publishes: Publish[], handlers: string[], calls: Calls): { graph: SideGraph; crossings: Crossing[] } => {
    const sides = handlers.map((to): Side => ({ publishes, to, calls }));
    const graphs = sides.map(graphOf);
    return { graph: { nodes: graphs.flatMap(({ nodes }) => nodes), edges: graphs.flatMap(({ edges }) => edges), unresolved: [] }, crossings: sides.flatMap(crossingsOf) };
  };
  const merged = (count: number, handlers: number, isChain: boolean): { gone: number; lookups: number } => {
    const publishes = Array.from({ length: count }, (_, at): Publish => ({ method: `Items.p${at}`, file: A, line: at + 1 }));
    const takers = Array.from({ length: handlers }, (_, at) => `Alerts.on${at}`);
    const chain: Calls = isChain ? publishes.slice(1).map(({ method }, at) => [shop(publishes[at]!.method), shop(method)]) : [];
    const was = sideOf(publishes, takers, chain);
    const now = sideOf(
      [{ method: 'Items.tell', file: A, line: 9000 }],
      takers.map((name) => `${name}Wrapped`),
      [...chain, ...publishes.map(({ method }): Calls[number] => [shop(method), shop('Items.tell')]), ...takers.map((name): Calls[number] => [alerts(`${name}Wrapped`), alerts(name)])],
    );
    let gone = -1;
    const lookups = lookupsOf(() => {
      gone = compareCrossings({ deployed: was.crossings, candidate: now.crossings }, { deployed: was.graph, candidate: now.graph }, []).gone.length;
    });
    return { gone, lookups };
  };

  it.each<[name: string, handlers: number, isChain: boolean, growth: number]>([
    ['one handler', 1, false, 2.5],
    ['four handlers', 4, false, 2.5],
    ['one handler, each publisher calling the next', 1, true, 4.5],
    ['four handlers, each publisher calling the next', 4, true, 4.5],
  ])('costs no more than a walk for each publisher: %s', (_name, handlers, isChain, growth) => {
    const [few, many] = [merged(40, handlers, isChain), merged(80, handlers, isChain)];
    expect([few.gone, many.gone]).toEqual([0, 0]);
    expect(many.lookups / few.lookups).toBeLessThan(growth);
  });
});

describe('the order the crossings come in', () => {
  it('says neither which is gone nor which is named', () => {
    const deployed: Side = { publishes: [9, 10, 11, 100].map((line) => ({ ...place, line })) };
    const candidate: Side = { publishes: [{ ...place, line: 50 }], gaps: [cast(A, 70, 'Orders.place')] };
    const turned = (side: Side): Side => ({ ...side, publishes: [...side.publishes].reverse() });
    const found = compare(deployed, candidate);
    expect(goneIn(found)).toEqual([10, 11, 100].map((line) => idOf({ ...place, line })));
    const again = compare(turned(deployed), turned(candidate));
    expect([goneIn(again), placesIn(again)]).toEqual([goneIn(found), placesIn(found)]);
  });

  it('says not which of the gaps of a renamed method is new', () => {
    const others: Side['others'] = [[C, 'Else.run']];
    const now = [30, 31, 100].map((line) => cast(A, line, 'Orders.sell'));
    const was: Side = { publishes: [], others, gaps: [cast(A, 9, 'Orders.place'), cast(A, 10, 'Orders.place')] };
    for (const gaps of [now, [...now].reverse()]) expect(compare(was, { publishes: [], others, gaps }).gaps).toMatchObject([{ line: 100 }]);
  });
});

describe('a gap that is new, and the crossing it may be the place of', () => {
  it.each<[name: string, deployed: Side, candidate: Side, places: Array<string | undefined>]>([
    ['in the same file', { publishes: [place, again] }, { publishes: [again], gaps: [cast(A, 9, 'Orders.place')] }, [idOf(place)]],
    ['in the same file, and another method', { publishes: [place], others: [[A, 'Orders.list']] }, { publishes: [], gaps: [cast(A, 40, 'Orders.list')] }, [idOf(place)]],
    ['in a file that was there, and is another', { publishes: [place], others: [[B, 'Orders.list']] }, { publishes: [], others: [[B, 'Orders.list']], gaps: [cast(B, 4, 'Orders.list')] }, [undefined]],
    ['in a new file, the old one gone', { publishes: [place] }, { publishes: [], gaps: [cast(B, 4, 'Stock.list')] }, [idOf(place)]],
    ['in a new file beside the old one', { publishes: [place] }, { publishes: [], others: [[A, 'Orders.list']], gaps: [cast(B, 4, 'Stock.list')] }, [undefined]],
    ['in the method, moved to a file that was there', { publishes: [place], others: [[B, 'Orders.list']] }, { publishes: [], others: [[A, 'Orders.keep']], gaps: [cast(B, 4, 'Orders.place')] }, [idOf(place)]],
    ['in the consumer, which is where it was', { publishes: [place] }, { publishes: [], gaps: [{ ...cast('src/alerts.ts', 4, 'Alerts.on'), service: 'alerts' }] }, [undefined]],
    [
      'in one of two that are gone, by its method',
      { publishes: [place, again] },
      { publishes: [], gaps: [cast(A, 20, 'Orders.again')] },
      [idOf(again)],
    ],
    [
      'in one of two of a method, by its line',
      { publishes: [place, { ...place, line: 10 }, { ...place, line: 11 }] },
      { publishes: [{ ...place, line: 14 }, { ...place, line: 15 }], gaps: [cast(A, 10, 'Orders.place')] },
      [idOf({ ...place, line: 10 })],
    ],
    [
      'in the class under its new name, in a file that was there',
      { publishes: [place, again], others: [[B, 'Other.list']] },
      { publishes: [{ ...again, method: 'Sales.again' }], others: [[A, 'Keep.list']], gaps: [cast(B, 4, 'Sales.place')] },
      [idOf(place)],
    ],
    [
      'in the method by its own name, in another class and a new file',
      { publishes: [place] },
      { publishes: [], others: [[A, 'Orders.keep']], gaps: [cast(B, 4, 'Sales.place')] },
      [idOf(place)],
    ],
    [
      'in a method of that name that was there',
      { publishes: [place], others: [[B, 'Sales.place']] },
      { publishes: [], others: [[A, 'Orders.keep']], gaps: [cast(B, 4, 'Sales.place')] },
      [undefined],
    ],
    [
      'in a new method, while another new one is taken for the renamed',
      { publishes: [place] },
      { publishes: [{ ...place, method: 'Orders.tell' }], gaps: [cast(A, 30, 'Orders.sell')] },
      [idOf(place)],
    ],
    ['in a method that was there, beside a renamed one', { publishes: [place], others: [[A, 'Orders.list']] }, { publishes: [{ ...place, method: 'Orders.sell' }], gaps: [cast(A, 30, 'Orders.list')] }, [undefined]],
    [
      'in a method of a renamed class, beside a crossing that is still read',
      { publishes: [place], others: [[A, 'Orders.list']] },
      { publishes: [{ ...place, method: 'Sales.place' }], gaps: [cast(A, 30, 'Sales.list')] },
      [undefined],
    ],
  ])('%s', (_name, deployed, candidate, places) => {
    expect(placesIn(compare(deployed, candidate))).toEqual(places);
  });

  it('takes two that are gone for two gaps', () => {
    const { gone, gaps, at } = compare({ publishes: [place, again], others: [[A, 'Orders.list']] }, { publishes: [], gaps: [cast(A, 40, 'Orders.list')] });
    expect(at(gaps[0]!, new Set())!.gone).toBe(gone[0]);
    expect(at(gaps[0]!, new Set([gone[0]!]))!.gone).toBe(gone[1]);
  });

  it('is an old one, whose words name the method as it was called', () => {
    const gap = (method: string): Unresolved => ({ service: 'shop', file: A, line: 9, reason: 'channel-dynamic', level: 'info', symbol: `${method} -> send`, message: `the channel ${method} sends to is not read` });
    const renamed = { ...place, method: 'Orders.sell' };
    expect(compare({ publishes: [place], gaps: [gap('Orders.place')] }, { publishes: [renamed], gaps: [gap('Orders.sell')] }).gaps).toEqual([]);
  });

  it.each<[name: string, was: Unresolved, now: Unresolved, count: number]>([
    ['on another line', cast(A, 9, 'Orders.place'), cast(A, 30, 'Orders.place'), 0],
    ['in a renamed file', cast(A, 9, 'Orders.place'), cast(B, 9, 'Orders.place'), 0],
    ['in a renamed method', cast(A, 9, 'Orders.place'), cast(A, 9, 'Orders.sell'), 0],
    ['in a renamed class and file', cast(A, 9, 'Orders.place'), cast(B, 9, 'Sales.place'), 0],
    ['that says something else now', { ...cast(A, 9, 'Orders.place'), message: 'typed any' }, { ...cast(A, 9, 'Orders.place'), message: 'of no type' }, 1],
    ['another call in the same method', cast(A, 9, 'Orders.place', '(this.log as any).add'), cast(A, 9, 'Orders.place'), 1],
    ['the same call in a method that was there', cast(A, 9, 'Orders.place'), cast(A, 9, 'Orders.list'), 1],
  ])('an old gap %s: %#', (_name, was, now, count) => {
    const others: Side['others'] = [[A, 'Orders.list'], [C, 'Else.run']];
    expect(compare({ publishes: [], others, gaps: [was] }, { publishes: [], others, gaps: [now] }).gaps).toHaveLength(count);
  });
});

describe('a gap in a row that stands for many', () => {
  const folded = (files: string[], sites: Array<[file: string, method: string]>): Unresolved => ({
    ...cast(sites[0]![0], 1, sites[0]![1]),
    sites: sites.length + files.length,
    meta: { causes: [{ cause: 'any-typed', sites: sites.length + files.length, samples: sites.map(([file, method], at) => ({ file, line: at + 1, symbol: `${method} -> x` })), files: [...new Set(files)] }] },
  });
  const named: Array<[string, string]> = [[C, 'One.run'], [C, 'Two.run'], [C, 'Three.run']];
  const others: Side['others'] = named;
  const gapsOf = (was: Unresolved, now: Unresolved, publishes: Publish[] = []) => compare({ publishes, others, gaps: [was] }, { publishes: [], others: [...others, [A, 'Orders.place']], gaps: [now] });

  it('is none where the row is the same', () => {
    expect(gapsOf(folded([C], named), folded([C], named)).gaps).toEqual([]);
  });

  it('is in the file the row did not have', () => {
    const compared = gapsOf(folded([C], named), folded([C, A], named), [place]);
    expect(compared.gaps).toMatchObject([{ file: A }]);
    expect(placesIn(compared)).toEqual([idOf(place)]);
  });

  it('is asked about and not said where some went and some came', () => {
    const compared = gapsOf(folded([A, C], named), folded([A], [...named.slice(1), [C, 'Four.run']]), [place]);
    expect(compared.gaps).toMatchObject([{ isGuess: true }]);
    expect(placesIn(compared)).toEqual([idOf(place)]);
  });
});
