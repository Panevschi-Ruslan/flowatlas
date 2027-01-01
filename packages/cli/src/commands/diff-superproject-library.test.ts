import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, type RepoGraph } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject, serviceGraphPath } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { runDiff } from './diff.js';
import { git, makeSuperproject, nestApp } from './test-superproject.js';

/**
 * A superproject that is a service itself and imports from a library kept as a
 * submodule below it (R233). `git worktree add` leaves a submodule's folder
 * empty, so a side read at a ref has to be given the library some other way:
 * without it the import lands nowhere on that side alone, and the comparison
 * reports what nobody changed.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };

let scratch: string;
let shop: string;
let config: string;

beforeAll(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-library-')));
  const app = nestApp('shop', 'carts');
  shop = makeSuperproject(
    scratch,
    {
      ...app,
      '.gitignore': '.flowatlas/\n',
      'flowatlas.config.json': { services: [{ name: 'shop', repo: '.', type: 'nestjs' }], output: '.flowatlas' },
      'src/app.controller.ts': `import { Controller, Get } from '@nestjs/common';
import { Prices } from './shared/prices';
@Controller('carts')
export class AppController {
  constructor(private readonly prices: Prices) {}
  @Get()
  list() {
    return this.prices.total();
  }
}
`,
      'src/app.module.ts': `import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { Prices } from './shared/prices';
@Module({ controllers: [AppController], providers: [Prices] })
export class AppModule {}
`,
    },
    {
      'src/shared': {
        'package.json': { name: 'prices', main: 'prices.ts' },
        'prices.ts': `import { Injectable } from '@nestjs/common';
@Injectable()
export class Prices {
  total(): number {
    return 1;
  }
}
`,
      },
    },
  );
  config = join(shop, 'flowatlas.config.json');
}, 60_000);

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('a superproject importing from a library submodule', () => {
  it('compared with its own commit, says nothing changed', async () => {
    const { report } = await runDiff('main', undefined, { config }, quiet);
    expect(report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
    expect(report.edges).toMatchObject({ added: [], removed: [] });
  }, 120_000);

  it('with a comment added to a file of its own, still says nothing changed in what it calls', async () => {
    const file = join(shop, 'src/app.controller.ts');
    const before = readFileSync(file, 'utf8');
    writeFileSync(file, `${before}// a note\n`);
    try {
      await buildProject({ config });
      const { report } = await checkWorkingTree(loadConfig(config), { base: 'main' });
      expect(report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
      expect(report.edges).toMatchObject({ added: [], removed: [] });
    } finally {
      writeFileSync(file, before);
    }
  }, 120_000);

  it('leaves the library and the superproject as they were', () => {
    expect(git(shop, 'status', '--porcelain')).toBe('');
    expect(git(join(shop, 'src/shared'), 'worktree', 'list').trim().split('\n')).toHaveLength(1);
  });
});

/**
 * What a service reads from a submodule with nothing naming it: a controller
 * its tsconfig takes in. And a submodule that holds a service of its own, which
 * is out of the service around it on both sides.
 */
describe('a superproject reading a submodule nothing imports', () => {
  const NOWHERE = '1234567890abcdef1234567890abcdef12345678';
  const REFUNDS = 'entry:shop:http:GET:/refunds';
  const controller = (route: string, name: string): string =>
    `import { Controller, Get } from '@nestjs/common';\n@Controller('${route}')\nexport class ${name} {\n  @Get()\n  all(): number {\n    return 1;\n  }\n}\n`;
  let root: string;
  let at: string;

  beforeAll(() => {
    root = makeSuperproject(
      join(scratch, 'unnamed'),
      {
        ...nestApp('shop', 'carts'),
        'tsconfig.json': { compilerOptions: { target: 'ES2022', module: 'commonjs', experimentalDecorators: true }, include: ['**/*.ts'] },
        '.gitignore': '.flowatlas/\n',
        'flowatlas.config.json': { services: [{ name: 'shop', repo: '.', type: 'nestjs' }, { name: 'audit', repo: './packs/audit', type: 'nestjs' }], output: '.flowatlas' },
      },
      {
        extras: { 'refunds.controller.ts': controller('refunds', 'Refunds') },
        packs: Object.fromEntries(Object.entries({ ...nestApp('audit', 'audit') }).map(([path, content]) => [`audit/${path}`, content])),
      },
    );
    at = join(root, 'flowatlas.config.json');
    git(root, 'update-index', '--cacheinfo', '160000', NOWHERE, 'extras');
    git(root, 'tag', 'gone', git(root, 'commit-tree', git(root, 'write-tree').trim(), '-m', 'gone').trim());
    git(root, 'reset', '-q');
  }, 60_000);

  it('has it on both sides, and the service kept in another on neither', async () => {
    const { report } = await runDiff('main', undefined, { config: at, service: ['shop'] }, quiet);
    expect(report.nodes).toMatchObject({ added: [], removed: [], changed: [] });
    const built = await buildProject({ config: at });
    const graph = JSON.parse(readFileSync(serviceGraphPath(built.outputDir, 'shop'), 'utf8')) as RepoGraph;
    const routes = graph.nodes.filter((node) => node.type === 'entry').map((node) => node.id);
    expect(routes.sort()).toEqual(['entry:shop:http:GET:/carts', REFUNDS]);
  }, 120_000);

  it('is not compared with a ref whose commit of it is not here, though no code names it', async () => {
    const { report } = await runDiff('gone', undefined, { config: at, service: ['shop'] }, quiet);
    expect(report.nodes.added).toEqual([]);
    expect(report.warnings.find((warning) => warning.reason === 'ref-not-found')).toMatchObject({ service: 'shop', hint: `Fetch it first: git -C extras fetch origin ${NOWHERE}` });
  }, 120_000);
});
