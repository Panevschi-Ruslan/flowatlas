import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_FILENAME, loadConfig } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { linkRepos } from './link.js';
import { angularApp, makeSuperproject, nestApp, toolRoot } from './test-superproject.js';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-link-superproject-')));

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe('link on a submodule (R233)', () => {
  it('takes one as any repository, named and typed by its own manifest', () => {
    const shop = makeSuperproject(scratch, toolRoot, { 'services/orders': nestApp('orders', 'orders'), 'clients/web': angularApp('web') });
    const config = join(shop, CONFIG_FILENAME);
    const linked = linkRepos([join(shop, 'services/orders'), join(shop, 'clients/web')], { config, mcp: false, print: () => undefined });
    expect(linked.added).toEqual([
      { name: 'orders', repo: './services/orders', type: 'nestjs' },
      { name: 'web', repo: './clients/web', type: 'angular' },
    ]);
    expect(loadConfig(config).config.services.map((service) => service.name)).toEqual(['orders', 'web']);
    // Its own files are left as they were: a submodule's `.git` is a file that says where its repository is.
    expect(readFileSync(join(shop, 'services/orders/.git'), 'utf8')).toMatch(/^gitdir: /);
    const again = linkRepos([join(shop, 'services/orders')], { config, mcp: false, print: () => undefined });
    expect(again.added).toEqual([]);
    expect(again.already.map((service) => service.name)).toEqual(['orders']);
  }, 60_000);
});
