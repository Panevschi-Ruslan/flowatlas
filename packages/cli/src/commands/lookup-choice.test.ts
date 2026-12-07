import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { CHOSEN_ON_META, type GraphEdge, type ProjectGraph } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';

/**
 * A routing key chosen from a table of names in a helper (P416), read end to
 * end over `fixtures/rabbit-topics`, copied beside the fixtures so the
 * packages hoisted there still resolve and the fixture's own outputs are left
 * alone: one publish onto each name the table holds and its fallback, each
 * `heuristic`, and each name joined to the topic bindings that select it and
 * to the binding naming it.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const scratch = mkdtempSync(join(ROOT, 'fixtures', '.scratch-lookup-choice-'));
let project: ProjectGraph;

beforeAll(async () => {
  const to = join(scratch, 'rabbit-topics');
  cpSync(join(ROOT, 'fixtures', 'rabbit-topics'), to, { recursive: true, filter: (from) => !from.split(sep).includes('.flowatlas') });
  project = (await buildProject({ config: join(to, 'flowatlas.config.json'), builtAt: '2026-01-01T00:00:00.000Z' })).project;
}, 180_000);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const PRODUCER = 'producer:orders#src/orders/orders.service.ts:65:12';
const labelOf = (id: string): string | undefined => project.nodes.find((node) => node.id === id)?.label;
const heard = (channel: string): string[] =>
  project.edges
    .filter((edge: GraphEdge) => edge.type === 'consumes' && edge.from === channel)
    .map((edge) => `${labelOf(edge.to)} ${edge.confidence} ${String(edge.meta?.['pattern'] ?? 'by name')}`)
    .sort();

describe('a routing key chosen from a table of names (P416)', () => {
  it('publishes onto every name the table holds and its fallback, each a choice joined heuristic', () => {
    const emits = project.edges.filter((edge) => edge.type === 'emits' && edge.from === PRODUCER);
    expect(emits.map((edge) => `${edge.to} ${edge.confidence}`).sort()).toEqual([
      'channel:order.cancelled heuristic',
      'channel:order.created heuristic',
      'channel:order.unknown heuristic',
    ]);
    expect(emits[0]?.meta?.['because']).toEqual([
      'the name is chosen from keys[kind] when the code runs: one of order.created, order.cancelled, or order.unknown where the table holds no entry for the key',
    ]);
    expect(project.nodes.find((node) => node.id === PRODUCER)?.meta).toMatchObject({ [CHOSEN_ON_META]: 'lookup', channelVia: 'lookup' });
  });

  it('joins each name to the topic bindings that select it, and to the binding naming it', () => {
    expect(heard('channel:order.unknown')).toEqual([
      'OrdersConsumer.onEveryOrder static order.#',
      'OrdersConsumer.onEverything static #',
      'OrdersConsumer.onOrderWord static order.*',
    ]);
    expect(heard('channel:order.created')).toContain('OrdersConsumer.onTwoKeys static by name');
    expect(project.unresolved.filter((row) => row.file === 'src/orders/orders.service.ts' && row.line === 65)).toEqual([]);
  });
});
