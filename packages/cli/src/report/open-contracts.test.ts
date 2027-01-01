import { checkContracts, type ContractFinding } from '@flowatlas/contracts';
import type { ProjectGraph } from '@flowatlas/core';
import type { DiffContracts, SpecUncompared } from '@flowatlas/linker';
import { describe, expect, it } from 'vitest';
import { oncePerPlace, withContracts, withoutUnseen } from './open-contracts.js';

const EDGE = { from: 'http_out:web#src/client.ts:12:5', to: 'entry:orders:http:GET:/orders', type: 'http_calls' };
const finding = (field: string, extra: Partial<ContractFinding> = {}): ContractFinding =>
  ({
    edge: EDGE,
    direction: 'response',
    field,
    rule: 'missing_required',
    severity: 'error',
    sender: { service: 'orders', symbol: 'orders#src/api.ts:Orders.list', typeId: 'type:orders#Orders' },
    receiver: { service: 'web', symbol: 'web#src/client.ts:Client.list', typeId: 'type:web#Orders' },
    ...extra,
  }) as unknown as ContractFinding;

const graph = { nodes: [{ id: 'orders#src/api.ts:Orders.list', type: 'method', label: 'list', repo: 'orders', file: 'src/api.ts', line: 7 }], edges: [], types: {} } as unknown as ProjectGraph;
const checked = { graph, report: checkContracts(graph) };
const contracts = (...found: ContractFinding[]): DiffContracts => ({ new: found, fixed: [] }) as unknown as DiffContracts;

const row = (extra: Partial<SpecUncompared> = {}): SpecUncompared => ({ service: 'orders', operation: 'GET /orders', field: 'response.by', side: 'both', file: 'src/api.ts', line: 7, users: ['web'], behind: 'unknown', ...extra });

describe('what a base side read by an earlier flowatlas leaves open (R259)', () => {
  it('is one row for a place, however many rules say something of it', () => {
    const { unseen, contracts: left } = withoutUnseen(contracts(finding('by.*.sku'), finding('by.*.sku', { rule: 'type_mismatch' as ContractFinding['rule'], severity: 'warning' }), finding('by.*.price'), finding('id')), checked, checked);
    expect(unseen.map(({ field }) => field)).toEqual(['response.by.*.sku', 'response.by.*.price']);
    expect(left.new.map(({ field }) => field)).toEqual(['id']);
  });

  it('is one row for a place that two others use, with both of them', () => {
    const [web, shop] = [{ service: 'web', file: 'src/client.ts', line: 3 }, { service: 'shop', file: 'src/shop.ts', line: 9 }];
    expect(oncePerPlace([row({ usedAt: [web] }), row({ users: ['shop', 'web'], usedAt: [web, shop] })])).toEqual([row({ users: ['shop', 'web'], usedAt: [web, shop] })]);
  });

  it('keeps places apart that differ in anything else that is said of them', () => {
    const rows = [row(), row({ field: 'response.at' }), row({ behind: 'apart' }), row({ line: 8 }), row({ service: 'web' }), row({ type: 'type:orders#Orders' }), row({ side: 'head' })];
    expect(oncePerPlace(rows)).toEqual(rows);
  });
});

describe('a place that both the documents and the contracts say something of (R259)', () => {
  const several = row({ field: 'response', behind: 'several' });
  const { behind: _behind, ...unread } = several;

  it('has the row that says it may be any of several types, and not the one that says no type was read', () => {
    expect(withContracts([unread], [several])).toEqual([several]);
    // A document has the names of what is in a path.
    const [named, unnamed] = ['GET /orders/{id}', 'GET /orders/:param'].map((operation) => ({ operation }));
    expect(withContracts([{ ...unread, ...named }], [{ ...several, ...unnamed }])).toEqual([{ ...several, ...unnamed }]);
    // The document names the client's end by the client.
    expect(withContracts([{ ...unread, service: 'web', users: ['orders'] }], [several])).toEqual([several]);
  });

  it('keeps the document where another user of it is in no such row', () => {
    const more = { ...unread, users: ['shop', 'web'] };
    expect(withContracts([more], [several])).toEqual([more, several]);
    for (const other of [{ ...unread, field: 'body' }, { ...unread, operation: 'GET /items' }]) expect(withContracts([other], [several])).toEqual([other, several]);
  });

  it('has the row of the document where that says what changed', () => {
    const changed = row({ field: 'response', behind: 'changed' });
    expect(withContracts([changed], [several])).toEqual([changed]);
  });
});
