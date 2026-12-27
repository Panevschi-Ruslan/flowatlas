import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_FILENAME, loadConfig, manifestsWithin, readFreshness, type RepoGraph } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { deploymentFiles } from '../build/deployment-files.js';
import { settingNamesOf } from '../build/settings/names.js';
import { watchProject, type FileWatcher, type WatchIgnored } from '../build/watch.js';
import type { WatchEventName } from '../build/watch-surroundings.js';
import { nestedManifests } from '../stacks.js';
import { buildProject, serviceGraphPath, type BuildResult } from './build.js';
import { git, makeSuperproject, nestApp, writeFiles, type Files } from './test-superproject.js';

/**
 * R233: a service that is a superproject's root read every submodule below it
 * as its own code. Its walks stop at each application; an import into one still
 * lands, and a library kept as a submodule is the service's own code.
 */
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-build-superproject-')));
let made = 0;

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** One file of every kind a reader walks a repository for. */
const deployed: Files = {
  'serverless.yml': 'service: billing\nprovider:\n  name: aws\n  runtime: nodejs20.x\nfunctions:\n  charge:\n    handler: src/charge.handler\n    events:\n      - httpApi: "POST /charge"\n',
  'template.yaml':
    'Transform: AWS::Serverless-2016-10-31\nResources:\n  Refund:\n    Type: AWS::Serverless::Function\n    Properties:\n      Handler: src/refund.handler\n      Runtime: nodejs20.x\n',
  'infra/main.tf': 'resource "aws_lambda_function" "settle" {\n  function_name = "settle"\n  handler       = "index.handler"\n}\n',
  'infra/cdk.json': { app: 'npx ts-node bin/app.ts' },
  'infra/bin/app.ts': "import { App } from 'aws-cdk-lib';\nnew App();\n",
  'workflows/settle.asl.json': { StartAt: 'Done', States: { Done: { Type: 'Succeed' } } },
};

/** A gateway at the superproject's root, two applications below it and a library it imports from. */
const shop = (): string => {
  made += 1;
  return makeSuperproject(
    join(scratch, String(made)),
    {
      ...nestApp('gateway', 'gateway'),
      // The whole repository is the gateway's, but for its submodules.
      'tsconfig.json': { compilerOptions: { target: 'ES2022', module: 'commonjs', experimentalDecorators: true }, include: ['**/*.ts'] },
      '.gitignore': '.flowatlas\n.fresh\n',
      // Enough of its own that one edit is read by itself.
      ...Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => [`src/${name}.ts`, `export const ${name} = 1;\n`])),
      'src/app.controller.ts': `import { Controller, Get } from '@nestjs/common';
import { Money } from '../vendor/money/src/money';
@Controller('gateway')
export class AppController {
  @Get()
  list(): number {
    return new Money().round(1);
  }
}
`,
    },
    {
      'services/orders': nestApp('orders', 'orders'),
      'services/billing': { ...nestApp('billing', 'billing'), ...deployed },
      'vendor/money': {
        'package.json': { name: 'money', main: 'src/money.ts' },
        'src/money.ts': "import { Precision } from './precision';\nexport class Money {\n  round(value: number): number {\n    return new Precision().of(value);\n  }\n}\n",
        'src/precision.ts': 'export class Precision {\n  of(value: number): number {\n    return value;\n  }\n}\n',
        'src/format.ts': 'export class Format {\n  round(value: number): string {\n    return String(value);\n  }\n}\n',
      },
    },
  );
};

/** Billing is no service here: put apart, or left to be found an application by what starts it, which keeps its deployment in the gateway. */
const configure = (dir: string, services: ReadonlyArray<readonly [name: string, repo: string]>, billing: 'apart' | 'guessed' = 'apart'): string => {
  const config = join(dir, CONFIG_FILENAME);
  const said = billing === 'apart' ? { submodules: { 'services/billing': 'apart' } } : {};
  writeFileSync(config, JSON.stringify({ services: services.map(([name, repo]) => ({ name, repo, type: 'nestjs', ...(repo === '.' ? said : {}) })), output: '.flowatlas' }));
  return config;
};

/** The files a service's graph names, each once. */
const filesOf = (result: BuildResult, service: string): string[] => {
  const graph = JSON.parse(readFileSync(serviceGraphPath(result.outputDir, service), 'utf8')) as RepoGraph;
  return [...new Set(graph.nodes.flatMap((node) => (node.file === undefined ? [] : [node.file])))].sort();
};

const routesOf = (result: BuildResult, service: string): string[] => {
  const graph = JSON.parse(readFileSync(serviceGraphPath(result.outputDir, service), 'utf8')) as RepoGraph;
  return graph.nodes.filter((node) => node.type === 'entry').map((node) => node.label).sort();
};

describe('a superproject’s root as a service', { timeout: 120_000 }, () => {
  it('has no node from an application kept in a submodule, but for the files its imports reach, and all of a library', async () => {
    const dir = shop();
    const config = configure(dir, [['gateway', '.'], ['orders', './services/orders']]);
    const result = await buildProject({ config });
    expect(routesOf(result, 'gateway')).toEqual(['GET /gateway']);
    expect(routesOf(result, 'orders')).toEqual(['GET /orders']);
    const files = filesOf(result, 'gateway');
    expect(files.filter((file) => file.startsWith('services/'))).toEqual([]);
    expect(files.filter((file) => file.startsWith('vendor/'))).toEqual(['vendor/money/src/money.ts', 'vendor/money/src/precision.ts']);

    const freshness = readFreshness(result.dbPath)?.services['gateway'];
    const stamped = Object.keys(freshness?.files ?? {});
    expect(stamped.filter((file) => file.startsWith('services/'))).toEqual([]);
    expect(stamped).toEqual(expect.arrayContaining(['src/main.ts', 'vendor/money/src/format.ts', 'vendor/money/src/money.ts']));
    expect(Object.keys(freshness?.dirs ?? {}).filter((path) => path.startsWith('services/'))).toEqual([]);
  });

  it('has the deployment of an application nobody configured, and none of its code', async () => {
    const dir = shop();
    const result = await buildProject({ config: configure(dir, [['gateway', '.'], ['orders', './services/orders']], 'guessed') });
    const routes = routesOf(result, 'gateway');
    expect(routes).toEqual(expect.arrayContaining(['GET /gateway', 'POST /charge', 'settle']));
    expect(routes).not.toContain('GET /billing');
    expect(filesOf(result, 'gateway').filter((file) => /^services\/.*\/src\//.test(file))).toEqual([]);
  });

  it('is read again for an edit to a library, and not for one to an application', async () => {
    const dir = shop();
    const config = configure(dir, [['gateway', '.']]);
    const plan = async () => (await buildProject({ config })).plan['gateway'];
    await plan();
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'configured');
    expect(await plan()).toEqual({ mode: 'skip', reason: '0 files changed' });
    writeFiles(join(dir, 'services/billing'), { 'src/refunds.ts': 'export {};\n', 'src/main.ts': 'export {};\n', 'serverless.yml': 'service: billing\n' });
    expect(await plan()).toEqual({ mode: 'skip', reason: '0 files changed' });
    // The application's edits are its own: the gateway's tracked files are as committed.
    expect(readFreshness(join(dir, '.flowatlas', 'graph.db'))?.services['gateway']?.dirty).toBe(false);
    writeFiles(join(dir, 'vendor/money'), { 'src/precision.ts': 'export class Precision {\n  of(value: number): number {\n    return value + 1;\n  }\n}\n' });
    expect((await plan())?.mode).not.toBe('skip');
    expect(readFreshness(join(dir, '.flowatlas', 'graph.db'))?.services['gateway']?.dirty).toBe(true);
  });

  it('is walked by no reader of deployments, workflows, manifests or settings past an application', () => {
    const dir = shop();
    writeFiles(join(dir, 'services/billing'), {
      'src/settings.ts': "import { ConfigModule } from '@nestjs/config';\nConfigModule.forRoot({ validationSchema: schema });\n",
    });
    loadConfig(configure(dir, [['gateway', '.'], ['orders', './services/orders']]));
    // The files are there to be found, by a reading of the submodule itself.
    expect(deploymentFiles(join(dir, 'services/billing'))).toEqual(
      expect.arrayContaining(['infra/cdk.json', 'infra/main.tf', 'serverless.yml', 'template.yaml', 'workflows/settle.asl.json']),
    );
    expect(deploymentFiles(dir)).toEqual([]);
    expect(manifestsWithin(dir).map(({ name }) => name)).toEqual(['money']);
    expect(JSON.stringify(nestedManifests(dir))).not.toMatch(/orders|billing/);
    expect(JSON.stringify(settingNamesOf(join(dir, 'services/billing')))).toContain('src/settings.ts');
    expect(JSON.stringify(settingNamesOf(dir))).not.toContain('settings.ts');
  });

  it('reads the Terraform module a submodule keeps where the root calls it, and nothing else there', () => {
    const dir = shop();
    writeFiles(dir, {
      'infra/main.tf': 'module "queue" {\n  source = "../services/billing/modules/queue"\n}\n',
      'services/billing/modules/queue/main.tf': 'module "names" {\n  source = "../names"\n}\n',
      'services/billing/modules/names/main.tf': 'output "name" {\n  value = "settled"\n}\n',
      'services/billing/modules/unused/main.tf': 'output "name" {\n  value = "unused"\n}\n',
    });
    loadConfig(configure(dir, [['gateway', '.'], ['orders', './services/orders']]));
    expect(deploymentFiles(dir)).toEqual(['infra/main.tf', 'services/billing/modules/names/main.tf', 'services/billing/modules/queue/main.tf']);
  });

  it('is watched up to the applications, for the files it reached in one, and for a library', async () => {
    const dir = shop();
    // A class of the application's that the gateway imports, and one it does not yet.
    const rates = (name: string, type: string, value: string): string => `export class ${name} {\n  round(value: number): ${type} {\n    return ${value};\n  }\n}\n`;
    writeFiles(join(dir, 'services/billing'), { 'src/rates.ts': rates('Rates', 'number', 'value'), 'src/fees.ts': rates('Fees', 'string', 'String(value)') });
    const controller = join(dir, 'src/app.controller.ts');
    writeFileSync(controller, readFileSync(controller, 'utf8').replace('vendor/money/src/money', 'services/billing/src/rates').replaceAll('Money', 'Rates'));
    const config = configure(dir, [['gateway', '.']]);
    const opened: Array<{ paths: string[]; ignored: WatchIgnored; fire: (event: WatchEventName, path: string) => void }> = [];
    const rebuilds: BuildResult[] = [];
    const handle = await watchProject({
      config,
      debounceMs: 5,
      print: () => undefined,
      onRebuild: (result) => rebuilds.push(result),
      openWatcher: (paths, ignored) => {
        const listeners: Array<(event: WatchEventName, path: string) => void> = [];
        const each = { paths: [...paths], ignored, fire: (event: WatchEventName, path: string) => listeners.forEach((listener) => listener(event, path)) };
        opened.push(each);
        const watcher: FileWatcher = {
          on: (listener) => void listeners.push(listener),
          add: (more) => {
            each.paths.push(...more);
            return Promise.resolve();
          },
          unwatch: () => undefined,
          close: () => Promise.resolve(),
        };
        return Promise.resolve(watcher);
      },
    });
    try {
      const repository = opened.find((each) => each.paths.includes(dir) && !each.ignored(join(dir, 'src/main.ts'), 'file'));
      expect(repository?.ignored(join(dir, 'services'), 'dir')).toBe(false);
      expect(repository?.ignored(join(dir, 'services/billing'), 'dir')).toBe(true);
      expect(repository?.ignored(join(dir, 'vendor/money/src/format.ts'), 'file')).toBe(false);
      expect(repository?.ignored(join(dir, 'services/billing/src/main.ts'), 'file')).toBe(true);
      const beside = opened.find((each) => each.paths.includes(join(dir, 'services/billing/src')));
      expect(beside?.ignored(join(dir, 'services/billing/src/rates.ts'), 'file')).toBe(false);
      expect(beside?.ignored(join(dir, 'services/billing/src/fees.ts'), 'file')).toBe(true);

      // An import written during the watch reaches the file it names, as a build from nothing would.
      const text = readFileSync(controller, 'utf8');
      writeFileSync(controller, text.replace('src/rates', 'src/fees').replaceAll('Rates', 'Fees').replace('list(): number', 'list(): string'));
      repository?.fire('change', controller);
      await handle.settled();
      const last = rebuilds.at(-1) as BuildResult;
      expect(last.plan['gateway']?.mode).toBe('partial');
      expect(filesOf(last, 'gateway').filter((file) => file.startsWith('services/'))).toEqual(['services/billing/src/fees.ts']);
      const fresh = await buildProject({ config, cache: false, out: join(dir, '.fresh') });
      expect(filesOf(fresh, 'gateway')).toEqual(filesOf(last, 'gateway'));
    } finally {
      await handle.close();
    }
  });
});
