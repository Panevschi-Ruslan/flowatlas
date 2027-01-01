import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openGraphDb, parseSpecDiff } from '@flowatlas/linker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXIT } from '../exit.js';
import { runDiff, type DiffRun } from './diff.js';
import { runSpecDiff } from './spec.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
const FIXTURES = join(ROOT, 'fixtures');
const FIXTURE = join(FIXTURES, 'multi-repo-diff');
const REPOS = ['orders', 'gateway', 'billing', 'web', 'bot'];
const EDITED = ['orders', 'billing'];
const FIXED = '2026-01-01T00:00:00.000Z';

// Beside the fixtures, so the copy still resolves the type stubs hoisted there,
// and its own, because these tests make git repositories and commit into them.
const scratch = mkdtempSync(join(FIXTURES, '.scratch-diff-'));
const project = join(scratch, 'project');
const config = join(project, 'flowatlas.config.json');
const quiet = { out(): void {}, err(): void {}, tty: false };

const git = (repo: string, ...args: string[]): void => {
  execFileSync('git', ['-C', join(project, repo), '-c', 'user.email=t@t', '-c', 'user.name=t', ...args]);
};

let run: DiffRun;

beforeAll(async () => {
  cpSync(join(FIXTURE, 'base'), project, { recursive: true });
  writeFileSync(
    config,
    JSON.stringify(
      {
        services: [
          { name: 'gateway', repo: './gateway', type: 'nestjs' },
          { name: 'orders', repo: './orders', type: 'nestjs', baseUrlEnv: ['ORDERS_URL'] },
          { name: 'billing', repo: './billing', type: 'nestjs', baseUrlEnv: ['BILLING_URL'] },
        ],
        output: '.flowatlas',
        // The head side breaks it: billing starts consuming order.gift-wrapped (P114).
        rules: [{ name: 'billing-stays-out-of-gift-wrapping', forbid: { from: { service: 'billing' }, to: { channel: 'order.gift-*' } } }],
      },
      null,
      2,
    ),
  );
  for (const repo of REPOS) {
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'base');
  }
  // The head revision, laid over the base as eight files.
  cpSync(join(FIXTURE, 'head'), project, { recursive: true });
  for (const repo of EDITED) {
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'head');
  }
  run = await runDiff('HEAD~1', undefined, { config, generatedAt: FIXED }, quiet);
}, 300_000);

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('what a revision changed, across four repositories', () => {
  it('reads each repository at its own commit, and the untouched one at neither', () => {
    // A project is several repositories and a revision moves some of them. The
    // gateway was not touched, so both sides read the same tree and there is
    // nothing to compare there.
    const { base, head } = run.report;
    expect(base.services['orders']?.sha).not.toBeNull();
    expect(base.services['billing']?.sha).not.toBeNull();
    expect(base.services['gateway']?.sha).toBeNull();
    expect(head.services['gateway']?.sha).toBeNull();
  });

  it('says a required field was added, and that the caller does not send it', () => {
    // Neither repository stopped compiling. There is no compiler anywhere on
    // the path between them, which is the whole reason this exists.
    const broke = run.report.contracts.new;
    expect(broke).toHaveLength(1);
    expect(broke[0]).toMatchObject({
      severity: 'error',
      kind: 'missing_required',
      field: 'channel',
    });
  });

  it('does not call a finding fixed when somebody only annotated it', () => {
    // The two shapes still disagree. A person decided the disagreement is
    // deliberate, and a branch that annotates a break must not read like one
    // that repaired it.
    expect(run.report.contracts.fixed).toEqual([]);
    expect(run.report.contracts.ignored.length).toBeGreaterThan(0);
  });

  it('names a method that is gone, and walks the graph that still has it', () => {
    // The head graph has nothing to walk, so what reached it has to be read off
    // the base. A row that said nothing here would be saying a removal is safe.
    const gone = run.report.impact.find((row) => row.label.includes('legacy'));
    expect(gone).toBeDefined();
    expect(gone?.side).toBe('base');
    expect(gone?.service).toBe('orders');
  });

  it('says nothing about a file where only the lines moved', () => {
    // The controller's import was split over five lines, so every route in it
    // is declared five lines lower and not one of them changed.
    const labels = run.report.impact.map((row) => row.label);
    expect(labels.some((label) => label.includes('OrdersController'))).toBe(false);
  });

  it('says which call lost its target when the route it asks for was renamed (P96)', () => {
    // The gateway was not touched, and still asks for the old path. Nothing
    // on either side fails to compile; the join is what broke.
    expect(run.report.joins.lost).toEqual([
      expect.objectContaining({
        kind: 'target-gone',
        service: 'gateway',
        target: 'entry:orders:http:GET:/shipments/:param',
        targetService: 'orders',
        now: 'target-route-not-found',
        targetRemoved: true,
      }),
    ]);
    expect(run.text).toContain('## Calls that stopped joining');
  });

  it('names a gap the revision added, in the method it changed, by gap id (P96)', () => {
    expect(run.report.diffFormatVersion).toBe(5);
    expect(run.report.unresolved.added).toContainEqual(
      expect.objectContaining({
        id: 'gap:orders|src/shipments/shipments.service.ts|call-dynamic-receiver',
        kind: 'gap',
        node: 'orders#src/shipments/shipments.service.ts:ShipmentsService.track',
      }),
    );
    expect(run.report.nodes.changed.map((change) => change.id)).toContain('orders#src/shipments/shipments.service.ts:ShipmentsService.track');
    expect(run.report.unresolved.removed).toEqual([]);
  });

  it('walks each way in on both sides and says what its flow does now (P116)', () => {
    const flow = run.report.flows.find((item) => item.entry === 'entry:gateway:http:POST:/orders');
    const said = (flow?.steps ?? []).filter((step) => step.status !== 'same').map((step) => [step.status, step.kind, step.label, step.note]);
    // The gateway's request carries the body the head's handler now wants more
    // of, and orders publishes once more, which billing takes.
    expect(said).toEqual([
      ['changed', 'http_calls', 'POST /orders', 'body: +channel (required)'],
      ['added', 'emits', 'order.gift-wrapped', undefined],
      ['added', 'consumes', 'order.gift-wrapped', undefined],
    ]);
    expect(flow?.side).toBe('both');
    // The first flow drawn is the one that changed most across most services.
    expect(run.report.flows[0]?.entry).toBe('entry:gateway:http:POST:/orders');
    expect(run.text).toContain('## Changed flows');
    expect(run.text).toContain('```mermaid\nsequenceDiagram');
  });

  it('draws the request to the renamed route removed, read off the base graph, and the stop that took its place (P116)', () => {
    const flow = run.report.flows.find((item) => item.entry === 'entry:gateway:http:GET:/orders/:param/shipment');
    expect(flow?.steps.filter((step) => step.status !== 'same').map((step) => [step.status, step.kind, step.label])).toEqual([
      ['removed', 'http_calls', 'GET /shipments/:param'],
      ['added', 'stop', 'target-route-not-found'],
    ]);
    // A way in one side has is drawn on that side alone.
    expect(run.report.flows.find((item) => item.entry === 'entry:orders:http:GET:/shipments/:param')?.side).toBe('base');
    expect(run.report.flows.find((item) => item.entry === 'entry:orders:http:GET:/shipments/:param/status')?.side).toBe('head');
  });

  it('matches a step whose line moved as the same step, and a flow that did nothing new as unchanged (P116)', () => {
    // The import split moved `POST /orders` five lines down in orders: its way
    // in is one step on both sides, changed only by the body it takes.
    const orders = run.report.flows.find((item) => item.entry === 'entry:orders:http:POST:/orders');
    expect(orders?.steps.filter((step) => step.kind === 'enters').map((step) => [step.status, step.line])).toEqual([['changed', 23]]);
    // The billing handler of order.created changed by an annotation only.
    const billing = run.report.flows.find((item) => item.entry === 'entry:billing:event:order.created');
    expect(billing?.counts).toMatchObject({ added: 0, removed: 0, changed: 0 });
  });

  it('stops a build on a break this revision introduced, when asked to', async () => {
    const strict = await runDiff(
      'HEAD~1',
      undefined,
      { config, generatedAt: FIXED, failOnContractBreak: true },
      quiet,
    );
    expect(strict.exitCode).toBe(EXIT.failed);
  }, 300_000);

  it('classifies the rules\' violations by what this revision did to them (P114)', () => {
    const { rules } = run.report;
    expect(rules.new.map((item) => [item.rule, item.from, item.to])).toEqual([
      ['billing-stays-out-of-gift-wrapping', 'consumer:billing#src/invoices/gift-wrap.consumer.ts:GiftWrapConsumer.onGiftWrapped', 'channel:order.gift-wrapped'],
    ]);
    expect(rules.fixed).toEqual([]);
    expect(rules.existing).toEqual([]);
    expect(run.text).toContain('## Rules');
  });

  it('stops a build on a rule violation this revision introduced, and only when asked to (P114)', async () => {
    expect(run.exitCode).toBe(EXIT.ok);
    const strict = await runDiff('HEAD~1', undefined, { config, generatedAt: FIXED, failOnRuleBreak: true }, quiet);
    expect(strict.exitCode).toBe(EXIT.failed);
    expect(strict.failedOn).toEqual(['rule']);
  }, 300_000);

  it('keeps the head side\'s graph where --head-db says, for docs --check to read the branch (P231)', async () => {
    const headDb = join(scratch, 'kept', 'head.db');
    await runDiff('HEAD~1', undefined, { config, generatedAt: FIXED, headDb }, quiet);
    const graph = openGraphDb(headDb, { readonly: true });
    try {
      // The consumer the head revision added, which the base side does not have.
      expect(graph.allNodes().map((node) => node.id)).toContain('consumer:billing#src/invoices/gift-wrap.consumer.ts:GiftWrapConsumer.onGiftWrapped');
    } finally {
      graph.close();
    }
  }, 300_000);

  it('prints only the sections asked for, and refuses them with another format', async () => {
    const impact = await runDiff('HEAD~1', undefined, { config, generatedAt: FIXED, section: ['impact'] }, quiet);
    expect(impact.text).toMatch(/^(## Warnings\n[^#]*)?## Impact\n/);
    expect(impact.text).not.toContain('## Changed flows');
    expect(impact.report.impact).toEqual(run.report.impact);
    await expect(runDiff('HEAD~1', undefined, { config, section: ['flow'] }, quiet)).rejects.toThrow('--section must be one of impact, flows,');
    await expect(runDiff('HEAD~1', undefined, { config, section: ['impact'], format: 'json' }, quiet)).rejects.toThrow('--section picks parts of the Markdown');
  }, 300_000);

    it('answers the same twice, whether it read the commits or remembered them', async () => {
    // The second run takes its graphs from the cache, which is the only thing
    // that should differ: what it found cannot.
    const again = await runDiff('HEAD~1', undefined, { config, generatedAt: FIXED }, quiet);
    expect(again.report.contracts).toEqual(run.report.contracts);
    expect(again.report.impact).toEqual(run.report.impact);
    expect(again.report.counts).toEqual(run.report.counts);
    expect(again.report.flows).toEqual(run.report.flows);
  }, 300_000);
});

describe('what the revision does to the API documents (P118)', () => {
  it('reports the new required request field as breaking, naming the gateway call that does not send it', async () => {
    const spec = await runSpecDiff('HEAD~1', undefined, { config }, quiet);
    expect(spec.exitCode).toBe(EXIT.failed);
    expect(spec.report.changes.map((change) => `${change.level} ${change.kind} ${change.document} ${change.operation}${change.field === null ? '' : ` ${change.field}`}`)).toEqual([
      'error endpoint-removed orders GET /shipments/{id}',
      'error request-property-added-required orders POST /orders body.channel',
      'info endpoint-added billing receive order.gift-wrapped',
      'info endpoint-added orders GET /shipments/{id}/status',
      'info endpoint-added orders send order.gift-wrapped',
    ]);
    const required = spec.report.changes.find((change) => change.kind === 'request-property-added-required')!;
    expect(required.callers.map((caller) => `${caller.service} ${caller.file}:${caller.line}`)).toEqual(['gateway src/clients/orders.client.ts:21']);
    // The removed service method answers no route: no operation changed for it.
    expect(spec.report.changes.some((change) => change.operation.includes('legacy'))).toBe(false);
    expect(parseSpecDiff(JSON.parse(readFileSync(spec.file, 'utf8')))).toEqual(spec.report);
    expect(spec.text).toContain('callers: gateway src/clients/orders.client.ts:21 (static)');
    expect((await runSpecDiff('HEAD~1', undefined, { config, failOn: 'none' }, quiet)).exitCode).toBe(EXIT.ok);
  });

  it('lists "API changes" with --spec and counts them without it, the same in diff.json (R240)', async () => {
    const withSpec = await runDiff('HEAD~1', undefined, { config, generatedAt: FIXED, spec: true }, quiet);
    expect(withSpec.report.spec?.summary).toMatchObject({ errors: 2, warnings: 0, infos: 3 });
    expect(withSpec.text).toContain('## API changes');
    expect(withSpec.text.indexOf('## API changes')).toBeGreaterThan(withSpec.text.indexOf('## Contract changes'));
    expect(run.report.spec).toEqual(withSpec.report.spec);
    expect(run.text).toContain('## API changes\n\nFields of bodies, answers and events compared: 2 breaking, 0 to check.');
    expect(run.text).not.toContain('| level | change |');
  });
});
