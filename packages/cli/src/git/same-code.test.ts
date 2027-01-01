import { existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { contentHash, SCHEMA_VERSION, type FileSelection, type FreshnessService, type LoadedConfig, type RepoGraph, type ServiceConfig } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { fileSelectionOf } from '../build/selection.js';
import type { BuildAtRefResult } from './build-at-ref.js';
import { builtNameOf, isAsBuilt, sameCodeOf } from './same-code.js';
import { commitAll, gitIn, newRepository } from './test-submodules.js';

/** Whether the code of a service is the same on both sides of a comparison (R254): said only where it is known. */
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-same-code-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const NAME = 'orders';
const APP = 'export const app = 1;\n';
let made = 0;

const repository = (): { dir: string; sha: string; write: (file: string, text: string) => void } => {
  const dir = join(scratch, String((made += 1)));
  mkdirSync(join(dir, 'src'), { recursive: true });
  const write = (file: string, text: string): void => writeFileSync(join(dir, file), text);
  write('src/app.ts', APP);
  write('package.json', '{}\n');
  return { dir, sha: newRepository(dir), write };
};

const chosen = (dir: string): FileSelection => {
  const { config } = loadedAt(dir);
  return fileSelectionOf(config.services[0]!, dir, config, dir);
};
const loadedAt = (dir: string, more: Partial<ServiceConfig> = {}): LoadedConfig => ({ config: { services: [{ name: NAME, repo: '.', type: 'nestjs', ...more } as ServiceConfig], adapters: { infra: { modules: [] } } }, rootDir: dir, outputDir: join(dir, '.flowatlas'), repoDir: () => dir }) as unknown as LoadedConfig;
const graph = (): RepoGraph => ({ schemaVersion: SCHEMA_VERSION, repo: NAME, generatedAt: '', nodes: [], edges: [], types: {}, unresolved: [] });
const side = (sha: string | null, more: Partial<BuildAtRefResult> = {}): BuildAtRefResult =>
  ({ repoGraphs: { [NAME]: graph() }, sources: { [NAME]: { sha, ref: 'main', cached: false, nodeModules: 'present' } }, ...more }) as unknown as BuildAtRefResult;
const builtOf = (dir: string, commit: string | null, text = APP, dirty = false): Pick<BuildAtRefResult, 'builtFrom'> => ({
  builtFrom: { [NAME]: { dir, commit, branch: 'main', dirty, files: { 'src/app.ts': [text.length, 0, contentHash(text)] }, select: chosen(dir) } satisfies FreshnessService },
});
const isSame = (dir: string, base: BuildAtRefResult, head: BuildAtRefResult): boolean => sameCodeOf(loadedAt(dir), base, head)(NAME);

describe('the code of a service on both sides of a comparison (R254)', () => {
  it('is the same where one graph stands for both, whatever is known of it', () => {
    const one = { repoGraphs: { [NAME]: graph() } };
    expect(isSame(scratch, side(null, one), side(null, one))).toBe(true);
  });

  it('is the same between two commits that differ in nothing, and between a commit and a tree nobody changed', () => {
    const { dir, sha, write } = repository();
    gitIn(dir, 'commit', '-q', '--allow-empty', '-m', 'nothing');
    const again = gitIn(dir, 'rev-parse', 'HEAD');
    expect(isSame(dir, side(sha), side(again))).toBe(true);
    expect(isSame(dir, side(sha), side(null))).toBe(true);
    write('src/more.ts', APP);
    expect(isSame(dir, side(sha), side(null))).toBe(false);
    expect(isSame(dir, side(sha), side(commitAll(dir, 'more')))).toBe(false);
  });

  it('is not the same where a library is taken out', () => {
    const { dir, sha, write } = repository();
    write('package.json', '{ "name": "orders" }\n');
    expect(isSame(dir, side(sha), side(null))).toBe(false);
    expect(isSame(dir, side(sha, builtOf(dir, sha)), side(null))).toBe(false);
  });

  it('is asked of the files a build read, which may not have been committed', () => {
    const { dir, sha, write } = repository();
    write('src/app.ts', 'export const app = 2;\n');
    expect(isSame(dir, side(sha, builtOf(dir, sha, 'export const app = 2;\n', true)), side(null))).toBe(true);
    expect(isSame(dir, side(sha, builtOf(dir, sha)), side(null))).toBe(false);
    // Built from a tree that differed from its commit, it says nothing of another commit.
    expect(isSame(dir, side(sha, builtOf(dir, sha, APP, true)), side(sha))).toBe(false);
    expect(isSame(dir, side(sha, builtOf(dir, sha)), side(sha))).toBe(true);
  });

  it('has the files that were read as they were, whatever its manifest and its commit say', () => {
    const { dir, sha, write } = repository();
    const files = (base: BuildAtRefResult, head = side(null)): boolean => sameCodeOf(loadedAt(dir), base, head)(NAME, 'files');
    write('package.json', '{ "name": "orders" }\n');
    write('src/more.ts', APP);
    expect(files(side(sha, builtOf(dir, sha)))).toBe(true);
    expect(files(side(null, builtOf(dir, null)))).toBe(true);
    expect(files(side(sha))).toBe(false);
    write('src/app.ts', 'export const app = 2;\n');
    expect(files(side(sha, builtOf(dir, sha)))).toBe(false);
  });

  it('is not the same where the files are chosen in another way, or nobody kept how they were', () => {
    const { dir, sha } = repository();
    const { builtFrom } = builtOf(dir, sha);
    const asked = (loaded: LoadedConfig, base: BuildAtRefResult, by?: 'files'): boolean => sameCodeOf(loaded, base, side(null))(NAME, by);
    const base = side(sha, { builtFrom });
    expect(asked(loadedAt(dir), base)).toBe(true);
    const other = loadedAt(dir, { readTestDirectories: ['src/e2e'] });
    expect([asked(other, base), asked(other, base, 'files')]).toEqual([false, false]);
    const { select: _select, ...unkept } = builtFrom![NAME]!;
    const pulled = side(sha, { builtFrom: { [NAME]: unkept } });
    // The files are there as they were, so no call was taken out of them.
    expect([asked(loadedAt(dir), pulled), asked(loadedAt(dir), pulled, 'files')]).toEqual([false, true]);
  });

  it('is not the same where another version read the base, which still has the files that were read as they were (R242)', () => {
    const { dir, sha } = repository();
    for (const flowatlasVersion of ['0.8.0', null]) {
      const base = side(sha, builtOf(dir, sha));
      base.sources[NAME] = { ...base.sources[NAME]!, flowatlasVersion };
      expect([isSame(dir, base, side(null)), sameCodeOf(loadedAt(dir), base, side(null))(NAME, 'files')]).toEqual([false, true]);
    }
  });

  it('is not the same where the base was read under another configuration, or nobody says under which (R261)', () => {
    const { dir, sha } = repository();
    for (const configuration of ['another', 'unknown'] as const) {
      const base = side(sha, builtOf(dir, sha));
      base.sources[NAME] = { ...base.sources[NAME]!, configuration };
      expect([isSame(dir, base, side(null)), sameCodeOf(loadedAt(dir), base, side(null))(NAME, 'files')]).toEqual([false, false]);
    }
  });

  describe('in one repository with other services', () => {
    const OTHERS = ['stock', 'billing'];
    /** `orders`, `stock` and `billing` side by side, and one file changed since. */
    const besideChanged = (changed: string): boolean => {
      const dir = join(scratch, String((made += 1)));
      const write = (file: string, text: string): void => {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      };
      for (const name of [NAME, ...OTHERS]) {
        write(`${name}/src/app.ts`, APP);
        write(`${name}/package.json`, `{ "name": "@shop/${name}" }\n`);
      }
      write('package-lock.json', '{ "packages": { "stock": {} } }\n');
      const sha = newRepository(dir);
      write(changed, 'export const app = 2;\n');
      const services = [NAME, ...OTHERS].map((name) => ({ name, repo: `./${name}`, type: 'nestjs' }) as ServiceConfig);
      const loaded = { ...loadedAt(dir), config: { ...loadedAt(dir).config, services }, repoDir: (service: ServiceConfig) => join(dir, service.name) } as unknown as LoadedConfig;
      return sameCodeOf(loaded, side(sha), side(null))(NAME);
    };

    // Whether one has anything of another cannot be told by looking for its name: a package inside its folder, a path of a tsconfig, an image.
    it.each(['stock/src/app.ts', 'stock/client/src/index.ts', 'package-lock.json', 'shared/index.ts', 'orders/src/app.ts'])('is not the same where %s was changed', (file) => {
      expect(besideChanged(file)).toBe(false);
    });
  });

  it('is as it was built where a build looked for a file and there is still none (R261)', () => {
    const { dir, write } = repository();
    const built = builtOf(dir, null).builtFrom![NAME]!;
    const files = { ...built.files, 'dist/index.d.ts': [0, 0, contentHash('')] as [number, number, string] };
    expect(isAsBuilt(dir, 'dist/index.d.ts', { ...built, files })).toBe(true);
    write('src/index.d.ts', '');
    const wasThere = { ...built, files: { ...built.files, 'src/index.d.ts': [0, 5, contentHash('')] as [number, number, string] } };
    expect(isAsBuilt(dir, 'src/index.d.ts', wasThere)).toBe(true);
    rmSync(join(dir, 'src/index.d.ts'));
    expect([isAsBuilt(dir, 'src/index.d.ts', wasThere), isAsBuilt(dir, 'src/none.ts', built)]).toEqual([false, false]);
  });

  it('is as it was built where the build has the file by another spelling, on a disk that takes both for one name (R261)', () => {
    const { dir, write } = repository();
    const { dir: again } = repository();
    const built = { ...builtOf(dir, null).builtFrom![NAME]!, files: { 'src/APP.ts': [APP.length, 0, contentHash(APP)] as [number, number, string] } };
    // A system that parts the two has no such file, and then the one there is was not read.
    const isOne = existsSync(join(dir, 'src/APP.ts'));
    expect([isAsBuilt(dir, 'src/app.ts', built), builtNameOf(dir, 'src/app.ts', built)]).toEqual([isOne, isOne ? 'src/APP.ts' : undefined]);
    write('src/app.ts', 'export const app = 2;\n');
    expect(isAsBuilt(dir, 'src/app.ts', built)).toBe(false);
    expect(isAsBuilt(again, 'src/other.ts', built)).toBe(false);
  });

  it('is not as it was built where a link beside a file has its name in another spelling (R261)', (context) => {
    const { dir } = repository();
    const files = { 'src/APP.ts': [APP.length, 0, contentHash(APP)] as [number, number, string] };
    const built = { ...builtOf(dir, null).builtFrom![NAME]!, files };
    if (existsSync(join(dir, 'src/APP.ts'))) context.skip('this disk takes the two names for one, so there is no second to make');
    linkSync(join(dir, 'src/app.ts'), join(dir, 'src/APP.ts'));
    expect(isAsBuilt(dir, 'src/app.ts', built)).toBe(false);
    rmSync(join(dir, 'src/APP.ts'));
    symlinkSync('app.ts', join(dir, 'src/APP.ts'));
    expect(isAsBuilt(dir, 'src/app.ts', built)).toBe(false);
  });

  it.runIf(process.platform === 'darwin')('is asked of a file by the name on disk where git composes it, in a folder of such a name as well (R261)', () => {
    const { dir: top } = repository();
    const dir = join(top, 'cafe\u0301');
    const file = 'src/the\u0301.ts';
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, file), APP);
    const sha = commitAll(top, 'two');
    const changed = 'export const app = 2;\n';
    writeFileSync(join(dir, file), changed);
    const base = side(sha, builtOf(dir, sha, changed, true));
    base.builtFrom![NAME]!.files = { [file]: [changed.length, 0, contentHash(changed)] };
    expect(isSame(dir, base, side(null))).toBe(true);
    writeFileSync(join(dir, file), APP);
    expect(isSame(dir, base, side(null))).toBe(false);
  });

  it('is not known where the commit is not here, there is none, or nothing says what a build read', () => {
    const { dir, sha } = repository();
    const other = '1234567890abcdef1234567890abcdef12345678';
    expect(isSame(dir, side(other), side(null))).toBe(false);
    expect(isSame(dir, side(sha), side(other))).toBe(false);
    expect(isSame(dir, side(null, builtOf(dir, null)), side(null))).toBe(false);
    expect(isSame(dir, side(sha, { builtFrom: {} }), side(null))).toBe(false);
  });
});
