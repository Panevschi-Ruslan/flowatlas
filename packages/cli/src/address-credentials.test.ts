import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import { writtenWithoutCredentials, type GraphEdge, type GraphNode, type ProjectGraph } from '@flowatlas/core';
import { openGraphDb } from '@flowatlas/linker';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readCardNamesAt } from './agents/card-names.js';
import { promptCard } from './agents/prompt-hook.js';
import { buildProject } from './commands/build.js';
import { runPublish, runPull } from './commands/team.js';
import { writeTarGz } from './team/archive.js';
import { isInstalledWhole, openBundle, PULLED_DIR } from './team/bundle.js';

/**
 * A user name and a password written in the address of a request reach
 * nothing this tool writes or answers (R247). `fixtures/address-credentials`
 * writes one into every kind of address, each as `user-<case>:secret-<case>`;
 * here a copy of it is built, compared, exported and asked about, and every
 * file and every answer is searched. A second copy has the same addresses
 * without them: both must join the same requests to the same routes.
 */
const ROOT = resolve(import.meta.dirname, '../../..');
const CLI = join(ROOT, 'packages', 'cli', 'bin', 'flowatlas.js');
const FIXED = '2026-01-01T00:00:00.000Z';
const SERVICES = ['orders', 'gateway', 'shop', 'console'];
/** What the fixture writes: `/ash` is the end of a password with a slash in it. `user-select` is a style of the page. */
const SECRET = /(?:user|secret)-(?!select)[a-z]+|\/ash\b|%40encoded/g;
/** The same address with nothing before its host; the one with a slash in its password stays. */
const CREDENTIALS = /user-[a-z-]+:(?:secret-[a-z-]+|secret%40encoded|\$\{[^}]+\})@/g;

const scratch = mkdtempSync(join(ROOT, 'fixtures', '.scratch-credentials-'));
const project = join(scratch, 'with');
const plain = join(scratch, 'without');
const config = join(project, 'flowatlas.config.json');

const filesIn = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile());

const secretsIn = (text: string): string[] => [...new Set(text.match(SECRET) ?? [])];

/** Every file under the output that holds a secret, with what it holds. */
const holding = (): Record<string, string[]> =>
  Object.fromEntries(
    filesIn(join(project, '.flowatlas'))
      .map((path) => [relative(project, path), secretsIn(readFileSync(path, 'latin1'))] as const)
      .filter(([, found]) => found.length > 0),
  );

const git = (service: string, ...args: string[]): void => {
  const ran = spawnSync('git', ['-C', join(project, service), '-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  if (ran.status !== 0) throw new Error(ran.stderr);
};

/** What a command prints, on either stream. */
const printed = (...args: string[]): string => {
  const ran = spawnSync(process.execPath, [CLI, ...args, '--config', config], { cwd: project, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (ran.status === null || ran.status > 1) throw new Error(`${args.join(' ')}: ${ran.stderr}`);
  return ran.stdout + ran.stderr;
};

const graphOf = (dir: string): ProjectGraph => JSON.parse(readFileSync(join(dir, '.flowatlas', 'project-graph.json'), 'utf8')) as ProjectGraph;

beforeAll(async () => {
  for (const dir of [project, plain]) {
    cpSync(join(ROOT, 'fixtures', 'address-credentials'), dir, { recursive: true, filter: (each) => !each.split(sep).includes('.flowatlas') });
  }
  for (const path of filesIn(plain).filter((each) => /src.*\.tsx?$/.test(each) && !each.split(sep).includes('node_modules'))) {
    writeFileSync(path, readFileSync(path, 'utf8').replace(CREDENTIALS, ''));
  }
  for (const service of SERVICES) {
    git(service, 'init', '-q');
    git(service, 'add', '-A', '-f', '.');
    git(service, 'commit', '-q', '-m', 'base');
  }
  await buildProject({ config, builtAt: FIXED });
  await buildProject({ config: join(plain, 'flowatlas.config.json'), builtAt: FIXED });
}, 240_000);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('a project that writes no user name and no password in an address (R247)', () => {
  it('has the graph it had: nothing in what any fixture is expected to give changes', () => {
    const changed: string[] = [];
    let read = 0;
    for (const fixture of readdirSync(join(ROOT, 'fixtures'), { withFileTypes: true })) {
      if (!fixture.isDirectory() || fixture.name.startsWith('.')) continue;
      for (const name of readdirSync(join(ROOT, 'fixtures', fixture.name)).filter((each) => /^expected\..*\.json$/.test(each))) {
        const value = JSON.parse(readFileSync(join(ROOT, 'fixtures', fixture.name, name), 'utf8')) as unknown;
        read += 1;
        if (writtenWithoutCredentials(value) !== value) changed.push(`${fixture.name}/${name}`);
      }
    }
    expect(read).toBeGreaterThan(500);
    expect(changed).toEqual([]);
  });
});

describe('a user name and a password in the address of a request (R247)', () => {
  it('are in the code that is read, and in no file a build writes', () => {
    const sources = filesIn(project).filter((path) => /src.*\.tsx?$/.test(path));
    expect(new Set(sources.flatMap((path) => secretsIn(readFileSync(path, 'utf8')))).size).toBeGreaterThan(50);
    expect(readFileSync(join(project, '.flowatlas', 'graph.db'), 'latin1')).toContain('orders.example.test');
    expect(holding()).toEqual({});
  });

  it('change nothing a request joins, nor the address it is shown with', () => {
    const asked = (graph: ProjectGraph) => graph.nodes.filter((node: GraphNode) => ['http_out', 'ui_api_call', 'external_api', 'channel'].includes(node.type)).map(({ id, label, meta }) => ({ id, label, url: meta?.['url'], path: meta?.['path'], host: meta?.['host'] }));
    // Not the settings read: the second copy no longer reads the one that was a password.
    const joined = (graph: ProjectGraph) => graph.edges.filter((edge) => edge.type !== 'reads_config').map(({ from, to, type, confidence }: GraphEdge) => ({ from, to, type, confidence }));
    const withThem = graphOf(project);
    const without = graphOf(plain);
    expect(asked(withThem)).toEqual(asked(without));
    expect(joined(withThem)).toEqual(joined(without));
    expect(joined(withThem).filter((edge) => edge.type === 'http_calls').length).toBeGreaterThan(5);
  });

  it('are in nothing a command prints or writes, a comparison and the code it quotes included', () => {
    const controller = join(project, 'orders', 'src', 'items.controller.ts');
    const service = join(project, 'gateway', 'src', 'requests.service.ts');
    const before = [controller, service].map((path) => readFileSync(path, 'utf8'));
    writeFileSync(controller, before[0]!.replace("'literal'", "'renamed'"));
    writeFileSync(service, before[1]!.replace('/constant`', '/constant/moved`'));
    const said: Record<string, string> = {};
    const commands = [
      ['diff', 'HEAD', '--format', 'json'],
      ['diff', 'HEAD', '--format', 'comment'],
      ['visualise', '--diff', 'HEAD', '--out', join(project, '.flowatlas', 'graph-diff.html')],
      ['build', '--json'],
      ['doctor'],
      ['doctor', '--unresolved'],
      ['doctor', '--format', 'sarif'],
      ['doctor', '--json'],
      ['contracts', '--format', 'json'],
      ['flow', 'GET /proxy/requests/:id', '--detail', '3'],
      ['visualise', '--out', join(project, '.flowatlas', 'graph.html')],
      ['export', 'backstage'],
      ['export', 'csv'],
      ['hotspots'],
    ];
    for (const command of commands) said[command.join(' ')] = printed(...command);
    [controller, service].forEach((path, index) => writeFileSync(path, before[index]!));

    // The code of the method is quoted, its addresses without the password.
    expect(said['flow GET /proxy/requests/:id --detail 3']).toContain("await fetch('http://orders.example.test/literal')");
    // One put together over two lines is read as one, and takes as many lines.
    expect(said['flow GET /proxy/requests/:id --detail 3']).toMatch(/await fetch\('…'\\n, \{ headers/);
    expect(said['diff HEAD --format json']).toContain('literal');
    expect(Object.fromEntries(Object.entries(said).map(([command, text]) => [command, secretsIn(text)] as const).filter(([, found]) => found.length > 0))).toEqual({});
    expect(holding()).toEqual({});
  }, 240_000);

  it('are in no prompt card and in no answer of the graph server, the source it shows included', async () => {
    await buildProject({ config, builtAt: FIXED });
    const cards = join(project, '.flowatlas', 'card-names.json');
    const card = await promptCard('where do the requests of `RequestsService.plain` land?', cards, { index: readCardNamesAt(cards) });
    expect(card.text).toContain('http://${…}/items/${…}');
    expect(secretsIn(card.text ?? '')).toEqual([]);

    const transport = new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp', '--config', config, '--all-tools'] });
    const client = new Client({ name: 'credentials-test', version: '0' });
    await client.connect(transport);
    try {
      const ask = async (name: string, args: Record<string, unknown>): Promise<string> => JSON.stringify(await client.callTool({ name, arguments: args }));
      const source = await ask('get_source', { symbol: 'RequestsService.plain', whole: true });
      expect(source).toContain('http://orders.example.test/literal');
      const answers = [
        source,
        await ask('get_source', { symbol: 'RequestsService.odd', whole: true }),
        await ask('get_source', { symbol: 'RequestsService', whole: true }),
        await ask('get_source', { symbol: 'StoresService', whole: true }),
        await ask('who_calls', { symbol: 'RequestsService.plain' }),
        await ask('get_flow', { entry: 'GET /proxy/requests/:id' }),
        await ask('get_type', { type: 'Target' }),
        await ask('cant_follow', {}),
        await ask('start_here', {}),
        await ask('findings', {}),
      ];
      expect(answers.flatMap(secretsIn)).toEqual([]);
    } finally {
      await client.close();
    }
  }, 120_000);

  it('do not come back from what an earlier version left: every service is read again', async () => {
    const output = join(project, '.flowatlas');
    const cachePath = join(output, 'cache.json');
    const graphPath = join(output, 'services', 'gateway', 'graph.json');
    await buildProject({ config, builtAt: FIXED });
    writeFileSync(graphPath, readFileSync(graphPath, 'utf8').replaceAll('http://orders.example.test', 'http://user-old:secret-old@orders.example.test'));
    writeFileSync(cachePath, JSON.stringify({ ...(JSON.parse(readFileSync(cachePath, 'utf8')) as object), flowatlasVersion: '0.8.1' }));
    expect(Object.keys(holding())).toEqual([join('.flowatlas', 'services', 'gateway', 'graph.json')]);

    const result = await buildProject({ config, builtAt: FIXED });
    expect(result.cacheProblem).toBe('extractor');
    expect(Object.values(result.plan).map((plan) => plan.mode)).toEqual(SERVICES.map(() => 'full'));
    expect(holding()).toEqual({});
  }, 120_000);

  it('are in no manifest kept for the readers, which keeps the way into a package', () => {
    const text = readFileSync(join(project, '.flowatlas', 'stand-ins.json'), 'utf8');
    expect(secretsIn(text)).toEqual([]);
    expect(text).toContain('address-credentials-gateway');
    expect(text).not.toMatch(/hooks\.example\.test|code\.example\.test/);
  });

  it('leave the settings whose name says they are a secret without what stands in for them', () => {
    const settings = new Map(graphOf(project).nodes.filter((node) => node.type === 'config_key').map((node) => [node.label, node.meta]));
    for (const name of ['STORE_PASSWORD', 'STORE_PASS', 'STORE_TOKEN']) {
      expect(settings.get(name)).toMatchObject({ fallback: true });
      expect(settings.get(name)).not.toHaveProperty('defaultValue');
    }
    expect(settings.get('PASS_THROUGH')).toMatchObject({ defaultValue: 'open' });
    expect(filesIn(join(project, '.flowatlas')).filter((path) => readFileSync(path, 'latin1').includes('standin-'))).toEqual([]);
  });

  it('are in no file of a bundle, nor in what is installed of one an earlier version packed', async () => {
    const output = join(project, '.flowatlas');
    const quiet = { said: '', out: () => {}, err: (text: string) => void (quiet.said += text) };
    const inBundle = (path: string) => openBundle(readFileSync(path)).files.filter((file) => secretsIn(file.data.toString('latin1')).length > 0).map((file) => file.name);
    await buildProject({ config, builtAt: FIXED });
    const counted = graphOf(project).nodes.length;
    const { path } = runPublish({ config }, quiet);
    expect(inBundle(path)).toEqual([]);

    // The same graph as 0.8.1 wrote it: in the files, and in the database made of them.
    const old = (text: string): string => text.replaceAll('http://orders.example.test', 'http://user-old:secret-old@orders.example.test');
    for (const name of ['project-graph.json', join('services', 'gateway', 'graph.json')]) writeFileSync(join(output, name), old(readFileSync(join(output, name), 'utf8')));
    const Database = createRequire(import.meta.url)('better-sqlite3') as new (path: string) => { exec(sql: string): void; close(): void };
    const db = new Database(join(output, 'graph.db'));
    db.exec("UPDATE nodes SET meta = replace(meta, 'http://orders.example.test', 'http://user-old:secret-old@orders.example.test'); UPDATE meta SET value = '0.8.1' WHERE key = 'flowatlas_version'");
    db.close();
    expect(Object.keys(holding()).sort()).toEqual([join('.flowatlas', 'graph.db'), join('.flowatlas', 'project-graph.json'), join('.flowatlas', 'services', 'gateway', 'graph.json')]);

    // Packed by 0.8.1, as it is.
    const packed = openBundle(readFileSync(path)).files.filter((file) => file.name !== 'SHA256SUMS').map((file) => {
      const name = file.name === 'services/gateway.graph.json' ? join('services', 'gateway', 'graph.json') : file.name;
      return ['graph.db', 'project-graph.json', 'services/gateway.graph.json'].includes(file.name) ? { ...file, data: readFileSync(join(output, name)) } : file;
    });
    const sums = packed.map((file) => `${createHash('sha256').update(file.data).digest('hex')}  ${file.name}`).join('\n');
    const oldBundle = join(scratch, 'old.tgz');
    writeFileSync(oldBundle, writeTarGz([...packed, { name: 'SHA256SUMS', data: Buffer.from(`${sums}\n`) }]));
    expect(inBundle(oldBundle)).toEqual(['graph.db', 'project-graph.json', 'services/gateway.graph.json']);

    // Published now, from what 0.8.1 left: without them.
    runPublish({ config }, quiet);
    expect(inBundle(path)).toEqual([]);

    quiet.said = '';
    await runPull(oldBundle, { config, force: true }, quiet);
    expect(quiet.said).toMatch(/kept the user names and passwords .* still in .*old\.tgz\. Build and publish it again/);
    const pulled = join(output, PULLED_DIR);
    expect(filesIn(pulled).filter((file) => secretsIn(readFileSync(file, 'latin1')).length > 0)).toEqual([]);
    expect(isInstalledWhole(output)).toBe(true);
    const installed = openGraphDb(join(pulled, 'graph.db'));
    expect(installed.allNodes().length).toBe(counted);
    expect(installed.flowatlasVersion()).toBe('0.8.1');
    expect(installed.nodesByType('http_out').some((node) => node.meta?.['url'] === 'http://orders.example.test/literal')).toBe(true);
    installed.close();

    // One with none says nothing of it.
    quiet.said = '';
    await runPull(path, { config, force: true }, quiet);
    expect(quiet.said).toMatch(/^pulled the team's graph[^\n]*\n$/);
  }, 120_000);
});
