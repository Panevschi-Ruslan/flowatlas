import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_FILENAME, loadConfig, type RepoGraph } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { openSession, type ServiceSession } from '../build/session.js';
import { buildProject, serviceGraphPath, type BuildResult } from './build.js';
import { git, makeRepository, writeFiles, type Files } from './test-superproject.js';

/**
 * A Nuxt layer beside the application, not below it (R233): in a plain folder
 * of the repository and in a submodule. A build after the first one has to see
 * every change there as a build from nothing does.
 */
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-layer-outside-')));
const FIXED = '2026-01-01T00:00:00.000Z';

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const route = (value: string): string => `export default defineEventHandler(() => ${value});\n`;
const layer: Files = {
  'package.json': { name: 'base-layer', scripts: { dev: 'nuxi dev' }, dependencies: { nuxt: '3.12.0' } },
  'nuxt.config.ts': 'export default defineNuxtConfig({});\n',
  'server/api/ping.get.ts': route('1'),
};

const routesOf = (result: BuildResult): string[] => {
  const graph = JSON.parse(readFileSync(serviceGraphPath(result.outputDir, 'site'), 'utf8')) as RepoGraph;
  return graph.nodes.filter((node) => node.type === 'entry').map((node) => node.label).sort();
};

describe('a Nuxt layer outside the application’s directory, built again', { timeout: 180_000 }, () => {
  it.each([
    ['a plain folder', false, false],
    ['a plain folder, watched', false, true],
    ['a submodule', true, false],
    ['a submodule, watched', true, true],
  ])('is read as a build from nothing reads it: %s', async (name, submodule, watched) => {
    const root = join(scratch, name.replaceAll(/\W+/g, '-'));
    const base = join(root, 'base');
    const files: Files = {
      'site/package.json': { name: 'site', scripts: { dev: 'nuxi dev' }, dependencies: { nuxt: '3.12.0' } },
      'site/nuxt.config.ts': "export default defineNuxtConfig({ extends: ['../base'] });\n",
      'site/server/api/own.get.ts': route('1'),
      '.gitignore': '.flowatlas\n',
      [CONFIG_FILENAME]: { services: [{ name: 'site', repo: './site', type: 'nuxt' }], output: '.flowatlas' },
    };
    if (submodule) makeRepository(root, files, { base: makeRepository(join(scratch, '.sources', name), layer) });
    else {
      makeRepository(root, files);
      writeFiles(base, layer);
      git(root, 'add', '-A');
      git(root, 'commit', '-q', '-m', 'layer');
    }
    const config = join(root, CONFIG_FILENAME);
    const loaded = loadConfig(config);
    // What a watch keeps open between rebuilds; without it each is a build that has the last one's cache.
    const sessions = new Map<string, ServiceSession>();
    for (const service of watched ? loaded.config.services : []) {
      const session = openSession({ service, repoDir: loaded.repoDir(service), config: loaded.config });
      if (session !== undefined) sessions.set(service.name, session);
    }
    const again = () => buildProject({ config, builtAt: FIXED, ...(watched ? { sessions } : {}) });

    expect(routesOf(await again())).toEqual(['GET /api/own', 'GET /api/ping']);
    // Read whole each time, as 0.8.1 does: no stamp is kept of the layer's own configuration. Slow, and never wrong.
    expect(routesOf(await again())).toEqual(['GET /api/own', 'GET /api/ping']);

    const steps: ReadonlyArray<readonly [string, () => void, string[]]> = [
      ['edited', () => writeFiles(base, { 'server/api/ping.get.ts': `// moved\n\n${route('2')}` }), ['GET /api/own', 'GET /api/ping']],
      ['added', () => writeFiles(base, { 'server/api/late.get.ts': route('1') }), ['GET /api/late', 'GET /api/own', 'GET /api/ping']],
      ['removed', () => rmSync(join(base, 'server/api/ping.get.ts')), ['GET /api/late', 'GET /api/own']],
    ];
    for (const [step, change, routes] of steps) {
      change();
      const rebuilt = await again();
      expect(rebuilt.plan['site']?.mode, step).not.toBe('skip');
      expect(routesOf(rebuilt), step).toEqual(routes);
      const whole = await buildProject({ config, builtAt: FIXED, cache: false });
      expect(JSON.stringify(rebuilt.project), step).toBe(JSON.stringify(whole.project));
    }
  });
});
