import type { DiffReport, SpecUncompared } from '@flowatlas/linker';
import { describe, expect, it } from 'vitest';
import { openOf } from './check-open.js';

const place: SpecUncompared = { service: 'web', operation: 'POST /orders', field: 'body.due', side: 'both', users: ['api'], type: 'type:@shop/api#Order' };

/** What is said of one place that was not compared, with nothing else in either graph. */
const said = (more: Partial<SpecUncompared>) => {
  const nothing = { nodes: [], edges: [], types: {}, unresolved: [], services: [] } as never;
  const report = { spec: { uncompared: [{ ...place, ...more }] }, unresolved: { added: [], removed: [] }, joins: {}, nodes: { removed: [] }, edges: { removed: [] } } as unknown as DiffReport;
  return openOf(report, [], { deployed: () => undefined, candidate: () => undefined }, { deployed: nothing, candidate: nothing }, {});
};

describe('what a deploy is asked of a place its ends read in two states (R262)', () => {
  it('stops it, and says which services to build', () => {
    const [refusal, ...others] = said({ behind: 'states', build: ['web'] }).refusals;
    expect(others).toEqual([]);
    expect(refusal).toMatchObject({ reason: 'not-compared', service: 'web', hint: 'Build web again.' });
    expect(refusal?.message).toContain('read a type of `Order` in two states of its file');
    expect(said({ behind: 'states', build: ['web', 'api'] }).refusals[0]?.hint).toBe('Build web and api again, from one commit.');
  });
});
