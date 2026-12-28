import { describe, expect, it } from 'vitest';
import { foldReach } from './reach.js';

/** What a walk from one id finds. */
const walked = (graph: Readonly<Record<string, readonly string[]>>, from: string): string[] => {
  const found = new Set([from]);
  for (const id of found) for (const next of graph[id] ?? []) found.add(next);
  return [...found].sort();
};
const reachOf = (graph: Readonly<Record<string, readonly string[]>>): ((id: string) => string[]) =>
  foldReach<string[]>((id) => graph[id] ?? [], (circle, ledTo) => [...new Set([...circle, ...[...ledTo].flat()])].sort());

describe('what all a type leads to makes of it (R235)', () => {
  it('is what a walk from each finds, through circles, circles in circles and ways that meet', () => {
    const graphs: Array<Record<string, string[]>> = [
      { a: ['b', 'c'], b: ['d'], c: ['d'], d: [] },
      { a: ['b'], b: ['c'], c: ['a', 'd'], d: ['e'], e: ['d'] },
      { a: ['a', 'b'], b: ['c', 'gone'], c: ['b', 'd'], d: ['c', 'a'] },
    ];
    // Every graph of a rule, so that no order of entering is missed.
    for (let seed = 1; seed <= 200; seed += 1) {
      const ids = Array.from({ length: 9 }, (_, at) => `t${at}`);
      graphs.push(Object.fromEntries(ids.map((id, at) => [id, ids.filter((_, to) => (seed * (at * 9 + to + 7) * 7919) % 11 < 2)])));
    }
    for (const graph of graphs) {
      const reach = reachOf(graph);
      expect(Object.keys(graph).map(reach)).toEqual(Object.keys(graph).map((id) => walked(graph, id)));
      const backwards = reachOf(graph);
      for (const id of Object.keys(graph).reverse()) expect(backwards(id)).toEqual(walked(graph, id));
    }
  });

  it('is worked out once for a circle, however many ask, and no deeper than there is room for', () => {
    const length = 20_000;
    let folds = 0;
    const next = (id: string): string[] => (Number(id) === length - 1 ? ['0'] : [`${Number(id) + 1}`, '0']);
    const sizeOf = foldReach<number>(next, (circle, ledTo) => ((folds += 1), circle.length + [...ledTo].reduce((sum, each) => sum + each, 0)));
    for (let id = 0; id < length; id += 1) expect(sizeOf(`${id}`)).toBe(length);
    expect(folds).toBe(1);
  });
});
