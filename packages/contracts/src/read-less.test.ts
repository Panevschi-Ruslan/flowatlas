import type { TypeEntry, TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { isReadLess, type CrossingIn } from './read-less.js';
import { field, object } from './test-graph.js';

/** Whether another version could not have had a finding, by what its graph has of the two types (R256). */
const crossingIn = (types: TypeRegistry, sent: string | null = 'type:web#Sent', want: string | null = 'type:api#Order'): CrossingIn => ({
  lookup: { type: (id) => types[id] },
  crossing: {
    edge: { from: 'http_out:web#src/a.ts:3:1', to: 'entry:api:http:POST:/orders', type: 'http_calls' },
    direction: 'request',
    sender: { service: 'web', symbol: 'web#src/a.ts:send', typeId: sent },
    receiver: { service: 'api', symbol: 'api#src/b.ts:Orders.add', typeId: want },
  } as unknown as CrossingIn['crossing'],
});
const unread = (name: string, kind: 'external' | 'unknown'): TypeEntry => ({ name, kind, declaredIn: '@shop/kit', structuralHash: '' }) as TypeEntry;

const LINE = 'type:@shop/kit#Line';
const NOW: TypeRegistry = {
  'type:web#Sent': object('Sent', [field('id', 'string'), field('lines', `${LINE}[]`), field('by', 'object'), field('pair', `[${LINE}, string]`)]),
  'type:api#Order': object('Order', [field('id', 'string'), field('lines', '{ sku: string; due: string }[]'), field('by', 'Record<string,type:api#Row>'), field('pair', `[${LINE}, string]`)]),
  'type:api#Row': object('Row', [field('sku', 'string')]),
  [LINE]: object('Line', [field('sku', 'string'), field('at', 'type:@shop/kit#Place | null')]),
  'type:@shop/kit#Place': object('Place', [field('row', 'string')]),
};
const isLess = (was: TypeRegistry, at: string, now: TypeRegistry = NOW): boolean => isReadLess(crossingIn({ ...NOW, ...was }), crossingIn({ ...now }), at);

describe('whether a graph has read less of what a finding is about', () => {
  it('is not so where both have the same, and says nothing of a place both leave unread', () => {
    for (const at of ['', 'id', 'lines[].sku', 'lines[].due', 'by.*.sku', 'pair[0].sku', 'lines[].at.row']) expect(isLess({}, at)).toBe(false);
    const external = { [LINE]: unread('Line', 'external') };
    expect(isLess(external, 'lines[].sku', { ...NOW, ...external })).toBe(false);
  });

  it.each(['external', 'unknown'] as const)('is so at and below a type it has as %s, and not beside it', (kind) => {
    const was = { [LINE]: unread('Line', kind) };
    for (const at of ['lines[].due', 'lines[]', 'lines[].at.row', 'pair[0].sku']) expect(isLess(was, at)).toBe(true);
    for (const at of ['', 'id', 'by.*.sku']) expect(isLess(was, at)).toBe(false);
  });

  it('is so where it has no such type, or did not read all of it', () => {
    const { [LINE]: line, ...others } = NOW;
    expect(isReadLess(crossingIn(others), crossingIn(NOW), 'lines[].due')).toBe(true);
    for (const meta of [{ unread: 'too deep' }, { unreadParts: ['type:@shop/kit#Base'] }]) expect(isLess({ [LINE]: { ...(line as TypeEntry), meta } }, 'lines[].due')).toBe(true);
  });

  it('is so where its text says `object` and the other knows more', () => {
    const known = { ...NOW, 'type:web#Sent': { ...(NOW['type:web#Sent'] as TypeEntry), meta: { known: { fields: { by: 'Record<string,type:api#Row>' } } } } };
    expect(isLess({}, 'by.*.sku', known)).toBe(true);
    expect(isLess(known, 'by.*.sku', known)).toBe(false);
    for (const said of ['any', 'unknown', `${LINE} | object`]) expect(isLess({ 'type:api#Order': object('Order', [field('lines', said)]) }, 'lines[].due')).toBe(true);
  });

  it('is not so where it read the whole of a type and that had no such field', () => {
    expect(isLess({ 'type:api#Order': object('Order', [field('id', 'string')]) }, 'lines[].due')).toBe(false);
    expect(isLess({ [LINE]: object('Line', []) }, 'lines[].sku')).toBe(false);
  });

  it('is so where an end had no type there, and not where neither has one now', () => {
    expect(isReadLess(crossingIn(NOW, null), crossingIn(NOW), 'id')).toBe(true);
    expect(isReadLess(crossingIn(NOW, null), crossingIn(NOW, null), 'id')).toBe(false);
  });

  it('is so where one name stood for two types and now each has its own id, and not where a file has another name', () => {
    const at = (want: string, was: string): boolean => {
      const types = { ...NOW, [want]: NOW['type:api#Order'] as TypeEntry, [was]: NOW['type:api#Order'] as TypeEntry };
      return isReadLess(crossingIn(types, 'type:web#Sent', was), crossingIn(types, 'type:web#Sent', want), 'id');
    };
    expect(at('type:api#Order@src/order.dto.ts#Find.Order', 'type:api#Order')).toBe(true);
    expect(at('type:api#Order', 'type:api#Order@src/order.dto.ts')).toBe(true);
    expect(at('type:api#Order@src/order.dto.ts#Find.Order', 'type:api#Order@src/order.dto.ts')).toBe(true);
    expect(at('type:api#Order@src/orders.dto.ts', 'type:api#Order@src/order.dto.ts')).toBe(false);
    expect(at('type:api#Order@src/orders.dto.ts#Find.Order', 'type:api#Order@src/order.dto.ts#Find.Order')).toBe(false);
    expect(at('type:api#Other', 'type:api#Order')).toBe(false);
  });

  it('asks each end by what its own service has under an id', () => {
    const other = { ...(NOW[LINE] as TypeEntry), meta: { readings: [{ in: ['web'], type: unread('Line', 'external') }] } };
    expect(isLess({ [LINE]: other }, 'lines[].due')).toBe(true);
    expect(isLess({ [LINE]: { ...other, meta: { readings: [{ in: ['admin'], type: unread('Line', 'external') }] } } }, 'lines[].due')).toBe(false);
  });
});
