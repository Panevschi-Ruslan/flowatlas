import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '@flowatlas/core';
import { perhapsSaid, settledSaid, type DiffReport } from '@flowatlas/linker';
import { verdictOf } from '@flowatlas/mcp';
import { afterAll, describe, expect, it } from 'vitest';
import { newRepository } from '../git/test-submodules.js';
import { renderDiffMarkdown } from '../report/diff-markdown.js';
import type { SarifLog } from '../sarif/types.js';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { runDiff } from './diff.js';
import { runPublish, runPull } from './team.js';

/**
 * Two ends of `orders` on two transports, joined by a guess on one side of a
 * comparison, from the files to what is said (R254): the project of
 * `fixtures/one-name-two-transports` with each service a repository of its own,
 * and the configuration in none of them.
 */
const FIXTURES = resolve(import.meta.dirname, '../../../../fixtures');
// Beside the fixtures, so a copy still resolves the type stubs hoisted there.
const scratch = mkdtempSync(join(FIXTURES, '.scratch-perhaps-joins-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const SERVICES = ['orders', 'stock', 'billing', 'screens', 'relay', 'refunds'];
const quiet = { out(): void {}, err(): void {}, tty: false };
const pushOn = (name: string): string => `export const ${name} = async (client: any, sku: string): Promise<void> => {\n  await client.publish('any', sku);\n};\n`;
const PUSH = 'billing/src/push.ts';

interface Project {
  config: string;
  write: (file: string, text: string) => void;
  read: (file: string) => string;
  remove: (file: string) => void;
  configured: (more: Readonly<Record<string, unknown>>) => void;
}

let made = 0;
/** `one` leaves it to the test to make all of it one repository. */
const projectWith = (files: Readonly<Record<string, string>>, billing: Readonly<Record<string, unknown>> = {}, repositories: 'each' | 'one' = 'each'): Project => {
  const root = join(scratch, `p${(made += 1)}`);
  const config = join(root, 'flowatlas.config.json');
  cpSync(join(FIXTURES, 'one-name-two-transports'), root, { recursive: true, filter: (from) => !/[\\/](?:\.flowatlas|expected\.[^\\/]+)$/.test(from) });
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const plain = JSON.parse(readFileSync(config, 'utf8')) as { services: { name: string }[] };
  const configured = (more: Readonly<Record<string, unknown>>): void =>
    writeFileSync(config, JSON.stringify({ ...plain, services: plain.services.map((service) => (service.name === 'billing' ? { ...service, ...more } : service)) }));
  configured(billing);
  for (const [file, text] of Object.entries(files)) write(file, text);
  if (repositories === 'each') for (const name of SERVICES) newRepository(join(root, name));
  return { config, write, configured, read: (file) => readFileSync(join(root, file), 'utf8'), remove: (file) => rmSync(join(root, file), { recursive: true }) };
};

const checked = async ({ config }: Project): Promise<DiffReport> => (await checkWorkingTree(loadConfig(config), {})).report;
/** What is said of the two ends of a channel: a client nobody could follow makes a guess of every pair its service may join. */
const said = ({ joins }: DiffReport, channel = 'channel:orders'): string[] => [...perhapsSaid(joins.perhaps), ...settledSaid(joins.settled)].filter((line) => line.includes(`\`${channel}\``));
/** What a diff with the last commit says and how it ends, with the gate on calls that broke. */
const diffed = async ({ config }: Project): Promise<{ report: DiffReport; exitCode: number }> => {
  const { report, exitCode } = await runDiff('HEAD', undefined, { config, failOnBrokenCall: true }, quiet);
  return { report, exitCode };
};

/** Built with a package that did not say the name `billing` publishes on, or without it where it `isNew`, and it says it now. */
const installedSince = async (isNew = false): Promise<Project> => {
  const project = projectWith({
    'billing/package.json': JSON.stringify({ name: 'billing', private: true, dependencies: { kafkajs: '^2.2.4', ioredis: '^5.4.0', 'house-names': '^1.0.0' } }),
    'billing/.gitignore': 'node_modules/\n',
    [PUSH]:
      "import { Redis } from 'ioredis';\nimport { AUDIT } from 'house-names';\nconst redis = new Redis();\nexport const push = async (sku: string): Promise<void> => {\n  await redis.publish(AUDIT, sku);\n};\n",
  });
  project.remove('billing/node_modules');
  const names = (type: string): void => {
    project.write('billing/node_modules/house-names/package.json', '{ "name": "house-names", "version": "1.0.0", "types": "index.d.ts" }');
    project.write('billing/node_modules/house-names/index.d.ts', `export declare const AUDIT: ${type};\n`);
  };
  if (!isNew) names('string');
  await buildProject({ config: project.config });
  names('"audit"');
  return project;
};

/** The version a graph says built it, as an older one leaves it. */
const builtBy = (path: string, version: string): void => {
  const db = new DatabaseSync(path);
  try {
    db.prepare("UPDATE meta SET value = ? WHERE key = 'flowatlas_version'").run(version);
  } finally {
    db.close();
  }
};

describe('two ends one side joins by a guess, from the files to what is said (R254)', { timeout: 300_000 }, () => {
  it('is settled where the code is what it was and more of it is read', async () => {
    const project = await installedSince();
    const report = await checked(project);
    expect(said(report)).toEqual([expect.stringMatching(/^a guess is settled: on `channel:orders`/)]);
    expect(renderDiffMarkdown(report)).toContain('A guess is settled: on `channel:orders`');
    expect(verdictOf(report).verdict).toBe('safe');
  });

  it('has nothing to settle where a package came in and nothing else did, which is no change (R265)', async () => {
    const report = await checked(await installedSince(true));
    expect([said(report), verdictOf(report).verdict]).toEqual([[], 'safe']);
  });

  it.each<[string, RegExp, (project: Project) => void]>([
    ['another version read the base (R242)', /^the base was built by flowatlas 0\.8\.0 /, ({ config }) => builtBy(join(dirname(config), '.flowatlas/graph.db'), '0.8.0')],
    ['the base was read under another configuration, which chose the same files (R261)', /read under another configuration than the one here/, ({ configured }) => configured({ packageSources: 'services' })],
  ])('is not settled where %s, and both reasons are said', async (_name, reason, change) => {
    const project = await installedSince();
    change(project);
    const report = await checked(project);
    const perhaps = expect.stringMatching(/^perhaps broken: on `channel:orders`/) as string;
    expect(said(report)).toEqual([perhaps]);
    const { verdict, because } = verdictOf(report);
    expect(verdict).toBe('unknown');
    expect(because).toEqual(expect.arrayContaining([perhaps, expect.stringMatching(reason)]));
  });

  it('is said beside the version and the configuration of a pulled base, in every form of a diff', async () => {
    const project = projectWith({ [PUSH]: pushOn('push') });
    const root = dirname(project.config);
    const bundle = join(root, 'team.tgz');
    await buildProject({ config: project.config });
    runPublish({ config: project.config, output: bundle }, quiet);
    await runPull(bundle, { config: project.config, force: true }, quiet);
    builtBy(join(root, '.flowatlas/pulled/graph.db'), '0.8.0');
    project.remove(PUSH);
    project.configured({ packageSources: 'services' });
    const reasons = [/perhaps broken: on `channel:orders`/gi, /the base was built by flowatlas 0\.8\.0 /g, /read under another configuration than the one here/g];
    const printed = async (format: 'comment' | 'sarif'): Promise<string> => {
      let text = '';
      await runDiff(undefined, undefined, { config: project.config, pulled: true, format }, { ...quiet, out: (each) => void (text += each) });
      return text;
    };
    const { report } = await runDiff(undefined, undefined, { config: project.config, pulled: true }, quiet);
    const { verdict, because } = verdictOf(report);
    const comment = await printed('comment');
    const sarif = JSON.stringify((JSON.parse(await printed('sarif')) as SarifLog).runs[0]!.invocations);
    expect(verdict).toBe('unknown');
    for (const reason of reasons) {
      expect(because.filter((line) => line.search(reason) >= 0), String(reason)).toHaveLength(1);
      expect(comment.match(reason) ?? [], String(reason)).not.toHaveLength(0);
      expect(sarif.match(reason) ?? [], String(reason)).toHaveLength(1);
    }
    expect(comment).toContain('Verdict: **unknown**');
  });

  it('is not settled where the file is there and the configuration has it read no more', async () => {
    const project = projectWith({ 'billing/src/e2e/push.ts': pushOn('push') }, { readTestDirectories: ['src/e2e'] });
    await buildProject({ config: project.config });
    project.configured({});
    const report = await checked(project);
    expect(said(report)).toEqual([expect.stringMatching(/^perhaps broken: on `channel:orders`.*`billing \(src\/e2e\/push\.ts:2\): client\.publish` is gone or changed/)]);
    expect(verdictOf(report).verdict).toBe('unknown');
  });

  it('is said of a call that is gone, by check-change and by a diff that does not fail for it', async () => {
    const project = projectWith({ [PUSH]: pushOn('push') });
    await buildProject({ config: project.config });
    project.remove(PUSH);
    const line = expect.stringMatching(/^perhaps broken: on `channel:orders`.*were joined by a guess and are apart now: `billing \(src\/push\.ts:2\): client\.publish` is gone or changed/) as string;
    const report = await checked(project);
    expect(said(report)).toEqual([line]);
    expect(verdictOf(report).verdict).toBe('unknown');
    const { report: diff, exitCode } = await diffed(project);
    expect(said(diff)).toEqual([line]);
    expect([verdictOf(diff).verdict, exitCode]).toEqual(['unknown', 0]);
  });

  it('is said of one of two calls, though the other keeps the ends joined', async () => {
    const project = projectWith({ [PUSH]: pushOn('push'), 'relay/src/more.ts': pushOn('more') });
    project.remove(PUSH);
    const { report, exitCode } = await diffed(project);
    expect(said(report)).toEqual([expect.stringMatching(/^perhaps broken: on `channel:orders`.*still joined by a guess.*`billing \(src\/push\.ts:2\): client\.publish` is gone or changed/)]);
    expect([verdictOf(report).verdict, exitCode]).toEqual(['unknown', 0]);
  });

  it('is said of a call past the third of those alike, where another took its place and the number is what it was', async () => {
    const project = projectWith(Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [`billing/src/${name}.ts`, pushOn(name)])));
    project.remove('billing/src/d.ts');
    project.write('billing/src/e.ts', pushOn('e'));
    const { report } = await diffed(project);
    expect(said(report)).toEqual([expect.stringMatching(/^perhaps broken: on `channel:orders`.*still joined by a guess.*1 of 4 calls that were not read/)]);
    expect(verdictOf(report).verdict).toBe('unknown');
  });

  it('is said of a call that is in another file now, since nobody can say that it is the same one', async () => {
    const project = projectWith({ [PUSH]: pushOn('push') });
    project.remove(PUSH);
    project.write('billing/src/moved.ts', pushOn('push'));
    const { report } = await diffed(project);
    expect(said(report)).toEqual([expect.stringMatching(/^perhaps broken: on `channel:orders`.*still joined by a guess.*`billing \(src\/push\.ts:2\): client\.publish` is gone or changed/)]);
  });

  it('says nothing of a guess that stands, where something else was edited or the call moved', async () => {
    const project = projectWith({ [PUSH]: pushOn('push') });
    project.write('billing/src/main.ts', project.read('billing/src/main.ts').replace("groupId: 'billing'", "groupId: 'billing-2'"));
    project.write(PUSH, `/** Pushes one\n * at a time.\n */\n${pushOn('push')}`);
    const { report, exitCode } = await diffed(project);
    expect([report.joins.perhaps, report.joins.settled]).toEqual([undefined, undefined]);
    expect([verdictOf(report).verdict, exitCode]).toEqual(['safe', 0]);
  });

  it('is perhaps broken where two that were surely joined are only by a guess now', async () => {
    const project = projectWith({});
    const relay = project.read('relay/src/main.ts');
    // What it takes is not read any more; what it publishes is as it was.
    project.write('relay/src/main.ts', relay.replace("subscribe({ topic: 'stock' })", 'subscribe({ topic: String(process.argv[2]) })'));
    expect(project.read('relay/src/main.ts')).not.toBe(relay);
    const { report, exitCode } = await diffed(project);
    expect(said(report, 'channel:stock')).toEqual([expect.stringMatching(/^perhaps broken: on `channel:stock`.*were joined by what was read, and are only by a guess now, because of `relay \(src\/main\.ts:/)]);
    expect([verdictOf(report).verdict, exitCode]).toEqual(['unknown', 0]);
  });

  describe('by a table one service writes and another reads', () => {
    const PG = { 'node_modules/pg/package.json': '{ "name": "pg", "version": "8.13.0", "types": "index.d.ts" }', 'node_modules/pg/index.d.ts': 'export declare class Pool {\n  query(text: string, values?: readonly unknown[]): Promise<{ rows: any[] }>;\n}\n' };
    const of = (service: string, ...packages: readonly string[]) => ({
      ...Object.fromEntries(Object.entries(PG).map(([file, text]) => [`${service}/${file}`, text])),
      [`${service}/package.json`]: JSON.stringify({ name: service, private: true, dependencies: Object.fromEntries(['pg', ...packages].map((name) => [name, '*'])) }),
    });
    const [WRITES, READS] = ['billing/src/rows.ts', 'relay/src/rows.ts'];
    const writing = (table: string): string => `import { Pool } from 'pg';\nconst pool = new Pool();\nexport const keep = (id: string) => pool.query('INSERT INTO ${table} (id) VALUES ($1)', [id]);\n`;
    const reading = (table: string): string => `import { Pool } from 'pg';\nimport { Redis } from 'ioredis';\nconst pool = new Pool();\nconst redis = new Redis();\nexport const send = async (): Promise<void> => {\n${table === '' ? '' : `  await pool.query('SELECT id FROM ${table}');\n`}  await redis.publish('orders', 'x');\n  void pool;\n};\n`;
    const files = { ...of('billing', 'kafkajs'), ...of('relay', 'kafkajs', 'ioredis'), [WRITES]: writing('outgoing'), [READS]: reading('outgoing') };

    it.each<[string, string, string]>([
      ['the one that reads it reads it no more', READS, reading('')],
      ['the one that reads it reads another', READS, reading('stores')],
      ['the one that writes it writes another', WRITES, writing('stores')],
    ])('is perhaps broken where %s', async (_, file, text) => {
      const project = projectWith(files);
      project.write(file, text);
      const { report } = await diffed(project);
      expect(said(report)).toContainEqual(expect.stringMatching(/^perhaps broken: on `channel:orders`.*`producer:orders#.*apart now: `billing \(src\/rows\.ts:3\): the table outgoing, which it writes and relay reads` is gone or changed/));
      expect(said(report).filter((line) => line.includes('settled'))).toEqual([]);
      expect(verdictOf(report).verdict).toBe('unknown');
    });
  });

  describe('of a call that is the same but for a value in what it is on', () => {
    const passOn = (...handed: readonly string[]): string => handed.map((each, i) => `export const pass${i} = (open: any, value: string) => open(${each}).publish(value);\n`).join('');
    const NAMED = /^perhaps broken: on `channel:orders`.*`billing \(src\/push\.ts:1\): open\('…'\)\.publish` is gone or changed/;

    it.each<[string, readonly string[], readonly string[], RegExp]>([
      ['a name', ["'stock'"], ["'prices'"], NAMED],
      ['one of several values', ["{ to: 'stock', port: 1 }"], ["{ to: 'stock', port: 2 }"], /^perhaps broken: on `channel:orders`.*`billing \(src\/push\.ts:1\): open\(\{ to: '…', port: … \}\)\.publish` is gone or changed/],
      ['a name past the third that is named', ["'a'", "'b'", "'c'", "'stock'"], ["'a'", "'b'", "'c'", "'prices'"], /^perhaps broken: on `channel:orders`.*1 of 4 calls that were not read/],
    ])('is said of %s', async (_name, had, has, line) => {
      const project = projectWith({ [PUSH]: passOn(...had) });
      project.write(PUSH, passOn(...has));
      const { report } = await diffed(project);
      expect(said(report)).toEqual([expect.stringMatching(line)]);
      expect(verdictOf(report).verdict).toBe('unknown');
    });

    it('is not said where the value is what it was', async () => {
      const project = projectWith({ [PUSH]: passOn("'stock'", "{ to: 'stock', port: 1 }") });
      project.write(PUSH, `/** Passes on. */\n${passOn("'stock'", "{ to: 'stock',\n port: 1 }")}`);
      const { report } = await diffed(project);
      expect([report.joins.perhaps, report.joins.settled]).toEqual([undefined, undefined]);
    });

    it('is said of a service in Python', async () => {
      const main = (handed: string): string =>
        `from aiokafka import AIOKafkaConsumer\n\ndef push(open_on, value):\n    open_on(${handed}).publish(value)\n\nasync def run(open_on):\n    consumer = AIOKafkaConsumer("orders")\n    await consumer.start()\n    async for message in consumer:\n        push(open_on, message.value)\n`;
      const project = projectWith({});
      const plain = JSON.parse(project.read('flowatlas.config.json')) as { services: object[] };
      project.write('flowatlas.config.json', JSON.stringify({ ...plain, services: [...plain.services, { name: 'pusher', repo: './pusher', type: 'fastapi' }] }));
      project.write('pusher/requirements.txt', 'aiokafka==0.11.0\n');
      project.write('pusher/main.py', main('"stock"'));
      newRepository(join(dirname(project.config), 'pusher'));
      project.write('pusher/main.py', main('"prices"'));
      const { report } = await diffed(project);
      expect(said(report)).toEqual([expect.stringMatching(/^perhaps broken: on `channel:orders`.*`pusher \(main\.py:4\): open_on\(…\)\.publish` is gone or changed/)]);
      project.write('pusher/main.py', `"""Pushes."""\n${main('\n        "stock"\n    ')}`);
      expect(said((await diffed(project)).report)).toEqual([]);
    });
  });

  it('keeps no value a call was handed in any file it writes', async () => {
    const project = projectWith({
      'relay/package.json': JSON.stringify({ name: 'relay', private: true, dependencies: { kafkajs: '*', ioredis: '*', 'house-relay': '*' } }),
      'relay/node_modules/house-relay/package.json': '{ "name": "house-relay", "version": "1.0.0", "types": "index.d.ts" }',
      'relay/node_modules/house-relay/index.d.ts': 'export declare const make: any;\n',
      'relay/src/bus.ts':
        "import { make } from 'house-relay';\nexport const go = (open: any, topic: string, v: string) => {\n  open('a').publish(topic, v); open('b').publish(topic, v); open('c').publish(topic, v);\n  open({ password: 'hunter2-kept' }).publish(topic, v);\n};\nmake({ password: 'hunter3-kept' }).run({ from: 'kafka', to: 'redis', topic: 'stock', name: 'hunter4-kept' });\n",
    });
    await buildProject({ config: project.config });
    const output = join(dirname(project.config), '.flowatlas');
    const written = readdirSync(output, { recursive: true, withFileTypes: true }).filter((each) => each.isFile()).map(({ parentPath, name }) => join(parentPath, name));
    const holding = (text: string): string[] => written.filter((file) => readFileSync(file).includes(text));
    expect(written.length).toBeGreaterThan(5);
    expect(holding('hunter')).toEqual([]);
    // What stands beside them is there.
    expect(holding("make({ password: '…' }).run")).not.toEqual([]);
  });

  it('is perhaps broken where the call stands and what it is on was changed in the folder of another service', async () => {
    const project = projectWith({}, {}, 'one');
    const root = dirname(project.config);
    const linked = join(root, 'node_modules/@shop/stock-client');
    mkdirSync(dirname(linked), { recursive: true });
    symlinkSync(join(root, 'stock/client'), linked, 'junction');
    project.write('.gitignore', 'node_modules\n.flowatlas\n');
    project.write('stock/client/package.json', '{ "name": "@shop/stock-client", "version": "1.0.0", "main": "src/index.ts", "types": "src/index.ts" }\n');
    project.write('stock/client/src/index.ts', 'declare const make: any;\nexport const bus: any = make();\n');
    project.write(
      'relay/src/main.ts',
      "import { Redis } from 'ioredis';\nimport { Kafka } from 'kafkajs';\nimport { bus } from '@shop/stock-client';\nconst redis = new Redis();\nconst consumer = new Kafka({ clientId: 'relay', brokers: ['localhost:9092'] }).consumer({ groupId: 'relay' });\nexport const start = async (): Promise<void> => {\n  await consumer.subscribe({ topic: 'stock' });\n  await consumer.run({ eachMessage: async ({ topic, message }) => bus.publish(topic, String(message.value)) });\n  void redis;\n};\n",
    );
    newRepository(root);
    project.write('stock/client/src/index.ts', 'class Bus {\n  publish(topic: string, value: string): void {\n    void topic;\n    void value;\n  }\n}\nexport const bus = new Bus();\n');
    const { report } = await diffed(project);
    expect(said(report, 'channel:stock')).toEqual([expect.stringMatching(/^perhaps broken: on `channel:stock`.*were joined by a guess and are apart now: `relay \(src\/main\.ts:8\): bus\.publish/)]);
    expect(verdictOf(report).verdict).toBe('unknown');
  });
});
