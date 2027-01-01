import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runCheckChange } from './check-change.js';
import { CLIENT, GIVER_EDITS, makeCrossings, type Crossings } from './test-crossings.js';

/**
 * What `check-change --base` says where the built graph is not of what is here
 * (R261), and of what git does not have: each as the terminal prints it and as
 * the graph server's `check_change` answers.
 */
const BIN = resolve(import.meta.dirname, '../../bin/flowatlas.js');
let project: Crossings;
let configured: string;
let client: Client;
const at = (path: string): string => join(project.root, path);

interface Said {
  verdict: string;
  /** Everything the answer says, in one text. */
  text: string;
}

const inTerminal = async (base?: string): Promise<Said> => {
  let text = '';
  await runCheckChange({ config: project.config, ...(base === undefined ? {} : { base }) }, { out: (part) => void (text += part), err: () => undefined, tty: false });
  return { verdict: text.slice(0, text.indexOf(':')), text };
};
const inServer = async (base?: string): Promise<Said> => {
  const response = (await client.callTool({ name: 'check_change', arguments: base === undefined ? {} : { base } }, undefined, { timeout: 170_000 })) as { content: Array<{ text: string }> };
  const answer = JSON.parse(response.content[0]?.text ?? '{}') as { verdict: string };
  // One spelling of a quote for both.
  return { verdict: answer.verdict, text: JSON.stringify(answer).replaceAll('\\"', '"') };
};
/** Both answers, which are to be of one verdict. */
const asked = async (base?: string): Promise<{ verdict: string; texts: string[] }> => {
  const [terminal, server] = [await inTerminal(base), await inServer(base)];
  expect(server.verdict).toBe(terminal.verdict);
  return { verdict: terminal.verdict, texts: [terminal.text, server.text] };
};

const TAKE = 'storefront/src/take.client.ts';
/** A second client, which calls a route of the catalog. */
const addClient = (): void => {
  const text = readFileSync(at(CLIENT), 'utf8');
  const call = "  async take(id: string, count: number): Promise<void> {\n    await firstValueFrom(this.http.post(`${this.config.get('CATALOG_API_URL')}/items/${id}/take`, { count }));\n  }\n";
  writeFileSync(at(TAKE), `${text.slice(0, text.indexOf('  async items')).replace('CatalogClient', 'TakeClient')}${call}}\n`);
};
const callNoRoute = (): void => project.swap(TAKE, '/take`', '/grab`');

beforeAll(async () => {
  project = makeCrossings('check-ways');
  configured = readFileSync(project.config, 'utf8');
  await buildProject({ config: project.config });
  cpSync(at('.flowatlas'), at('kept'), { recursive: true });
  client = new Client({ name: 'check-ways', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN, 'mcp', '--config', project.config], stderr: 'ignore' }));
}, 180_000);
beforeEach(() => cpSync(at('kept'), at('.flowatlas'), { recursive: true, force: true }));
afterEach(() => {
  project.reset();
  rmSync(at(TAKE), { force: true });
  writeFileSync(at('storefront/.git/info/exclude'), '');
  writeFileSync(project.config, configured);
});
afterAll(async () => {
  await client?.close();
  project.remove();
});

describe('check-change --base, in the terminal and in the graph server (R261)', { timeout: 240_000 }, () => {
  it('finds a break before a build under the configuration there is now, an adapter having been taken out', async () => {
    const { adapters: _bus, ...without } = JSON.parse(configured) as Record<string, unknown>;
    writeFileSync(project.config, JSON.stringify(without));
    expect((await asked('HEAD')).verdict).toBe('safe');
    GIVER_EDITS['a body field renamed'](project.swap);
    expect((await asked()).verdict).toBe('unknown');
    const { verdict, texts } = await asked('HEAD');
    expect(verdict).toBe('unsafe');
    for (const text of texts) expect(text).not.toContain('configuration');
  });

  it('finds a break after a build that failed', async () => {
    await buildProject({ config: project.config, heap: '8', cache: false });
    expect((await asked('HEAD')).verdict).toBe('safe');
    GIVER_EDITS['an event field renamed'](project.swap);
    const { verdict, texts } = await asked('HEAD');
    expect(verdict).toBe('unsafe');
    for (const text of texts) expect(text).not.toContain('the last build failed');
  });

  it('is not safe of a break in a file git ignores, and names the file', async () => {
    addClient();
    writeFileSync(at('storefront/.git/info/exclude'), 'take.client.ts\n');
    await buildProject({ config: project.config });
    const before = await asked('HEAD');
    expect(before.verdict).toBe('safe');
    for (const text of before.texts) expect(text).toContain('git ignores src/take.client.ts, which HEAD does not have');
    callNoRoute();
    const { verdict, texts } = await asked('HEAD');
    expect(verdict).toBe('unknown');
    for (const text of texts) expect(text).toContain('it is not what it was since the last build, and flowatlas check-change without --base compares it with that');
    expect((await asked()).verdict).toBe('unsafe');
  });

  it('finds what is missing in a file git does not track yet', async () => {
    addClient();
    expect((await asked('HEAD')).verdict).toBe('safe');
    callNoRoute();
    const { verdict, texts } = await asked('HEAD');
    expect(verdict).not.toBe('safe');
    for (const text of texts) expect(text).toContain('take.client.ts');
  });

  it('finds a break on a detached HEAD', async () => {
    project.git('catalog-api', 'checkout', '-q', '--detach');
    try {
      expect((await asked('HEAD')).verdict).toBe('safe');
      GIVER_EDITS['an event field renamed'](project.swap);
      expect((await asked('HEAD')).verdict).toBe('unsafe');
      expect((await asked()).verdict).toBe('unsafe');
    } finally {
      project.reset();
      project.git('catalog-api', 'checkout', '-q', 'main');
    }
  });
});
