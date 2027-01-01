import { mkdirSync, mkdtempSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bringingAll, contentHash, dirStamps, FRESHNESS_FORMAT_VERSION, freshnessSchema, unreadByService, unreadIn, unreadLine, type Freshness } from './freshness.js';
import { listRepoSources } from './project.js';
import { shellPath } from './shell-path.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-unread-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const PAST = new Date('2026-01-01T00:00:00Z');

/**
 * A service as a build left it: its files written and stamped, every
 * directory dated in the past so that adding an entry moves its time, and the
 * directories recorded as the survey records them.
 */
const built = (name: string, files: Record<string, string>): { dir: string; freshness: Freshness } => {
  const dir = join(scratch, name);
  const stamps: Record<string, [number, number, string]> = {};
  for (const [file, text] of Object.entries(files)) {
    const path = join(dir, file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
    const stat = statSync(path);
    stamps[file] = [stat.size, stat.mtimeMs, contentHash(text)];
  }
  const listed = listRepoSources(dir);
  for (const rel of Object.keys(dirStamps(dir, listed))) utimesSync(join(dir, rel), PAST, PAST);
  const freshness: Freshness = {
    freshnessFormatVersion: FRESHNESS_FORMAT_VERSION,
    builtAt: '2026-11-27T10:00:00.000Z',
    services: { [name]: { dir, commit: null, branch: null, dirty: false, files: stamps, dirs: dirStamps(dir, listed), select: {} } },
  };
  return { dir, freshness };
};

describe('source files added since the build (P413)', () => {
  it('records each directory holding a file it read, and each above it up to the service', () => {
    const { dir } = built('shape', { 'src/orders/orders.service.ts': 'export {}\n' });
    expect(Object.keys(dirStamps(dir, ['src/orders/orders.service.ts', '../shared/src/money.ts']))).toEqual(['.', 'src', 'src/orders']);
  });

  it('says nothing when no directory moved', () => {
    const { freshness } = built('quiet', { 'src/orders.service.ts': 'export {}\n' });
    expect(unreadByService(freshness)).toEqual([]);
  });

  it('counts a new source file, never a new test or a README, as the build chooses', () => {
    const { dir, freshness } = built('payments', { 'src/payments.service.ts': 'export {}\n' });
    writeFileSync(join(dir, 'src', 'refund.client.ts'), 'export const refund = 1;\n');
    writeFileSync(join(dir, 'src', 'refund.client.spec.ts'), 'export {}\n');
    writeFileSync(join(dir, 'src', 'NOTES.md'), '# notes\n');
    writeFileSync(join(dir, 'src', 'refund.d.ts'), 'export {}\n');
    const found = unreadByService(freshness);
    expect(found).toEqual([{ service: 'payments', files: ['src/refund.client.ts'], dirsLeft: 0 }]);
    expect(unreadLine(found[0]!)).toBe('payments: 1 source file added since the build is not in the graph (src/refund.client.ts)');
    expect(unreadIn(freshness, found)).toEqual({ files: 1, first: 'payments/src/refund.client.ts', since: '2026-11-27T10:00:00.000Z' });
    expect(unreadIn(freshness, found, new Set(['orders']))).toBeUndefined();
  });

  it('follows a new directory under one it read', () => {
    const { dir, freshness } = built('shop', { 'src/cart.ts': 'export {}\n' });
    mkdirSync(join(dir, 'src', 'refunds', 'deep'), { recursive: true });
    writeFileSync(join(dir, 'src', 'refunds', 'deep', 'refund.handler.ts'), 'export {}\n');
    writeFileSync(join(dir, 'src', 'refunds', 'index.ts'), 'export {}\n');
    expect(unreadByService(freshness)[0]?.files).toEqual(['src/refunds/deep/refund.handler.ts', 'src/refunds/index.ts']);
  });

  it('brings every submodule that was not here, of every service, and names one nothing brings (R233)', () => {
    const [shop, site] = [built('parts-shop', { 'src/a.ts': 'export {}\n' }), built('parts-site', { 'src/a.ts': 'export {}\n' })];
    const services = {
      shop: { ...shop.freshness.services['parts-shop']!, absent: { 'libs/a': 'bring a', 'libs/b': 'bring b', 'libs/lost': '' } },
      site: { ...site.freshness.services['parts-site']!, absent: { layer: 'bring layer' } },
    };
    const freshness: Freshness = { ...shop.freshness, services };
    const found = unreadByService(freshness);
    const lost = 'shop/libs/lost: The .gitmodules around it does not name it, so git has no address to clone it from: add it there, or put its files in place. Or, if the service does not need it, set "submodules": { "libs/lost": "apart" } in its entry in flowatlas.config.json.';
    expect(unreadIn(freshness, found)).toMatchObject({
      files: 0,
      absent: ['shop/libs/a', 'shop/libs/b', 'shop/libs/lost', 'site/layer'],
      bring: `cd ${shellPath(shop.dir)} && bring a && bring b && cd ${shellPath(site.dir)} && bring layer`,
    });
    expect(unreadIn(freshness, found, new Set(['site']))?.bring).toBe(`cd ${shellPath(site.dir)} && bring layer`);
    expect(unreadLine(found[0]!)).toBe(`shop: a part of it was not here when the graph was built: libs/a, libs/b, libs/lost, git submodules not checked out: cd ${shellPath(shop.dir)} && bring a && bring b, then run flowatlas build. ${lost}`);
    // Where no command brings one, a build alone would find no more of it than the last.
    const alone = unreadByService({ ...freshness, services: { shop: { ...services.shop, absent: { 'libs/lost': '' } } } });
    expect(unreadIn(freshness, alone)).toMatchObject({ absent: ['shop/libs/lost'], unnamed: lost });
    expect(bringingAll(alone[0]!)).toBe(`${lost} Then run flowatlas build.`);
  });

  it('says nothing when a directory moved for a delete alone', () => {
    const { dir, freshness } = built('catalog', { 'src/a.ts': 'export {}\n', 'src/b.ts': 'export {}\n' });
    unlinkSync(join(dir, 'src', 'b.ts'));
    expect(unreadByService(freshness)).toEqual([]);
  });

  it('asks the build listing once while the same names are new', () => {
    const { dir, freshness } = built('stores', { 'src/a.ts': 'export {}\n' });
    writeFileSync(join(dir, 'src', 'c.ts'), 'export {}\n');
    let asked = 0;
    const list = (...args: Parameters<typeof listRepoSources>): string[] => {
      asked += 1;
      return listRepoSources(...args);
    };
    unreadByService(freshness, list);
    unreadByService(freshness, list);
    expect(asked).toBe(1);
  });

  it('reads a version 1 file, which has no directories and so says nothing', () => {
    const { dir } = built('legacy', { 'src/a.ts': 'export {}\n' });
    writeFileSync(join(dir, 'src', 'new.ts'), 'export {}\n');
    const parsed = freshnessSchema.parse({
      freshnessFormatVersion: 1,
      builtAt: 'then',
      services: { legacy: { dir, commit: null, branch: null, dirty: false, files: {} } },
    });
    expect(unreadByService(parsed)).toEqual([]);
  });

  it('asks a service in another language by the lists it was read by (P435)', () => {
    const { dir, freshness } = built('assistant', { 'app/main.ts': 'export {}\n' });
    const assistant = freshness.services['assistant']!;
    const other: Freshness = {
      ...freshness,
      services: { assistant: { ...assistant, select: { extensions: ['.lang'], skipDirectories: ['installed'], testFiles: ['^test_'], fallback: 'repository' } } },
    };
    mkdirSync(join(dir, 'app', 'installed'));
    writeFileSync(join(dir, 'app', 'installed', 'a.lang'), '');
    writeFileSync(join(dir, 'app', 'test_main.lang'), '');
    writeFileSync(join(dir, 'app', 'tool.ts'), 'export {}\n');
    expect(unreadByService(other)).toEqual([]);
    writeFileSync(join(dir, 'app', 'orders.lang'), '');
    expect(unreadByService(other)[0]?.files).toEqual(['app/orders.lang']);
    // The same directory for a service that names no lists, as before.
    expect(unreadByService(freshness)[0]?.files).toEqual(['app/tool.ts']);
  });
});
