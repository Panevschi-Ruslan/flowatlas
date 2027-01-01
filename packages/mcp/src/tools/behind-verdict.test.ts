import { SCHEMA_VERSION } from '@flowatlas/core';
import { DIFF_FORMAT_VERSION, type DiffReport, type SpecUncompared } from '@flowatlas/linker';
import { describe, expect, it } from 'vitest';
import { verdictOf } from './changes.js';

/** What `uncompared` holds where the reading of a type ends, in the verdict (R259). */
const at: SpecUncompared = { service: 'shop', operation: 'GET /orders', field: 'response.tree', side: 'both', file: 'src/orders.ts', line: 12, users: ['web'], type: 'type:shop#Tree', behind: 'changed' };

const reportOf = (uncompared: readonly SpecUncompared[], findings: readonly unknown[] = []): DiffReport =>
  ({
    diffFormatVersion: DIFF_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    generatedAt: '2026-01-01T00:00:00.000Z',
    base: { ref: 'main', services: {} },
    head: { ref: null, services: {} },
    nodes: { added: [], removed: [], changed: [], moved: [] },
    edges: { added: [], removed: [], changed: [] },
    types: { added: [], removed: [], changed: [] },
    unresolved: { added: [], removed: [] },
    joins: { lost: [] },
    flows: [],
    counts: {},
    impact: [],
    contracts: { new: findings, fixed: [], preexisting: [], ignored: [] },
    rules: { new: [], fixed: [], existing: [], excused: [] },
    spec: { changes: [], uncompared },
    warnings: [],
  }) as never as DiffReport;

describe('the end of a reading in the verdict', () => {
  it.each([
    ['changed', 'what the source declares behind it changed'],
    ['unknown', 'an earlier flowatlas'],
    ['new', 'it was read there before'],
  ] as const)('is unknown, with the type and the place: %s', (behind, why) => {
    const { verdict, because } = verdictOf(reportOf([{ ...at, behind }]));
    expect(verdict).toBe('unknown');
    for (const part of ['`GET /orders response.tree` in shop src/orders.ts:12', '`Tree`', why]) expect(because[0]).toContain(part);
  });

  it('is safe where nothing is said of it, and for a service that is at neither end', () => {
    expect(verdictOf(reportOf([])).verdict).toBe('safe');
    const saidTo = (service: string): string => verdictOf(reportOf([at]), { service }).because.join('\n');
    expect(saidTo('web')).toContain('the reading of `Tree` ends');
    expect(saidTo('billing')).not.toContain('reading');
  });

  it('leaves what is shown to break unsafe', () => {
    const finding = { severity: 'error', message: 'receiver web requires `id: string`; sender shop does not send it', sender: { service: 'shop' }, receiver: { service: 'web' }, edge: { from: 'a', to: 'b', type: 'http_calls' }, edgeKey: 'a|http_calls|b', direction: 'response', kind: 'missing_required', field: 'id' };
    expect(verdictOf(reportOf([at], [finding])).verdict).toBe('unsafe');
  });
});
