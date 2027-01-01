import type { GraphEdge, GraphNode } from '@flowatlas/core';
import { expect, it } from 'vitest';
import { withAnsweredDemoted, type DemotableRow } from './answered.js';

const call = (column: number): GraphNode => ({ id: `http_out:shop#src/ask.ts:4:${column}`, type: 'http_out', label: 'a request', repo: 'shop', file: 'src/ask.ts', line: 4 });
const row: DemotableRow & { service: string } = { service: 'shop', file: 'src/ask.ts', line: 4, reason: 'dynamic-http-url', symbol: 'fetch(address)' };

const demoted = (via: string): boolean => {
  const nodes = [call(9), call(40)];
  const joined: GraphEdge = { from: call(40).id, to: 'entry:orders:http:POST:/predict', type: 'http_calls', confidence: 'marker', meta: { via } };
  const db = {
    node: (id: string) => nodes.find((node) => node.id === id),
    nodesByType: (type: string) => nodes.filter((node) => node.type === type),
    allNodes: () => nodes,
    edgesFrom: (id: string) => (id === joined.from ? [joined] : []),
    edgesTo: () => [],
  } as unknown as Parameters<typeof withAnsweredDemoted>[1];
  return withAnsweredDemoted([row], db)[0]?.hint !== undefined;
};

it('takes an annotation for the answer to a row on its line, and the configuration only for that to its own request (R245)', () => {
  expect(demoted('marker')).toBe(true);
  expect(demoted('declaredBase')).toBe(false);
});
