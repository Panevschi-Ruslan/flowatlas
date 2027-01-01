import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import { BROKER_SCHEMES } from '@flowatlas/adapters-broker';
import { STORE_SCHEMES } from '@flowatlas/adapters-db';
import { looksSecret, withoutCredentials, writtenWithoutCredentials, type GraphEdge, type GraphNode, type ProjectGraph } from '@flowatlas/core';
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
        await ask('get_source', { symbol: 'KeysService', whole: true }),
        await ask('get_flow', { entry: 'GET /proxy/keys/:id', detail: 2 }),
        // What was asked is said back: found, not found, and as a sentence (R249).
        await ask('search', { query: 'http://user-asked:secret-asked@orders.example.test/items?token=secret-asked' }),
        await ask('search', { queries: ['http://user-asked:secret-asked@nowhere.example.test/none?sig=secret-asked', 'who calls http://orders.example.test/items?api_key=secret-asked'] }),
        await ask('find_symbol', { query: 'http://user-asked:secret-asked@orders.example.test/items' }),
        await ask('who_calls', { symbol: 'http://user-asked:secret-asked@orders.example.test/items' }),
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
    // What this build does not write again: a report, and the graph of a commit compared before (R249).
    const commit = join(output, 'cache', '0123abcd');
    mkdirSync(commit, { recursive: true });
    const said = 'http://user-old:secret-old@orders.example.test';
    const asWritten = (value: object): string => `${JSON.stringify(value, null, 2)}\n`;
    writeFileSync(join(output, 'doctor.json'), asWritten({ doctorFormatVersion: 2, said }));
    writeFileSync(join(commit, 'meta.json'), asWritten({ service: 'gateway', sha: '0123abcd', schemaVersion: 8, flowatlasVersion: '0.8.1' }));
    writeFileSync(join(commit, 'graph.json'), asWritten({ schemaVersion: 8, nodes: [], edges: [], said }));
    expect(Object.keys(holding()).sort()).toEqual([join('.flowatlas', 'cache', '0123abcd', 'graph.json'), join('.flowatlas', 'doctor.json'), join('.flowatlas', 'services', 'gateway', 'graph.json')]);

    const result = await buildProject({ config, builtAt: FIXED });
    expect(result.cacheProblem).toBe('extractor');
    expect(Object.values(result.plan).map((plan) => plan.mode)).toEqual(SERVICES.map(() => 'full'));
    expect(holding()).toEqual({});
  }, 120_000);

  it('leave a service joined whose address is made with a host named after a token, words and a number (R249)', async () => {
    const dir = join(scratch, 'hosts');
    const files = {
      'shop/src/items.service.ts': "import { Injectable } from '@nestjs/common';\n@Injectable()\nexport class ItemsService {\n  given() { return fetch(`${process.env.GIVEN_URL}/items`); }\n  usual() { return fetch(`${process.env.USUAL_URL}/items`); }\n}\n",
      'shop/docker-compose.yml': 'services:\n  shop:\n    build: .\n    environment:\n      GIVEN_URL: http://${TOKEN_SERVICE_HOST}:3000\n      USUAL_URL: http://${TOKEN_OTHER_HOST:-tokenservice01}:3000\n',
      'shop/.env': 'TOKEN_SERVICE_HOST=tokenservice01\n',
      'orders/src/items.controller.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller()\nexport class ItemsController {\n  @Get('items')\n  items() { return []; }\n}\n",
      ...Object.fromEntries(['shop', 'orders'].flatMap((name) => [
        [`${name}/package.json`, JSON.stringify({ name, dependencies: { '@nestjs/common': '^11.0.0' } })],
        [`${name}/tsconfig.json`, JSON.stringify({ compilerOptions: { experimentalDecorators: true }, include: ['src'] })],
      ])),
      'flowatlas.config.json': JSON.stringify({ services: [{ name: 'shop', repo: './shop', type: 'nestjs' }, { name: 'orders', repo: './orders', type: 'nestjs', hosts: ['tokenservice01'] }] }),
    };
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    await buildProject({ config: join(dir, 'flowatlas.config.json'), builtAt: FIXED });
    expect(graphOf(dir).edges.filter((edge) => edge.type === 'http_calls').map((edge) => edge.to)).toEqual(['entry:orders:http:GET:/items', 'entry:orders:http:GET:/items']);
  }, 120_000);

  it('are left out with a slash in the password and a bare host, for every scheme of a store and a broker there is', () => {
    // What is left of such an address by a reading that ends the password at its slash: `ker@broker`.
    const settings = new Map(graphOf(project).nodes.filter((node) => node.type === 'config_key').map((node) => [node.label, node.meta]));
    for (const name of ['BROKER_ADDRESS', 'STORE_ADDRESS']) expect(settings.get(name)).toMatchObject({ defaultValue: '…' });
    const kept = filesIn(join(project, '.flowatlas')).filter((path) => /(?:ker@broker|re@db)(?![\w.])/.test(readFileSync(path, 'latin1')));
    expect(kept.map((path) => relative(project, path))).toEqual([]);

    // The lists themselves, as `address-schemes.ts` registers them for every command.
    const schemes = [...STORE_SCHEMES, ...BROKER_SCHEMES];
    expect(schemes).toEqual(expect.arrayContaining(['amqp', 'amqps', 'kafka', 'mongodb', 'mysql', 'nats', 'postgres', 'redis', 'rediss']));
    const asked = [...schemes, 'mongodb+srv', 'orders'].map((scheme) => `${scheme}://user:sec/ret@broker`);
    expect(asked.map(withoutCredentials)).toEqual([...schemes.map(() => '…'), '…', 'orders://user:sec/ret@broker']);
  });

  it('are in no manifest kept for the readers, which keeps the way into a package', () => {
    const text = readFileSync(join(project, '.flowatlas', 'stand-ins.json'), 'utf8');
    expect(secretsIn(text)).toEqual([]);
    expect(text).toContain('address-credentials-gateway');
    expect(text).not.toMatch(/hooks\.example\.test|code\.example\.test/);
  });

  it('leave the names of a query and the values that are no secret, and what the request joins (R249)', () => {
    const graph = graphOf(project);
    const urls = graph.nodes.filter((node) => node.type === 'http_out' && node.file === 'src/keys.service.ts').map((node) => String(node.meta?.['url']));
    expect(urls).toContain('http://orders.example.test/literal?token=…&page=1');
    expect(urls).toContain('http://orders.example.test/items/${…}?api_key=…&sort=price');
    const asked = graph.nodes.find((node) => node.meta?.['url'] === 'http://orders.example.test/literal?token=…&page=1');
    expect(graph.edges.some((edge) => edge.from === asked?.id && edge.type === 'http_calls' && edge.to === 'entry:orders:http:GET:/literal')).toBe(true);
    const quoted = graph.unresolved.map((row) => row.symbol);
    // What is handed to a call in it goes whole, an address too, and is told apart by the mark (R264).
    expect(quoted).toContainEqual(expect.stringMatching(/^fetch\(this\.pick\('…', id\)\) …#[0-9a-f]{2}$/));
    expect(quoted).toContainEqual(expect.stringMatching(/^fetch\(this\.pick\('…', id\), \{ headers: \{ Authorization: '…' \} \}\) …#[0-9a-f]{2}$/));
    expect(quoted).toContainEqual(expect.stringContaining("url: 'http://orders.example.test/literal'"));
  });

  it('leave the settings whose name says they are a secret without what stands in for them', () => {
    const settings = new Map(graphOf(project).nodes.filter((node) => node.type === 'config_key').map((node) => [node.label, node.meta]));
    for (const name of ['STORE_PASSWORD', 'STORE_PASS', 'STORE_TOKEN']) {
      expect(settings.get(name)).toMatchObject({ fallback: true });
      expect(settings.get(name)).not.toHaveProperty('defaultValue');
    }
    expect(settings.get('PASS_THROUGH')).toMatchObject({ defaultValue: 'open' });
    // How a broker is signed in to is one, and by which mechanism is not (R249).
    expect(settings.get('BROKER_SASL')).not.toHaveProperty('defaultValue');
    expect(settings.get('BROKER_SASL_MECHANISM')).toMatchObject({ defaultValue: 'plain' });
    expect(settings.get('SAS_URL')).toMatchObject({ defaultValue: 'http://orders.example.test' });
    expect(filesIn(join(project, '.flowatlas')).filter((path) => readFileSync(path, 'latin1').includes('standin-'))).toEqual([]);
  });

  it('are not said again out of a baseline, a configuration and a page an earlier version wrote, which hold what they held (R249)', async () => {
    const baseline = join(project, 'flowatlas.baseline.json');
    const page = join(project, 'PAGE.md');
    const kept = readFileSync(config, 'utf8');
    const channel = 'redis://cache.example.test/orders';
    // As 0.8.0 wrote them: the address with its password, the header with its key, and nothing said of the values (R264).
    const old = (text: string): string => text.replace(/,\s*"valuesLeftOut": true/g, '').replaceAll('//cache.example.test', '//user-old:secret-old@cache.example.test').replaceAll('Bearer …', 'Bearer secret-old').replaceAll("'x-api-key': '…'", "'x-api-key': 'secret-old'");
    try {
      const edge = graphOf(project).edges.find((each) => each.to === `channel:${channel}` && each.type === 'emits');
      expect(edge).toBeDefined();
      writeFileSync(config, JSON.stringify({
        ...(JSON.parse(kept) as object),
        rules: [
          { name: 'no-channels', severity: 'error', forbid: { from: { service: '*' }, to: { type: 'channel' }, via: ['emits'] } },
          { name: 'no-orders-channel', severity: 'error', forbid: { from: { service: '*' }, to: { channel }, via: ['emits'] } },
        ],
        contracts: { ignoreEdges: [`${edge?.from}|emits|channel:${channel}`] },
      }));
      writeFileSync(page, `# Page\n\n<!-- flowatlas:channel id="channel:${channel}" -->\n<!-- /flowatlas:channel -->\n`);
      await buildProject({ config, builtAt: FIXED });
      printed('docs', '--write');
      printed('doctor', '--accept');
      for (const path of [config, page, baseline]) {
        const text = readFileSync(path, 'utf8');
        writeFileSync(path, old(text));
        expect([path, secretsIn(readFileSync(path, 'utf8')).includes('secret-old')]).toEqual([path, true]);
      }

      const strict = spawnSync(process.execPath, [CLI, 'doctor', '--strict', '--format', 'json', '--config', config], { cwd: project, encoding: 'utf8', maxBuffer: 1 << 28 });
      expect(strict.status).toBe(0);
      const said = JSON.parse(strict.stdout) as { baseline: { newKeys: string[]; goneKeys: string[] }; rules: { new: number; errors: number } };
      expect(said.baseline).toMatchObject({ newKeys: [], goneKeys: [] });
      expect(said.rules.errors).toBeGreaterThan(1);
      expect(said.rules.new).toBe(0);
      const answers = [strict.stdout, printed('doctor', '--strict'), printed('doctor', '--strict', '--format', 'github'), printed('rules'), printed('contracts', '--format', 'json'), printed('docs', '--check')];
      expect(answers.flatMap(secretsIn)).toEqual([]);
      expect(answers.at(-1)).toContain('1 ok');

      // Nor of the graph it left, before anything is built again: the update alone fails no build.
      const output = join(project, '.flowatlas');
      for (const name of ['project-graph.json', 'link-report.json']) writeFileSync(join(output, name), old(readFileSync(join(output, name), 'utf8')));
      const Database = createRequire(import.meta.url)('better-sqlite3') as new (path: string) => { exec(sql: string): void; close(): void };
      const db = new Database(join(output, 'graph.db'));
      const aged = (column: string): string => `${column} = replace(${column}, '//cache.example.test', '//user-old:secret-old@cache.example.test')`;
      db.exec(`UPDATE nodes SET ${aged('id')}, ${aged('label')}, ${aged('meta')}; UPDATE edges SET ${aged('from_id')}, ${aged('to_id')}`);
      db.close();
      expect(Object.keys(holding())).toContain(join('.flowatlas', 'graph.db'));
      const unbuilt = [['--format', 'json'], ['--format', 'github'], ['--format', 'sarif'], []].map((flags) => spawnSync(process.execPath, [CLI, 'doctor', '--strict', ...flags, '--config', config], { cwd: project, encoding: 'utf8', maxBuffer: 1 << 28 }));
      expect(unbuilt.map((run) => [run.status, secretsIn(run.stdout)])).toEqual(unbuilt.map(() => [0, []]));
      expect(secretsIn(printed('rules') + printed('contracts', '--format', 'json'))).toEqual([]);

      // With the code gone that it accepted, a key is named as gone, without the secret.
      const service = join(project, 'gateway', 'src', 'keys.service.ts');
      const code = readFileSync(service, 'utf8');
      writeFileSync(service, 'export class KeysService {}\n');
      await buildProject({ config, builtAt: FIXED });
      const gone = printed('doctor', '--strict', '--format', 'json');
      writeFileSync(service, code);
      expect((JSON.parse(gone) as typeof said).baseline.goneKeys.length).toBeGreaterThan(0);
      expect(secretsIn(gone)).toEqual([]);
      expect(holding()).toEqual({});
    } finally {
      writeFileSync(config, kept);
      for (const path of [page, baseline]) rmSync(path, { force: true });
      await buildProject({ config, builtAt: FIXED });
    }
  }, 240_000);

  it('are in no file of a bundle, nor in what is installed of one an earlier version packed', async () => {
    const output = join(project, '.flowatlas');
    const quiet = { said: '', out: () => {}, err: (text: string) => void (quiet.said += text) };
    const inBundle = (path: string) => openBundle(readFileSync(path)).files.filter((file) => secretsIn(file.data.toString('latin1')).length > 0).map((file) => file.name);
    await buildProject({ config, builtAt: FIXED });
    const counted = graphOf(project).nodes.length;
    const { path } = runPublish({ config }, quiet);
    expect(inBundle(path)).toEqual([]);

    // The same graph as 0.8.1 wrote it: in the files, and in the database made of them.
    const old = (text: string): string => text.replaceAll('http://orders.example.test', 'http://user-old:secret-old@orders.example.test').replaceAll('?token=…', '?token=secret-old');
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

    // One whose only secret is a token in a query is cleaned, and said, as well (R249).
    const asked = openBundle(readFileSync(path)).files.filter((file) => file.name !== 'SHA256SUMS').map((file) =>
      file.name === 'project-graph.json' ? { ...file, data: Buffer.from(file.data.toString('utf8').replaceAll('?token=…', '?token=secret-old')) } : file);
    const askedSums = asked.map((file) => `${createHash('sha256').update(file.data).digest('hex')}  ${file.name}`).join('\n');
    const askedBundle = join(scratch, 'asked.tgz');
    writeFileSync(askedBundle, writeTarGz([...asked, { name: 'SHA256SUMS', data: Buffer.from(`${askedSums}\n`) }]));
    expect(inBundle(askedBundle)).toEqual(['project-graph.json']);
    quiet.said = '';
    await runPull(askedBundle, { config, force: true }, quiet);
    expect(quiet.said).toMatch(/the tokens and keys in their queries .* still in .*asked\.tgz/);
    expect(filesIn(pulled).filter((file) => secretsIn(readFileSync(file, 'latin1')).length > 0)).toEqual([]);

    // One whose only secret is what stands in for a setting, named beside it and in no text that could say so.
    const settings: string[] = [];
    const settled = openBundle(readFileSync(path)).files.filter((file) => file.name !== 'SHA256SUMS').map((file) => {
      if (file.name !== 'project-graph.json') return file;
      const graph = JSON.parse(file.data.toString('utf8')) as ProjectGraph;
      for (const node of graph.nodes) {
        if (node.type !== 'config_key' || node.meta?.['fallback'] !== true || node.meta['defaultValue'] !== undefined || !looksSecret(String(node.meta['key']))) continue;
        node.meta['defaultValue'] = 'secret-old';
        settings.push(node.id);
      }
      return { ...file, data: Buffer.from(JSON.stringify(graph)) };
    });
    expect(settings.length).toBeGreaterThan(0);
    const settledSums = settled.map((file) => `${createHash('sha256').update(file.data).digest('hex')}  ${file.name}`).join('\n');
    const settledBundle = join(scratch, 'settled.tgz');
    writeFileSync(settledBundle, writeTarGz([...settled, { name: 'SHA256SUMS', data: Buffer.from(`${settledSums}\n`) }]));
    expect(inBundle(settledBundle)).toEqual(['project-graph.json']);
    quiet.said = '';
    await runPull(settledBundle, { config, force: true }, quiet);
    expect(quiet.said).toMatch(/the defaults of settings named as secrets.* still in .*settled\.tgz/);
    expect(filesIn(pulled).filter((file) => secretsIn(readFileSync(file, 'latin1')).length > 0)).toEqual([]);
    const settledDb = openGraphDb(join(pulled, 'graph.db'));
    expect(settings.map((id) => settledDb.node(id)?.meta)).toEqual(settings.map(() => expect.objectContaining({ fallback: true })));
    settledDb.close();
  }, 120_000);
});
