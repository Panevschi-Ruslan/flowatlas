import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_FILENAME } from '@flowatlas/core';
import { openGraphDb } from '@flowatlas/linker';
import type { FlowNode } from '@flowatlas/mcp';
import { afterAll, describe, expect, it } from 'vitest';
import { collectSource } from '../query/detail.js';
import { buildProject } from './build.js';
import { runDiff } from './diff.js';
import { runInit } from './init.js';
import { git, makeRepository, makeSuperproject, nestApp, writeFiles } from './test-superproject.js';

/**
 * Python services (P435-P441) in the projects that are read as one repository
 * with several services (R233, R235), and in what is shown without passwords
 * (R247): each was made without the other.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-python-beside-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const service = (name: string): object => ({ name, repo: `./apps/${name}`, type: 'fastapi' });
const requirements = 'fastapi==0.115.0\nhttpx\nuvicorn\n';
const catalog = `from fastapi import FastAPI

app = FastAPI()


@app.get("/items")
def items():
    return []
`;
const gateway = `import httpx
from fastapi import FastAPI

app = FastAPI()


@app.get("/shown")
def shown():
    return httpx.get("http://localhost:8000/items").json()
`;
const compose = (port: number): string => `services:\n  catalog:\n    build: ./apps/catalog\n    command: uvicorn main:app --port ${port}\n`;

describe('Python services that are folders of one repository', { timeout: 120_000 }, () => {
  const files = {
    [CONFIG_FILENAME]: { services: [service('catalog'), service('gateway')], output: '.flowatlas' },
    '.gitignore': '.flowatlas/\n',
    'docker-compose.yml': compose(8000),
    'apps/catalog/requirements.txt': requirements,
    'apps/catalog/main.py': catalog,
    'apps/gateway/requirements.txt': requirements,
    'apps/gateway/main.py': gateway,
  };

  it('are compared at a ref, with where each listened at that commit', async () => {
    const root = makeRepository(join(scratch, 'folders'), files);
    git(root, 'tag', 'v1');
    const config = join(root, CONFIG_FILENAME);
    await buildProject({ config });

    const same = await runDiff('v1', undefined, { config }, quiet);
    expect(same.report.warnings).toEqual([]);
    expect(same.report.edges).toMatchObject({ added: [], removed: [] });

    // Nothing but the compose file says that the request now goes to nobody.
    writeFileSync(join(root, 'docker-compose.yml'), compose(9000));
    const moved = await runDiff('v1', undefined, { config }, quiet);
    expect(moved.report.joins.lost.map(({ target }) => target)).toEqual(['entry:catalog:http:GET:/items']);

    writeFileSync(join(root, 'docker-compose.yml'), compose(8000));
    writeFileSync(join(root, 'apps', 'catalog', 'main.py'), catalog.replace('"/items"', '"/things"'));
    const renamed = await runDiff('v1', undefined, { config }, quiet);
    expect(renamed.report.nodes.removed).toContain('entry:catalog:http:GET:/items');
    expect(renamed.report.nodes.added).toContain('entry:catalog:http:GET:/things');
  });
});

describe('init on a superproject with Python in it', { timeout: 60_000 }, () => {
  it('proposes a FastAPI submodule beside one of npm, each once', async () => {
    const shop = makeSuperproject(join(scratch, 'superproject'), { 'README.md': 'shop\n' }, {
      'services/orders': nestApp('orders', 'orders'),
      'services/catalog': { 'requirements.txt': requirements, 'main.py': catalog },
    });
    const said: string[] = [];
    const { configPath } = await runInit({ cwd: shop, dir: shop, out: join(shop, CONFIG_FILENAME), yes: true, mcp: false, print: (line) => said.push(line) });
    const { services } = JSON.parse(readFileSync(configPath, 'utf8')) as { services: Array<{ name: string; repo: string; type: string }> };
    expect(services.map(({ name, repo, type }) => [name, repo, type]).sort()).toEqual([['catalog', './services/catalog', 'fastapi'], ['orders', './services/orders', 'nestjs']]);
    expect(said).toContain('read as a superproject: 2 submodules in .gitmodules');
    expect(new Set(said).size).toBe(said.length);
  });
});

describe('the source of a Python function', { timeout: 60_000 }, () => {
  it('is shown to its last line, without the password of an address in it', async () => {
    const root = join(scratch, 'shown');
    const load = `def load(id):
    """Don't ask twice."""
    # http://keeper:hunter2@orders:3000 is the old one
    found = httpx.get(f"http://keeper:hunter2@orders:3000/items/{id}?token=hunter2")
    key = os.getenv("API_KEY", "hunter2")

    return found.json(), key`;
    writeFiles(root, {
      [CONFIG_FILENAME]: { services: [{ name: 'catalog', repo: '.', type: 'fastapi' }], output: '.flowatlas' },
      'requirements.txt': requirements,
      'main.py': `import os\nimport httpx\nfrom fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get("/items/{id}")\n${load}\n\n\nother = 1\n`,
    });
    await buildProject({ config: join(root, CONFIG_FILENAME) });
    const db = openGraphDb(join(root, '.flowatlas', 'graph.db'));
    try {
      const node = db.allNodes().find((each) => each.file === 'main.py' && each.label.endsWith('load'));
      expect(node).toBeDefined();
      const shown = Object.values(collectSource(db, { repoDir: () => root }, { node, children: [] } as unknown as FlowNode, 3));
      expect(shown.map(({ code }) => code)).toEqual([
        `@app.get("/items/{id}")\n${load.replaceAll('keeper:hunter2@', '').replaceAll('hunter2', '…')}`,
      ]);
    } finally {
      db.close();
    }
  });
});
