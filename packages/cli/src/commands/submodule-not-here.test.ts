import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_FILENAME, loadConfig, shellPath, type RepoGraph } from '@flowatlas/core';
import { checkChangeAnswer, unreadLines, withStale } from '@flowatlas/mcp';
import { afterAll, describe, expect, it } from 'vitest';
import { deploymentFiles } from '../build/deployment-files.js';
import { buildProject, serviceGraphPath, summariseBuild } from './build.js';
import { checkWorkingTree, runCheckChange } from './check-change.js';
import { runDiff } from './diff.js';
import { runDoctorCommand } from './doctor.js';
import { git, makeSuperproject, nestApp, writeFiles, type Files } from './test-superproject.js';

/**
 * R233: what a service keeps in a submodule is there or it is said not to be.
 * One not checked out is an empty folder, and a comparison took what it holds
 * for deleted; one taken for an application on a loose sign took its routes
 * with it, and on one side alone when the sign was new.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-not-here-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const controller = (route: string): string =>
  `import { Controller, Get } from '@nestjs/common';\n@Controller('${route}')\nexport class All {\n  @Get()\n  all(): number {\n    return 1;\n  }\n}\n`;
const library = (manifest: object = {}, files: Files = {}): Files => ({ 'package.json': { name: 'refunds', ...manifest }, 'refunds.controller.ts': controller('refunds'), ...files });
const layer: Files = { 'nuxt.config.ts': 'export default defineNuxtConfig({});\n', 'server/api/ping.get.ts': 'export default defineEventHandler(() => 1);\n' };
const site: Files = {
  'package.json': { name: 'shop', scripts: { dev: 'nuxi dev' }, dependencies: { nuxt: '3.12.0' } },
  'nuxt.config.ts': 'export default defineNuxtConfig({});\n',
  'server/api/own.get.ts': 'export default defineEventHandler(() => 1);\n',
};

/** One service at the top of a superproject, tagged `base` as it is made. */
const project = (name: string, type: string, files: Files, submodules: Readonly<Record<string, Files>>) => {
  const root = makeSuperproject(join(scratch, name), { ...files, '.gitignore': '.flowatlas/\n', [CONFIG_FILENAME]: { services: [{ name: 'shop', repo: '.', type }], output: '.flowatlas' } }, submodules);
  git(root, 'tag', 'base');
  const config = join(root, CONFIG_FILENAME);
  const configure = (more: object): void => writeFiles(root, { [CONFIG_FILENAME]: { services: [{ name: 'shop', repo: '.', type, ...more }], output: '.flowatlas' } });
  const build = async () => {
    const result = await buildProject({ config });
    const graph = JSON.parse(readFileSync(serviceGraphPath(result.outputDir, 'shop'), 'utf8')) as RepoGraph;
    return {
      result,
      routes: graph.nodes.filter((node) => node.type === 'entry').map((node) => node.label).sort(),
      said: graph.unresolved.filter(({ reason }) => reason.startsWith('submodule-')),
    };
  };
  const diff = async (base = 'base', head?: string) => (await runDiff(base, head, { config }, quiet)).report;
  const check = async (input: { base?: string } = {}) => {
    const answer = await checkWorkingTree(loadConfig(config), input);
    return { report: answer.report, answer: checkChangeAnswer(answer, { maxNodes: 10 }) };
  };
  return { root, config, configure, build, diff, check };
};

describe('a submodule that is part of a service and is not checked out', { timeout: 240_000 }, () => {
  it.each([
    ['a Nuxt layer', 'nuxt', site, 'layers/base', layer, ['GET /api/own', 'GET /api/ping']],
    ['code nothing imports', 'nestjs', nestApp('shop', 'carts'), 'src/lib', library(), ['GET /carts', 'GET /refunds']],
  ] as const)('is never deleted code: %s', async (name, type, files, path, submodule, routes) => {
    const { root, config, build, diff, check } = project(name.replaceAll(' ', '-'), type, files, { [path]: submodule });
    const whole = await build();
    expect([whole.routes, whole.said]).toEqual([routes, []]);
    git(root, 'submodule', '--quiet', 'deinit', '-f', path);

    const apart = `f the service does not need it, set "submodules": { "${path}": "apart" } in its entry in flowatlas.config.json`;
    const hint = `I${apart}; otherwise check it out first: git -C . submodule update --init -- ${path}`;
    for (const report of [await diff(), (await check()).report, (await check({ base: 'base' })).report]) {
      expect(report.nodes.removed).toEqual([]);
      expect(report.warnings).toContainEqual(expect.objectContaining({ service: 'shop', message: expect.stringContaining(path), hint }));
    }
    for (const input of [{}, { base: 'base' }]) {
      const { answer } = await check(input);
      expect(answer).toMatchObject({ verdict: 'unknown', because: ['shop was not read in the working tree, so it is reported unchanged without being compared'], left: [expect.stringMatching(/^unchecked: shop: it reads .* for the working tree, and it is not checked out, so /)] });
      for (const format of ['text', 'json']) {
        let out = '';
        await runCheckChange({ config, format, ...input }, { out: (text) => (out += text), err: () => undefined });
        expect(format === 'json' ? (JSON.parse(out) as { left: string[] }).left[0] : out).toContain(`assumed unchanged. ${hint}`);
      }
    }
    await expect(runDiff('base', undefined, { config: join(root, CONFIG_FILENAME), failOnContractBreak: true }, quiet)).resolves.toMatchObject({ exitCode: 1 });

    // The graph still has it, and doctor says the disk has not.
    const doctor = (): string => JSON.stringify(runDoctorCommand({ config }, quiet).report);
    expect(doctor()).toContain('no longer checked out');
    expect(doctor()).toContain(JSON.stringify(`Or, i${apart}.`).slice(1, -1));

    const part = await build();
    expect(part.routes).toEqual(routes.slice(0, 1));
    expect(part.said).toMatchObject([{ reason: 'submodule-not-checked-out', symbol: path, hint: `Run \`git submodule update --init -- ${path}\` in the service's directory, then build again. Or, i${apart}.` }]);
    expect(summariseBuild(part.result).filter((line) => line.startsWith(`shop: ${path} is a git submodule that is not checked out`))).toHaveLength(1);
    expect(doctor()).toContain('submodule-not-checked-out');
    expect(doctor()).not.toContain('no longer checked out');

    // An answer of the graph server says it, whatever it was asked, and starts no build that would not help.
    const graph = join(root, '.flowatlas', 'graph.db');
    const answer = withStale({ path: graph, onStale: () => expect.fail('a build was started') }, { callers: [] });
    expect(answer).toMatchObject({ unread: { files: 0, absent: [`shop/${path}`], fix: `cd ${shellPath(root)} && git submodule update --init -- ${path}, then run flowatlas build` } });
    expect(unreadLines(graph)).toEqual([`shop: a part of it was not here when the graph was built: ${path}, a git submodule not checked out: cd ${shellPath(root)} && git submodule update --init -- ${path}, then run flowatlas build`]);

    git(root, 'submodule', '--quiet', 'update', '--init', '--', path);
    expect((await diff()).warnings.filter(({ reason }) => reason === 'ref-not-found')).toEqual([]);
    const again = await build();
    expect([again.routes, again.said]).toEqual([routes, []]);
    expect(withStale({ path: graph }, { callers: [] })).toEqual({ callers: [] });
  });

  it('is missing where no .gitmodules names it, and where the base alone has it', async () => {
    const infra = { 'main.tf': 'resource "aws_lambda_function" "settle" {\n  function_name = "settle"\n  handler       = "index.handler"\n}\n' };
    const { root, configure, build, diff, check } = project('unnamed', 'nestjs', nestApp('shop', 'carts'), { deploy: infra });
    const missing = async (): Promise<void> => {
      const report = await diff();
      expect(report.nodes.removed).toEqual([]);
      expect(report.warnings).toContainEqual(expect.objectContaining({ reason: 'ref-not-found', service: 'shop', message: expect.stringContaining('it reads deploy, a submodule recorded at') }));
    };
    git(root, 'submodule', '--quiet', 'deinit', '-f', 'deploy');
    git(root, 'mv', '.gitmodules', 'kept');
    await missing();
    expect((await diff()).warnings.find(({ reason }) => reason === 'ref-not-found')?.hint).toBe('The .gitmodules there gives no address to clone it from. If the service does not need it, set "submodules": { "deploy": "apart" } in its entry in flowatlas.config.json.');
    const { said } = await build();
    expect(withStale({ path: join(root, '.flowatlas', 'graph.db') }, { callers: [] })).toMatchObject({ unread: { absent: ['shop/deploy'], fix: `shop/deploy: ${said[0]?.hint} Then run flowatlas build.` } });
    git(root, 'mv', 'kept', '.gitmodules');
    // Taken out here, and git has nothing of it left: what the base had cannot be read.
    git(root, 'rm', '-q', '-f', 'deploy');
    rmSync(join(root, '.git/modules/deploy'), { recursive: true });
    await missing();
    await build();
    expect((await check({ base: 'base' })).answer).toMatchObject({ verdict: 'unknown', because: ['shop was not read at the base ref, so it is reported unchanged without being compared'], left: [expect.stringMatching(/ for base, .*"deploy": "apart".*first: git /)] });
    configure({ submodules: { deploy: 'apart' } });
    expect((await diff()).warnings.filter(({ reason }) => reason === 'ref-not-found')).toEqual([]);
  });

  it('is of no account once the configuration puts it apart, and is gone when it was taken out', async () => {
    const { root, build, configure, diff, check } = project('put-apart', 'nestjs', nestApp('shop', 'carts'), { 'src/lib': library() });
    git(root, 'submodule', '--quiet', 'deinit', '-f', 'src/lib');
    configure({ submodules: { 'src/lib': 'apart' } });
    expect((await build()).said).toEqual([]);
    expect((await diff()).warnings.filter(({ reason }) => reason === 'ref-not-found')).toEqual([]);
    expect((await check()).answer).toMatchObject({ verdict: 'safe' });

    configure({});
    git(root, 'submodule', '--quiet', 'update', '--init', '--', 'src/lib');
    git(root, 'rm', '-q', '-f', 'src/lib');
    expect((await diff()).nodes.removed).toContain('entry:shop:http:GET:/refunds');
  });
});

describe('a submodule that may be an application', { timeout: 240_000 }, () => {
  it.each([
    ['compiled as it changes', { scripts: { dev: 'tsc -w' } }, {}],
    ['bundled as it changes', { scripts: { dev: 'tsup --watch', start: 'vite build --watch', serve: 'rollup -cw' } }, {}],
    ['shown in a workbench, or a playground', { scripts: { dev: 'storybook dev -p 6006', start: 'nuxi dev .playground' } }, {}],
    ['making a server for its caller', {}, { 'index.ts': "import { createServer } from 'node:http';\nexport const open = () => createServer(() => undefined);\n" }],
  ] as const)('is a library when it is %s', async (name, manifest, files) => {
    const { build } = project(name.replace(/\W+/g, '-'), 'nestjs', nestApp('shop', 'carts'), { 'src/lib': library(manifest, files) });
    expect((await build()).routes).toEqual(['GET /carts', 'GET /refunds']);
  });

  it('is what the configuration says, as the row on it tells', async () => {
    const { build, configure } = project('said', 'nestjs', nestApp('shop', 'carts'), { 'src/lib': library({ scripts: { start: 'nest start' } }) });
    const guessed = await build();
    expect(guessed.routes).toEqual(['GET /carts']);
    expect(guessed.said).toMatchObject([{ reason: 'submodule-read-apart', hint: expect.stringContaining('"submodules": { "src/lib": "part" }') }]);
    configure({ submodules: { 'src/lib': 'part', 'src/typo': 'part' } });
    const told = await build();
    expect([told.routes, told.said]).toEqual([['GET /carts', 'GET /refunds'], []]);
    expect(summariseBuild(told.result).filter((line) => line.includes('src/typo'))).toHaveLength(1);
  });

  it('is named, each one, when several are left out, and by whom', async () => {
    const app = library({ scripts: { start: 'nest start' } });
    const { build, configure } = project('several', 'nestjs', nestApp('shop', 'carts'), { 'src/aa': app, 'src/bb': app });
    const guessed = await build();
    expect(guessed.said.map(({ symbol, sites, message }) => [symbol, sites, message?.includes('an application of its own')])).toEqual([['src/aa', 1, true], ['src/bb', 1, true]]);
    configure({ submodules: { 'src/aa': 'apart' } });
    const [aa, bb] = (await build()).said;
    expect(aa?.message).toBe('src/aa is a git submodule that the configuration puts apart, so its code is not read as part of this service but for the files its imports reach, and what deploys it is not read');
    expect(aa?.hint).toContain('set "submodules": { "src/aa": "part" } in the service\'s entry in flowatlas.config.json in place of "apart"');
    expect(bb?.message).toContain('src/bb is a git submodule that is an application of its own');
  });

  it('keeps its deployment in the service whatever starts it', () => {
    const app = {
      ...library({ scripts: { start: 'nest start' } }),
      'main.tf': 'resource "aws_lambda_function" "settle" {\n  function_name = "settle"\n  handler       = "index.handler"\n}\n',
      'serverless.yml': 'service: shop\nprovider:\n  name: aws\n  runtime: nodejs20.x\nfunctions:\n  charge:\n    handler: src/charge.handler\n',
      'template.yaml': 'Transform: AWS::Serverless-2016-10-31\nResources:\n  Refund:\n    Type: AWS::Serverless::Function\n    Properties:\n      Handler: src/refund.handler\n      Runtime: nodejs20.x\n',
    };
    const { root, config, configure } = project('deployed', 'nestjs', nestApp('shop', 'carts'), { deploy: app });
    loadConfig(config);
    expect(deploymentFiles(root)).toEqual(expect.arrayContaining(['deploy/main.tf', 'deploy/serverless.yml', 'deploy/template.yaml']));
    configure({ submodules: { deploy: 'apart' } });
    loadConfig(config);
    expect(deploymentFiles(root)).toEqual([]);
  });

  it('is one thing on both sides, though a script that starts it was added since', async () => {
    const { root, build, diff, check } = project('script', 'nestjs', nestApp('shop', 'carts'), { 'src/lib': library() });
    await build();
    writeFileSync(join(root, 'src/lib/package.json'), JSON.stringify({ name: 'refunds', scripts: { dev: 'nest start' } }));
    writeFileSync(join(root, 'src/lib/refunds.controller.ts'), `${controller('refunds')}// a note\n`);
    const removed = async (): Promise<string[][]> => [(await check()).report.nodes.removed, (await check({ base: 'base' })).report.nodes.removed, (await diff()).nodes.removed];
    expect(await removed()).toEqual([[], [], []]);
    git(join(root, 'src/lib'), 'commit', '-qam', 'a script');
    git(root, 'commit', '-qam', 'a script');
    git(root, 'tag', 'script');
    expect((await diff('base', 'script')).nodes.removed).toEqual([]);
    // Neither here nor read before: the first side decides for the other.
    git(root, 'rm', '-q', '-f', 'src/lib');
    expect((await diff('base', 'script')).nodes.removed).toEqual([]);
  });
});
