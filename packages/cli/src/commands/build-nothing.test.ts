import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { CONFIG_FILENAME } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { EXIT } from '../exit.js';
import { buildProject, configUsedLine, loadBuildConfig, NothingToBuildError } from './build.js';

/**
 * R182: a build of a configuration with no service printed the ordinary
 * summary with every count 0 and exited 0, and a build with no configuration
 * in its folder took the first one above it, past the checkout it stood in.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');
const CLI = join(ROOT, 'packages', 'cli', 'bin', 'flowatlas.js');
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-nothing-'));

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const folder = (name: string): string => {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  return dir;
};

describe('a build of no services', () => {
  it('refuses a configuration that lists none, in one line naming the next step', async () => {
    const dir = folder('empty');
    const config = join(dir, CONFIG_FILENAME);
    writeFileSync(config, JSON.stringify({ services: [] }));
    await expect(buildProject({ config })).rejects.toBeInstanceOf(NothingToBuildError);
    await expect(buildProject({ config })).rejects.toThrow(`Nothing to build: ${config} lists no services. Run \`flowatlas init`);
    expect(existsSync(join(dir, '.flowatlas'))).toBe(false);
  });

  it('refuses an empty file the same way, rather than calling it not JSON', () => {
    const dir = folder('blank');
    const config = join(dir, CONFIG_FILENAME);
    writeFileSync(config, '\n');
    expect(() => loadBuildConfig(config)).toThrow(NothingToBuildError);
    expect(() => loadBuildConfig(dir)).toThrow(NothingToBuildError);
  });

  it('exits non-zero from the command line, saying so on one line', async () => {
    const dir = folder('cli');
    writeFileSync(join(dir, CONFIG_FILENAME), JSON.stringify({ services: [] }));
    const run = promisify(execFile)(process.execPath, [CLI, 'build'], { cwd: dir });
    const failure = await run.then(() => undefined, (error: { code: number; stderr: string }) => error);
    expect(failure?.code).toBe(EXIT.cannotRun);
    expect(failure?.stderr.trim().split('\n')).toEqual([expect.stringMatching(/^Nothing to build: .* lists no services\./)]);
  }, 60_000);
});

describe('the configuration a build says it used', () => {
  it('names one found above the folder it ran in', () => {
    const top = folder('named');
    const nested = join(top, 'apps', 'web');
    mkdirSync(nested, { recursive: true });
    mkdirSync(join(top, '.git'));
    const config = join(top, CONFIG_FILENAME);
    writeFileSync(config, JSON.stringify({ services: [{ name: 'web', repo: './apps/web', type: 'react' }] }));
    expect(configUsedLine(undefined, nested)).toBe(`configuration: ${config} (found above ${nested})`);
    expect(configUsedLine(undefined, top)).toBeUndefined();
    expect(configUsedLine(config, nested)).toBeUndefined();
  });

  it('says nothing of a configuration above the checkout that is another project', () => {
    const above = folder('other');
    const checkout = join(above, 'orders');
    mkdirSync(join(checkout, '.git'), { recursive: true });
    writeFileSync(join(above, CONFIG_FILENAME), JSON.stringify({ services: [{ name: 'billing', repo: './billing', type: 'express' }] }));
    expect(configUsedLine(undefined, checkout)).toBeUndefined();
    expect(() => loadBuildConfig(checkout)).toThrow(/No flowatlas.config.json found .* Not used, because none of its services is in the checkout/);
  });
});
