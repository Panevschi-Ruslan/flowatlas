import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CONFIG_FILENAME, freshnessPathFor, freshnessSchema, unreadByService } from '@flowatlas/core';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { isIgnored, skippedBy } from '../build/watch.js';
import { buildProject } from './build.js';
import { runExtract } from './extract.js';

/** Whether anything in this process loaded the Python reader, and the parser with it. */
const loaded = vi.hoisted(() => ({ reader: false }));
vi.mock('@flowatlas/extractor-python', async (original) => {
  loaded.reader = true;
  return original();
});

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-build-python-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const APP = 'from fastapi import FastAPI\napp = FastAPI()\n\n';
const route = (name: string): string => `@app.get("/${name}")\ndef ${name}(): ...\n`;

const project = (name: string, files: Record<string, string>): { dir: string; config: string; write: (file: string, text: string) => void } => {
  const dir = join(scratch, name);
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  for (const [file, text] of Object.entries(files)) write(file, text);
  const services = [
    { name: 'catalog', repo: './catalog', type: 'fastapi' },
    { name: 'web', repo: './web', type: 'react' },
  ];
  write('web/package.json', JSON.stringify({ name: 'web', dependencies: { react: '^19.0.0' } }));
  write('web/src/api.ts', "export const items = () => fetch('http://catalog/items');\n");
  write(CONFIG_FILENAME, JSON.stringify({ services }));
  return { dir, config: join(dir, CONFIG_FILENAME), write };
};

const SKIPPED = { mode: 'skip', reason: '0 files changed' };

describe('a service written in Python (P435)', () => {
  it('is loaded for such a service and for no other', async () => {
    const { dir, config } = project('lazy', { 'catalog/main.py': APP + route('items') });
    await runExtract(join(dir, 'web'), { config, out: join(dir, 'out', 'web') });
    expect(loaded.reader).toBe(false);
    const { graph } = await runExtract(join(dir, 'catalog'), { config, out: join(dir, 'out', 'catalog') });
    expect(loaded.reader).toBe(true);
    expect(graph.nodes.map((node) => node.id)).toEqual(['catalog#main.py:items', 'entry:catalog:http:GET:/items', 'repo:catalog']);
  }, 120_000);

  it('is read, joined to, reused, and read again when its code or its dependencies change', async () => {
    const { config, write } = project('again', {
      'catalog/app/main.py': APP + route('items'),
      'catalog/requirements.txt': 'fastapi\n',
      'catalog/requirements-dev.txt': 'pytest\n',
      'catalog/venv/lib/a.py': APP + route('installed'),
    });
    const entriesOf = (result: Awaited<ReturnType<typeof buildProject>>): string[] =>
      result.project.nodes.filter((node) => node.type === 'entry').map((node) => node.label);

    const first = await buildProject({ config });
    expect(first.report.services.find((service) => service.name === 'catalog')?.extractor).toBe('@flowatlas/extractor-python');
    expect(entriesOf(first)).toEqual(['GET /items']);
    expect(first.project.edges.filter((edge) => edge.type === 'hits').map((edge) => edge.to)).toEqual(['entry:catalog:http:GET:/items']);

    const second = await buildProject({ config });
    expect(second.plan).toEqual({ catalog: SKIPPED, web: SKIPPED });
    expect(entriesOf(second)).toEqual(['GET /items']);

    write('catalog/app/main.py', APP + route('items') + route('stock'));
    const edited = await buildProject({ config });
    expect(edited.plan['catalog']?.mode).toBe('full');
    expect(edited.plan['web']).toEqual(SKIPPED);
    expect(entriesOf(edited)).toEqual(['GET /items', 'GET /stock']);

    write('catalog/requirements-dev.txt', 'pytest\nhttpx\n');
    expect((await buildProject({ config })).plan['catalog']).toEqual({ mode: 'full', reason: 'requirements-dev.txt changed' });
    write('catalog/uv.lock', 'version = 1\n');
    expect((await buildProject({ config })).plan['catalog']).toEqual({ mode: 'full', reason: 'uv.lock appeared' });

    // What the environment holds is not the service's code.
    write('catalog/venv/lib/a.py', APP + route('changed'));
    expect((await buildProject({ config })).plan['catalog']).toEqual(SKIPPED);
  }, 240_000);

  it('is read by its name where a service of another language shares its directory (P437)', async () => {
    const { dir, config, write } = project('shared', { 'web/main.py': APP + route('items') });
    write(CONFIG_FILENAME, JSON.stringify({ services: [{ name: 'web', repo: './web', type: 'react' }, { name: 'web-api', repo: './web', type: 'fastapi' }] }));
    const built = await buildProject({ config });
    expect(built.report.services.map(({ name, extractor }) => [name, extractor])).toEqual([['web', '@flowatlas/extractor-react'], ['web-api', '@flowatlas/extractor-python']]);
    expect(built.project.nodes.filter((node) => node.type === 'entry').map((node) => node.id)).toEqual(['entry:web-api:http:GET:/items']);
    // An edit reads each again, and each as itself.
    write('web/main.py', APP + route('items') + route('stock'));
    expect((await buildProject({ config })).project.nodes.filter((node) => node.type === 'entry').map((node) => node.id)).toEqual(['entry:web-api:http:GET:/items', 'entry:web-api:http:GET:/stock']);
    expect((await buildProject({ config })).plan).toEqual({ web: SKIPPED, 'web-api': SKIPPED });

    const at = join(dir, 'web');
    expect((await runExtract(at, { config, service: 'web-api', out: join(dir, 'out') })).graph.repo).toBe('web-api');
    expect((await runExtract(at, { config, out: join(dir, 'out') })).graph.repo).toBe('web');
    await expect(runExtract(at, { config, service: 'gone', out: join(dir, 'out') })).rejects.toThrow('no service named "gone"');
  }, 240_000);

  it('says a file was added since the build, and nothing of one that would not be read', async () => {
    const { config, write } = project('added', { 'catalog/app/main.py': APP + route('items') });
    const { dbPath } = await buildProject({ config });
    const freshness = freshnessSchema.parse(JSON.parse(readFileSync(freshnessPathFor(dbPath), 'utf8')));
    write('catalog/app/test_main.py', '');
    write('catalog/app/tool.ts', '');
    write('catalog/env/lib/a.py', '');
    expect(unreadByService(freshness)).toEqual([]);
    write('catalog/app/orders.py', '');
    expect(unreadByService(freshness)).toEqual([{ service: 'catalog', files: ['app/orders.py'], dirsLeft: 0 }]);
  }, 120_000);

  it('with no code in it is a service that read nothing, at its own manifest', async () => {
    const { config } = project('empty', { 'catalog/requirements.txt': 'fastapi\n' });
    const result = await buildProject({ config });
    const rows = result.project.unresolved.filter((row) => row.reason === 'service-read-nothing');
    expect(rows).toEqual([expect.objectContaining({ service: 'catalog', file: 'requirements.txt' })]);
    expect(rows[0]?.message).not.toContain('package.json');
  }, 120_000);

  it('is watched without its environments, which another service may keep code in', () => {
    const catalog = skippedBy({ name: 'catalog', repo: '.', type: 'fastapi' });
    const api = skippedBy({ name: 'api', repo: '.', type: 'express' });
    const at = join(scratch, 'watched');
    for (const directory of ['venv', 'env', '__pycache__', 'site-packages']) {
      expect(isIgnored(at, join(at, directory, 'a.py'), undefined, { skipped: catalog })).toBe(true);
      expect(isIgnored(at, join(at, directory, 'a.ts'), undefined, { skipped: api })).toBe(false);
    }
    expect(isIgnored(at, join(at, 'app', 'main.py'), undefined, { skipped: catalog })).toBe(false);
  });

  it('is watched without the services in its submodules as well', () => {
    const at = join(scratch, 'watched');
    const apart = { submodules: [join(at, 'libs', 'orders')], skipped: skippedBy({ name: 'catalog', repo: '.', type: 'fastapi' }) };
    expect([['libs', 'orders', 'main.py'], ['libs', 'pricing', 'venv', 'a.py'], ['libs', 'pricing', 'main.py']].map((path) => isIgnored(at, join(at, ...path), undefined, apart))).toEqual([true, true, false]);
  });
});
