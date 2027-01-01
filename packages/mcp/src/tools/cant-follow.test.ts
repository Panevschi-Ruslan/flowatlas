import { appendFileSync, cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { HINTS_DIFFER, HINTS_DIFFER_UNLISTED, saveAccepted } from '@flowatlas/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openGraphDb } from '@flowatlas/linker';
import { createFlowatlasServer } from '../server.js';
import { removeTestDbs, testDbDirectory, writeTestDb } from '../test-graph.js';
import { cantFollowFor } from './cant-follow.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
const CONFIG = join(ROOT, 'fixtures', 'cant-follow', 'flowatlas.config.json');

let client: Client;

const call = async (args: Record<string, unknown> = {}): Promise<any> => {
  const response = (await client.callTool({ name: 'cant_follow', arguments: { verbose: true, ...args } })) as {
    content: Array<{ text: string }>;
  };
  return JSON.parse(response.content[0]!.text);
};

beforeAll(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createFlowatlasServer({ configPath: CONFIG });
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
});

describe('cant_follow', () => {
  it('leads with the packages nobody installed, and counts every place once', async () => {
    const answer = await call();
    expect(answer.causes[0].cause).toBe('module-not-installed');
    expect(answer.causes[0].packages.map((pkg: { package: string }) => pkg.package)).toEqual([
      '@shopkit/mailer',
      '@shopkit/ledger',
      '@shopkit/queue',
    ]);
    const summed = answer.causes.reduce((sum: number, cause: { sites: number }) => sum + cause.sites, 0);
    expect(summed).toBe(answer.total.sites);
    expect(answer.causes.map((cause: { cause: string }) => cause.cause)).toEqual(
      expect.arrayContaining([
        'import-unresolved',
        're-export-missing',
        'callback-param',
        'dynamic-member',
        'any-typed',
        'untyped-parameter',
        'interface-type',
      ]),
    );
  });

  it('names the method a place is written in, so get_source can open it', async () => {
    const answer = await call({ cause: 'dynamic-member' });
    const [place] = answer.causes[0].packages[0].samples;
    // Said once (P93): no file and line beside the loc that is both, no
    // symbol where it is the id, no service where the cause has one.
    expect(answer.causes[0].services).toEqual(['storefront']);
    // The symbol is the text of the call here, not the id, so it stays.
    expect(place).toEqual({
      loc: 'src/orders/orders.service.ts:19',
      id: 'storefront#src/orders/orders.service.ts:OrdersService.place',
      symbol: 'OrdersService.place -> this.steps[sku]',
    });
    const places = (await call()).causes.flatMap((cause: { packages: Array<{ samples: unknown[] }> }) =>
      cause.packages.flatMap((pkg) => pkg.samples),
    ) as Array<Record<string, unknown>>;
    expect(places.length).toBeGreaterThan(0);
    for (const each of places) {
      expect(each).not.toHaveProperty('file');
      expect(each).not.toHaveProperty('line');
      expect(each).not.toHaveProperty('coveredBy');
      expect(each.symbol === undefined || each.symbol !== each.id).toBe(true);
    }
    expect(answer.next[0]).toBe(`get_source({symbol: ${JSON.stringify(place.id)}})`);
  });

  it('reads its causes a page at a time (P93)', async () => {
    const all = await call();
    const first = await call({ top: 2 });
    expect(first.causes.map((cause: { cause: string }) => cause.cause)).toEqual(all.causes.slice(0, 2).map((cause: { cause: string }) => cause.cause));
    expect(first.total.causes).toBe(all.total.causes);
    expect(first.nextOffset).toBe(2);
    expect(first.next[0]).toBe('cant_follow({top: 2, offset: 2})');
    const second = await call({ top: 2, offset: 2 });
    expect(second.causes.map((cause: { cause: string }) => cause.cause)).toEqual(all.causes.slice(2, 4).map((cause: { cause: string }) => cause.cause));
    expect(second.total).toEqual(first.total);
  });

  it('narrows to one package, and to one service', async () => {
    const ledger = await call({ package: '@shopkit/ledger' });
    expect(ledger.total.sites).toBe(4);
    expect(ledger.causes.every((cause: { services: string[] }) => cause.services.join() === 'payments')).toBe(true);
    const elsewhere = await call({ service: 'storefront', package: '@shopkit/ledger' });
    expect(elsewhere.total).toEqual({ rows: 0, sites: 0, causes: 0 });
  });
});

describe('cant_follow on a project read without an install (P78)', () => {
  const STANDINS = join(ROOT, 'fixtures', 'uninstalled-internal-packages');
  let standIns: Client;

  beforeAll(async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createFlowatlasServer({ configPath: join(STANDINS, 'flowatlas.config.json') }).connect(serverSide);
    standIns = new Client({ name: 'test', version: '0' });
    await standIns.connect(clientSide);
  });

  afterAll(async () => {
    await standIns.close();
  });

  it('names shapes --suggest for a package nothing stands in for', async () => {
    const response = (await standIns.callTool({ name: 'cant_follow', arguments: { verbose: true, cause: 'module-not-installed' } })) as {
      content: Array<{ text: string }>;
    };
    const answer = JSON.parse(response.content[0]!.text);
    const [pkg] = answer.causes[0].packages;
    expect(pkg.package).toBe('@acme/feature-flags');
    expect(pkg.coveredBy).toBeUndefined();
    expect(answer.next).toContain('run: flowatlas shapes --suggest --package "@acme/feature-flags"');
  });

  it('marks the places of a package the configuration now covers', () => {
    const db = openGraphDb(join(STANDINS, '.flowatlas', 'graph.db'), { readonly: true });
    try {
      const answer = cantFollowFor(
        db,
        db.allUnresolved(),
        { cause: 'module-not-installed', top: 10, samples: 3 },
        new Map([['@acme/feature-flags', { by: 'shape' as const, from: 'flowatlas-shapes/flags.d.ts' }]]),
      );
      const [pkg] = answer.causes[0]!.packages;
      expect(pkg).toMatchObject({ coveredBy: 'shape', coveredFrom: 'flowatlas-shapes/flags.d.ts' });
      expect(pkg!.samples.every((sample) => sample.coveredBy === 'shape')).toBe(true);
    } finally {
      db.close();
    }
  });
});

describe('cant_follow where the rows of a cause say what to do themselves', () => {
  const NAME = (name: string, count: string): string => `Write the name of the table out in the class. Until then nobody is told of the ${count} ${name}.`;
  const REFUND = NAME('Refund', '1 query that names');
  const FEE = NAME('Fee', '3 queries that name');
  const STATEMENT = 'Name the table in the statement.';
  const row = (line: number, symbol: string, hint: string, reason = 'dynamic-table-name') =>
    ({ service: 'orders', file: 'app/models.py', line, reason, level: 'action' as const, message: symbol, symbol, hint });
  const SCENES = {
    one: [row(1, 'Refund', REFUND)],
    several: [row(1, 'Refund', REFUND), row(5, 'Fee', FEE), row(9, 'load(…)', STATEMENT)],
    mixed: [row(1, 'Refund', REFUND), row(5, 'Fee', FEE), row(9, 'load(…)', 'Write the text in one piece.', 'sql-parse-failed')],
  };
  const clients = new Map<string, Client>();

  beforeAll(async () => {
    for (const [name, unresolved] of Object.entries(SCENES)) {
      const dbPath = join(testDbDirectory, `cant-follow-${name}.db`);
      writeTestDb({ nodes: [], edges: [], unresolved }, dbPath);
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await createFlowatlasServer({ dbPath }).connect(serverSide);
      const own = new Client({ name: 'test', version: '0' });
      await own.connect(clientSide);
      // A client that knows the listed schemas refuses an answer that does not fit them.
      await own.listTools();
      clients.set(name, own);
    }
  });

  afterAll(async () => {
    for (const own of clients.values()) await own.close();
    removeTestDbs();
  });

  const said = async (scene: keyof typeof SCENES, args: Record<string, unknown> = {}): Promise<unknown> => {
    const { structuredContent } = await clients.get(scene)!.callTool({ name: 'cant_follow', arguments: args });
    const { causes } = structuredContent as { causes: Array<{ cause: string; hint: string; packages: Array<{ samples?: Array<{ loc: string; hint?: string }> }> }> };
    return causes.map(({ cause, hint, packages }) => [cause, hint, packages.flatMap(({ samples = [] }) => samples.map((place) => place.hint))]);
  };

  it('says it once for one class', async () => {
    expect(await said('one')).toEqual([['dynamic-table-name', REFUND, [undefined]]]);
  });

  it.each([{}, { cause: 'dynamic-table-name' }, { verbose: true }])('says it at each place for several, and none of them for all: %j', async (args) => {
    expect(await said('several', args)).toEqual([['dynamic-table-name', HINTS_DIFFER, [REFUND, FEE, STATEMENT]]]);
  });

  it('sends nobody to a place that is not listed', async () => {
    expect(await said('several', { samples: 0 })).toEqual([['dynamic-table-name', HINTS_DIFFER_UNLISTED, []]]);
    expect(await said('several', { samples: 1 })).toEqual([['dynamic-table-name', HINTS_DIFFER, [REFUND]]]);
  });

  it('looks at each cause on its own', async () => {
    expect(await said('mixed')).toEqual([
      ['dynamic-table-name', HINTS_DIFFER, [REFUND, FEE]],
      ['sql-parse-failed', 'Write the text in one piece.', [undefined]],
    ]);
  });
});

describe('cant_follow and accepted.json (P80)', () => {
  let ruled: Client;
  let dbPath: string;

  beforeAll(async () => {
    const directory = mkdtempSync(join(tmpdir(), 'flowatlas-mcp-accepted-'));
    cpSync(join(ROOT, 'fixtures', 'nest-route-access', '.flowatlas'), directory, { recursive: true });
    dbPath = join(directory, 'graph.db');
    saveAccepted(dbPath, [
      { reason: 'route-unguarded', service: 'inventory', path: 'GET /levels/*', note: 'published', acceptedAt: '2026-01-01T00:00:00.000Z' },
    ]);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createFlowatlasServer({ dbPath }).connect(serverSide);
    ruled = new Client({ name: 'test', version: '0' });
    await ruled.connect(clientSide);
  });

  afterAll(async () => {
    await ruled.close();
  });

  const ask = async (args: Record<string, unknown> = {}): Promise<any> => {
    const response = (await ruled.callTool({ name: 'cant_follow', arguments: { verbose: true, ...args } })) as { content: Array<{ text: string }> };
    return JSON.parse(response.content[0]!.text);
  };

  it('lets a route rule take the rows it takes in doctor', async () => {
    const answer = await ask();
    expect(answer.accepted).toEqual({ rows: 2, sites: 2 });
    expect(answer.note).toBeUndefined();
  });

  it('says a file it cannot read, and leaves nothing out', async () => {
    const before = await ask();
    appendFileSync(join(dbPath, '..', 'accepted.json'), '}');
    const answer = await ask();
    expect(answer.accepted).toBeUndefined();
    expect(answer.note).toMatch(/^accepted\.json at .* cannot be read \(.*\), so nothing in it is accepted\.$/);
    // The rows the rule took are findings (P81): in none of the gap counts, and
    // back among the findings once nothing is accepted.
    expect(answer.total.sites).toBe(before.total.sites);
    expect(answer.apart.findings).toBe((before.apart?.findings ?? 0) + before.accepted.rows);
  });
});

