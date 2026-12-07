import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FRESHNESS_FILE, FRESHNESS_FORMAT_VERSION, type Freshness } from '@flowatlas/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';

/**
 * start_here on a checkout behind its upstream (P414): a repository with a
 * bare remote beside it on disk, so nothing reaches the network, and git run
 * with no global or system configuration.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-behind-'));
const saved = { global: process.env['GIT_CONFIG_GLOBAL'], system: process.env['GIT_CONFIG_NOSYSTEM'], upstream: process.env['FLOWATLAS_UPSTREAM'] };
const remote = join(scratch, 'remote.git');
const orders = join(scratch, 'orders');
const team = join(scratch, 'team');
const out = join(scratch, '.flowatlas');

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd, stdio: 'ignore' });
};

let client: Client;

const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
  const response = (await client.callTool({ name, arguments: { verbose: true, ...args } })) as { content: Array<{ text: string }>; isError?: boolean };
  return { ...JSON.parse(response.content[0]!.text), isError: response.isError === true };
};

beforeAll(async () => {
  const config = join(scratch, 'empty.gitconfig');
  writeFileSync(config, '');
  process.env['GIT_CONFIG_GLOBAL'] = config;
  process.env['GIT_CONFIG_NOSYSTEM'] = '1';
  delete process.env['FLOWATLAS_UPSTREAM'];
  git(scratch, 'init', '-q', '--bare', '-b', 'main', remote);
  git(scratch, 'init', '-q', '-b', 'main', orders);
  git(orders, 'commit', '-q', '--allow-empty', '-m', 'one');
  git(orders, 'remote', 'add', 'origin', remote);
  git(orders, 'push', '-q', '-u', 'origin', 'main');

  mkdirSync(out, { recursive: true });
  copyFileSync(join(ROOT, 'fixtures', 'multi-repo', '.flowatlas', 'graph.db'), join(out, 'graph.db'));
  const freshness: Freshness = {
    freshnessFormatVersion: FRESHNESS_FORMAT_VERSION,
    builtAt: '2026-11-27T10:00:00.000Z',
    services: { orders: { dir: orders, commit: null, branch: null, dirty: false, files: {} } },
  };
  writeFileSync(join(out, FRESHNESS_FILE), JSON.stringify(freshness));

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createFlowatlasServer({ dbPath: join(out, 'graph.db'), allTools: true, toolsPollMs: 0 }).connect(serverSide);
  client = new Client({ name: 'test', version: '0' }, { jsonSchemaValidator: new AjvJsonSchemaValidator() });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
  for (const [key, value] of [['GIT_CONFIG_GLOBAL', saved.global], ['GIT_CONFIG_NOSYSTEM', saved.system], ['FLOWATLAS_UPSTREAM', saved.upstream]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(scratch, { recursive: true, force: true });
});

describe('start_here says when a checkout is behind its upstream (P414)', () => {
  it('says nothing while the checkout is level with what it last fetched', async () => {
    const start = await call('start_here', {});
    expect(start.isError).toBe(false);
    expect(start.behind).toBeUndefined();
  });

  it('says how far behind, as of the last fetch, once the team pushed and this checkout fetched', async () => {
    git(scratch, 'clone', '-q', remote, team);
    git(team, 'commit', '-q', '--allow-empty', '-m', 'two');
    git(team, 'commit', '-q', '--allow-empty', '-m', 'three');
    git(team, 'push', '-q', 'origin', 'main');
    git(orders, 'fetch', '-q');
    const start = await call('start_here', {});
    expect(start.isError).toBe(false);
    expect(start.behind).toBe('orders: 2 commits behind origin/main (last fetch just now)');
    expect((await call('start_here', { service: 'orders' })).behind).toBe(start.behind);
    expect((await call('start_here', { service: 'billing' })).behind).toBeUndefined();
  });

  it('adds nothing to an answer: the line is the session start alone', async () => {
    const flow = await call('get_flow', { entry: 'entry:orders:http:POST:/orders' });
    expect(flow.behind).toBeUndefined();
  });

  it('says nothing again once the checkout pulled', async () => {
    git(orders, 'merge', '-q', '--ff-only', 'origin/main');
    expect((await call('start_here', {})).behind).toBeUndefined();
  });
});
