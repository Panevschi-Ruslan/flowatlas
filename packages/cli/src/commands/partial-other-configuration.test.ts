import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, readFreshness, unreadByService } from '@flowatlas/core';
import { checkChangeAnswer } from '@flowatlas/mcp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { GIVER_EDITS, makeCrossings, SERVICE, type Crossings } from './test-crossings.js';

/**
 * R261: a build of some services leaves the others as they were read, whatever
 * became of the configuration and of their files, and the next build and the
 * verdict both know it.
 */
let project: Crossings;
let configured: string;
const at = (path: string): string => join(project.root, path);
const text = (path: string): string => readFileSync(at(path), 'utf8');

const configure = (isBusRead: boolean, more: Record<string, unknown> = { packageSources: false }): void => {
  const { adapters, ...rest } = JSON.parse(configured) as Record<string, unknown>;
  writeFileSync(project.config, JSON.stringify({ ...rest, ...more, ...(isBusRead ? { adapters } : {}) }));
};
type Built = Awaited<ReturnType<typeof buildProject>>;
const build = (options: Parameters<typeof buildProject>[0] = {}): Promise<Built> => buildProject({ config: project.config, ...options });
const readAgain = ({ plan }: Built): Record<string, string> => Object.fromEntries(Object.entries(plan).flatMap(([name, { mode, reason }]) => (mode === 'skip' ? [] : [[name, reason]])));
const publishers = ({ project: graph }: Built): number => graph.edges.filter(({ type }) => type === 'emits').length;
const check = async (base?: string): Promise<{ verdict: string; said: string[]; readAsNow: string[] | undefined }> => {
  const change = await checkWorkingTree(loadConfig(project.config), base === undefined ? {} : { base });
  const { verdict, because = [] } = checkChangeAnswer(change, { maxNodes: 50 }) as { verdict: string; because?: string[] };
  return { verdict, said: because.filter((each) => each.includes('configuration')), readAsNow: change.readAsNow };
};
const REASON = 'read under another configuration';
const line = (who: string): string =>
  `in the base, ${who} read under another configuration than the one here, so what differs may be what each configuration has read and not the code, and what the base alone has is not compared rather than fixed; to compare without that: flowatlas check-change --base <ref>, with the commit the change starts from; or flowatlas build. A build takes in what is in the working tree now, so changes not yet checked are no longer seen as changes after it`;

beforeAll(() => {
  project = makeCrossings('partial-configuration');
  configured = readFileSync(project.config, 'utf8');
});
afterEach(() => {
  project.reset();
  rmSync(at('.flowatlas'), { recursive: true, force: true });
});
afterAll(() => project.remove());

describe('a build of some services after the configuration changed (R261)', { timeout: 240_000 }, () => {
  it.each([
    ['with no package sources', { packageSources: false }],
    ['with the package sources of the project', {}],
  ])('has the next build read the others again, and only those, %s', async (_name, more) => {
    configure(false, more);
    expect(publishers(await build())).toBe(0);
    configure(true, more);
    expect(publishers(await build({ service: ['alerts-bot'] }))).toBe(0);
    await build({ service: ['storefront'] });

    const whole = await build();
    expect(readAgain(whole)).toEqual({ 'catalog-api': REASON });
    expect(publishers(whole)).toBeGreaterThan(0);
    expect(readAgain(await build())).toEqual({});
  });

  it('has no verdict safe on them until then, and names them with the command', async () => {
    configure(false);
    await build();
    configure(true);
    await build({ service: ['alerts-bot'] });
    expect(await check()).toMatchObject({ verdict: 'unknown', said: [line('catalog-api and storefront were')] });
    GIVER_EDITS['an event field renamed'](project.swap);
    expect(await check()).toMatchObject({ verdict: 'unknown', said: [line('catalog-api and storefront were')] });
    project.reset();
    await build();
    expect(await check()).toMatchObject({ verdict: 'safe', said: [] });
    GIVER_EDITS['an event field renamed'](project.swap);
    expect(await check()).toMatchObject({ verdict: 'unsafe', said: [] });
  });

  it('reads them as they are now for a comparison with a ref', async () => {
    configure(false);
    await build();
    configure(true);
    await build({ service: ['alerts-bot'] });
    project.swap(SERVICE, 'return id;', "console.log('found'); return id;");
    expect(await check('v1')).toEqual({ verdict: 'safe', said: [], readAsNow: ['storefront'] });
  });

  it('writes for each what it was read under beside how its files were chosen then (R254)', async () => {
    const { services } = JSON.parse(configured) as { services: { name: string }[] };
    const choosing = (directory: string): void => configure(true, { services: services.map((service) => (service.name === 'catalog-api' ? { ...service, readTestDirectories: [directory] } : service)) });
    const written = () => {
      const { services: read } = readFreshness(at('.flowatlas/graph.db'))!;
      return Object.entries(read).map(([name, { select, readUnder }]) => [name, select?.readTestDirectories, readUnder === undefined ? 'this' : 'another']);
    };
    choosing('src/e2e');
    await build();
    choosing('src/spec');
    await build({ service: ['alerts-bot'] });
    expect(written()).toEqual(expect.arrayContaining([['catalog-api', ['src/e2e'], 'another'], ['storefront', undefined, 'another'], ['alerts-bot', undefined, 'this']]));
    await build();
    expect(written()).toEqual(expect.arrayContaining([['catalog-api', ['src/spec'], 'this'], ['storefront', undefined, 'this'], ['alerts-bot', undefined, 'this']]));
  });

  it('marks what was read in between where the configuration is put back', async () => {
    configure(true);
    await build();
    configure(false);
    await build({ service: ['catalog-api'] });
    configure(true);
    await build({ service: ['alerts-bot'] });
    expect(await check()).toMatchObject({ verdict: 'unknown', said: [line('catalog-api was')] });
    expect(readAgain(await build())).toEqual({ 'catalog-api': REASON });
  });
});

describe('a build of some services after a file of another changed (R261)', { timeout: 240_000 }, () => {
  const TSCONFIG = 'storefront/tsconfig.json';
  const MANIFEST = 'storefront/package.json';
  it.each<[name: string, change: () => void, reason: string]>([
    ['its tsconfig', () => writeFileSync(at(TSCONFIG), `${text(TSCONFIG)}\n`), 'tsconfig changed'],
    ['its package.json', () => writeFileSync(at(MANIFEST), `${text(MANIFEST)}\n`), 'package.json changed'],
  ])('leaves it to the next build to see: %s', async (_name, change, reason) => {
    configure(true);
    await build();
    change();
    await build({ service: ['alerts-bot'] });
    expect(readAgain(await build())).toEqual({ storefront: reason });
    expect(readAgain(await build())).toEqual({});
  });

  const SHAPES = 'shapes';
  const shape = (field: string): void => {
    mkdirSync(at(SHAPES), { recursive: true });
    writeFileSync(at(`${SHAPES}/kit.d.ts`), `declare module 'kit' {\n  export interface Kit {\n    ${field}: string;\n  }\n}\n`);
  };
  it.each<[name: string, change: () => void, reason: string, undo: () => void]>([
    [
      'the adapters its packages ask for',
      () => project.swap(MANIFEST, '"rxjs"', '"@nestjs/bullmq": "^11.0.0",\n    "rxjs"'),
      'adapters changed',
      () => {},
    ],
    [
      'a submodule that is not checked out',
      () => {
        writeFileSync(at('storefront/.gitmodules'), '[submodule "kit"]\n\tpath = src/kit\n\turl = https://example.com/kit.git\n');
        project.git('storefront', 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},src/kit`);
      },
      'submodules changed',
      () => {
        project.git('storefront', 'update-index', '--force-remove', 'src/kit');
        rmSync(at('storefront/.gitmodules'));
      },
    ],
    ['its install', () => writeFileSync(at('storefront/package-lock.json'), '{"lockfileVersion":3}\n'), 'package-lock.json appeared', () => rmSync(at('storefront/package-lock.json'))],
    ['what stands in for a package', () => shape('size'), 'stand-ins changed: shape file shapes/kit.d.ts changed', () => {}],
  ])('leaves it to the next build to see: %s', async (_name, change, reason, undo) => {
    shape('name');
    configure(true, { packageSources: false, shapes: ['shapes/*.d.ts'] });
    await build();
    try {
      change();
      await build({ service: ['alerts-bot'] });
      expect(readAgain(await build())['storefront']).toBe(reason);
      expect(readAgain(await build())).toEqual({});
    } finally {
      undo();
      rmSync(at(SHAPES), { recursive: true });
    }
  });

  it('still says that a file was added since the service was read', async () => {
    configure(true);
    await build();
    writeFileSync(at('storefront/src/added.ts'), 'export const added = 1;\n');
    const unread = (): unknown => unreadByService(readFreshness(at('.flowatlas/graph.db')));
    const added = [{ service: 'storefront', files: ['src/added.ts'], dirsLeft: 0 }];
    try {
      expect(unread()).toEqual(added);
      await build({ service: ['alerts-bot'] });
      expect(unread()).toEqual(added);
      await build();
      expect(unread()).toEqual([]);
    } finally {
      rmSync(at('storefront/src/added.ts'));
    }
  });

  it('keeps what a service was read from where the configuration changed as well', async () => {
    configure(false);
    await build();
    const before = JSON.parse(text('.flowatlas/cache.json')) as { repos: Record<string, { files: unknown }> };
    configure(true);
    project.swap(SERVICE, 'return id;', "console.log('found'); return id;");
    await build({ service: ['alerts-bot'] });
    const after = JSON.parse(text('.flowatlas/cache.json')) as typeof before;
    expect(after.repos['catalog-api']?.files).toEqual(before.repos['catalog-api']?.files);
  });

  it('writes the same as before where nothing changed', async () => {
    configure(true);
    await build({ builtAt: '2026-01-01T00:00:00.000Z' });
    const kept = [text('.flowatlas/cache.json'), text('.flowatlas/project-graph.json')];
    const { surveyedAt: _first, ...inputs } = (JSON.parse(text('.flowatlas/freshness.json')) as { inputs: Record<string, unknown> }).inputs;
    await build({ builtAt: '2026-01-01T00:00:00.000Z', service: ['alerts-bot'] });
    expect([text('.flowatlas/cache.json'), text('.flowatlas/project-graph.json')]).toEqual(kept);
    expect((JSON.parse(text('.flowatlas/freshness.json')) as { inputs: unknown }).inputs).toEqual(inputs);
  });
});
