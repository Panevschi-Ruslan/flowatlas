import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Superprojects with real submodules, for tests (R233).
 *
 * No fixture can hold one: a submodule is a commit recorded in its
 * superproject's tree, which cannot be committed here as files. So each test
 * makes the repositories in a temporary directory of its own.
 */

/** A repository's files, by path: text as written, anything else as JSON. */
export type Files = Readonly<Record<string, unknown>>;

/** A file that is not there: git on Windows cannot open the null device as its settings. */
const NO_SETTINGS = join(tmpdir(), 'flowatlas-no-gitconfig');

/** Git with an author and no configuration but its own, so a test depends on no machine's. */
export const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    [
      ...['user.name=Test', 'user.email=test@example.com', 'init.defaultBranch=main', 'commit.gpgsign=false', 'protocol.file.allow=always'].flatMap((setting) => ['-c', setting]),
      ...args,
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: NO_SETTINGS, GIT_CONFIG_NOSYSTEM: '1' } },
  );

export const writeFiles = (dir: string, files: Files): void => {
  mkdirSync(dir, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
};

/** A repository with these files committed, and a submodule at each path cloned from the repository named. */
export const makeRepository = (dir: string, files: Files, submodules: Readonly<Record<string, string>> = {}): string => {
  writeFiles(dir, files);
  git(dir, 'init', '-q');
  for (const [path, source] of Object.entries(submodules)) git(dir, 'submodule', '--quiet', 'add', source, path);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'first');
  return dir;
};

/**
 * A superproject in `<root>/shop`, each submodule cloned from a repository of
 * its own kept under `<root>/.sources`, where no scan of a folder looks.
 */
export const makeSuperproject = (root: string, files: Files, submodules: Readonly<Record<string, Files>>): string =>
  makeRepository(
    join(root, 'shop'),
    files,
    Object.fromEntries(
      Object.entries(submodules).map(([path, own]) => [path, makeRepository(join(root, '.sources', path.replaceAll('/', '-')), own)]),
    ),
  );

/** A NestJS application with one route. */
export const nestApp = (name: string, route: string): Files => ({
  'package.json': { name, scripts: { start: 'nest start' }, dependencies: { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0' } },
  'tsconfig.json': { compilerOptions: { target: 'ES2022', module: 'commonjs', experimentalDecorators: true }, include: ['src'] },
  'src/main.ts': `import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
const start = async () => {
  const app = await NestFactory.create(AppModule);
  await app.listen(3000);
};
void start();
`,
  'src/app.module.ts': `import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
@Module({ controllers: [AppController] })
export class AppModule {}
`,
  'src/app.controller.ts': `import { Controller, Get } from '@nestjs/common';
@Controller('${route}')
export class AppController {
  @Get()
  list(): string[] {
    return [];
  }
}
`,
});

/** An Angular application, as its manifest gives it away. */
export const angularApp = (name: string): Files => ({
  'package.json': { name, scripts: { start: 'ng serve' }, dependencies: { '@angular/core': '17.0.0' } },
  'src/main.ts': 'export {};\n',
});

/** A root manifest that is a command-line tool and migrations: it declares a framework and serves nothing. */
export const toolRoot: Files = {
  'package.json': {
    name: 'shop',
    private: true,
    bin: { shop: './main.ts' },
    scripts: { start: 'ts-node main.ts', migrate: 'ts-node migrate.ts' },
    dependencies: { '@nestjs/common': '10.0.0', '@nestjs/core': '10.0.0' },
  },
  'main.ts': `import { NestFactory } from '@nestjs/core';
import { ToolModule } from './tool.module';
const run = async () => {
  const context = await NestFactory.createApplicationContext(ToolModule);
  await context.close();
};
void run();
`,
  'tool.module.ts': `import { Module } from '@nestjs/common';
@Module({})
export class ToolModule {}
`,
};
