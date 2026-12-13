import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseConfig, SUBSCRIBED_PATTERN_META, type FlowatlasConfig, type GraphEdge, type ProjectGraph } from '@flowatlas/core';
import { extractRepo } from '@flowatlas/extractor-nestjs';
import { linkGraphs } from '@flowatlas/linker';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRegistry, EXTRA_PASSES } from './build/extractor.js';

/**
 * `fixtures/custom-bus-patterns` (R193), read and linked with the build's
 * passes under its configuration: a custom bus that declares its subscription
 * syntax subscribes by P407 patterns; one that declares none takes a whole
 * `*` segment as a one-segment wildcard, saying the reading is assumed (R222).
 */
const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/custom-bus-patterns');

let config: FlowatlasConfig;
let project: ProjectGraph;

beforeAll(async () => {
  config = parseConfig(JSON.parse(readFileSync(resolve(FIXTURE, 'flowatlas.config.json'), 'utf8')));
  const graphs = await Promise.all(
    ['tenants', 'audit'].map((service) =>
      extractRepo({ rootDir: resolve(FIXTURE, service), repo: service, registry: createRegistry(), extraPasses: EXTRA_PASSES, noTypes: true, config, configDir: FIXTURE }),
    ),
  );
  project = linkGraphs(graphs, config, { builtAt: '2026-01-01T00:00:00.000Z' }).project;
}, 120_000);

/** Each channel joined to a consumer, with how. */
const joinedTo = (label: string): string[] =>
  project.edges
    .filter((edge: GraphEdge) => edge.type === 'consumes' && edge.to.endsWith(`:AuditListener.${label}`))
    .map((edge) => `${edge.from} ${edge.confidence}${edge.meta?.['maybe'] === true ? ' maybe' : ''}${edge.meta?.['via'] === 'pattern' ? ' via pattern' : ''}`)
    .sort();

describe('a custom bus that declares its subscription syntax (R193)', () => {
  it('joins tenant:*:events to tenant:a:events as a match and to the template publish as a maybe', () => {
    expect(joinedTo('onTenantEvent')).toEqual([
      'channel:tenant:${…}:events heuristic maybe via pattern',
      'channel:tenant:*:events static',
      'channel:tenant:a:events static via pattern',
    ]);
    const subscribed = project.edges.find((edge) => edge.type === 'consumes' && edge.from === 'channel:tenant:*:events');
    expect(subscribed?.meta?.[SUBSCRIBED_PATTERN_META]).toMatchObject({ kind: 'segments', delimiter: ':', one: '*', scope: { adapter: 'tenant-bus' } });
  });

  it('takes the whole `*` segment of the bus that declares nothing as a wildcard, every join only heuristic (R222)', () => {
    expect(joinedTo('onLedgerEntry')).toEqual([
      'channel:ledger:${…}:entries heuristic maybe via pattern',
      'channel:ledger:*:entries static',
      'channel:ledger:a:entries heuristic via pattern',
    ]);
    const subscribed = project.edges.find((edge) => edge.type === 'consumes' && edge.from === 'channel:ledger:*:entries');
    expect(subscribed?.meta?.[SUBSCRIBED_PATTERN_META]).toMatchObject({ kind: 'segments', delimiter: ':', one: '*', scope: { adapter: 'ledger-bus' } });
    expect(String((subscribed?.meta?.[SUBSCRIBED_PATTERN_META] as { assumed?: string }).assumed)).toContain('subscriptionSpelling');
  });
});
