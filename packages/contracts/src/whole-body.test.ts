import { inPlaceName, type ProjectGraph, type TypeEntry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { checkContracts } from './check.js';
import { edge, field, graphOf, node, object } from './test-graph.js';

/**
 * A body, an answer or an event that is itself a record (R259): the text of
 * its type is `object`, and what it holds is known where it is written.
 */
const ENTRY = 'entry:orders:http:POST:/orders';
const HANDLER = 'orders#src/api.ts:Orders.place';
const CALL = 'http_out:web#src/client.ts:12:5';
const CALLER = 'web#src/client.ts:Client.place';
const EVENT = 'entry:web:event:orders.placed';
const [CHANNEL, PRODUCER, CONSUMER, LISTENER] = ['channel:orders.placed', 'producer:orders#src/api.ts:3:5', 'consumer:web#src/client.ts:Client.onPlaced', 'web#src/client.ts:Client.onPlaced'];

interface Written {
  readonly at: string;
  readonly as: string;
  readonly calls?: readonly string[];
  /** What is known there; nothing where the source says `object` and no more. */
  readonly known?: string;
}

const inPlace = (repo: string, uses: readonly Written[]): TypeEntry => ({ name: inPlaceName('object'), kind: 'unknown', declaredIn: `${repo}#src/api.ts`, structuralHash: 'x', meta: { uses } });

const typesOf = (server: readonly Written[], client: readonly Written[]): ProjectGraph['types'] => ({
  'type:orders#Line': object('Line', [field('sku', 'string')]),
  'type:web#Line': object('Line', [field('sku', 'number')]),
  [`type:orders#${inPlaceName('object')}`]: inPlace('orders', server),
  [`type:web#${inPlaceName('object')}`]: inPlace('web', client),
});

const known = (repo: string): string => `Record<string,type:${repo}#Line>`;

const request = (part: 'params' | 'returns', isKnown: boolean): ProjectGraph => {
  const typed = part === 'params' ? { params: ['object'] } : { returns: 'object' };
  const said = (repo: string) => (isKnown ? { known: known(repo) } : {});
  return graphOf({
    nodes: [
      node(ENTRY, 'entry', 'orders', { kind: 'http', meta: { method: 'POST', path: '/orders', rawPath: '/orders' } }),
      node(HANDLER, 'method', 'orders'),
      node(CALL, 'http_out', 'web', { meta: { method: 'POST', path: '/orders' } }),
      node(CALLER, 'method', 'web'),
    ],
    edges: [edge(ENTRY, 'handles', HANDLER, typed), edge(CALLER, 'calls', CALL), edge(CALL, 'http_calls', ENTRY, typed)],
    types: typesOf(
      [{ at: 'src/api.ts:Orders.place', as: part === 'params' ? '0' : 'returns', ...said('orders') }],
      [{ at: 'src/client.ts:Client.place', as: part === 'params' ? 'value' : 'type', ...said('web') }],
    ),
  });
};

const event = (isKnown: boolean): ProjectGraph => {
  const said = (repo: string) => (isKnown ? { known: known(repo) } : {});
  return graphOf({
    nodes: [
      node(CHANNEL, 'channel', 'orders', { meta: { channelKind: 'channel' } }),
      node(PRODUCER, 'producer', 'orders', { kind: 'event' }),
      node(HANDLER, 'method', 'orders'),
      node(CONSUMER, 'consumer', 'web', { kind: 'event', meta: { entryId: EVENT } }),
      node(EVENT, 'entry', 'web', { kind: 'event' }),
      node(LISTENER, 'method', 'web'),
    ],
    edges: [
      edge(HANDLER, 'calls', PRODUCER),
      edge(PRODUCER, 'emits', CHANNEL, { params: ['object'] }),
      edge(CHANNEL, 'consumes', CONSUMER),
      edge(CONSUMER, 'handles', LISTENER, { params: ['object'] }),
      edge(EVENT, 'handles', LISTENER, { params: ['object'] }),
    ],
    types: typesOf([{ at: 'src/api.ts:Orders.place', as: 'value', ...said('orders') }], [{ at: 'src/client.ts:Client.onPlaced', as: '0', ...said('web') }]),
  });
};

const CROSSINGS: ReadonlyArray<readonly [string, string, (isKnown: boolean) => ProjectGraph]> = [
  ['a body', 'request', (isKnown) => request('params', isKnown)],
  ['an answer', 'response', (isKnown) => request('returns', isKnown)],
  ['an event', 'payload', event],
];

describe('what is sent as a whole and is a record (R259)', () => {
  it.each(CROSSINGS)('is compared by what is under its keys: %s', (_name, direction, graph) => {
    for (const options of [{}, { isWhole: true }]) {
      const { edges, findings } = checkContracts(graph(true), options);
      expect(edges.filter(({ status }) => status !== 'unchecked').map((each) => each.direction)).toEqual([direction]);
      expect(findings.map(({ kind, field: at }) => `${kind} ${at}`)).toEqual(['type_mismatch *.sku']);
    }
  });

  /** The body crossing with what is written down of the text at the client. */
  const withClient = (uses: readonly Written[]): ProjectGraph => {
    const graph = request('params', true);
    return { ...graph, types: { ...graph.types, 'type:web#Same': object('Same', [field('sku', 'string')]), [`type:web#${inPlaceName('object')}`]: inPlace('web', uses) } };
  };
  const statusOf = (uses: readonly Written[]) => {
    const { edges, findings, unchecked } = checkContracts(withClient(uses), { isWhole: true });
    return [...unchecked.filter(({ direction }) => direction === 'request').map(({ reason }) => reason), ...edges.map(({ status }) => status), ...findings.map(({ kind, field: at }) => `${kind} ${at}`)];
  };
  const other = { at: 'src/client.ts:Client.other', as: 'value' };
  const fitting = 'Record<string,type:web#Same>';

  it.each([
    ['one that does not fit', { ...other, known: known('web') }],
    ['one that does fit, which is no agreement', { ...other, known: fitting }],
  ])('is never compared by what another function sends: %s', (_name, use) => {
    expect(statusOf([use])).toEqual(['no-type-on-sender']);
    expect(statusOf([{ at: 'src/client.ts:Client.place', as: 'value' }, use])).toEqual(['no-type-on-sender']);
  });

  it('is compared by what is at the call where the function sends two', () => {
    const at = 'src/client.ts:Client.place';
    const [mine, second] = [{ at, as: 'value', calls: ['12:5'], known: fitting }, { at, as: 'value', calls: ['14:5'], known: known('web') }];
    expect(statusOf([mine, second])).toEqual(['hash_differs']);
    expect(statusOf([{ ...mine, calls: ['14:5'] }, { ...second, calls: ['12:5'] }])).toEqual(['hash_differs', 'type_mismatch *.sku']);
    expect(statusOf([{ ...mine, calls: ['20:5'] }, second])).toEqual(['no-type-on-sender']);
  });

  it.each(CROSSINGS)('is not compared where the source says it is an object and no more: %s', (_name, _direction, graph) => {
    const { edges, findings } = checkContracts(graph(false), { isWhole: true });
    expect(edges.every(({ status }) => status === 'unchecked')).toBe(true);
    expect(findings).toEqual([]);
  });
});
