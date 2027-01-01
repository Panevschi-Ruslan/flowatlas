import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject, sinceBuild } from '../commands/build.js';
import { runDiff } from '../commands/diff.js';
import { runImpact } from '../commands/impact.js';
import { makeShop, manifest, write, type Shop } from '../commands/test-shop.js';
import { isInstalledSince, lookUpMissing, missingChange, missingPackagesOf } from './missing-packages.js';

/**
 * "Install it, then run flowatlas build" (R265), where the lockfile listed the
 * package before it was there: the install and the lockfile are as they were,
 * and the service is read again all the same.
 */
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-missing-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('what is there of the packages a reading missed', () => {
  it('takes them from the rows that give that cause, folded or not, each once', () => {
    const row = (meta: Record<string, unknown>) => ({ reason: 'di-type-unresolved' as const, file: 'src/a.ts', line: 1, hint: '', meta });
    const unresolved = [
      row({ cause: 'module-not-installed', package: 'got' }),
      row({ cause: 'module-not-installed', package: 'got' }),
      row({ causes: [{ cause: 'module-not-installed', package: '@acme/kit', sites: 1, samples: [] }, { cause: 'any-typed', package: 'other', sites: 1, samples: [] }] }),
      row({ cause: 'import-unresolved', package: './here' }),
      row({ cause: 'module-not-installed', package: '../up' }),
    ];
    expect(missingPackagesOf({ unresolved })).toEqual(['@acme/kit', 'got']);
  });

  it('looks beside the service and up to where the reader does, no higher, and for the types published apart', () => {
    const root = join(scratch, 'workspace');
    const api = join(root, 'apps/api');
    write(join(root, 'package.json'), JSON.stringify({ name: 'root', private: true, workspaces: ['apps/*'] }));
    write(join(api, 'package.json'), manifest('api'));
    const NAMES = ['@acme/kit', 'above', 'between', 'got', 'near'];
    expect(lookUpMissing(api, NAMES)).toEqual({ '@acme/kit': null, above: null, between: null, got: null, near: null });

    write(join(api, 'node_modules/near/package.json'), manifest('near'));
    write(join(root, 'apps/node_modules/between/package.json'), manifest('between'));
    write(join(root, 'node_modules/got/package.json'), manifest('got'));
    write(join(root, 'node_modules/@types/acme__kit/package.json'), manifest('@types/acme__kit'));
    write(join(scratch, 'node_modules/above/package.json'), manifest('above'));
    expect(lookUpMissing(api, NAMES)).toEqual({
      '@acme/kit': expect.stringMatching(/^\.\.\/\.\.\/node_modules\/@types\/acme__kit sha1:/),
      above: null,
      between: expect.stringMatching(/^\.\.\/node_modules\/between sha1:/),
      got: expect.stringMatching(/^\.\.\/\.\.\/node_modules\/got sha1:/),
      near: expect.stringMatching(/^node_modules\/near sha1:/),
    });
    // One that came after the reading began may have come too late for it.
    expect(lookUpMissing(api, ['got'], 0)).toEqual({ got: null });
    rmSync(join(scratch, 'node_modules'), { recursive: true });
  });

  it('is a change where one is there now or is another one, and none where it is still missing, untyped as before or gone', () => {
    expect(missingChange({ got: null }, { got: 'node_modules/got sha1:a' })).toBe('got is installed now');
    expect(missingChange({ got: 'node_modules/got sha1:a' }, { got: 'node_modules/got sha1:b' })).toBe('installed got changed');
    expect(missingChange({ got: null }, { got: null })).toBeUndefined();
    expect(missingChange({ got: 'node_modules/got sha1:a' }, { got: 'node_modules/got sha1:a' })).toBeUndefined();
    expect(missingChange({ got: 'node_modules/got sha1:a' }, { got: null })).toBeUndefined();
    expect(missingChange(undefined, undefined)).toBeUndefined();
  });

  it('came in since where a package or a whole install is there that was not, and not where one went', () => {
    const at = (installed: string[], missing?: Record<string, string | null>) => ({ dependencies: { installed, lockfiles: {} }, ...(missing === undefined ? {} : { missing }) });
    expect(isInstalledSince(at(['.'], { got: null }), at(['.'], { got: 'node_modules/got sha1:a' }))).toBe(true);
    expect(isInstalledSince(at([]), at(['.']))).toBe(true);
    expect(isInstalledSince(at(['.'], { got: null }), at(['.'], { got: null }))).toBe(false);
    expect(isInstalledSince(at(['.']), at([]))).toBe(false);
  });
});

describe('installing a package the lockfile already lists', { timeout: 300_000 }, () => {
  const root = join(scratch, 'shop');
  const HANDLER = 'OrdersController.create';
  const LINE = 'billing was read in part: @nestjs/axios is not installed';
  let shop: Shop;

  const plans = async (options: { service?: string[] } = {}): Promise<Record<string, string>> =>
    Object.fromEntries(Object.entries((await buildProject({ config: shop.config, ...options })).plan).map(([name, { mode, reason }]) => [name, `${mode}: ${reason}`]));
  const impact = async (): Promise<{ line: boolean; caller: boolean }> => {
    let text = '';
    await runImpact(HANDLER, { config: shop.config, format: 'tree' }, { out: (part: string) => void (text += part), err: () => undefined, tty: false });
    // The line names a place of the caller too.
    const rest = text.split('\n').filter((said) => !said.includes(LINE)).join('\n');
    return { line: text.includes(LINE), caller: rest.includes('BillingController') };
  };
  const moved = (): Array<[string, string]> => [...sinceBuild(loadConfig(shop.config)).moved];
  const addedSinceCommit = async (): Promise<string[]> => (await runDiff('HEAD', undefined, { config: shop.config }, { out: () => undefined, err: () => undefined, tty: false })).report.nodes.added;

  beforeAll(() => {
    shop = makeShop(root);
  });

  it('reads that service again, once, and its call is there and the line is gone, and the install is no change of the code', async () => {
    await plans();
    expect(await impact()).toEqual({ line: true, caller: false });
    // Still missing: nothing is read again.
    expect(await plans()).toEqual({ billing: 'skip: 0 files changed', orders: 'skip: 0 files changed' });
    expect(moved()).toEqual([]);
    // A graph of the commit is kept from before the install.
    expect(await addedSinceCommit()).toEqual([]);

    shop.install();
    expect(moved()).toEqual([['billing', '@nestjs/axios is installed now']]);
    expect(await addedSinceCommit()).toEqual([]);
    // A build of another service leaves the record as it was.
    expect((await plans({ service: ['orders'] })).billing).toBe('skip: not selected');
    expect(await impact()).toEqual({ line: true, caller: false });

    expect(await plans({ service: ['billing'] })).toMatchObject({ billing: 'full: @nestjs/axios is installed now' });
    expect(await impact()).toEqual({ line: false, caller: true });
    expect(await plans()).toEqual({ billing: 'skip: 0 files changed', orders: 'skip: 0 files changed' });
    expect(moved()).toEqual([]);

    // The other way: its declarations were read, and are gone.
    shop.uninstall();
    expect(moved()).toEqual([['billing', expect.stringContaining('node_modules/@nestjs/axios')]]);
    expect((await plans()).billing).toMatch(/^full: installed node_modules\/@nestjs\/axios\/.* changed$/);
    expect(await impact()).toEqual({ line: true, caller: false });
  });

  it('reads nothing again for a package above the repository, which the reader does not find', async () => {
    shop.install(join(root, 'node_modules/@nestjs/axios'));
    expect((await plans()).billing).toBe('skip: 0 files changed');
    await buildProject({ config: shop.config, cache: false });
    expect(await impact()).toEqual({ line: true, caller: false });
    rmSync(join(root, 'node_modules'), { recursive: true });
  });

  it('reads a service once for a package that is there and has no types', async () => {
    write(join(shop.axios, 'package.json'), manifest('@nestjs/axios'));
    write(join(shop.axios, 'index.js'), 'exports.HttpService = class {};\n');
    expect((await plans()).billing).toBe('full: @nestjs/axios is installed now');
    expect(await impact()).toEqual({ line: true, caller: false });
    expect((await plans()).billing).toBe('skip: 0 files changed');
    shop.install();
    expect((await plans()).billing).toBe('full: installed @nestjs/axios changed');
    expect(await impact()).toEqual({ line: false, caller: true });
    expect(readFileSync(join(root, '.flowatlas/cache.json'), 'utf8')).not.toContain('"missing"');
  });

  it.each(["@Inject('HTTP')", '@Inject(forwardRef(() => HttpService))'])('says the line of a client injected by %s too, and takes it back', async (inject) => {
    const before = readFileSync(shop.caller, 'utf8');
    writeFileSync(shop.caller, before.replace('import { Controller,', 'import { Controller, forwardRef, Inject,').replace('constructor(', `constructor(${inject} `));
    shop.uninstall();
    await plans();
    expect(await impact()).toEqual({ line: true, caller: false });
    shop.install();
    expect((await plans()).billing).toBe('full: @nestjs/axios is installed now');
    expect(await impact()).toEqual({ line: false, caller: true });
    writeFileSync(shop.caller, before);
  });
});
