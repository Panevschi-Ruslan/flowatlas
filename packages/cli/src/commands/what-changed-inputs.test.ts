import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runDiff } from './diff.js';

/** `what_changed` and the files the services are joined by, compose files, charts and declared documents, once they are others than `diff.json` was made with (R241). */
const ROOT = resolve(import.meta.dirname, '../../../..');
const FIXTURES = join(ROOT, 'fixtures');
const scratch = mkdtempSync(join(FIXTURES, '.scratch-inputs-'));
const quiet = { out: () => {}, err: () => {} };
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** A fixture with every service a repository of its own, built and compared with its first commit. */
const compared = async (fixture: string): Promise<{ root: string; config: string }> => {
  const root = mkdtempSync(join(scratch, 'project-'));
  cpSync(join(FIXTURES, fixture), root, { recursive: true, filter: (source) => !/[\\/](?:\.flowatlas|expected[^\\/]*)$/.test(source) });
  for (const name of readdirSync(root)) {
    if (!existsSync(join(root, name, 'package.json'))) continue;
    for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-qm', 'base']]) {
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: join(root, name), stdio: 'pipe' });
    }
  }
  const config = join(root, 'flowatlas.config.json');
  await buildProject({ config });
  await runDiff('HEAD', undefined, { config }, quiet);
  return { root, config };
};

/** What the server the command line starts answers. */
const asked = async (config: string): Promise<{ verdict: string; because: string[] }> => {
  const client = new Client({ name: 'inputs-test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'packages/cli/bin/flowatlas.js'), 'mcp', '--config', config] }));
  try {
    const answer = (await client.callTool({ name: 'what_changed', arguments: { verdict: true } })) as { content: Array<{ text: string }> };
    return JSON.parse(answer.content[0]!.text) as { verdict: string; because: string[] };
  } finally {
    await client.close();
  }
};

const swap = (file: string, from: string, to: string): void => {
  const text = readFileSync(file, 'utf8');
  expect(text).toContain(from);
  writeFileSync(file, text.replaceAll(from, to));
};

describe('what_changed after the files the services are joined by changed', () => {
  it('is unknown once a compose file is another, and safe again once it is as it was', async () => {
    const { root, config } = await compared('multi-repo-base-urls');
    const compose = join(root, 'docker-compose.yml');
    expect((await asked(config)).verdict).toBe('safe');
    swap(compose, 'http://payments-api:4000', 'https://pay.example.com');
    const answer = await asked(config);
    expect(answer.verdict).toBe('unknown');
    expect(answer.because).toContainEqual('a compose file, a chart or another file the services are joined by changed since this was compared: run flowatlas diff again');
    // By what it says and not by its date.
    swap(compose, 'https://pay.example.com', 'http://payments-api:4000');
    expect((await asked(config)).verdict).toBe('safe');
    // A chart that was not there before.
    cpSync(join(FIXTURES, 'cluster-install-joins/deploy'), join(root, 'deploy'), { recursive: true });
    expect((await asked(config)).verdict).toBe('unknown');
  }, 240_000);

  it('is unknown once the document of a declared service is another', async () => {
    const { root, config } = await compared('multi-repo-declared');
    expect((await asked(config)).verdict).toBe('safe');
    swap(join(root, 'contracts/billing.json'), '"/invoices', '"/bills');
    const answer = await asked(config);
    expect(answer.verdict).toBe('unknown');
    expect(answer.because).toContainEqual(expect.stringMatching(/^the document \S+ is read from changed since this was compared: run flowatlas diff again$/));
  }, 240_000);

  it('is unknown for a document of 0.8.1, which did not keep what it was joined with', async () => {
    const { root, config } = await compared('multi-repo-base-urls');
    const file = join(root, '.flowatlas/diff.json');
    const { inputs, config: _config, ...older } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    expect(inputs).toBeDefined();
    writeFileSync(file, JSON.stringify(older));
    const answer = await asked(config);
    expect(answer.verdict).toBe('unknown');
    expect(answer.because.join('\n')).toContain('an earlier flowatlas compared this');
  }, 240_000);
});
