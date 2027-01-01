import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { checkChangeAnswer, verdictOf } from '@flowatlas/mcp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SarifLog } from '../sarif/types.js';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { runDiff } from './diff.js';
import { CLIENT, CONTROLLER, makeCrossings, type Crossings } from './test-crossings.js';

/** What git ends with in place of saying what it ignores. */
const git = vi.hoisted(() => ({ fails: undefined as { status: number | null } | undefined }));
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>();
  const execFileSync = ((...[file, args, options]: Parameters<typeof actual.execFileSync>) => {
    if (git.fails !== undefined && args?.includes('check-ignore') === true) throw Object.assign(new Error('git'), git.fails);
    return actual.execFileSync(file, args, options);
  }) as typeof actual.execFileSync;
  return { ...actual, execFileSync };
});

/**
 * What a comparison with a commit has on neither side (R261): a file git
 * ignores, one of another repository, a declaration file, a settings file.
 * Each is named, and where it is not what the build read no answer is `safe`.
 */
let project: Crossings;
let controller: string;
let configured: string;
const at = (path: string): string => join(project.root, path);
const write = (path: string, text: string): void => {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
};
const ignore = (repo: string, rules: string): void => writeFileSync(at(`${repo}/.git/info/exclude`), rules);
const build = (options: Parameters<typeof buildProject>[0] = {}): ReturnType<typeof buildProject> => buildProject({ config: project.config, ...options });

interface Said {
  verdict: string;
  because: string;
  /** What was not checked, each a line. */
  left: string[];
}
const askIn = async (config: string, base?: string): Promise<Said> => {
  const answer = checkChangeAnswer(await checkWorkingTree(loadConfig(config), base === undefined ? {} : { base }), { maxNodes: 10 }) as { verdict: string; because: string[]; left?: string[] };
  return { verdict: answer.verdict, because: answer.because.join('\n'), left: answer.left ?? [] };
};
const ask = (base?: string): Promise<Said> => askIn(project.config, base);
const NOT_SINCE = 'it is not what it was since the last build';
const AS_READ = /It is as the last build read it, but a build made after a change took it in/;

const ARCHIVE = 'catalog-api/src/items/archive';
/** The body of the archive route, whose sender is another service, in a file of its own. */
const bodyOf = (isMore: boolean): string => {
  const from = controller.indexOf('interface ArchiveBody');
  const body = controller.slice(from, controller.indexOf('}', from) + 1);
  return `export ${isMore ? body.replace('reason: string;', 'reason: string;\n  by: string;') : body}\n`;
};
/** Commits the controller with that type imported in place of written there. */
const importBody = (specifier: string): void => {
  const from = controller.indexOf('interface ArchiveBody');
  writeFileSync(at(CONTROLLER), `import type { ArchiveBody } from '${specifier}';\n${controller.slice(0, from)}${controller.slice(controller.indexOf('}', from) + 1)}`);
  project.git('catalog-api', 'commit', '-qam', 'type apart');
};
const TAKE = 'storefront/src/take.client.ts';
const addClient = (route: string): void => {
  const text = readFileSync(at(CLIENT), 'utf8');
  const call = `  async take(id: string, count: number): Promise<void> {\n    await firstValueFrom(this.http.post(\`\${this.config.get('CATALOG_API_URL')}/items/\${id}/${route}\`, { count }));\n  }\n`;
  write(TAKE, `${text.slice(0, text.indexOf('  async items')).replace('CatalogClient', 'TakeClient')}${call}}\n`);
};

beforeAll(async () => {
  project = makeCrossings('unseen');
  controller = readFileSync(at(CONTROLLER), 'utf8');
  configured = readFileSync(project.config, 'utf8');
  await build();
  cpSync(at('.flowatlas'), at('kept'), { recursive: true });
}, 180_000);
beforeEach(() => cpSync(at('kept'), at('.flowatlas'), { recursive: true, force: true }));
afterEach(() => {
  git.fails = undefined;
  for (const repo of ['catalog-api', 'storefront']) {
    project.git(repo, 'reset', '-q', '--hard', 'v1');
    ignore(repo, '');
    project.git(repo, 'clean', '-qfd');
  }
  writeFileSync(project.config, configured);
  rmSync(at('kit'), { recursive: true, force: true });
});
afterAll(() => project.remove());

describe('a file git ignores, with check-change --base (R261)', { timeout: 240_000 }, () => {
  it('is named where another file of the service was committed since the build', async () => {
    ignore('storefront', 'take.client.ts\n');
    addClient('grab');
    // One the build read: with it changed a plan looks at no other file.
    writeFileSync(at(CLIENT), `${readFileSync(at(CLIENT), 'utf8')}\nexport const later = 1;\n`);
    project.git('storefront', 'commit', '-qam', 'later');
    const { verdict, because } = await ask('HEAD');
    expect(verdict).toBe('unknown');
    expect(because).toContain(`storefront: git ignores src/take.client.ts, which HEAD does not have, so what changed there since HEAD is not in this answer: ${NOT_SINCE}`);
    rmSync(at(TAKE));
    expect(await ask('HEAD')).toMatchObject({ verdict: 'safe', left: [] });
  });

  it('is named in a Python service as well', async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'flowatlas-unseen-')));
    try {
      const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' });
      const main = (route: string): string => `from fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get("/${route}")\ndef ${route}():\n    return []\n`;
      git('init', '-q', '-b', 'main');
      writeFileSync(join(root, 'main.py'), main('items'));
      writeFileSync(join(root, 'requirements.txt'), 'fastapi\n');
      writeFileSync(join(root, '.git/info/exclude'), '.flowatlas/\nlocal_*.py\nflowatlas.config.json\n');
      const config = join(root, 'flowatlas.config.json');
      writeFileSync(config, JSON.stringify({ services: [{ name: 'catalog', repo: '.', type: 'fastapi' }], output: '.flowatlas' }));
      git('add', '-A');
      git('commit', '-qm', 'one');
      await buildProject({ config });
      writeFileSync(join(root, 'local_stock.py'), main('stock'));
      writeFileSync(join(root, 'main.py'), `${main('items')}\n\nLATER = 1\n`);
      git('commit', '-qam', 'two');
      const { verdict, because } = await askIn(config, 'HEAD');
      expect(verdict).toBe('unknown');
      expect(because).toContain(`catalog: git ignores local_stock.py, which HEAD does not have, so what changed there since HEAD is not in this answer: ${NOT_SINCE}`);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  // Git composes names on macOS alone; what is asked of it is tested on every system in git-names.test.ts.
  it.runIf(process.platform === 'darwin')('is named where the disk keeps its name as a letter and a mark, and the rule does not', async () => {
    const file = 'src/cafe\u0301.client.ts';
    ignore('storefront', 'caf\u00e9.client.ts\n');
    addClient('take');
    renameSync(at(TAKE), at(`storefront/${file}`));
    await build();
    expect((await ask('HEAD')).left.join('\n')).toContain(`git ignores ${file}, which HEAD does not have`);
    addClient('grab');
    renameSync(at(TAKE), at(`storefront/${file}`));
    const { verdict, because } = await ask('HEAD');
    expect(verdict).toBe('unknown');
    expect(because).toContain(`storefront: git ignores ${file}, which HEAD does not have, so what changed there since HEAD is not in this answer: ${NOT_SINCE}`);
  });

  it('is one file and not a changed one where an import spells it in other letters, on a disk that takes them', async (context) => {
    if (!existsSync(at('STOREFRONT'))) context.skip('this disk tells the two names apart, so the import leads nowhere');
    ignore('storefront', 'kind.ts\n');
    write('storefront/src/made/kind.ts', 'export type Kind = string;\n');
    write('storefront/src/uses.ts', "import type { Kind } from './Made/kind';\nexport const kind = (it: Kind): Kind => it;\n");
    await build();
    const same = await ask('HEAD');
    expect(same.verdict).toBe('safe');
    expect(same.left.join('\n')).toMatch(/git ignores src\/made\/kind\.ts, which HEAD does not have.*It is as the last build read it/);
    write('storefront/src/made/kind.ts', 'export type Kind = number;\n');
    const { verdict, because } = await ask('HEAD');
    expect(verdict).toBe('unknown');
    expect(because).toContain(`git ignores src/made/kind.ts, which HEAD does not have, so what changed there since HEAD is not in this answer: ${NOT_SINCE}`);
  });

  it('is compared and not named where the base has it, and git ignores it since', async () => {
    addClient('take');
    project.git('storefront', 'add', '-A');
    project.git('storefront', 'commit', '-qm', 'kept');
    project.git('storefront', 'tag', '-f', 'then');
    for (const repo of ['catalog-api', 'alerts-bot']) project.git(repo, 'tag', '-f', 'then');
    ignore('storefront', 'take.client.ts\n');
    project.git('storefront', 'rm', '-q', '--cached', 'src/take.client.ts');
    project.git('storefront', 'commit', '-qm', 'no more');
    await build();
    expect(await ask('then')).toMatchObject({ verdict: 'safe', left: [] });
    // The call of it is gone from the base's side to a route there is none of.
    addClient('grab');
    const { because, verdict } = await ask('then');
    expect(verdict).not.toBe('safe');
    expect(because).not.toContain('git ignores');
    // Against the commit that has it no more it is one no commit read has.
    expect((await ask('HEAD')).because).toContain('git ignores src/take.client.ts, which HEAD does not have');
  });
});

describe('a declaration file of a service (R261)', { timeout: 240_000 }, () => {
  const file = `${ARCHIVE}.d.ts`;

  it.each([
    ['git tracks', false],
    ['git ignores', true],
  ])('that %s and whose type an import uses, is a break where it changed', async (_how, isIgnored) => {
    write(file, bodyOf(false));
    if (isIgnored) ignore('catalog-api', '*.d.ts\n');
    else project.git('catalog-api', 'add', '-A');
    importBody('./archive');
    await build();
    expect((await ask()).verdict).toBe('safe');
    const asBuilt = await ask('HEAD');
    expect(asBuilt.verdict).toBe('safe');
    if (isIgnored) expect(asBuilt.left).toEqual([expect.stringMatching(AS_READ)]);
    else expect(asBuilt.left).toEqual([]);

    writeFileSync(at(file), bodyOf(true));
    expect(await ask()).toMatchObject({ verdict: 'unsafe', left: [] });
    expect((await ask('HEAD')).verdict).toBe(isIgnored ? 'unknown' : 'unsafe');
    // The same with another file of the service committed.
    writeFileSync(at(CONTROLLER), `${readFileSync(at(CONTROLLER), 'utf8')}\nexport const later = 1;\n`);
    project.git('catalog-api', 'commit', '-qm', 'later', 'src/items/items.controller.ts');
    expect((await ask('HEAD')).verdict).toBe(isIgnored ? 'unknown' : 'unsafe');

    rmSync(at(file));
    expect((await ask('HEAD')).verdict).not.toBe('safe');
  });

  const graph = (): unknown => ({ ...(JSON.parse(readFileSync(at('.flowatlas/project-graph.json'), 'utf8')) as object), builtAt: '' });
  it('makes the next build read the service again where it changed, went or came, as a build of everything would', async () => {
    write(file, bodyOf(false));
    importBody('./archive');
    await build();
    for (const [change, reason] of [
      [() => writeFileSync(at(file), bodyOf(true)), 'src/items/archive.d.ts changed'],
      [() => rmSync(at(file)), 'src/items/archive.d.ts changed'],
      [() => writeFileSync(at(file), bodyOf(false)), 'declaration file src/items/archive.d.ts added'],
    ] as const) {
      const before = graph();
      change();
      expect((await build()).plan['catalog-api']).toMatchObject({ mode: 'full', reason });
      const next = graph();
      expect(next).not.toEqual(before);
      await build({ cache: false });
      expect(next).toEqual(graph());
      expect((await build()).plan['catalog-api']).toMatchObject({ mode: 'skip' });
    }
  });

  it('is not named where nothing led to it when it was built, changed or not', async () => {
    ignore('catalog-api', '*.d.ts\n');
    write('catalog-api/src/env.d.ts', 'interface Env { a: string }\n');
    await build();
    expect(await ask('HEAD')).toMatchObject({ verdict: 'safe', left: [] });
    write('catalog-api/src/env.d.ts', 'interface Env { b: string }\n');
    expect(await ask('HEAD')).toMatchObject({ verdict: 'safe', left: [] });
    // One that is new may be what an import leads to now.
    write('catalog-api/src/late.d.ts', 'interface Late { a: string }\n');
    expect((await ask('HEAD')).because).toContain('git ignores src/late.d.ts');
    // Of more than one it says so.
    ignore('storefront', 'local-*\n');
    for (const name of ['a', 'b']) write(`storefront/src/local-${name}.ts`, 'export {};\n');
    await build();
    expect((await ask('HEAD')).left.join('\n')).toMatch(/src\/local-a\.ts and src\/local-b\.ts, .*They are as the last build read them, but a build made after a change took them in/);
  });
});

describe('a file outside the repository of a service (R261)', { timeout: 240_000 }, () => {
  const file = 'kit/src/archive.ts';
  const said = 'catalog-api: it reads ../kit/src/archive.ts, which is outside its own repository, so what changed there since HEAD is not in this answer';

  it.each(['ignored there', 'tracked there', 'in no repository'])('is named, and is not safe where it changed since the build: %s', async (kind) => {
    write(file, bodyOf(false));
    importBody('../../../kit/src/archive');
    const inKit = (...args: string[]): void => void execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: at('kit'), stdio: 'pipe' });
    if (kind !== 'in no repository') {
      inKit('init', '-q', '-b', 'main');
      if (kind === 'ignored there') ignore('kit', 'archive.ts\n');
      inKit('add', '-A');
      inKit('commit', '-q', '--allow-empty', '-m', 'one');
    }
    await build();
    const asBuilt = await ask('HEAD');
    expect(asBuilt.verdict).toBe('safe');
    expect(asBuilt.left).toEqual([expect.stringContaining(said)]);
    expect(asBuilt.left[0]).toMatch(AS_READ);

    writeFileSync(at(file), bodyOf(true));
    expect((await ask()).verdict).toBe('unsafe');
    if (kind === 'tracked there') inKit('commit', '-qam', 'two');
    const changed = await ask('HEAD');
    expect(changed.verdict).toBe('unknown');
    expect(changed.because).toContain(`${said}: ${NOT_SINCE}`);
  });
});

describe('a file a service reads through a link, with check-change --base (R261)', { timeout: 240_000 }, () => {
  const isWindows = process.platform === 'win32';
  const link = (to: string, path: string): void => symlinkSync(to, at(path), 'junction');
  const LINK = 'catalog-api/src/items/linked';
  const commit = (repo: string): void => {
    project.git(repo, 'add', '-A');
    project.git(repo, 'commit', '-qm', 'linked');
  };
  const wordsOf = async (base?: string): Promise<{ verdict: string; said: string }> => {
    const { verdict, because, left } = await ask(base);
    return { verdict, said: [because, ...left].join('\n') };
  };

  it('spoils no answer about the others: one git ignores that changed is named, and not safe', async () => {
    write('kit/note.ts', 'export type Note = string;\n');
    link(at('kit'), 'storefront/src/linked');
    write('storefront/src/uses.ts', "import type { Note } from './linked/note';\nexport const note = (text: Note): Note => text;\n");
    ignore('storefront', 'take.client.ts\n');
    addClient('take');
    commit('storefront');
    await build();
    const asBuilt = await ask('HEAD');
    expect(asBuilt.verdict).toBe('safe');
    expect(asBuilt.left).toEqual([expect.stringMatching(/git ignores src\/take\.client\.ts,/), expect.stringMatching(/it reads src\/linked\/note\.ts, which is outside its own repository/)]);
    addClient('grab');
    expect((await ask()).verdict).toBe('unsafe');
    const { verdict, because } = await ask('HEAD');
    expect(verdict).toBe('unknown');
    expect(because).toContain(`git ignores src/take.client.ts, which HEAD does not have, so what changed there since HEAD is not in this answer: ${NOT_SINCE}`);
  });

  const OUTSIDE = 'which is outside its own repository';
  const FOLLOWED = 'through a link that leads here from HEAD as well';
  it.each<[how: string, to: string, isFull: boolean, isFile: boolean, said: string | undefined]>([
    ['a folder outside, by a full path', 'kit', true, false, OUTSIDE],
    ['a folder of the repository, by a full path', 'catalog-api/src/shared', true, false, FOLLOWED],
    ['a folder outside', 'kit', false, false, OUTSIDE],
    ['a file outside', 'kit', false, true, OUTSIDE],
    ['a file of the repository, by a full path', 'catalog-api/src/shared', true, true, FOLLOWED],
    // Here both sides have the file of their own.
    ['a folder of the repository', 'catalog-api/src/shared', false, false, undefined],
    ['a file of the repository', 'catalog-api/src/shared', false, true, undefined],
  ])('is not safe where it changed: %s', async (_how, to, isFull, isFile, said) => {
    // Windows makes for anybody only a link to a folder by a full path.
    if (isWindows && (isFile || !isFull)) return;
    const [target, place] = isFile ? [`${to}/archive.ts`, `${LINK}.ts`] : [to, LINK];
    write(`${to}/archive.ts`, bodyOf(false));
    link(isFull ? at(target) : relative(dirname(at(place)), at(target)), place);
    importBody(isFile ? './linked' : './linked/archive');
    commit('catalog-api');
    await build();
    const file = isFile ? 'src/items/linked.ts' : 'src/items/linked/archive.ts';
    const asBuilt = await wordsOf('HEAD');
    expect(asBuilt.verdict).toBe('safe');
    if (said === undefined) expect(asBuilt.said).not.toContain('linked');
    else expect(asBuilt.said).toContain(`it reads ${file}, ${said}`);

    writeFileSync(at(`${to}/archive.ts`), bodyOf(true));
    expect((await ask()).verdict).toBe('unsafe');
    const changed = await wordsOf('HEAD');
    expect(changed.verdict).toBe(said === undefined ? 'unsafe' : 'unknown');
    if (said !== undefined) expect(changed.said).toContain(`it reads ${file}, ${said}, so what changed there since HEAD is not in this answer: ${NOT_SINCE}`);
    if (isFile) return;
    rmSync(at(to), { recursive: true });
    expect((await ask('HEAD')).verdict).toBe('unknown');
    // It leads to itself.
    unlinkSync(at(LINK));
    link(isWindows ? at(LINK) : 'linked', LINK);
    expect((await ask('HEAD')).verdict).toBe('unknown');
  });
});

describe('git that does not say what it ignores (R261)', { timeout: 240_000 }, () => {
  it.each([
    ['is not there', null],
    ['fails', 128],
  ])('leads to no safe answer where git %s and a file is not what the build read', async (_how, status) => {
    ignore('storefront', '*.client.ts\n.env*\n');
    addClient('take');
    write('storefront/.env.development','CATALOG_API_URL=http://catalog-api:4000\n');
    await build();
    git.fails = { status };
    const asBuilt = await ask('HEAD');
    expect(asBuilt.verdict).toBe('safe');
    expect(asBuilt.left.join('\n')).toMatch(/storefront: git did not say whether it ignores .*, which HEAD may not have, .*They are as the last build read them/);
    addClient('grab');
    const { verdict, because } = await ask('HEAD');
    expect(verdict).toBe('unknown');
    expect(because).toContain(`git did not say whether it ignores src/take.client.ts, which HEAD may not have, so what changed there since HEAD is not in this answer: ${NOT_SINCE}`);
    addClient('take');
    write('storefront/.env.development', 'CATALOG_API_URL=http://stores.example.com\n');
    const settings = await ask('HEAD');
    expect(settings.verdict).toBe('unknown');
    expect(settings.because).toContain('git did not say whether it ignores the settings in .env.development,');
    // A diff takes silence for no answer as well.
    const { report } = await runDiff('HEAD', undefined, { config: project.config }, { out: () => undefined, err: () => undefined, tty: false });
    expect(report.warnings.flatMap(({ reason, message }) => (reason === 'ignored-files-read' ? [message] : []))).toEqual(['storefront: git did not say whether it ignores src/take.client.ts, and the base may not have it, so what is in it may be new in this comparison alone']);
  });
});

describe('a settings file git ignores (R261)', { timeout: 240_000 }, () => {
  const file = 'storefront/.env.development';
  const said = 'storefront: git ignores the settings in .env.development, which HEAD does not have';

  it('is counted in one line for all of them as built, with its path in JSON alone', async () => {
    for (const repo of ['storefront', 'catalog-api']) {
      ignore(repo, '.env*\n');
      write(`${repo}/.env`, 'CATALOG_API_URL=http://catalog-api:4000\n');
    }
    write(file, 'CATALOG_API_URL=http://catalog-api:4000\n');
    await build();
    const check = await checkWorkingTree(loadConfig(project.config), { base: 'HEAD' });
    const answer = checkChangeAnswer(check, { maxNodes: 10 }) as { verdict: string; left: string[]; settingsNotCompared: unknown };
    expect(answer.verdict).toBe('safe');
    expect(answer.left).toEqual(['unchecked: 3 settings files of 2 services not compared with HEAD: what is read from them is as at the last build']);
    expect(answer.settingsNotCompared).toEqual({ 'catalog-api': ['.env'], storefront: ['.env', '.env.development'] });
  });

  it('is named by its path, and is not safe where a setting changed or it is gone', async () => {
    ignore('storefront', '.env.development\n');
    write(file, 'CATALOG_API_URL=http://catalog-api:4000\n');
    await build();
    expect(await ask('HEAD')).toMatchObject({ verdict: 'safe', left: ['unchecked: 1 settings file of 1 service not compared with HEAD: what is read from it is as at the last build'] });

    write(file, 'CATALOG_API_URL=http://stores.example.com\n');
    for (const change of [() => undefined, () => rmSync(at(file))]) {
      change();
      const { verdict, because, left } = await ask('HEAD');
      expect(verdict).toBe('unknown');
      expect(because).toContain(`${said}, so what changed there since HEAD is not in this answer: ${NOT_SINCE}`);
      expect([because, ...left].join('\n')).not.toMatch(/stores\.example|4000/);
    }
  });

  it('is not named where the configuration has none read', async () => {
    ignore('storefront', '.env.development\n');
    write(file, 'CATALOG_API_URL=http://catalog-api:4000\n');
    writeFileSync(project.config, JSON.stringify({ ...(JSON.parse(configured) as object), settingFiles: { read: false } }));
    await build();
    expect(await ask('HEAD')).toMatchObject({ verdict: 'safe', left: [] });
  });
});

describe('the files git ignores in a diff with the working tree (R261)', { timeout: 240_000 }, () => {
  const diff = async (head?: string, format?: string): Promise<Awaited<ReturnType<typeof runDiff>> & { said: string[] }> => {
    const run = await runDiff('HEAD', head, { config: project.config, failOnContractBreak: true, failOnBrokenCall: true, ...(format === undefined ? {} : { format }) }, { out: () => undefined, err: () => undefined, tty: false });
    return { ...run, said: run.report.warnings.flatMap(({ reason, message }) => (reason === 'ignored-files-read' ? [message] : [])) };
  };

  it('are named, three and how many more, and change no verdict and no exit code', async () => {
    const before = await diff();
    expect(before.said).toEqual([]);
    ignore('storefront', 'local-*\n');
    for (const name of ['a.ts', 'b.ts', 'c.d.ts', 'd.ts', 'e.ts']) write(`storefront/src/local-${name}`, 'export {};\n');
    const after = await diff();
    expect(after.said).toEqual(['storefront: git ignores src/local-a.ts, src/local-b.ts, src/local-c.d.ts and 2 more, which the working tree has and the base does not, so everything in them is new in this comparison']);
    expect([after.exitCode, verdictOf(after.report).verdict]).toEqual([before.exitCode, verdictOf(before.report).verdict]);
    for (const format of ['markdown', 'comment']) expect((await diff(undefined, format)).text).toMatch(/git ignores src\/local-a\.ts, .* is new in this comparison\. What changed there since/);
    // Neither side is the working tree.
    expect((await diff('HEAD')).said).toEqual([]);
    const log = JSON.parse((await diff(undefined, 'sarif')).text) as SarifLog;
    expect(JSON.stringify(log.runs[0]?.invocations)).toContain('git ignores src/local-a.ts');
  });

  it('are not named where the base has them', async () => {
    addClient('take');
    project.git('storefront', 'add', '-A');
    project.git('storefront', 'commit', '-qm', 'kept');
    ignore('storefront', 'take.client.ts\n');
    project.git('storefront', 'rm', '-q', '--cached', 'src/take.client.ts');
    expect(existsSync(at(TAKE))).toBe(true);
    expect((await diff()).said).toEqual([]);
  });
});
