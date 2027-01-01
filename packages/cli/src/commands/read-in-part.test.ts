import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runChannel } from './channel.js';
import { runCheckChange } from './check-change.js';
import { runDead } from './dead.js';
import { runImpact } from './impact.js';
import { CONTROLLER, makeCrossings, SERVICE, type Crossings } from './test-crossings.js';

/**
 * A caller behind a package that is not installed (R265): the storefront asks
 * the catalog through a client of a package it does not have, so the request
 * is in no graph. Every answer about who is reached says so, in the terminal
 * and in the graph server, and the verdict is what it was.
 */
const BIN = resolve(import.meta.dirname, '../../bin/flowatlas.js');
const LINE = 'storefront was read in part: @shop/catalog-kit is not installed, so a request from it to catalog-api may be missing here (src/kit.client.ts:';
const FIND = 'ItemsService.findOne';

/** A class of the storefront that calls what a package gives it. */
const holding = (name: string, type: string): string =>
  `import { Injectable } from '@nestjs/common';\nimport { ${type} } from '${name}';\n\n@Injectable()\nexport class KitClient {\n  constructor(private readonly kit: ${type}) {}\n\n  async read(id: string): Promise<unknown> {\n    return this.kit.item(id);\n  }\n}\n`;

interface Answer {
  verdict?: string;
  complete?: boolean;
  settled?: string;
  left?: string[];
  warnings?: string[];
}

let project: Crossings;
let client: Client;

const ask = async (tool: string, args: Record<string, unknown> = {}): Promise<Answer> => {
  const response = (await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 170_000 })) as { content: Array<{ text: string }> };
  return JSON.parse(response.content[0]?.text ?? '{}') as Answer;
};
const printed = async (run: (io: { out: (part: string) => void; err: () => void; tty: boolean }) => unknown): Promise<string> => {
  let text = '';
  await run({ out: (part) => void (text += part), err: () => undefined, tty: false });
  return text;
};

/** The project as built with the storefront's client held from this package, the catalog edited after. */
const withClientOf = async (name: string, type: string): Promise<void> => {
  writeFileSync(join(project.root, 'storefront/src/kit.client.ts'), holding(name, type));
  project.git('storefront', 'add', '-A');
  project.git('storefront', 'commit', '-qm', 'a client');
  await buildProject({ config: project.config });
  project.swap(SERVICE, 'return id;', "console.log('found'); return id;");
  execFileSync(process.execPath, [BIN, 'diff', 'HEAD', '--config', project.config], { stdio: 'pipe' });
};

beforeAll(async () => {
  project = makeCrossings('read-in-part');
  // A route no code asks, for what is said of one nobody calls.
  project.swap(CONTROLLER, "  @Patch(':id/archive')", "  @Get(':id/spare')\n  spare(@Param('id') id: string): string {\n    return id;\n  }\n\n  @Patch(':id/archive')");
  project.git('catalog-api', 'commit', '-qam', 'a spare route');
  await buildProject({ config: project.config });
  client = new Client({ name: 'read-in-part', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN, 'mcp', '--all-tools', '--config', project.config], stderr: 'ignore' }));
}, 180_000);
afterAll(async () => {
  await client?.close();
  project.remove();
});

describe('a service read in part beside what is asked (R265)', { timeout: 240_000 }, () => {
  it('is named by impact, check_change and what_changed, and by the command line; none says it is complete, and the verdict stays', async () => {
    await withClientOf('@shop/catalog-kit', 'CatalogKit');

    const impact = await ask('impact', { symbol: FIND });
    expect(impact.complete).toBe(false);
    expect(impact.settled).toBeUndefined();
    expect(impact.left?.filter((said) => said.startsWith(`unread: ${LINE}`))).toHaveLength(1);
    expect(await printed((io) => runImpact(FIND, { config: project.config, format: 'tree' }, io))).toContain(`Left: unread: ${LINE}`);

    const check = await ask('check_change');
    expect(check.verdict).toBe('safe');
    expect(check.complete).toBe(false);
    expect(check.left?.filter((said) => said.startsWith(`unchecked: ${LINE}`))).toHaveLength(1);
    const terminal = await printed((io) => runCheckChange({ config: project.config }, io));
    expect(terminal).toMatch(/^safe:/);
    expect(terminal.slice(terminal.indexOf('not checked'))).toContain(LINE);

    const changed = await ask('what_changed', { verdict: true });
    expect(changed.verdict).toBe('safe');
    expect(changed.warnings?.filter((said) => said.startsWith(LINE))).toHaveLength(1);
    // What to do is in the line, wherever it is said.
    for (const said of [impact.left, check.left, changed.warnings]) expect(said?.join('\n')).toContain('Install it in storefront, then run flowatlas build');
    expect(terminal).toContain('Install it in storefront, then run flowatlas build');
    expect(readFileSync(join(project.root, '.flowatlas/diff.json'), 'utf8')).toContain('"reason": "service-read-in-part"');
  });

  it('is named where callers or the ends of a channel are listed, and beside a route nobody calls, which stays dead', async () => {
    const SPARE = 'entry:catalog-api:http:GET:/items/:param/spare';
    const calls = await ask('who_calls', { symbol: FIND });
    expect([calls.complete, calls.settled]).toEqual([false, undefined]);
    expect(calls.left?.filter((said) => said.startsWith(`unread: ${LINE}`))).toHaveLength(1);

    const dead = await ask('dead', { id: SPARE });
    expect([dead.verdict, dead.complete]).toEqual(['dead', false]);
    expect(dead.left?.join('\n')).toContain(LINE);
    const { result, lines } = await runDead({ config: project.config });
    expect(result.entries?.find((row) => row.id === SPARE)?.verdict).toBe('dead');
    expect(result.warnings?.map((said) => said.reason)).toEqual(['service-read-in-part']);
    expect(lines.filter((said) => said.startsWith('warning: service-read-in-part — storefront was read in part'))).toHaveLength(1);
    // Classes nothing injects are reached by no other service.
    expect((await runDead({ config: project.config, kind: 'providers' })).result.warnings).toBeUndefined();

    const MESSAGE = 'so a message between it and alerts-bot or catalog-api may be missing here';
    expect((await ask('who_consumes', { channel: 'stock_events' })).left?.join('\n')).toContain(MESSAGE);
    expect(await printed((io) => runChannel('stock_events', { config: project.config, format: 'tree' }, io))).toContain(MESSAGE);
  });

  it('is not named for rows asked of another service, nor for a symbol only its own service reaches', async () => {
    const other = await ask('impact', { symbol: FIND, callersIn: 'alerts-bot' });
    expect(JSON.stringify(other)).not.toContain('read in part');
    const own = await ask('impact', { symbol: 'KitClient.read' });
    expect(JSON.stringify(own)).not.toContain('read in part');
  });

  it('is not named where the package reaches no service, though its gap is in the graph', async () => {
    project.reset();
    await withClientOf('mongoose', 'Connection');
    const graph = JSON.parse(readFileSync(join(project.root, '.flowatlas/project-graph.json'), 'utf8')) as { unresolved: Array<{ service?: string; meta?: { package?: string } }> };
    expect(graph.unresolved.some((row) => row.service === 'storefront' && row.meta?.package === 'mongoose')).toBe(true);

    const impact = await ask('impact', { symbol: FIND });
    expect(impact.complete).toBe(true);
    const check = await ask('check_change');
    expect([check.verdict, check.complete]).toEqual(['safe', true]);
    expect((await ask('what_changed')).warnings).toEqual([]);
    expect((await ask('who_calls', { symbol: FIND })).complete).toBe(true);
    expect((await runDead({ config: project.config })).result.warnings).toBeUndefined();
    expect(await printed((io) => runChannel('stock_events', { config: project.config, format: 'tree' }, io))).not.toContain('read in part');
  });
});
