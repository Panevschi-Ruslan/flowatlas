import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { FlowatlasError, forgetWorkspaces, workspaceApplicationOf } from '@flowatlas/core';
import { afterEach, describe, expect, it } from 'vitest';
import { buildProject } from './commands/build.js';
import { runInit, scanCandidates, scanDirectory } from './commands/init.js';
import { linkRepos } from './commands/link.js';
import { describedProject, describedProjects, workspaceApplicationsIn } from './workspace-projects.js';

/** Two applications and a library under one manifest, as a Nest CLI monorepo keeps them (R180). */
const FIXTURE = resolve(import.meta.dirname, '../../../fixtures/workspace-one-manifest');

const temporary: string[] = [];

afterEach(() => {
  forgetWorkspaces();
  while (temporary.length > 0) {
    const dir = temporary.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

const scratch = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-one-manifest-')));
  temporary.push(dir);
  return dir;
};

const write = (path: string, content: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(content, null, 2));
};

const silent = (): void => undefined;

describe('link, on an application of a workspace that keeps one manifest (R180)', () => {
  it('takes each application, named as the workspace names it, typed by the root', () => {
    const config = join(scratch(), 'flowatlas.config.json');
    const linked = linkRepos([join(FIXTURE, 'apps/shop'), join(FIXTURE, 'apps/orders')], {
      config,
      mcp: false,
      dryRun: true,
      print: silent,
    });
    expect(linked.added.map((service) => [service.name, service.type])).toEqual([
      ['shop', 'nestjs'],
      ['orders', 'nestjs'],
    ]);
  });

  it('still refuses a library of the workspace, and a directory that is nothing', () => {
    const config = join(scratch(), 'flowatlas.config.json');
    expect(() => linkRepos([join(FIXTURE, 'libs/order-events')], { config, mcp: false, dryRun: true, print: silent })).toThrow(
      FlowatlasError,
    );
  });

  it('takes an application no description names when the root declares a framework', () => {
    const root = scratch();
    write(join(root, 'package.json'), { name: 'shop-workspace', dependencies: { '@nestjs/core': '^11.0.0' } });
    write(join(root, 'tsconfig.json'), { compilerOptions: {} });
    write(join(root, 'apps/billing/tsconfig.json'), { extends: '../../tsconfig.json' });
    const linked = linkRepos([join(root, 'apps/billing')], {
      config: join(root, 'flowatlas.config.json'),
      mcp: false,
      dryRun: true,
      print: silent,
    });
    expect(linked.added.map((service) => [service.name, service.type])).toEqual([['billing', 'nestjs']]);
  });
});

describe('what a workspace says its projects are (R180)', () => {
  it('reads nest-cli.json, with its libraries told apart from its applications', () => {
    expect(describedProjects(FIXTURE).map((project) => [project.name, project.application, project.from])).toEqual([
      ['shop', true, 'nest-cli.json'],
      ['orders', true, 'nest-cli.json'],
      ['order-events', false, 'nest-cli.json'],
    ]);
  });

  it('reads angular.json and a project.json in a project of its own', () => {
    const root = scratch();
    write(join(root, 'package.json'), { name: 'portal' });
    write(join(root, 'angular.json'), {
      projects: {
        admin: { projectType: 'application', root: 'projects/admin' },
        widgets: { projectType: 'library', root: 'projects/widgets' },
      },
    });
    write(join(root, 'apps/catalog/project.json'), { name: 'catalog-api', projectType: 'application' });
    expect(
      describedProjects(root)
        .map((project) => [project.name, project.application, project.from])
        .sort(),
    ).toEqual([
      ['admin', true, 'angular.json'],
      ['catalog-api', true, 'apps/catalog/project.json'],
      ['widgets', false, 'angular.json'],
    ]);
    write(join(root, 'tsconfig.base.json'), { compilerOptions: {} });
    write(join(root, 'apps/catalog/tsconfig.json'), { extends: '../../tsconfig.base.json' });
    const application = workspaceApplicationOf(join(root, 'apps/catalog'));
    expect(application === undefined ? undefined : describedProject(application)?.name).toBe('catalog-api');
  });

  it('offers only the applications build would read as applications', () => {
    expect(workspaceApplicationsIn(FIXTURE).map((application) => application.name)).toEqual(['shop', 'orders']);
  });
});

describe('init, on a workspace that keeps one manifest (R180)', () => {
  it('offers its applications rather than the root', () => {
    const scan = scratch();
    cpSync(FIXTURE, join(scan, 'shop-workspace'), { recursive: true });
    const found = scanCandidates(scan, join(scan, 'flowatlas'));
    expect(found.map((candidate) => [candidate.name, candidate.repo, candidate.type])).toEqual([
      ['orders', '../shop-workspace/apps/orders', 'nestjs'],
      ['shop', '../shop-workspace/apps/shop', 'nestjs'],
    ]);
  });

  it('offers an application found by scanning the directory applications are kept in', () => {
    const scan = scratch();
    cpSync(FIXTURE, join(scan, 'shop-workspace'), { recursive: true });
    const found = scanCandidates(join(scan, 'shop-workspace/apps'), join(scan, 'flowatlas'));
    expect(found.map((candidate) => [candidate.name, candidate.type])).toEqual([
      ['orders', 'nestjs'],
      ['shop', 'nestjs'],
    ]);
  });
});

/**
 * A Nest CLI monorepo whose applications keep a stub manifest each - a name,
 * scripts and empty dependency sections - beside two with none, every
 * dependency at the root (R186).
 */
const stubWorkspace = (): string => {
  const root = scratch();
  write(join(root, 'package.json'), {
    name: 'shop-workspace',
    dependencies: { '@nestjs/core': '^11.0.0', '@nestjs/common': '^11.0.0' },
  });
  write(join(root, 'tsconfig.json'), { compilerOptions: { baseUrl: './' } });
  const apps = ['catalog', 'checkout', 'orders', 'payments', 'search', 'shipping'];
  write(join(root, 'nest-cli.json'), {
    monorepo: true,
    projects: Object.fromEntries(apps.map((app) => [app, { type: 'application', root: `apps/${app}` }])),
  });
  for (const [nth, app] of apps.entries()) {
    write(join(root, 'apps', app, 'tsconfig.json'), { extends: '../../tsconfig.json' });
    write(join(root, 'apps', app, 'src/main.ts'), 'export const started = true;\n');
    if (nth < 4) {
      write(join(root, 'apps', app, 'package.json'), {
        name: `@shop/${app}-service`,
        main: 'dist/main.js',
        scripts: { build: 'nest build', start: 'node dist/main.js' },
        dependencies: {},
        devDependencies: {},
      });
    }
  }
  return root;
};

const SIX = [
  ['catalog', 'nestjs'],
  ['checkout', 'nestjs'],
  ['orders', 'nestjs'],
  ['payments', 'nestjs'],
  ['search', 'nestjs'],
  ['shipping', 'nestjs'],
];

describe('init, on applications with a stub manifest of their own (R186)', () => {
  it('offers every application the description names, typed by the root', () => {
    const scan = scratch();
    const root = stubWorkspace();
    cpSync(root, join(scan, 'shop-workspace'), { recursive: true });
    const found = scanCandidates(scan, join(scan, 'flowatlas'));
    expect(found.map((candidate) => [candidate.name, candidate.type])).toEqual(SIX);
  });

  it('offers one scanned from the directory applications are kept in, named by its description', () => {
    const root = stubWorkspace();
    const found = scanCandidates(join(root, 'apps'), join(root, 'flowatlas'));
    expect(found.map((candidate) => [candidate.name, candidate.type])).toEqual(SIX);
  });

  it('links one, named by its own manifest when no description names it', () => {
    const root = stubWorkspace();
    write(join(root, 'tools/importer/package.json'), { name: '@shop/importer', dependencies: {} });
    write(join(root, 'tools/importer/tsconfig.json'), { extends: '../../tsconfig.json' });
    const linked = linkRepos([join(root, 'apps/orders'), join(root, 'tools/importer')], {
      config: join(root, 'flowatlas.config.json'),
      mcp: false,
      dryRun: true,
      print: silent,
    });
    expect(linked.added.map((service) => [service.name, service.type])).toEqual([
      ['orders', 'nestjs'],
      ['importer', 'nestjs'],
    ]);
  });

  it('reads one whose manifest declares a dependency by that manifest, and says which it did not offer', async () => {
    const root = stubWorkspace();
    write(join(root, 'apps/search/package.json'), { name: '@shop/search', dependencies: { lodash: '^4.0.0' } });
    write(join(root, 'apps/shipping/tsconfig.json'), { compilerOptions: { strict: true } });
    mkdirSync(join(root, '.git'));
    const messages: string[] = [];
    const result = await runInit({
      dir: root,
      out: join(root, 'flowatlas.config.json'),
      yes: true,
      force: true,
      mcp: false,
      print: (message) => messages.push(message),
    });
    expect(result.config.services.map((service) => service.name)).toEqual(['catalog', 'checkout', 'orders', 'payments']);
    expect(messages).toContain(
      'Not offered: search (./apps/search), which nest-cli.json describes as an application: its own package.json declares no framework a reader reads.',
    );
    expect(messages).toContain(
      "Not offered: shipping (./apps/shipping), which nest-cli.json describes as an application: its tsconfig does not extend the workspace root's.",
    );
  });
});

describe('init, on the applications beside the ones a build tool describes (R187)', () => {
  /** The stub workspace, with a front end and a site of their own under `apps/` and a library under `libs/`. */
  const withFrontEnds = (): string => {
    const root = stubWorkspace();
    mkdirSync(join(root, '.git'));
    write(join(root, 'apps/storefront/package.json'), {
      name: 'storefront',
      scripts: { dev: 'next dev', start: 'next start' },
      dependencies: { next: '15.0.0', react: '19.0.0' },
    });
    // A nested workspace root, read as the application it is.
    write(join(root, 'apps/site/package.json'), { name: 'site', dependencies: { next: '15.0.0' } });
    writeFileSync(join(root, 'apps/site/pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
    write(join(root, 'apps/site/packages/theme/package.json'), { name: 'theme', dependencies: { react: '19.0.0' } });
    // A library the description names, and a package that gives no framework away.
    write(join(root, 'nest-cli.json'), {
      monorepo: true,
      projects: {
        ...Object.fromEntries(
          ['catalog', 'checkout', 'orders', 'payments', 'search', 'shipping'].map((app) => [app, { type: 'application', root: `apps/${app}` }]),
        ),
        money: { type: 'library', root: 'libs/money' },
      },
    });
    write(join(root, 'libs/money/package.json'), { name: 'money', dependencies: { '@nestjs/core': '^11.0.0' } });
    write(join(root, 'tools/lint-rules/package.json'), { name: 'lint-rules', dependencies: { eslint: '^9.0.0' } });
    return root;
  };

  it('offers them beside the described applications, each typed by its own manifest', () => {
    const root = withFrontEnds();
    const { candidates } = scanDirectory(root, join(root, 'flowatlas'));
    expect(candidates.map((candidate) => [candidate.name, candidate.repo, candidate.type])).toEqual([
      ['catalog', '../apps/catalog', 'nestjs'],
      ['checkout', '../apps/checkout', 'nestjs'],
      ['orders', '../apps/orders', 'nestjs'],
      ['payments', '../apps/payments', 'nestjs'],
      ['search', '../apps/search', 'nestjs'],
      ['shipping', '../apps/shipping', 'nestjs'],
      ['site', '../apps/site', 'nextjs'],
      ['storefront', '../apps/storefront', 'nextjs'],
    ]);
  });

  it('offers a described project with a manifest of its own once, under its description, with no line', () => {
    const root = withFrontEnds();
    write(join(root, 'apps/search/package.json'), { name: '@shop/search-web', dependencies: { next: '15.0.0' } });
    const { candidates, notes } = scanDirectory(root, join(root, 'flowatlas'));
    expect(candidates.filter((candidate) => candidate.absPath === join(root, 'apps/search'))).toEqual([
      expect.objectContaining({ name: 'search', type: 'nextjs' }),
    ]);
    expect(notes.some((note) => note.includes('search'))).toBe(false);
  });

  it('says why a described application with a manifest of its own is still not offered', () => {
    const root = withFrontEnds();
    write(join(root, 'apps/search/package.json'), { name: '@shop/search', dependencies: { lodash: '^4.0.0' } });
    const { candidates, notes } = scanDirectory(root, join(root, 'flowatlas'));
    expect(candidates.some((candidate) => candidate.absPath === join(root, 'apps/search'))).toBe(false);
    expect(notes).toContain(
      'Not offered: search (../apps/search), which nest-cli.json describes as an application: its own package.json declares no framework a reader reads.',
    );
  });
});

describe('build, on applications with a stub manifest of their own (R186)', () => {
  it("reads them with the root's dependencies, routes and consumers and all", async () => {
    const root = scratch();
    cpSync(FIXTURE, root, { recursive: true });
    for (const app of ['shop', 'orders']) {
      write(join(root, 'apps', app, 'package.json'), {
        name: `@shop/${app}`,
        scripts: { start: 'node dist/main.js' },
        dependencies: {},
        devDependencies: {},
      });
    }
    const built = await buildProject({ config: join(root, 'flowatlas.config.json'), builtAt: '2026-01-01T00:00:00.000Z' });
    const types = built.project.nodes.map((node) => node.type);
    expect(types.filter((type) => type === 'entry')).toHaveLength(2);
    expect(types).toContain('consumer');
    expect(types).toContain('producer');
    expect(built.project.edges.some((edge) => edge.type === 'emits')).toBe(true);
  }, 180_000);
});
