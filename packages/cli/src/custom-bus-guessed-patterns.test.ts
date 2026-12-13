import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { GraphNode, ProjectGraph } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './commands/build.js';
import { runChannel } from './commands/channel.js';

/**
 * A bus of the project's own whose description says no pattern spelling
 * (R222): a subscription or a `Consumes` marker naming a whole `*` segment
 * (`ledger:*:entries`) is taken as a one-segment wildcard, joined to what it
 * selects and saying the reading is assumed. Until 0.7.0 such a `*` met a
 * publish whose part was not read on one channel by its name; R183 made it a
 * character, which left every such handler on a channel nothing publishes to.
 * A copy of `fixtures/custom-bus-patterns` beside the fixtures, a marker and a
 * publish added, so the fixture's own outputs are left alone.
 */
const ROOT = resolve(import.meta.dirname, '../../..');
const scratch = mkdtempSync(join(ROOT, 'fixtures', '.scratch-guessed-'));
let project: ProjectGraph;
let ledgerOnly: ProjectGraph;

beforeAll(async () => {
  const at = join(scratch, 'custom-bus-patterns');
  cpSync(join(ROOT, 'fixtures', 'custom-bus-patterns'), at, { recursive: true, filter: (each) => !each.split(sep).includes('.flowatlas') });
  const listeners = join(at, 'audit', 'src', 'listeners.ts');
  writeFileSync(
    listeners,
    `import { Consumes } from '@flowatlas/markers';\n${readFileSync(listeners, 'utf8')}
/** Every tenant's closed ledger, named by a marker on the bus that declares no pattern spelling. */
export class LedgerCloser {
  @Consumes('ledger:*:closed')
  onClosed(payload: unknown): void {
    void payload;
  }
}
`,
  );
  const events = join(at, 'tenants', 'src', 'events.ts');
  writeFileSync(
    events,
    `${readFileSync(events, 'utf8')}
/** A tenant's ledger closed, on a name built from the tenant. */
export const close = (tenantId: string): void => {
  ledger.publish(\`ledger:\${tenantId}:closed\`, { tenantId, amount: 0 });
};
`,
  );
  project = (await buildProject({ config: join(at, 'flowatlas.config.json'), builtAt: '2026-01-01T00:00:00.000Z' })).project;
  // A marker lands on the service's first bus; with the ledger's alone described, that is the one declaring nothing.
  const config = JSON.parse(readFileSync(join(at, 'flowatlas.config.json'), 'utf8')) as { adapters: { broker: { custom: Array<{ name: string }> } }; output: string };
  config.adapters.broker.custom = config.adapters.broker.custom.filter((bus) => bus.name === 'ledger-bus');
  config.output = '.flowatlas-ledger';
  writeFileSync(join(at, 'ledger.config.json'), JSON.stringify(config));
  ledgerOnly = (await buildProject({ config: join(at, 'ledger.config.json'), builtAt: '2026-01-01T00:00:00.000Z' })).project;
}, 240_000);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const channel = (name: string, graph = project): GraphNode | undefined => graph.nodes.find((node) => node.type === 'channel' && node.label === name);
const patternOf = (name: string, graph = project): Record<string, unknown> | undefined => channel(name, graph)?.meta?.['subscribedPattern'] as Record<string, unknown> | undefined;
const selects = (name: string, graph = project): unknown => channel(name, graph)?.meta?.['patternSelects'];

describe('a whole `*` segment on a bus that declares no pattern spelling (R222)', () => {
  it('reads a subscription as a pattern, joined to the names it selects, saying the reading is assumed', () => {
    expect(patternOf('ledger:*:entries')).toMatchObject({ kind: 'segments', delimiter: ':', one: '*', scope: { adapter: 'ledger-bus' } });
    expect(String(patternOf('ledger:*:entries')?.['assumed'])).toContain('subscriptionSpelling');
    expect(selects('ledger:*:entries')).toEqual(expect.arrayContaining(['channel:ledger:a:entries', 'channel:ledger:${…}:entries']));
  });

  it('reads a Consumes marker the same way', () => {
    expect(String(patternOf('ledger:*:closed', ledgerOnly)?.['assumed'])).toContain('subscriptionSpelling');
    expect(selects('ledger:*:closed', ledgerOnly)).toEqual(['channel:ledger:${…}:closed']);
    const fed = ledgerOnly.edges.filter((edge) => edge.type === 'consumes' && edge.from === 'channel:ledger:${…}:closed' && edge.to.includes('LedgerCloser.onClosed'));
    expect(fed).toHaveLength(1);
  });

  it('keeps a declared spelling certain', () => {
    expect(patternOf('tenant:*:events')).not.toHaveProperty('assumed');
  });

  it('answers a pattern channel with the publishes of the channels it selects, declared or taken as one', () => {
    for (const name of ['tenant:*:events', 'ledger:*:entries']) {
      const held = { stdout: '', stderr: '', tty: false, out: (text: string) => void (held.stdout += text), err: (text: string) => void (held.stderr += text) };
      runChannel(name, { db: join(scratch, 'custom-bus-patterns', '.flowatlas', 'graph.db'), format: 'json' }, held);
      const answer = JSON.parse(held.stdout) as { producers: number; warnings?: string[] };
      expect(answer.producers, name).toBe(2);
      expect(answer.warnings ?? [], name).not.toContain('⚠ no producers');
    }
  });
});
