import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  boundedPackageFiles,
  declarationAdded,
  dependencyChange,
  MAX_PACKAGE_FILES,
  packageChange,
  stampPackageFiles,
  surveyDependencies,
  NO_DEPENDENCIES,
} from './dependencies.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-deps-'));

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const write = (path: string, text: string): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text, 'utf8');
};

/**
 * A workspace: a root that declares `packages/*`, an application and a library
 * the application depends on.
 */
const workspace = (name: string): string => {
  const root = join(scratch, name);
  write(
    join(root, 'package.json'),
    JSON.stringify({ name: 'root', private: true, workspaces: ['apps/*', 'packages/*'] }),
  );
  write(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
  write(
    join(root, 'apps/api/package.json'),
    JSON.stringify({ name: 'api', dependencies: { lib: 'workspace:*' } }),
  );
  write(join(root, 'packages/lib/package.json'), JSON.stringify({ name: 'lib' }));
  return root;
};

describe('what a service has installed', () => {
  it('finds the lockfile of the workspace above a member, and nothing above that', () => {
    const root = workspace('member');
    const state = surveyDependencies(join(root, 'apps/api'));
    // The lockfile is the workspace root's, two levels up, named relative to the
    // service so that moving the whole checkout is not a change.
    expect(state.lockfiles).toEqual({ '../../pnpm-lock.yaml': expect.stringMatching(/^sha1:/) });
    expect(state.installed).toEqual([]);
  });

  it('names every directory of the extent an install landed in, nearest first', () => {
    const root = workspace('installed');
    mkdirSync(join(root, 'node_modules'), { recursive: true });
    mkdirSync(join(root, 'apps/api/node_modules'), { recursive: true });
    expect(surveyDependencies(join(root, 'apps/api')).installed).toEqual(['.', '../..']);
  });

  it('takes a lockfile or manifest that is only laid out otherwise for the same, and none that says something else', () => {
    const root = join(scratch, 'laid-out');
    write(join(root, 'package.json'), '{}');
    const stateOf = (texts: Record<string, string>): Record<string, string> => {
      for (const [file, text] of Object.entries(texts)) write(join(root, file), text);
      return surveyDependencies(root, ['requirements.txt']).lockfiles;
    };
    const was = stateOf({ 'package-lock.json': '{"a":{"version":"1.0.0"}}', 'pnpm-lock.yaml': 'a:\n  b: 1\n', 'requirements.txt': 'flask==3.0\n', 'bun.lockb': 'a\nb' });
    expect(stateOf({ 'package-lock.json': '\n{ "a": {\n  "version": "1.0.0" } }\n\n', 'pnpm-lock.yaml': '# made by pnpm\n\na:\n  b: 1  \r\n\n', 'requirements.txt': '# web\n\nflask==3.0' })).toEqual(was);
    const now = stateOf({ 'package-lock.json': '{"a":{"version":"1.0.1"}}', 'pnpm-lock.yaml': 'a:\nb: 1\n', 'requirements.txt': 'flask==3.1\n', 'bun.lockb': 'a\n\nb' });
    for (const file of Object.keys(was)) expect(now[file], file).not.toBe(was[file]);
  });

  it('says nothing at all about a bare directory that is nobody else\'s member', () => {
    const bare = join(scratch, 'bare');
    write(join(bare, 'package.json'), JSON.stringify({ name: 'bare' }));
    expect(surveyDependencies(bare)).toEqual(NO_DEPENDENCIES);
  });
});

describe('what changed about the dependencies', () => {
  const lock = { 'pnpm-lock.yaml': 'sha1:one' };

  it('is silent when nothing moved', () => {
    expect(dependencyChange({ installed: ['.'], lockfiles: lock }, { installed: ['.'], lockfiles: lock })).toBeUndefined();
  });

  it('names an install arriving, which is the sequence the cache used to miss', () => {
    expect(
      dependencyChange({ installed: [], lockfiles: lock }, { installed: ['.'], lockfiles: lock }),
    ).toBe('dependencies installed in .');
  });

  it('names an install going away, because that answer is smaller too', () => {
    expect(
      dependencyChange({ installed: ['.'], lockfiles: lock }, { installed: [], lockfiles: lock }),
    ).toBe('dependencies removed from .');
  });

  it('names the lockfile that moved under an install that stayed', () => {
    expect(
      dependencyChange(
        { installed: ['.'], lockfiles: lock },
        { installed: ['.'], lockfiles: { 'pnpm-lock.yaml': 'sha1:two' } },
      ),
    ).toBe('pnpm-lock.yaml changed');
    expect(
      dependencyChange({ installed: ['.'], lockfiles: {} }, { installed: ['.'], lockfiles: lock }),
    ).toBe('pnpm-lock.yaml appeared');
  });

  it('refuses to guess for a reading that recorded nothing', () => {
    expect(dependencyChange(undefined, NO_DEPENDENCIES)).toBe(
      'dependencies not recorded by the last build',
    );
  });
});

describe('the installed declarations a reading used', () => {
  it('sees a stub edited in place, and not one rewritten with the same content', () => {
    const repo = join(scratch, 'stubbed');
    const stub = join(repo, 'node_modules', 'queue', 'index.d.ts');
    write(stub, 'export declare const send: (name: string) => void;\n');
    const file = 'node_modules/queue/index.d.ts';
    const before = stampPackageFiles(repo, [file], undefined);

    write(stub, 'export declare const send: (name: string) => void;\n');
    expect(packageChange(before, stampPackageFiles(repo, [file], before))).toBeUndefined();

    write(stub, 'export declare const send: (name: string, body: unknown) => void;\n');
    expect(packageChange(before, stampPackageFiles(repo, [file], before))).toBe(
      `installed ${file} changed`,
    );

    rmSync(stub);
    expect(packageChange(before, stampPackageFiles(repo, [file], before))).toBe(
      `installed ${file} changed`,
    );
  });

  it('keeps the repository\'s own installs over hoisted ones when there are too many', () => {
    const hoisted = Array.from({ length: MAX_PACKAGE_FILES }, (_, i) => `../node_modules/a/${i}.d.ts`);
    const kept = boundedPackageFiles([...hoisted, 'node_modules/z/index.d.ts']);
    expect(kept).toHaveLength(MAX_PACKAGE_FILES);
    expect(kept[0]).toBe('node_modules/z/index.d.ts');
  });

  it('keeps every file of no install, whatever the installs are (R261)', () => {
    const own = Array.from({ length: MAX_PACKAGE_FILES }, (_, i) => `node_modules/a/${i}.d.ts`);
    const kept = boundedPackageFiles([...own, 'src/place.d.ts', '../kit/src/item.ts']);
    expect(kept).toHaveLength(MAX_PACKAGE_FILES + 2);
    expect(kept.slice(0, 2)).toEqual(['src/place.d.ts', '../kit/src/item.ts']);
  });

  it('says which declaration file of the service itself is new (R261)', () => {
    expect(declarationAdded(['a.d.ts'], ['a.d.ts', 'b.d.ts'])).toBe('declaration file b.d.ts added');
    expect(declarationAdded(undefined, ['a.d.ts'])).toBe('declaration file a.d.ts added');
    expect([declarationAdded(['a.d.ts', 'b.d.ts'], ['a.d.ts']), declarationAdded(undefined, undefined)]).toEqual([undefined, undefined]);
  });

  it('keeps every file under no install, however many installed ones there are (R256)', () => {
    const hoisted = Array.from({ length: MAX_PACKAGE_FILES + 1 }, (_, i) => `../../node_modules/a/${i}.d.ts`);
    const own = Array.from({ length: MAX_PACKAGE_FILES + 1 }, (_, i) => `../../packages/contracts/src/${i}.ts`);
    const kept = boundedPackageFiles([...hoisted, ...own]);
    expect(kept.filter((file) => file.includes('node_modules'))).toHaveLength(MAX_PACKAGE_FILES);
    expect(kept.filter((file) => file.includes('packages'))).toHaveLength(own.length);
  });
});
