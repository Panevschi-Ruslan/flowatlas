import { checkContracts, type Direction } from '@flowatlas/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runCheck } from './check.js';
import { ALERTS, CLIENT, CONTROLLER, makeCrossings, SERVICE, type Crossings } from './test-crossings.js';

/** `{}` as a body, an event and an answer, from the source to the exit code (R243). */
let project: Crossings;
const quiet = { out(): void {}, err(): void {}, tty: false };

beforeAll(() => {
  project = makeCrossings('written-empty');
}, 60_000);
beforeEach(() => project.reset());
afterAll(() => project.remove());

type Swap = Crossings['swap'];

/** Each way to send one, by what stands before it and what is sent. */
type Sent = 'the literal' | 'a constant' | 'a constant filled first' | 'a constant merged into first' | 'a constant with a declared type' | 'a declared object';
const SENT: Record<Sent, readonly [before: string, value: string]> = {
  'the literal': ['', '{}'],
  'a constant': ['const nothing = {};', 'nothing'],
  'a constant filled first': ["const nothing = {};\n    const fill = (into: object): object => Object.assign(into, { reason: 'x', type: 'x', sku: 'x', remaining: 1, row: 'x', left: 1 });\n    fill(nothing);", 'nothing'],
  'a constant merged into first': ["const nothing = {};\n    Reflect.set(nothing, 'reason', 'x');", 'nothing'],
  'a constant with a declared type': ['const nothing: {} = {};', 'nothing'],
  'a declared object': ['const nothing: object = {};', 'nothing'],
};
const isKnown = (sent: Sent): boolean => sent === 'the literal' || sent === 'a constant';

const CROSSINGS: Record<string, { direction: Direction; at: string; send: (swap: Swap, before: string, value: string) => void; optional: (swap: Swap) => void }> = {
  'a body': {
    direction: 'request',
    at: ':PATCH:/items/:param/archive',
    send: (swap, before, value) => {
      swap(CLIENT, 'archive(id: string, reason: string): Promise<void> {', `archive(id: string): Promise<void> {\n    ${before}`);
      swap(CLIENT, 'archive`, { reason }', `archive\`, ${value}`);
    },
    optional: (swap) => swap(CONTROLLER, '  reason: string;', '  reason?: string;'),
  },
  'an event': {
    direction: 'payload',
    at: 'StockAlerts.onStock',
    send: (swap, before, value) => {
      swap(SERVICE, 'const remaining =', `${before}\n    const remaining =`);
      swap(SERVICE, "{ type: 'STOCK_LOW', sku, remaining }", value);
    },
    optional: (swap) => {
      swap(ALERTS, '  type: string;', '  type?: string;');
      // A field that is still read is not to go, whatever the type says.
      swap(ALERTS, "    if (evt.type !== 'STOCK_LOW') return;\n    this.page(evt.sku, evt.remaining);", '    this.page(undefined, undefined);');
    },
  },
  'an answer': {
    direction: 'response',
    at: ':GET:/items/:param/shelf',
    send: (swap, before, value) => {
      swap(CONTROLLER, 'id: string): Shelf {', `id: string) {\n    ${before}`);
      swap(CONTROLLER, 'return { row: id, left: 1 };', `return ${value};`);
    },
    optional: (swap) => {
      swap(CLIENT, '  row: string;', '  row?: string;');
      swap(CLIENT, '  left: number;', '  left?: number;');
      swap(CLIENT, 'return response.data.left;', 'return response.data.left ?? 0;');
    },
  },
};

/** The findings of one crossing in the project as it is now. */
const found = async (direction: Direction, at: string): Promise<string[]> => {
  const { project: graph } = await buildProject({ config: project.config, builtAt: '2026-01-01T00:00:00.000Z' });
  const { edges, unchecked } = checkContracts(graph);
  const isAsked = (row: { direction: Direction | null; edgeKey: string }): boolean => row.direction === direction && row.edgeKey.includes(at);
  const rows = edges.filter(isAsked);
  expect(rows.length + unchecked.filter(isAsked).length, at).toBeGreaterThan(0);
  return rows.flatMap((row) => row.findings.map(({ severity, kind }) => `${severity} ${kind}`));
};

describe.each(Object.entries(CROSSINGS))('%s sent as an empty object', { timeout: 240_000 }, (_name, { direction, at, send, optional }) => {
  it.each(Object.keys(SENT) as Array<Sent>)('%s: an error only where it is known to be empty and a field is required', async (sent) => {
    send(project.swap, ...SENT[sent]);
    // A handler the framework calls says what it takes, and one a marker names does not.
    project.swap('alerts-bot/package.json', '"@nestjs/core"', '"@nestjs/microservices": "^11.0.0",\n    "@nestjs/core"');
    project.swap('alerts-bot/src/app.module.ts', 'providers: [StockAlerts]', 'controllers: [StockAlerts]');
    project.swap(ALERTS, "import { Injectable } from '@nestjs/common';\nimport { Consumes } from '@flowatlas/markers';", "import { Controller } from '@nestjs/common';\nimport { EventPattern, Payload } from '@nestjs/microservices';");
    project.swap(ALERTS, '@Injectable()', '@Controller()');
    project.swap(ALERTS, "@Consumes('stock_events')\n  onStock(evt", "@EventPattern('stock_events')\n  onStock(@Payload() evt");
    const wanted = await found(direction, at);
    if (isKnown(sent)) {
      expect(wanted.length).toBeGreaterThan(0);
      expect(new Set(wanted)).toEqual(new Set(['error missing_required']));
    } else expect(wanted).toEqual([]);
    optional(project.swap);
    expect(await found(direction, at)).toEqual([]);
  });
});

describe('a body sent as an empty object to a route that takes none', { timeout: 240_000 }, () => {
  it.each(['the literal', 'a constant'] as const)('is no finding: %s', async (sent) => {
    CROSSINGS['a body']!.send(project.swap, ...SENT[sent]);
    project.swap(CONTROLLER, ', @Body() body: ArchiveBody', '');
    project.swap(CONTROLLER, 'body.reason', "''");
    expect(await found('request', ':PATCH:/items/:param/archive')).toEqual([]);
  });
});

describe('check --env for a change to an empty object', { timeout: 240_000 }, () => {
  const check = async (): Promise<[string, number]> => {
    const run = await runCheck({ config: project.config, env: ['prod'], environ: {} }, quiet);
    return [run.sections[0]!.report.verdict.verdict, run.exitCode];
  };

  it.each(
    (['a constant filled first', 'a constant merged into first'] as const).flatMap((sent) => Object.keys(CROSSINGS).map((name) => [name, sent] as const)),
  )('%s sent as %s is judged as an object nobody described, and no field is said to be missing', async (name, sent) => {
    const { send } = CROSSINGS[name]!;
    send(project.swap, ...SENT['a declared object']);
    const asDeclared = await check();
    project.reset();
    send(project.swap, ...SENT[sent]);
    expect(await check()).toEqual(asDeclared);
    const run = await runCheck({ config: project.config, env: ['prod'], environ: {} }, quiet);
    expect(run.sections[0]!.report.verdict.reasons.filter(({ kind }) => kind !== 'join')).toEqual([]);
  });

  it.each(
    (['the literal', 'a constant'] as const).flatMap((sent) => Object.keys(CROSSINGS).map((name) => [name, sent] as const)),
  )('%s sent as %s is not deployable where a field is required, and is where none is', async (name, sent) => {
    const { send, optional } = CROSSINGS[name]!;
    send(project.swap, ...SENT[sent]);
    expect(await check()).toEqual(['not deployable', 1]);
    // The other end asks for nothing in what runs, too.
    project.reset();
    optional(project.swap);
    const taker = name === 'a body' ? 'catalog-api' : name === 'an event' ? 'alerts-bot' : 'storefront';
    project.git(taker, 'commit', '-qam', 'asks for nothing');
    project.git(taker, 'tag', '-f', 'v1');
    try {
      send(project.swap, ...SENT[sent]);
      expect(await check()).toEqual(['deployable', 0]);
    } finally {
      project.git(taker, 'reset', '-q', '--hard', 'HEAD~1');
      project.git(taker, 'tag', '-f', 'v1');
    }
  });
});
