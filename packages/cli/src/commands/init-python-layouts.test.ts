import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runInit } from './init.js';

/**
 * Common layouts of a project with Python in it, each with what 0.8.1 writes
 * and what is written now (P437). `was` was checked by running 0.8.1 over the
 * same files, but for the three on order and on a taken second name, where it
 * is read from the code. Python only adds: every service of `was` is in `now` under the
 * same name, in the same place, with the same type; the one type that may
 * change is `unknown`.
 */
type Listed = ReadonlyArray<readonly [name: string, repo: string, type: string]>;

interface Layout {
  readonly of: string;
  readonly files: Readonly<Record<string, string>>;
  /** Where the configuration goes, `init` being run with no --dir; left out, --dir is the project itself. */
  readonly from?: string;
  /** What 0.8.1 writes; `undefined` where it finds nothing and exits. */
  readonly was: Listed | undefined;
  readonly now: Listed | undefined;
  /** A part of each line that has to be said. */
  readonly says?: readonly RegExp[];
}

const GIT = { '.git/HEAD': '' };
const FASTAPI = 'fastapi==0.115.0\nuvicorn\n';
const APP = 'from fastapi import FastAPI\napp = FastAPI()\n';
const npm = (name: string, ...dependencies: string[]): string => JSON.stringify({ name, dependencies: Object.fromEntries(dependencies.map((each) => [each, '*'])) });
const pyproject = (name: string, ...dependencies: string[]): string => `[project]\nname = "${name}"\ndependencies = ${JSON.stringify(dependencies)}\n`;

const LAYOUTS: readonly Layout[] = [
  {
    of: 'a root requirements.txt and a React client/',
    files: { ...GIT, 'requirements.txt': FASTAPI, 'main.py': APP, 'client/package.json': npm('client', 'react') },
    was: [['client', './client', 'react']],
    now: [['client', './client', 'react'], ['shop', '.', 'fastapi']],
  },
  {
    of: 'a root pyproject with frontend/ and backend/',
    files: { ...GIT, 'pyproject.toml': pyproject('shop', 'fastapi'), 'backend/main.py': APP, 'frontend/package.json': npm('frontend', 'react') },
    was: [['frontend', './frontend', 'react']],
    now: [['frontend', './frontend', 'react'], ['shop', '.', 'fastapi']],
  },
  {
    of: 'an npm workspace beside a folder of notebooks, a Flask one and a setup.py',
    files: {
      'web/pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
      'web/package.json': '{ "name": "root" }',
      'web/apps/site/package.json': npm('site', 'next'),
      'notebooks/requirements.txt': 'jupyter\n',
      'reports/requirements.txt': 'flask\n',
      'tool/setup.py': 'setup()\n',
    },
    from: 'web',
    was: [['site', './apps/site', 'nextjs']],
    now: [['site', './apps/site', 'nextjs']],
  },
  {
    of: 'an npm workspace beside a FastAPI service: init looks where it looked, and names the service',
    files: {
      'web/pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
      'web/package.json': '{ "name": "root" }',
      'web/apps/site/package.json': npm('site', 'next'),
      'orders/requirements.txt': FASTAPI,
    },
    from: 'web',
    was: [['site', './apps/site', 'nextjs']],
    now: [['site', './apps/site', 'nextjs']],
    says: [/^Beside it, orders is a FastAPI service, not looked at: pass --dir /],
  },
  {
    of: 'backend/ and frontend/, each with a manifest',
    files: { ...GIT, 'backend/requirements.txt': FASTAPI, 'backend/app/main.py': APP, 'frontend/package.json': npm('frontend', 'react') },
    was: [['frontend', './frontend', 'react']],
    now: [['backend', './backend', 'fastapi'], ['frontend', './frontend', 'react']],
  },
  {
    of: 'the same with no git root',
    files: { 'backend/requirements.txt': FASTAPI, 'backend/app/main.py': APP, 'frontend/package.json': npm('frontend', 'react') },
    was: [['frontend', './frontend', 'react']],
    now: [['backend', './backend', 'fastapi'], ['frontend', './frontend', 'react']],
  },
  {
    of: 'FastAPI in a root manifest and in backend/, started from backend/',
    files: { ...GIT, 'requirements.txt': FASTAPI, 'backend/requirements.txt': FASTAPI, 'backend/main.py': APP, 'frontend/package.json': npm('frontend', 'react') },
    was: [['frontend', './frontend', 'react']],
    now: [['backend', './backend', 'fastapi'], ['frontend', './frontend', 'react']],
    says: [/^\. \(requirements\.txt\) and \.\/backend \(requirements\.txt\) each declare FastAPI\. \.\/backend was taken: no file outside it starts/],
  },
  {
    of: 'FastAPI in a root manifest and in worker/, started from the root',
    files: { ...GIT, 'requirements.txt': FASTAPI, 'main.py': APP, 'worker/requirements.txt': FASTAPI, 'worker/main.py': APP, 'frontend/package.json': npm('frontend', 'react') },
    was: [['frontend', './frontend', 'react']],
    now: [['frontend', './frontend', 'react'], ['shop', '.', 'fastapi']],
    says: [/each declare FastAPI\. \. was taken: an application is started from a file of its own.*"name": "worker", "repo": "\.\/worker"/],
  },
  {
    of: 'an npm workspace with a FastAPI app beside its packages',
    files: {
      ...GIT,
      'package.json': '{ "name": "root", "workspaces": ["apps/*", "packages/*"] }',
      'apps/web/package.json': npm('web', 'next'),
      'apps/api/pyproject.toml': pyproject('api', 'fastapi'),
      'packages/ui/package.json': '{ "name": "ui", "main": "dist/index.js", "peerDependencies": { "react": "*" } }',
    },
    was: [['web', './apps/web', 'nextjs']],
    now: [['api', './apps/api', 'fastapi'], ['web', './apps/web', 'nextjs']],
  },
  {
    of: 'a root uv workspace with two services and a front end',
    files: {
      ...GIT,
      'pyproject.toml': `${pyproject('shop')}[tool.uv.workspace]\nmembers = ["services/*"]\n`,
      'services/orders/pyproject.toml': pyproject('orders', 'fastapi'),
      'services/stock/pyproject.toml': pyproject('stock', 'fastapi'),
      'services/shared/pyproject.toml': pyproject('shared', 'pydantic'),
      'web/package.json': npm('web', 'react'),
    },
    was: [['web', './web', 'react']],
    now: [['orders', './services/orders', 'fastapi'], ['stock', './services/stock', 'fastapi'], ['web', './web', 'react']],
  },
  {
    of: 'an npm application with requirements for its documentation',
    files: { ...GIT, 'package.json': npm('site', 'next'), 'docs/requirements.txt': 'mkdocs\nfastapi\n' },
    was: [['site', '.', 'nextjs']],
    now: [['site', '.', 'nextjs']],
  },
  {
    of: 'an npm repository with a folder of Python tools',
    files: { ...GIT, 'package.json': npm('api', '@nestjs/core'), 'tools/requirements.txt': 'requests\n', 'scripts/release.py': '' },
    was: [['api', '.', 'nestjs']],
    now: [['api', '.', 'nestjs']],
  },
  {
    of: 'a tooling package.json at the root, over a client/ and a server/',
    files: { ...GIT, 'package.json': '{ "name": "shop", "devDependencies": { "concurrently": "*" } }', 'client/package.json': npm('client', 'vue'), 'server/requirements.txt': FASTAPI, 'server/main.py': APP },
    was: [['client', './client', 'vue']],
    now: [['client', './client', 'vue'], ['server', './server', 'fastapi']],
  },
  {
    of: 'the same with the Python manifest at the root as well as the tooling',
    files: { ...GIT, 'package.json': '{ "name": "shop", "devDependencies": { "concurrently": "*" } }', 'requirements.txt': FASTAPI, 'app/main.py': APP, 'client/package.json': npm('client', 'vue') },
    was: [['client', './client', 'vue']],
    now: [['client', './client', 'vue'], ['shop', '.', 'fastapi']],
  },
  {
    of: 'a Django root with a front end in it',
    files: { ...GIT, 'requirements.txt': 'django\n', 'manage.py': '', 'frontend/package.json': npm('frontend', 'react') },
    was: [['frontend', './frontend', 'react']],
    now: [['frontend', './frontend', 'react']],
    says: [/^Not read: shop {2}\. {2}\(django, by its requirements\.txt\)/],
  },
  {
    of: 'a Next.js application with a FastAPI function folder in it',
    files: { ...GIT, 'package.json': npm('site', 'next'), 'api/requirements.txt': FASTAPI, 'api/index.py': APP },
    was: [['site', '.', 'nextjs']],
    now: [['api', './api', 'fastapi'], ['site', '.', 'nextjs']],
  },
  {
    of: 'Nest and FastAPI in one directory',
    files: { ...GIT, 'package.json': npm('shop', '@nestjs/core'), 'requirements.txt': FASTAPI },
    was: [['shop', '.', 'nestjs']],
    now: [['shop', '.', 'nestjs']],
    says: [/^\. is read as nestjs, and its requirements\.txt declares FastAPI.*"name": "shop-api", "repo": "\."/],
  },
  {
    of: 'the same in a directory that is no git root',
    files: { 'package.json': npm('shop', '@nestjs/core'), 'requirements.txt': FASTAPI },
    was: undefined,
    now: [['shop', '.', 'fastapi']],
    says: [/^\. is read as fastapi, by its requirements\.txt\. A package\.json is there too, and nothing it runs is read/],
  },
  {
    of: 'a package.json of a server nothing knows, and FastAPI, in one directory',
    files: { ...GIT, 'package.json': npm('shop', 'hono'), 'requirements.txt': FASTAPI },
    was: [['shop', '.', 'unknown']],
    now: [['shop', '.', 'fastapi']],
    says: [/^\. is read as fastapi, by its requirements\.txt: its package\.json names no framework this reads/],
  },
  {
    of: 'a framework known and not read, and FastAPI, in one directory',
    files: { ...GIT, 'package.json': npm('shop', 'astro'), 'requirements.txt': FASTAPI },
    was: [['shop', '.', 'unknown']],
    now: [['shop', '.', 'unknown']],
    says: [/^Nothing here reads what the package\.json of \. is built on, and its requirements\.txt declares FastAPI/],
  },
  {
    of: 'a front end and a Python project of one name',
    files: { ...GIT, 'web/package.json': npm('shop', 'react'), 'api/pyproject.toml': pyproject('shop', 'fastapi') },
    was: [['shop', './web', 'react']],
    now: [['shop', './web', 'react'], ['shop-api', './api', 'fastapi']],
  },
  {
    of: 'a FastAPI repository alone',
    files: { ...GIT, 'pyproject.toml': pyproject('orders', 'fastapi'), 'app/main.py': APP },
    was: undefined,
    now: [['orders', '.', 'fastapi']],
  },
  {
    of: 'sibling repositories, one of them FastAPI',
    files: { 'web/package.json': npm('web', 'react'), 'web/.git/HEAD': '', 'orders/requirements.txt': FASTAPI, 'orders/.git/HEAD': '', 'config/.keep': '' },
    from: 'config',
    was: [['web', '../web', 'react']],
    now: [['orders', '../orders', 'fastapi'], ['web', '../web', 'react']],
  },
  {
    of: 'two packages of one name and no Python: the order is the one of 0.8.1',
    files: { 'a/package.json': npm('app', 'react'), 'b/package.json': npm('app', 'react'), 'c/package.json': npm('core', 'react') },
    was: [['app', './a', 'react'], ['shop-app', './b', 'react'], ['core', './c', 'react']],
    now: [['app', './a', 'react'], ['shop-app', './b', 'react'], ['core', './c', 'react']],
  },
  {
    of: 'the same with a FastAPI service, put in without moving them',
    files: {
      ...{ 'a/package.json': npm('app', 'react'), 'b/package.json': npm('app', 'react'), 'c/package.json': npm('core', 'react') },
      'billing/requirements.txt': FASTAPI,
      'zone/requirements.txt': FASTAPI,
    },
    was: [['app', './a', 'react'], ['shop-app', './b', 'react'], ['core', './c', 'react']],
    now: [['app', './a', 'react'], ['billing', './billing', 'fastapi'], ['shop-app', './b', 'react'], ['core', './c', 'react'], ['zone', './zone', 'fastapi']],
  },
  {
    of: 'a second name another service has: the next one free is suggested',
    files: { 'svc/package.json': npm('svc', '@nestjs/core'), 'svc/requirements.txt': FASTAPI, 'other/package.json': npm('svc-api', 'react'), 'svc-api-2/requirements.txt': 'flask\n' },
    was: [['svc', './svc', 'nestjs'], ['svc-api', './other', 'react']],
    now: [['svc', './svc', 'nestjs'], ['svc-api', './other', 'react']],
    says: [/^\.\/svc is read as nestjs.*"name": "svc-api-2", "repo": "\.\/svc"/, /^Not read: svc-api-2 .*"name": "svc-api-2-api", "document"/],
  },
  {
    of: 'a folder of notebooks alone',
    files: { ...GIT, 'requirements.txt': 'jupyter\n' },
    was: undefined,
    now: undefined,
  },
];

const temporary: string[] = [];
afterAll(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
});

const run = async (layout: Layout): Promise<{ written: Listed | undefined; said: string[] }> => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-layout-')));
  temporary.push(scratch);
  const root = join(scratch, 'shop');
  for (const [path, text] of Object.entries(layout.files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const out = join(root, layout.from ?? '.', 'flowatlas.config.json');
  const said: string[] = [];
  try {
    await runInit({ ...(layout.from === undefined ? { dir: root } : {}), out, yes: true, mcp: false, print: (line) => said.push(line) });
  } catch (cause) {
    if ((cause as { code?: string }).code !== 'init-found-nothing') throw cause;
    return { written: undefined, said };
  }
  const { services } = JSON.parse(readFileSync(out, 'utf8')) as { services: Array<{ name: string; repo: string; type: string }> };
  return { written: services.map(({ name, repo, type }) => [name, repo, type] as const), said };
};

describe('init over the layouts of a project with Python in it (P437)', () => {
  it.each(LAYOUTS)('$of', async (layout) => {
    const { written, said } = await run(layout);
    expect(written).toEqual(layout.now);
    for (const line of layout.says ?? []) expect(said).toContainEqual(expect.stringMatching(line));
  });

  it('keeps every service 0.8.1 writes, where it writes it', () => {
    for (const { of, was, now } of LAYOUTS) {
      for (const [name, repo, type] of was ?? []) {
        const kept = now?.find((each) => each[0] === name && each[1] === repo)?.[2];
        expect(type === 'unknown' ? kept !== undefined : kept === type, `${of}: ${name}`).toBe(true);
      }
    }
  });
});
