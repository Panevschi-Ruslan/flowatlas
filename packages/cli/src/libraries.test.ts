import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { forgetWorkspaces } from '@flowatlas/core';
import { afterEach, describe, expect, it } from 'vitest';
import { scanDirectory } from './commands/init.js';
import { readsAsLibrary } from './libraries.js';

const temporary: string[] = [];

afterEach(() => {
  forgetWorkspaces();
  while (temporary.length > 0) {
    const dir = temporary.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

const scratch = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-libraries-')));
  temporary.push(dir);
  return dir;
};

const write = (path: string, content: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
};

/** What a library of a server's workspace says about itself. */
const library = (name: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: `@shop/${name}`,
  main: './dist/index.js',
  types: './dist/index.d.ts',
  exports: { '.': { source: './src/index.ts', types: './dist/index.d.ts', default: './dist/index.js' } },
  scripts: { build: 'tsc' },
  peerDependencies: { '@nestjs/common': '^11.0.0', '@nestjs/core': '^11.0.0' },
  ...extra,
});

/** An application of the same workspace. */
const application = (name: string): Record<string, unknown> => ({
  name: `@shop/${name}`,
  scripts: { build: 'tsc', start: 'node dist/main.js', 'start:dev': 'nest start --watch' },
  dependencies: { '@nestjs/core': '^11.0.0', '@nestjs/common': '^11.0.0' },
});

describe('readsAsLibrary (R188)', () => {
  it('takes a member that exports its build output and has nothing that starts it', () => {
    const dir = scratch();
    expect(readsAsLibrary(dir, library('auth'))).toBe(true);
    expect(readsAsLibrary(dir, { name: 'money', main: 'lib/index.js' })).toBe(true);
    expect(readsAsLibrary(dir, { name: 'money', exports: { '.': { import: './build/index.mjs' } } })).toBe(true);
  });

  it('offers one with a start script, or an entry file that starts an application', () => {
    const dir = scratch();
    expect(readsAsLibrary(dir, library('auth', { scripts: { build: 'tsc', start: 'node dist/main.js' } }))).toBe(false);
    expect(readsAsLibrary(dir, library('auth', { scripts: { 'serve:prod': 'node dist/main.js' } }))).toBe(false);
    write(join(dir, 'src/main.ts'), "const app = await NestFactory.create(AppModule);\nawait app.listen(3000);\n");
    expect(readsAsLibrary(dir, library('auth'))).toBe(false);
  });

  it('offers one that exports no build output, as before', () => {
    const dir = scratch();
    expect(readsAsLibrary(dir, { name: 'api', main: 'src/index.ts' })).toBe(false);
    expect(readsAsLibrary(dir, { name: 'api', exports: { './*': './src/*.ts' } })).toBe(false);
    // Subpaths only, into the build: a server compiled in place, not a library.
    expect(readsAsLibrary(dir, { name: 'api', exports: { './*': './dist/*' } })).toBe(false);
    expect(readsAsLibrary(dir, { name: 'api' })).toBe(false);
  });
});

describe('init, on a workspace whose libraries give a framework away (R188)', () => {
  const workspace = (): string => {
    const root = scratch();
    mkdirSync(join(root, '.git'));
    write(join(root, 'package.json'), { name: 'shop', private: true });
    write(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - "apps/*"\n  - "apps/server/apps/*"\n  - "apps/server/libs/*"\n');
    write(join(root, 'apps/web/package.json'), { name: '@shop/web', scripts: { dev: 'vite' }, dependencies: { react: '19.0.0' } });
    for (const name of ['gateway', 'orders-worker', 'mail-worker']) {
      write(join(root, 'apps/server/apps', name, 'package.json'), application(name));
    }
    for (const name of ['auth', 'mail', 'metrics', 'queue']) write(join(root, 'apps/server/libs', name, 'package.json'), library(name));
    // A library that gives no framework away is no candidate either way, and is not named.
    write(join(root, 'apps/server/libs/shared/package.json'), { name: '@shop/shared', main: './dist/index.js', dependencies: {} });
    return root;
  };

  it('offers the applications, not the libraries, and names the libraries in one line', () => {
    const root = workspace();
    const { candidates, notes } = scanDirectory(root, root);
    expect(candidates.map((candidate) => [candidate.name, candidate.type])).toEqual([
      ['gateway', 'nestjs'],
      ['mail-worker', 'nestjs'],
      ['orders-worker', 'nestjs'],
      ['web', 'react'],
    ]);
    expect(notes).toEqual([
      'Took 4 workspace member(s) for libraries, not services: auth, mail, metrics, queue. Each exports its build output with no script or entry file that starts it, or a build tool describes it as a library; add one with `flowatlas link <dir>` if it is an application.',
    ]);
  });

  it('still offers a library with a start script', () => {
    const root = workspace();
    write(
      join(root, 'apps/server/libs/queue/package.json'),
      library('queue', { scripts: { build: 'tsc', start: 'node dist/main.js' } }),
    );
    const { candidates, notes } = scanDirectory(root, root);
    expect(candidates.map((candidate) => candidate.name)).toContain('queue');
    expect(notes[0]).toContain('Took 3 workspace member(s) for libraries, not services: auth, mail, metrics.');
  });

  it('does not offer a member a build tool describes as a library', () => {
    const root = workspace();
    write(join(root, 'apps/web/project.json'), { name: 'web', projectType: 'library' });
    const { candidates, notes } = scanDirectory(root, root);
    expect(candidates.map((candidate) => candidate.name)).not.toContain('web');
    expect(notes[0]).toContain('auth, mail, metrics, queue, web.');
  });
});
