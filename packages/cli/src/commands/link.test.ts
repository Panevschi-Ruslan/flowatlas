import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import type { MissingGroup } from '@flowatlas/linker';
import { afterEach, describe, expect, it } from 'vitest';
import { candidatesFor, missingEntryOf, sayMissing } from '../doctor/missing.js';
import { runInit } from './init.js';
import { linkRepos } from './link.js';

/**
 * Python services found by `init`, taken by `link` and named by `doctor`
 * (P437), over the fixture and over small projects written for one case.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const project = (files: Record<string, string | Buffer>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-link-')));
  temporary.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};

const FASTAPI = 'fastapi==0.115.0\n';
const REACT = '{ "name": "web", "dependencies": { "react": "19.0.0" } }';

type Listed = Array<[name: string, repo: string, type: string]>;
const servicesOf = (config: string): Listed => JSON.parse(readFileSync(config, 'utf8')).services.map(({ name, repo, type }: Record<string, string>) => [name, repo, type]);

/** `init --yes` over a directory: what it writes, and what it says. */
const init = async (dir: string, more: { listUnknown?: boolean } = {}): Promise<{ services: Listed; said: string[] }> => {
  const said: string[] = [];
  const out = join(dir, 'flowatlas.config.json');
  await runInit({ dir, out, yes: true, mcp: false, print: (line) => said.push(line), ...more });
  return { services: servicesOf(out), said };
};

const link = (dir: string, ...paths: string[]): { services: Listed; said: string[] } => {
  const said: string[] = [];
  const config = join(dir, 'flowatlas.config.json');
  linkRepos(paths.map((path) => join(dir, path)), { config, mcp: false, print: (line) => said.push(line) });
  return { services: servicesOf(config), said };
};

/** What a refused `link` says, its hint with it. */
const refusal = (dir: string, path: string): string => {
  try {
    link(dir, path);
  } catch (cause) {
    const { message, hint } = cause as { message: string; hint?: string };
    return `${message}\n${hint ?? ''}`;
  }
  return 'linked';
};

describe('init over Python services (P437)', () => {
  it('finds the two FastAPI services of the fixture by their manifests, and names the Flask one with the way it can join', async () => {
    const dir = project({});
    for (const name of ['shop-web', 'catalog', 'stock', 'reports']) cpSync(join(ROOT, 'fixtures', 'python-setup', name), join(dir, name), { recursive: true });
    const { services, said } = await init(dir);
    expect(services).toEqual([
      ['catalog', './catalog', 'fastapi'],
      ['shop-web', './shop-web', 'react'],
      ['stock', './stock', 'fastapi'],
    ]);
    const line = said.find((each) => each.startsWith('Not read: reports')) ?? '';
    expect(line).toContain('./reports  (flask, by its requirements.txt)');
    expect(line).toContain('{ "name": "reports", "document": { "kind": "openapi", "path": "<its OpenAPI document>" } }');
  });

  it('names Django, Starlette and a project of no framework by what each is', async () => {
    const dir = project({ 'web/package.json': REACT, 'a/requirements.txt': 'Django\n', 'b/requirements.txt': 'starlette\n', 'c/requirements.txt': 'numpy\n', 'd/setup.py': 'setup()\n' });
    const { services, said } = await init(dir);
    expect(services).toEqual([['web', './web', 'react']]);
    expect(said.filter((line) => line.startsWith('Not read: ')).map((line) => /\((.*?)\)\. To/.exec(line)?.[1])).toEqual([
      'django, by its requirements.txt',
      'starlette, by its requirements.txt',
      'Python, and its requirements.txt declares no framework this reads',
      'Python, by its setup.py, which is code and is not read',
    ]);
  });

  it('counts them once there are many, and names each with --list-unknown', async () => {
    const files = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => [`${name}/requirements.txt`, 'flask\n']));
    const few = await init(project({ ...files, 'web/package.json': REACT }));
    expect(few.said.filter((line) => line.startsWith('Not read: '))).toEqual([expect.stringContaining('6 Python projects, flask (6)')]);
    const all = await init(project({ ...files, 'web/package.json': REACT }), { listUnknown: true });
    expect(all.said.filter((line) => line.startsWith('Not read: '))).toHaveLength(6);
  });

  it('offers the one manifest above several services once, and names the services that may be in it', async () => {
    const dir = project({
      'platform/pyproject.toml': '[project]\nname = "platform"\ndependencies = ["fastapi"]\n',
      'platform/services/orders/app/main.py': '',
      'platform/services/stock/app/main.py': '',
      'platform/tests/app/main.py': '',
      'web/package.json': REACT,
    });
    const { services, said } = await init(dir);
    expect(services).toEqual([
      ['platform', './platform', 'fastapi'],
      ['web', './web', 'react'],
    ]);
    const note = said.find((line) => line.startsWith('platform (./platform)')) ?? '';
    expect(note).toContain('services/orders, services/stock may each be a service of its own');
    expect(note).toContain('{ "name": "orders", "repo": "./platform/services/orders", "type": "fastapi" }');
  });

  it('leaves a directory with both manifests to its package.json, and says how the other is read too', async () => {
    const { services, said } = await init(project({ 'mixed/package.json': REACT, 'mixed/requirements.txt': FASTAPI }));
    expect(services).toEqual([['web', './mixed', 'react']]);
    expect(said).toContainEqual(expect.stringContaining('{ "name": "mixed-api", "repo": "./mixed", "type": "fastapi" }'));
  });

  it('finds a FastAPI service in a folder of a repository of packages, and none in its examples', async () => {
    const { services } = await init(
      project({
        'shop/package.json': '{ "name": "shop", "private": true, "workspaces": ["apps/*"] }',
        'shop/apps/web/package.json': REACT,
        'shop/apps/api/requirements.txt': FASTAPI,
        'shop/examples/api/requirements.txt': FASTAPI,
      }),
    );
    expect(services).toContainEqual(['api', './shop/apps/api', 'fastapi']);
    expect(services.map(([, repo]) => repo)).not.toContain('./shop/examples/api');
  });

  it('gives two services of one name a name each', async () => {
    const named = '[project]\nname = "app"\ndependencies = ["fastapi"]\n';
    const { services } = await init(project({ 'orders/pyproject.toml': named, 'stock/pyproject.toml': named }));
    expect(services.map(([, repo]) => repo)).toEqual(['./orders', './stock']);
    expect(new Set(services.map(([name]) => name)).size).toBe(2);
  });

  it('says what it could not read of a manifest, and takes what the rest declares', async () => {
    const { services, said } = await init(project({ 'api/pyproject.toml': 'name = \n', 'api/requirements.txt': FASTAPI }));
    expect(services).toEqual([['api', './api', 'fastapi']]);
    expect(said).toContainEqual(expect.stringContaining('./api: pyproject.toml could not be read'));
  });

  it('says a manifest is not UTF-8, never that it declares nothing', async () => {
    const wide = Buffer.from(`\ufeff${FASTAPI}`, 'utf16le');
    const { services, said } = await init(project({ 'api/requirements.txt': wide, 'web/package.json': REACT }));
    expect(services).toEqual([['web', './web', 'react']]);
    expect(said).toContainEqual(expect.stringMatching(/api .*requirements\.txt could not be read: it is not UTF-8; save it as UTF-8/));
    const nested = await init(project({ 'api/requirements.txt': 'uvicorn\n-r base.txt\n', 'api/base.txt': wide, 'web/package.json': REACT }));
    expect(nested.said).toContainEqual(expect.stringContaining('base.txt, which it takes in, could not be read: it is not UTF-8'));
    expect(refusal(project({ 'api/requirements.txt': wide }), 'api')).toContain('it is not UTF-8');
  });

  it('says so where only a Python project nothing reads was found', async () => {
    const refused = init(project({ 'reports/requirements.txt': 'flask\n' }));
    await expect(refused).rejects.toMatchObject({ code: 'init-found-nothing', hint: expect.stringContaining('Not read: reports') });
    await expect(refused).rejects.toThrow(/none holds a package\.json, a Python manifest that declares FastAPI, .* What was found is Python that nothing here reads, named below\. Nothing was written\.$/);
  });
});

describe('link of a Python service (P437)', () => {
  it('takes a FastAPI service with no type given', () => {
    const dir = project({ 'stock/requirements.txt': FASTAPI });
    expect(link(dir, 'stock').services).toEqual([['stock', './stock', 'fastapi']]);
  });

  it('refuses a Python project nothing reads, and says how it joins by its document', () => {
    const dir = project({ 'reports/requirements.txt': 'flask\n', 'kit/setup.py': 'setup()\n' });
    const flask = refusal(dir, 'reports');
    expect(flask).toContain('is a Python project nothing here reads (flask, by its requirements.txt)');
    expect(flask).toContain('"document": { "kind": "openapi", "path": "<its OpenAPI document>" }');
    expect(flask).not.toContain('"type": "fastapi"');
    // Its dependencies are in code, so whoever knows better can say so.
    expect(refusal(dir, 'kit')).toContain('"type": "fastapi"');
  });

  it('suggests no name another service has, and what it suggests can be pasted', () => {
    const dir = project({ 'svc/package.json': '{ "name": "svc", "dependencies": { "@nestjs/core": "11.0.0" } }', 'svc/requirements.txt': FASTAPI, 'api/package.json': '{ "name": "svc-api", "dependencies": { "react": "19.0.0" } }', 'flask/pyproject.toml': '[project]\nname = "svc"\ndependencies = ["flask"]\n' });
    link(dir, 'api');
    const line = link(dir, 'svc').said.find((each) => each.includes('a FastAPI service is there too')) ?? '';
    const advised = JSON.parse(/\{ "name".*\}/.exec(line)?.[0] ?? '{}');
    expect(advised).toEqual({ name: 'svc-api-2', repo: './svc', type: 'fastapi' });
    expect(refusal(dir, 'flask')).toContain('{ "name": "svc-api-2", "document"');
    const config = join(dir, 'flowatlas.config.json');
    const written = JSON.parse(readFileSync(config, 'utf8'));
    writeFileSync(config, JSON.stringify({ ...written, services: [...written.services, advised] }));
    expect(loadConfig(config).config.services.map(({ name }) => name)).toEqual(['svc', 'svc-api', 'svc-api-2']);
  });

  it('gives a third service of one name a number', () => {
    const dir = project({ 'a/app/requirements.txt': FASTAPI, 'b/app/requirements.txt': FASTAPI, 'c/app/requirements.txt': FASTAPI });
    expect(link(dir, 'a/app', 'b/app', 'c/app').services.map(([name]) => name)).toEqual(['app', 'app-app', 'app-app-2']);
  });

  it('keeps a second service of one directory when another repository is linked', () => {
    const dir = project({ 'mixed/package.json': REACT, 'mixed/requirements.txt': FASTAPI, 'stock/requirements.txt': FASTAPI });
    expect(link(dir, 'mixed').said).toContainEqual(expect.stringContaining('"name": "mixed-api"'));
    const config = join(dir, 'flowatlas.config.json');
    const written = JSON.parse(readFileSync(config, 'utf8'));
    written.services.push({ name: 'mixed-api', repo: './mixed', type: 'fastapi' });
    writeFileSync(config, JSON.stringify(written));
    expect(link(dir, 'stock').services).toEqual([
      ['mixed-api', './mixed', 'fastapi'],
      ['stock', './stock', 'fastapi'],
      ['web', './mixed', 'react'],
    ]);
  });
});

describe('a Python repository doctor takes for a missing one (P437)', () => {
  const group = (token: string): MissingGroup => ({ token, key: token, score: 1, places: 1, kinds: ['setting'], signals: [] });
  const saidOf = (dir: string, token: string): { text: string; entry: ReturnType<typeof missingEntryOf> } => {
    const groups = [group(token)];
    const [found = []] = candidatesFor(groups, { configured: [join(dir, 'web')], configDir: dir });
    const entry = missingEntryOf(group(token), found, dir);
    return { entry, text: sayMissing(entry, { configDir: dir, configPath: join(dir, 'flowatlas.config.json'), cwd: dir }).join('\n') };
  };

  it('is named by its manifest, and the command suggested links it as it is written', () => {
    const dir = project({ 'web/package.json': REACT, 'py-stock/pyproject.toml': '[project]\nname = "stock"\ndependencies = ["fastapi"]\n' });
    link(dir, 'web');
    const { text, entry } = saidOf(dir, 'stock');
    expect(entry.candidates).toEqual([expect.objectContaining({ path: './py-stock', name: 'stock' })]);
    const command = /flowatlas link (\S+)/.exec(text);
    expect(command).not.toBeNull();
    expect(link(dir, command?.[1] ?? '').services).toEqual([
      ['stock', './py-stock', 'fastapi'],
      ['web', './web', 'react'],
    ]);
  });

  it('is told by its files where they give it no name, and never said to have no package.json', () => {
    const dir = project({ 'web/package.json': REACT, 'stock/requirements.txt': FASTAPI });
    const { text } = saidOf(dir, 'stock');
    expect(text).toContain('a Python project by its requirements.txt; by its name only');
    expect(text).not.toContain('package.json');
  });

  it('is given its document to join by, not a command that refuses it, where nothing reads it', () => {
    const { text } = saidOf(project({ 'web/package.json': REACT, 'billing/requirements.txt': 'flask\n' }), 'billing');
    expect(text).toContain('flask, which nothing here reads');
    expect(text).toContain('"document": { "kind": "openapi"');
    expect(text).not.toContain('flowatlas link');
  });
});
