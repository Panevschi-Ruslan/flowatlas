import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_FILENAME, loadConfig } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { buildProject, sinceBuild } from './build.js';
import { changedSinceBuild } from './check-change.js';
import { makeRepository, makeSuperproject, nestApp, writeFiles, type Files } from './test-superproject.js';

/**
 * Whether a Python service (P435) is the one that was built, by the build's
 * own plan (R236). In a checkout nothing was written in since, the plan is
 * made without walking the directory: what it is made of has to be the same.
 */
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-since-python-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** Its prefix is a setting, so the environment files that give it one are read. */
const main = (...routes: string[]): string => `from fastapi import APIRouter, FastAPI
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    prefix: str = "/v1"


settings = Settings()
router = APIRouter()
${routes.map((route) => `\n\n@router.get("/${route}")\ndef ${route}():\n    return []\n`).join('')}

app = FastAPI()
app.include_router(router, prefix=settings.prefix)
`;
const catalog: Files = { 'requirements.txt': 'fastapi\npydantic-settings\n', 'main.py': main('items'), '.env': 'PREFIX=/v1\n' };
const under = (dir: string): Files => Object.fromEntries(Object.entries(catalog).map(([path, text]) => [`${dir}/${path}`, text]));

interface Layout {
  readonly of: string;
  /** Makes the project in a directory of its own, and says where the configuration and the service are. */
  readonly make: (dir: string) => { readonly root: string; readonly repo: string };
}

const LAYOUTS: readonly Layout[] = [
  { of: 'a repository of its own', make: (dir) => ({ root: makeRepository(join(dir, 'catalog'), catalog), repo: '.' }) },
  { of: 'a folder with no git', make: (dir) => (writeFiles(dir, under('catalog')), { root: dir, repo: './catalog' }) },
  { of: 'a folder of a repository with others', make: (dir) => ({ root: makeRepository(join(dir, 'shop'), { ...under('apps/catalog'), 'README.md': 'shop\n' }), repo: './apps/catalog' }) },
  { of: 'a submodule', make: (dir) => ({ root: makeSuperproject(dir, { 'README.md': 'shop\n' }, { 'services/catalog': catalog }), repo: './services/catalog' }) },
  { of: 'a repository with a library in a submodule', make: (dir) => ({ root: makeSuperproject(dir, catalog, { 'libs/prices': { 'prices/total.py': 'def total():\n    return 1\n' } }), repo: '.' }) },
  { of: 'a repository with an application in a submodule', make: (dir) => ({ root: makeSuperproject(dir, catalog, { 'tools/orders': nestApp('orders', 'orders') }), repo: '.' }) },
];

describe('a Python service since the build', () => {
  it.each(LAYOUTS)('is as it was built, and each edit of it is seen: $of', async ({ make }) => {
    const { root, repo } = make(join(scratch, `${LAYOUTS.findIndex((layout) => layout.make === make)}`));
    writeFiles(root, { [CONFIG_FILENAME]: { services: [{ name: 'catalog', repo, type: 'fastapi' }], output: '.flowatlas' } });
    const config = join(root, CONFIG_FILENAME);
    const seen = (): { changed: string[]; reason: string | undefined; inputsMoved: boolean } => {
      const loaded = loadConfig(config);
      const since = sinceBuild(loaded);
      return { changed: changedSinceBuild(loaded, since).changed, reason: since.moved.get('catalog'), inputsMoved: since.inputsMoved };
    };
    const AS_BUILT = { changed: [], reason: undefined, inputsMoved: false };
    await buildProject({ config });
    expect(seen()).toEqual(AS_BUILT);

    for (const [file, text, reason] of [
      ['main.py', main('items', 'prices'), 'extractor not incremental'],
      ['added.py', 'x = 1\n', 'extractor not incremental'],
      ['requirements.txt', 'fastapi\nhttpx\n', 'requirements.txt changed'],
      ['pyproject.toml', '[project]\nname = "catalog"\n', 'pyproject.toml appeared'],
      ['.env', 'PREFIX=/v2\n', 'extractor not incremental'],
      ['.env.example', 'PREFIX=/v3\n', 'extractor not incremental'],
    ] as const) {
      writeFiles(join(root, repo), { [file]: text });
      expect([file, seen()]).toEqual([file, { ...AS_BUILT, changed: ['catalog'], reason }]);
      // It is what the next build says, and after that build nothing is left to say.
      expect((await buildProject({ config })).plan['catalog']).toMatchObject({ mode: 'full', reason });
      expect([file, seen()]).toEqual([file, AS_BUILT]);
    }
  }, 120_000);
});
