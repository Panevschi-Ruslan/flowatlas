import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { checkChangeAnswer } from '@flowatlas/mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXIT } from '../exit.js';
import { commitAll, gitIn, makeSubmoduleProject, type SubmoduleProject } from '../git/test-submodules.js';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { runCheck } from './check.js';
import { runDiff, type DiffOptions } from './diff.js';
import { runSpecDiff } from './spec.js';
import { changesAgainst } from './visualise.js';

/**
 * `diff`, `spec diff`, `visualise --diff` and `check-change --base` where the
 * services are git submodules of one superproject (R233): a ref is the
 * superproject's, and each service is read at the commit it records.
 *
 * `orders` is checked out one commit after the one `trunk` records, with a
 * clean tree and on its own `main`: read at its own `main`, nothing changed.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const NOWHERE = '1234567890abcdef1234567890abcdef12345678';
const EXTRA = 'entry:orders:http:GET:/orders/extra';

let project: SubmoduleProject;
let second: string;

/** Tags a commit of the superproject that records one path otherwise, leaving its checkout as it was. */
const tagRecording = (tag: string, path: string, sha: string | null): void => {
  const { root } = project;
  if (sha === null) gitIn(root, 'update-index', '--force-remove', path);
  else gitIn(root, 'update-index', '--cacheinfo', `160000,${sha},${path}`);
  gitIn(root, 'tag', tag, gitIn(root, 'commit-tree', gitIn(root, 'write-tree'), '-m', tag));
  gitIn(root, 'reset', '-q');
};

const diff = (base: string | undefined, head?: string, options: DiffOptions = {}) => runDiff(base, head, { config: project.config, ...options }, quiet);

const about = (warnings: ReadonlyArray<{ service: string | null; reason: string; message: string; hint: string }>, service: string) =>
  warnings.filter((warning) => warning.service === service && !warning.reason.startsWith('node-modules'));

beforeAll(() => {
  project = makeSubmoduleProject();
  project.addRoute('extra');
  // A page of the second commit alone: at a ref it is found only by the commit the superproject records.
  writeFileSync(join(project.dir('orders'), 'NOTES.md'), 'Placed by <!-- flowatlas:ref id="OrdersController.create" -->`OrdersController.create`.\n');
  second = commitAll(project.dir('orders'), 'extra');
  tagRecording('next', 'services/orders', second);
  tagRecording('unfetched', 'services/orders', NOWHERE);
  tagRecording('before-billing', 'services/billing', null);
}, 60_000);

afterAll(() => project.remove());

describe('diff over submodules', () => {
  it('reads a submodule at the commit the superproject\'s ref records, and leaves no worktree', async () => {
    const { report } = await diff('trunk');
    expect(report.base.services['orders']).toMatchObject({ sha: project.first, ref: 'trunk' });
    expect(report.nodes.added).toContain(EXTRA);
    // `gateway` is no submodule: its own `trunk`, as before.
    expect(report.base.services['gateway']?.sha).toBe(gitIn(project.dir('gateway'), 'rev-parse', 'trunk'));
    for (const service of ['gateway', 'orders', 'billing']) expect(about(report.warnings, service)).toEqual([]);
    expect(gitIn(project.dir('orders'), 'worktree', 'list').split('\n')).toHaveLength(1);
    expect(gitIn(project.dir('orders'), 'status', '--porcelain')).toBe('');
  }, 120_000);

  it('reads a head ref the same way', async () => {
    const { report, docs } = await diff('trunk', 'next', { service: ['orders'] });
    expect(report.base.services['orders']?.sha).toBe(project.first);
    expect(report.head.services['orders']?.sha).toBe(second);
    expect(report.nodes.added).toContain(EXTRA);
    expect(docs.blocks).toBe(1);
  }, 120_000);

  it('says a recorded commit that is not here, compares nothing in that service, and does not pass a gate', async () => {
    const run = await diff('unfetched', undefined, { failOnContractBreak: true });
    expect(about(run.report.warnings, 'orders')).toEqual([
      {
        reason: 'ref-not-found',
        service: 'orders',
        message: 'orders: the superproject records services/orders at 12345678 for unfetched, a commit that is not in this checkout, so it was not compared and is assumed unchanged',
        hint: `Fetch it first: git -C services/orders fetch origin ${NOWHERE}`,
      },
    ]);
    expect(run.report.nodes.added).toEqual([]);
    expect(run.report.nodes.removed).toEqual([]);
    expect(run.unread).toContain('orders');
    expect(run.exitCode).toBe(EXIT.failed);
  }, 120_000);

  it('compares nothing in it either when the head is the side that lacks the commit', async () => {
    // The base would read well enough; against the working tree it would be a comparison nobody asked for.
    const run = await diff('trunk', 'unfetched', { failOnContractBreak: true });
    expect(about(run.report.warnings, 'orders').map((warning) => warning.reason)).toEqual(['ref-not-found']);
    expect(run.report.nodes.added).toEqual([]);
    expect(run.exitCode).toBe(EXIT.failed);
  }, 120_000);

  it('reads a submodule the base does not have yet as an added service', async () => {
    const { report, text } = await diff('before-billing');
    expect(report.base.services['billing']).toBeUndefined();
    expect(about(report.warnings, 'billing').map((warning) => warning.reason)).toEqual(['service-absent']);
    expect(report.nodes.added.some((id) => id.startsWith('entry:billing:'))).toBe(true);
    expect(text).toContain('| `billing` | not there | working tree |');
  }, 120_000);

  it('falls back to the submodule\'s own ref and says so, and says a ref neither has', async () => {
    gitIn(project.dir('orders'), 'tag', 'orders-only', project.first);
    const { report } = await diff('orders-only');
    expect(report.base.services['orders']?.sha).toBe(project.first);
    expect(about(report.warnings, 'orders')).toMatchObject([{ reason: 'own-ref-used', message: `orders: the superproject has no ref orders-only, so it was read at its own orders-only (${project.first.slice(0, 8)})` }]);
    expect(about(report.warnings, 'billing')).toMatchObject([{ reason: 'ref-not-found', message: expect.stringContaining('orders-only not found in the superproject or the submodule,') }]);
    expect(about(report.warnings, 'gateway')).toMatchObject([{ reason: 'ref-not-found', message: expect.stringContaining('orders-only not found, so') }]);
  }, 120_000);

  it('reads a pin as a ref of the service\'s own repository, whatever the superproject calls that', async () => {
    // One name, two commits: the superproject's records the second, the service's own is the first.
    gitIn(project.root, 'tag', 'v1', 'next');
    gitIn(project.dir('orders'), 'tag', 'v1', project.first);
    const run = await diff(undefined, undefined, { env: 'prod', pin: ['orders=v1'], service: ['orders'] });
    expect(run.environment?.pins).toMatchObject([{ service: 'orders', ref: 'v1', sha: project.first }]);
    expect(run.report.base.services['orders']?.sha).toBe(project.first);
    expect(run.report.nodes.added).toContain(EXTRA);
  }, 120_000);
});

describe('where the project lies decides whose ref it is', () => {
  /** A configuration in `orders`' own checkout, ignored by it, naming the services given. */
  const inOrders = (name: string, services: Array<{ name: string; repo: string; type: string }>): string => {
    const dir = join(project.dir('orders'), '.flowatlas');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(gitIn(project.dir('orders'), 'rev-parse', '--absolute-git-dir'), 'info', 'exclude'), '.flowatlas/\n');
    const config = join(dir, name);
    writeFileSync(config, JSON.stringify({ services, output: './out' }));
    return config;
  };

  it('reads the application\'s own main when the project is wholly inside its submodule', async () => {
    const config = inOrders('alone.config.json', [{ name: 'orders', repo: '..', type: 'nestjs' }]);
    const own = gitIn(project.dir('orders'), 'rev-parse', 'main');
    gitIn(project.root, 'tag', 'main', 'trunk');
    try {
      const { report } = await runDiff('main', undefined, { config }, quiet);
      expect(report.base.services['orders']?.sha).toBe(own);
      expect(about(report.warnings, 'orders')).toEqual([]);
      expect(report.nodes.added).toEqual([]);
      await buildProject({ config });
      expect((await checkWorkingTree(loadConfig(config), { base: 'main' })).read).toEqual([]);
      const across = inOrders('across.config.json', [
        { name: 'orders', repo: '..', type: 'nestjs' },
        { name: 'billing', repo: '../../billing', type: 'nestjs' },
      ]);
      // The configuration is in one submodule and reaches its sibling, so the ref is the superproject's,
      // for a run that selects only the service the configuration is in as well.
      for (const service of [[], ['orders']]) {
        const spanning = await runDiff('main', undefined, { config: across, service }, quiet);
        expect(spanning.report.base.services['orders']?.sha).toBe(project.first);
        expect(spanning.report.nodes.added).toContain(EXTRA);
      }
    } finally {
      gitIn(project.root, 'tag', '-d', 'main');
    }
  }, 120_000);
});

describe('the commands that read as diff does', () => {
  it('spec diff finds the route the recorded commit lacks, and refuses a commit that is not here', async () => {
    const run = await runSpecDiff('trunk', undefined, { config: project.config }, quiet);
    expect(run.report.changes.filter((change) => change.kind === 'endpoint-added').map((change) => change.operation)).toEqual(['GET /orders/extra']);
    expect((await runSpecDiff('unfetched', undefined, { config: project.config }, quiet)).exitCode).toBe(EXIT.failed);
  }, 120_000);

  it('visualise --diff packs the same change', async () => {
    const changes = await changesAgainst('trunk', { config: project.config }, () => {});
    expect(JSON.stringify(changes)).toContain('/orders/extra');
    expect(changes.notCompared).toBeUndefined();
  }, 120_000);

  it('visualise --diff says what was not compared, whatever the reason, and prints what diff warns of', async () => {
    const printed: string[] = [];
    const changes = await changesAgainst('unfetched', { config: project.config }, (line) => printed.push(line));
    const { report } = await diff('unfetched');
    const orders = about(report.warnings, 'orders')[0];
    expect(changes.notCompared).toContainEqual({ service: 'orders', message: orders?.message, hint: orders?.hint });
    // `gateway` is no submodule and has no such ref at all.
    expect(changes.notCompared?.map(({ service }) => service)).toEqual(expect.arrayContaining(['gateway', 'orders']));
    for (const warning of report.warnings) expect(printed).toContain(`warning: ${warning.message}. ${warning.hint}`);
    expect(new Set(printed).size).toBe(printed.length);
  }, 120_000);
});

describe('check-change --base over submodules', () => {
  beforeAll(async () => {
    await buildProject({ config: project.config });
  }, 120_000);

  it('reads a submodule checked out past the recorded commit as changed, though its tree is clean', async () => {
    const check = await checkWorkingTree(loadConfig(project.config), { base: 'trunk' });
    expect(check.read).toEqual(['orders']);
    expect(check.unchecked).toEqual([]);
    expect(check.report.base.services['orders']?.sha).toBe(project.first);
    expect(check.report.nodes.added).toContain(EXTRA);
    // At the ref that records what is checked out, no submodule differs; `gateway` has no such ref.
    expect((await checkWorkingTree(loadConfig(project.config), { base: 'next' })).read).toEqual(['gateway']);
  }, 120_000);

  it('answers unknown for a recorded commit that is not here, with the command that fetches it', async () => {
    const check = await checkWorkingTree(loadConfig(project.config), { base: 'unfetched', services: ['orders'] });
    expect(check.report.nodes.added).toEqual([]);
    expect(about(check.report.warnings, 'orders')[0]?.hint).toContain(`git -C ${join('services', 'orders').replace(/\\/g, '/')} fetch origin ${NOWHERE}`);
    expect(checkChangeAnswer(check, { maxNodes: 10 })).toMatchObject({ verdict: 'unknown' });
    expect((await checkWorkingTree(loadConfig(project.config), { base: 'unfetched' })).read).toContain('orders');
  }, 120_000);
});

describe('a service whose submodule is not checked out', () => {
  // Emptied after the build: the folder is there, and git asked in it answers for the superproject, which has not changed.
  beforeAll(async () => {
    await buildProject({ config: project.config });
    gitIn(project.root, 'submodule', 'deinit', '-f', 'services/billing');
  }, 120_000);

  const command = 'git -C . submodule update --init -- services/billing';

  it('is never said to be checked or safe, with a base or without one', async () => {
    for (const input of [{ base: 'trunk' }, {}, { base: 'trunk', services: ['billing'] }, { base: 'no-such-ref' }]) {
      const check = await checkWorkingTree(loadConfig(project.config), input);
      const [warning] = about(check.report.warnings, 'billing');
      expect(warning).toMatchObject({ reason: 'not-a-git-repo', hint: `Check it out first: ${command}` });
      // Nothing of it is said to be gone, either.
      expect(check.report.nodes.removed.filter((id) => id.includes(':billing:'))).toEqual([]);
      const answer = checkChangeAnswer(check, { maxNodes: 10 });
      expect(answer).toMatchObject({ verdict: 'unknown' });
      expect(JSON.stringify(answer)).toContain('unchecked: billing: ./services/billing is a git submodule with no checkout');
    }
  }, 240_000);

  it('is said by diff and refused by check, with the command that brings it', async () => {
    const { report } = await diff('trunk');
    expect(about(report.warnings, 'billing')).toMatchObject([{ reason: 'not-a-git-repo', hint: `Check it out first: ${command}` }]);
    expect(report.nodes.removed.filter((id) => id.includes(':billing:'))).toEqual([]);
    const checked = await runCheck({ config: project.config, env: ['prod'], pin: ['billing=trunk', 'orders=main', 'gateway=trunk'] }, quiet);
    expect(JSON.stringify(checked.sections.map((section) => section.report))).toContain(command);
  }, 240_000);

  it('is compared again once that command was run', async () => {
    // By the shell of the machine, as somebody pastes it.
    execSync(command, {
      cwd: project.root,
      stdio: 'pipe',
      env: { ...process.env, GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'protocol.file.allow', GIT_CONFIG_VALUE_0: 'always', GIT_CONFIG_KEY_1: 'core.autocrlf', GIT_CONFIG_VALUE_1: 'false' },
    });
    const check = await checkWorkingTree(loadConfig(project.config), { base: 'trunk' });
    expect(about(check.report.warnings, 'billing')).toEqual([]);
  }, 120_000);
});
