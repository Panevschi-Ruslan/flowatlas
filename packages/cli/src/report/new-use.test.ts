import type { GraphNode } from '@flowatlas/core';
import type { GraphDb, SpecCaller, SpecNewUseContext } from '@flowatlas/linker';
import { describe, expect, it } from 'vitest';
import { newUseOf } from './new-use.js';

/** One side of a graph, as far as a consumer's reading asks it; how often each handler was read is counted. */
const sideOf = (fields: Record<string, string[]>) => {
  const readings = new Map<string, number>();
  const node = (id: string): GraphNode | undefined => {
    const read = fields[id.replace('handler:', '')];
    if (!id.startsWith('handler:') || read === undefined) return { id, type: 'method', label: id, repo: 'shop' };
    readings.set(id, (readings.get(id) ?? 0) + 1);
    return { id, type: 'method', label: id, repo: 'shop', meta: { fieldsRead: read.map((field) => ({ field, line: 1 })) } };
  };
  const db = { node, edgesFrom: (id: string) => [{ to: `handler:${id}` }] } as unknown as GraphDb;
  return { db, readings };
};
const callersOf = (...ids: string[]): SpecCaller[] => ids.map((id) => ({ id, service: id.startsWith('mail') ? 'mail' : 'shop', via: 'consumes' }) as unknown as SpecCaller);
const publishOf = (node: string, callers: SpecCaller[], asked: string[] = []): SpecNewUseContext => ({
  operation: { kind: 'send', node } as SpecNewUseContext['operation'],
  callers,
  before: callers,
  isSent: (field) => {
    asked.push(field);
    return field === 'sku' ? 'yes' : 'no';
  },
  takesBody: false,
});

describe('what a consumer reads now and did not before (R240)', () => {
  it('reads each consumer once a side, whatever publishes to it', () => {
    const ids = ['shop.a', 'shop.b', 'shop.c', 'mail.a'];
    const fields = Object.fromEntries(ids.map((id) => [id, ['sku']]));
    const base = sideOf(fields);
    const head = sideOf(fields);
    const ask = newUseOf({ base: base.db, head: head.db });
    for (const publish of ['p1', 'p2', 'p3', 'p4', 'p5']) expect(ask(publishOf(publish, callersOf(...ids)))).toEqual({ reads: [], unread: [], fits: true });
    const once = ids.map((id) => [`handler:${id}`, 1]);
    expect([[...base.readings].sort(), [...head.readings].sort()]).toEqual([[...once].sort(), [...once].sort()]);
  });

  it('asks once a publish whether a field is sent', () => {
    const { db } = sideOf({ 'shop.a': ['sku', 'batch'], 'shop.b': ['sku', 'batch'], 'shop.c': ['batch'] });
    const asked: string[] = [];
    newUseOf({ base: db, head: db })(publishOf('p', callersOf('shop.a', 'shop.b', 'shop.c'), asked));
    expect(asked.sort()).toEqual(['batch', 'sku']);
  });

  it('weighs a field against what the same service read, and no other', () => {
    const base = sideOf({ 'shop.a': ['sku'], 'shop.b': ['batch'], 'mail.a': ['sku'] });
    const head = sideOf({ 'shop.a': ['sku', 'batch'], 'shop.b': ['shelf'], 'mail.a': ['batch'] });
    const { reads } = newUseOf({ base: base.db, head: head.db })(publishOf('p', callersOf('shop.a', 'shop.b', 'mail.a')));
    // `batch` was read in the shop already; that it is not sent there makes `shelf` a guess.
    expect(reads.map(({ field, callers, isGuess }) => [field, callers.map((caller) => caller.id), isGuess])).toEqual([
      ['shelf', ['shop.b'], true],
      ['batch', ['mail.a'], false],
    ]);
  });
});
