import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_FILENAME, manifestsWithin, type RepoGraph } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { deploymentFiles } from '../build/deployment-files.js';
import { settingNamesOf } from '../build/settings/names.js';
import { buildProject, serviceGraphPath } from './build.js';
import { runInit } from './init.js';
import { makeSuperproject, nestApp, type Files } from './test-superproject.js';

/**
 * R233: a submodule that is no application is part of the service around it,
 * and what it holds is read as it was before submodules were known: a Nuxt
 * layer's routes, a deployment, code no import reaches. None of it is imported,
 * so a walk that stopped there lost it with nothing said.
 */
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-submodule-parts-')));
let made = 0;

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const superproject = (files: Files, submodules: Readonly<Record<string, Files>>): string => {
  made += 1;
  return makeSuperproject(join(scratch, String(made)), files, submodules);
};

const read = async (dir: string, services: ReadonlyArray<readonly [name: string, repo: string, type: string]>) => {
  const config = join(dir, CONFIG_FILENAME);
  writeFileSync(config, JSON.stringify({ services: services.map(([name, repo, type]) => ({ name, repo, type })), output: '.flowatlas' }));
  const result = await buildProject({ config });
  return (service: string) => {
    const graph = JSON.parse(readFileSync(serviceGraphPath(result.outputDir, service), 'utf8')) as RepoGraph;
    return {
      routes: graph.nodes.filter((node) => node.type === 'entry').map((node) => node.label).sort(),
      files: [...new Set(graph.nodes.flatMap((node) => (node.file === undefined ? [] : [node.file])))].sort(),
      said: graph.unresolved.map(({ reason, symbol, file, meta }) => [reason, (meta as { layer?: string } | undefined)?.layer ?? symbol ?? file, (meta as { why?: string } | undefined)?.why]),
    };
  };
};

const site = (config: string): Files => ({
  'package.json': { name: 'site', scripts: { dev: 'nuxi dev' }, dependencies: { nuxt: '3.12.0' } },
  'nuxt.config.ts': `export default defineNuxtConfig(${config});\n`,
  'server/api/own.get.ts': 'export default defineEventHandler(() => 1);\n',
});

/** A layer as its own repository keeps one: with a script that starts it alone. */
const layer: Files = {
  'package.json': { name: 'base-layer', scripts: { dev: 'nuxi dev' }, dependencies: { nuxt: '3.12.0' } },
  'nuxt.config.ts': 'export default defineNuxtConfig({});\n',
  'server/api/ping.get.ts': 'export default defineEventHandler(() => 1);\n',
};

describe('a Nuxt layer kept as a submodule', { timeout: 120_000 }, () => {
  it.each([
    ['found in layers/', 'layers/base', '{}'],
    ['named by extends, in layers/', 'layers/base', "{ extends: ['./layers/base'] }"],
    ['named by extends, elsewhere', 'shared/base', "{ extends: ['./shared/base'] }"],
  ])('gives the application its routes: %s', async (_, path, config) => {
    const dir = superproject(site(config), { [path]: layer });
    const service = (await read(dir, [['site', '.', 'nuxt']]))('site');
    expect(service.routes).toEqual(['GET /api/own', 'GET /api/ping']);
    expect(service.files).toContain(`${path}/server/api/ping.get.ts`);
  });

  it('is not the application\'s where it is configured as a service of its own, and that is said', async () => {
    const dir = superproject(site("{ extends: ['./layers/base'] }"), { 'layers/base': layer });
    const of = await read(dir, [['site', '.', 'nuxt'], ['base', './layers/base', 'nuxt']]);
    expect(of('site').routes).toEqual(['GET /api/own']);
    expect(of('site').said).toContainEqual(['framework-layer-unread', 'layers/base', 'service']);
    expect(of('base').routes).toEqual(['GET /api/ping']);
  });

  it('is not proposed by init as a service, which would take it out of the application', async () => {
    const dir = superproject(site('{}'), { 'layers/base': layer });
    const { config } = await runInit({ dir, out: join(dir, CONFIG_FILENAME), yes: true, mcp: false, print: () => undefined });
    expect(config.services.map(({ repo }) => repo)).toEqual(['.']);
  });
});

describe('a submodule that is no application', { timeout: 120_000 }, () => {
  it('keeps the deployments, workflows, settings and manifests of the service', () => {
    const infra: Files = {
      'serverless.yml': 'service: shop\nprovider:\n  name: aws\n  runtime: nodejs20.x\nfunctions:\n  charge:\n    handler: src/charge.handler\n',
      'template.yaml':
        'Transform: AWS::Serverless-2016-10-31\nResources:\n  Refund:\n    Type: AWS::Serverless::Function\n    Properties:\n      Handler: src/refund.handler\n      Runtime: nodejs20.x\n',
      'main.tf': 'resource "aws_lambda_function" "settle" {\n  function_name = "settle"\n  handler       = "index.handler"\n}\n',
      'cdk.json': { app: 'npx ts-node bin/app.ts' },
      'bin/app.ts': "import { App } from 'aws-cdk-lib';\nnew App();\n",
      'settle.asl.json': { StartAt: 'Done', States: { Done: { Type: 'Succeed' } } },
      'package.json': { name: 'infra', dependencies: { 'aws-cdk-lib': '2.0.0' } },
    };
    const settings: Files = { 'settings.ts': "import { ConfigModule } from '@nestjs/config';\nConfigModule.forRoot({ validationSchema: schema });\n" };
    const dir = superproject(nestApp('shop', 'shop'), { deploy: infra, 'src/config': settings });
    expect(deploymentFiles(dir)).toEqual(expect.arrayContaining(['deploy/cdk.json', 'deploy/main.tf', 'deploy/serverless.yml', 'deploy/settle.asl.json', 'deploy/template.yaml']));
    expect(manifestsWithin(dir).map(({ name }) => name)).toEqual(['infra']);
    expect(JSON.stringify(settingNamesOf(dir))).toContain('settings.ts');
  });

  it('is read whole, and one that is an application is named as left out, with what to do', async () => {
    const whole = { compilerOptions: { target: 'ES2022', module: 'commonjs', experimentalDecorators: true }, include: ['**/*.ts'] };
    // A controller the root registers nowhere: found by reading the file, which no import names.
    const kept = { 'refunds.controller.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller('refunds')\nexport class Refunds {\n  @Get()\n  all(): number {\n    return 1;\n  }\n}\n" };
    const dir = superproject({ ...nestApp('gateway', 'gateway'), 'tsconfig.json': whole }, { 'modules/refunds': kept, 'services/billing': nestApp('billing', 'billing') });
    const { routes, said } = (await read(dir, [['gateway', '.', 'nestjs']]))('gateway');
    expect(routes).toEqual(['GET /gateway', 'GET /refunds']);
    expect(said.filter(([reason]) => reason === 'submodule-read-apart').map(([, name]) => name)).toEqual(['services/billing']);
  });
});
