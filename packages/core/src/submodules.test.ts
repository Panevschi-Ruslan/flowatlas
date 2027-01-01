import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { manifestsWithin } from './adapters/manifest.js';
import { createProject, listRepoSources, submoduleFilesRead } from './project.js';
import { deploymentEntriesOf, giveStarts, inSubmoduleService, isApartSubmodule, isSubmoduleDir, ownEntriesOf, parseGitmodules, refusedSubmodulesOf, rememberServices, submodulePath, submodulesApartBelow, submodulesOf, submodulesSetApartBelow, submoduleStartsBelow, superprojectOf, takeAsParts, uninitialisedIn, withServices } from './submodules.js';
import { rememberStartCommands, rememberStarts } from './starts.js';
import { forgetCheckouts } from './upward-walk.js';
import { forgetWorkspaces } from './workspace.js';

const made: string[] = [];

/** A directory of files written for one test, a trailing slash for a directory. */
const tree = (files: Record<string, string>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-submodules-')));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    const at = join(dir, path);
    mkdirSync(path.endsWith('/') ? at : dirname(at), { recursive: true });
    if (!path.endsWith('/')) writeFileSync(at, text);
  }
  return dir;
};

// What whoever knows the tools says: `serve-pages` starts an application, `run` a program.
beforeEach(() => rememberStartCommands({ serves: /\bserve-pages$/, runs: /\brun\s/ }));
afterEach(() => {
  rememberStartCommands(undefined);
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  forgetCheckouts();
  forgetWorkspaces();
});

const naming = (...paths: string[]): string => paths.map((path) => `[submodule "${path}"]\n\tpath = ${path}\n\turl = ../${path}.git\n`).join('');

describe('parseGitmodules (R233)', () => {
  it('reads the paths, sorted, whatever else each section says', () => {
    expect(parseGitmodules(naming('services/web', 'services/orders'))).toEqual(['services/orders', 'services/web']);
    expect(parseGitmodules('')).toEqual([]);
  });

  it('reads quotes, escapes, comments, continued lines, CRLF and a byte order mark as git does', () => {
    const text = [
      '\uFEFF# the applications',
      '[submodule "a"] ; the first',
      '  PATH = "services/order # api"  # not part of it',
      '[Submodule "b \\"quoted\\""] path = services/web ; nor this',
      '[submodule "c"]',
      '\tpath = libs/\\',
      'common',
      '[submodule "d"]',
      '\tpath = with space  ',
    ].join('\r\n');
    expect(parseGitmodules(text)).toEqual(['libs/common', 'services/order # api', 'services/web', 'with space']);
  });

  it('takes a path from a submodule section alone, and the last one written', () => {
    expect(parseGitmodules('path = none\n[core]\n path = none\n[submodule]\n path = none\n[submodule "a"]\n path = old\n path = new\n')).toEqual(['new']);
  });

  it('passes over what does not parse, a line at a time', () => {
    const broken =
      '[submodule "a"\n path = lost\n[submodule "b"]\n path = "never closed\n url = x\n[submodule "c"]\n path = bad\\q\n<<<<<<< HEAD\n[submodule "d"]\n path = kept\n';
    expect(parseGitmodules(broken)).toEqual(['kept']);
    expect(parseGitmodules('\\\n[[[\n"')).toEqual([]);
  });

  it('refuses a path that leaves the directory, is the directory, or is inside git’s own', () => {
    const paths = ['../beside', 'services/../../beside', '/srv/beside', 'C:/work', '"\\\\\\\\host\\\\share"', '.', './', '.git/modules/a', 'a/.GIT'];
    expect(parseGitmodules(paths.map((path, index) => `[submodule "${index}"]\n path = ${path}\n`).join(''))).toEqual([]);
    expect(parseGitmodules('[submodule "a"]\n path = ./services//web/\n')).toEqual(['services/web']);
  });

  it('passes over a path with a backslash, which is no separator to git', () => {
    const paths = ['services\\\\web', '..\\\\beside', '"a\\\\..\\\\..\\\\beside"'];
    expect(parseGitmodules(paths.map((path, index) => `[submodule "${index}"]\n path = ${path}\n`).join(''))).toEqual([]);
  });
});

describe('submodulesOf (R233)', () => {
  it('names each at any depth, checked out or not, and the ones nested in one that is', () => {
    const dir = tree({
      '.git/': '',
      '.gitmodules': naming('services/orders', 'services/web', 'gone'),
      'services/orders/.git': 'gitdir: ../../.git/modules/orders\n',
      'services/orders/.gitmodules': naming('libs/money', 'libs/dates'),
      'services/orders/libs/money/index.ts': '',
      'services/orders/libs/dates/': '',
      'services/web/': '',
    });
    expect(submodulesOf(dir).map(({ path, checkedOut }) => [path, checkedOut])).toEqual([
      ['gone', false],
      ['services/orders', true],
      ['services/orders/libs/dates', false],
      ['services/orders/libs/money', true],
      ['services/web', false],
    ]);
    expect(submodulesOf(dir).find(({ path }) => path === 'services/orders/libs/dates')?.superproject).toBe(join(dir, 'services/orders'));
    expect(submodulesOf(join(dir, 'services'))).toEqual([]);
  });

  it('follows no link out of the directory', () => {
    const elsewhere = tree({ 'index.ts': '' });
    const dir = tree({ '.gitmodules': naming('linked') });
    symlinkSync(elsewhere, join(dir, 'linked'), 'dir');
    expect(submodulesOf(dir)).toEqual([]);
  });

  it('follows none back to the directory or to another submodule, and visits no directory twice', () => {
    const dir = tree({ '.gitmodules': naming('again', 'services/again/web', 'other', 'services/web'), 'services/web/index.ts': '' });
    symlinkSync(dir, join(dir, 'again'), 'dir');
    symlinkSync(join(dir, 'services'), join(dir, 'services', 'again'), 'dir');
    symlinkSync(join(dir, 'services/web'), join(dir, 'other'), 'dir');
    expect(submodulesOf(dir).map(({ path }) => path)).toEqual(['services/web']);
    // Two spellings are one directory where the file system says so.
    writeFileSync(join(dir, '.gitmodules'), naming('services/web', 'Services/web'));
    expect(submodulesOf(dir).filter(({ checkedOut }) => checkedOut)).toHaveLength(1);
  });

  it('says what it leaves out and why, at any depth', () => {
    const dir = tree({ '.gitmodules': '', 'services/web/.gitmodules': '[submodule "a"]\n path = libs\\\\a\n', 'services/web/index.ts': '' });
    writeFileSync(join(dir, '.gitmodules'), naming('services/web', 'linked', '../beside', '/srv/a', '.git/a'));
    symlinkSync(join(dir, 'services'), join(dir, 'linked'), 'dir');
    expect(refusedSubmodulesOf(dir)).toEqual([
      { path: '../beside', superproject: dir, why: 'its path is not one inside the repository' },
      { path: '.git/a', superproject: dir, why: 'its path is inside .git' },
      { path: '/srv/a', superproject: dir, why: 'its path is not one inside the repository' },
      { path: 'linked', superproject: dir, why: 'its path goes through a symbolic link' },
      { path: 'libs\\a', superproject: join(dir, 'services/web'), why: 'its path holds a backslash' },
    ]);
  });

  it('takes a path only where git could keep a submodule', () => {
    const dir = tree({ 'services/web/index.ts': '' });
    symlinkSync(join(dir, 'services'), join(dir, 'linked'), 'dir');
    expect(['./services//web/', 'services/new', '-x'].map((path) => submodulePath(dir, path))).toEqual(['services/web', 'services/new', '-x']);
    for (const path of ['linked', 'linked/new', '../beside', '/srv/beside', '.git/modules/a', '.', '']) expect(submodulePath(dir, path)).toBeUndefined();
  });
});

/** A superproject with a program of its own, an application and a library kept as submodules, and a folder a stale entry names. */
const superproject = (): string =>
  tree({
    '.git/': '',
    '.gitmodules': naming('services/orders', 'vendor/money', 'stale'),
    'package.json': '{ "name": "shop" }',
    'tsconfig.json': '{ "compilerOptions": { "module": "commonjs" } }',
    'main.ts': "import { round } from './vendor/money/src/round';\nimport { orders } from './services/orders/src/orders';\nround(orders);\n",
    'services/readme.ts': 'export {};\n',
    'services/orders/.git': 'gitdir: ../../.git/modules/orders\n',
    'services/orders/package.json': '{ "name": "orders", "scripts": { "start": "run src/main.ts" } }',
    'services/orders/src/main.ts': "import './orders';\ncreateServer().listen(1);\n",
    'services/orders/src/orders.ts': 'export const orders = 1;\n',
    'services/orders/src/unused.ts': 'export {};\n',
    'vendor/money/.git': 'gitdir: ../../.git/modules/money\n',
    'vendor/money/src/round.ts': 'export const round = (value: number): number => value;\n',
    'vendor/money/src/unused.ts': 'export {};\n',
    'stale/kept.ts': 'export {};\n',
    // A clone nobody made a submodule is code the superproject was always read with.
    'cloned/.git/': '',
    'cloned/kept.ts': 'export {};\n',
  });

describe('walks below a superproject (R233)', () => {
  it('knows a submodule from a stale entry, a clone and a plain folder', () => {
    const dir = superproject();
    expect(submodulesApartBelow(dir)).toEqual([join(dir, 'services/orders')]);
    expect(submodulesApartBelow(join(dir, 'services'))).toEqual([join(dir, 'services/orders')]);
    expect(submodulesApartBelow(join(dir, 'services/orders'))).toEqual([]);
    expect(isSubmoduleDir(join(dir, 'stale'))).toBe(false);
    expect(isSubmoduleDir(join(dir, 'cloned'))).toBe(false);
    expect(superprojectOf(join(dir, 'vendor/money'))).toBe(dir);
    expect(superprojectOf(join(dir, 'cloned'))).toBeUndefined();
    expect(ownEntriesOf(join(dir, 'services')).map((entry) => entry.name)).toEqual(['readme.ts']);
    expect(() => ownEntriesOf(join(dir, 'absent'))).toThrow();
  });

  it('lists what a library holds, and no file of an application, though an import into one still resolves', () => {
    const dir = superproject();
    const own = ['cloned/kept.ts', 'main.ts', 'services/readme.ts', 'stale/kept.ts', 'vendor/money/src/round.ts', 'vendor/money/src/unused.ts'];
    expect(listRepoSources(dir)).toEqual(own);
    const project = createProject({ rootDir: dir });
    // Resolved by the checker, not opened by the walk: the file the import names, and not the one beside it.
    const target = project.getSourceFileOrThrow(join(dir, 'main.ts')).getImportDeclarations()[1]?.getModuleSpecifierSourceFile();
    expect(target?.getFilePath().endsWith('services/orders/src/orders.ts')).toBe(true);
    expect(submoduleFilesRead(project, dir)).toEqual(['services/orders/src/orders.ts']);
    expect(project.getSourceFiles().filter((file) => file.getFilePath().endsWith('orders/src/unused.ts'))).toEqual([]);
    expect(project.getSourceFile(join(dir, 'vendor/money/src/unused.ts'))).toBeDefined();
  });

  it('stops where a tsconfig names an application, and where the workspace declares one as a member', () => {
    const dir = superproject();
    writeFileSync(join(dir, 'tsconfig.json'), '{ "include": ["services/orders/src", "stale"] }');
    expect(listRepoSources(dir)).toEqual(['stale/kept.ts']);
    writeFileSync(join(dir, 'package.json'), '{ "name": "shop", "workspaces": ["services/*"], "dependencies": { "orders": "*" } }');
    forgetWorkspaces();
    expect(listRepoSources(dir)).toEqual(['stale/kept.ts']);
  });

  it('asks a library what a service depends on, and an application nothing', () => {
    const dir = superproject();
    writeFileSync(join(dir, 'vendor/money/package.json'), '{ "name": "money", "dependencies": { "wares": "1.0.0" } }');
    expect(manifestsWithin(dir).map(({ dependencies }) => dependencies)).toEqual([{ wares: '1.0.0' }]);
  });
});

describe('which submodule is apart from the service around it (R233)', () => {
  const holding = (files: Record<string, string>): string => tree({ '.git/': '', '.gitmodules': naming('part'), 'part/.git': 'gitdir: x\n', ...files });
  const apart = (files: Record<string, string>): boolean => submodulesApartBelow(holding(files)).length > 0;

  it('is an application by what starts it, and not one that says how to import it', () => {
    expect(apart({ 'part/main.tf': '' })).toBe(false);
    expect(apart({ 'part/package.json': '{ "name": "part", "scripts": { "build": "tsc" } }' })).toBe(false);
    expect(apart({ 'part/package.json': '{ "name": "part", "scripts": { "dev": "serve-pages" } }' })).toBe(true);
    expect(apart({ 'part/package.json': '{ "name": "part", "main": "index.js", "scripts": { "dev": "serve-pages" } }' })).toBe(false);
    // A script that compiles, watches or shows, or that nobody said anything of, is no start.
    expect(apart({ 'part/package.json': '{ "name": "part", "scripts": { "dev": "compile --watch", "start": "show-parts", "serve": "serve-pages playground" } }' })).toBe(false);
    // Code that opens a server is a start where a script runs it, and else a function for whoever imports it.
    const opens = { 'part/src/index.ts': 'export const open = () => createServer(app);\n' };
    expect(apart(opens)).toBe(false);
    expect(apart({ ...opens, 'part/package.json': '{ "name": "part", "scripts": { "dev": "compile --watch" } }' })).toBe(false);
    expect(apart({ ...opens, 'part/package.json': '{ "name": "part", "scripts": { "start": "run src/index.ts" } }' })).toBe(true);
    expect(apart({ 'part/package.json': '{ "name": "part", "scripts": { "start": "run tidy.ts" } }' })).toBe(false);
    // A framework's own way to start is known once whoever reads the framework said it.
    const main = { 'part/src/main.ts': 'await Workshop.open(Shop);\n' };
    expect(apart(main)).toBe(false);
    rememberStarts('workshop', /\bWorkshop\.open\(/);
    expect(apart(main)).toBe(true);
    expect(apart({ 'part/src/index.ts': 'export const open = () => Workshop.open(Shop);\n' })).toBe(false);
    rememberStarts('workshop', /(?!)/);
  });

  it('is what the configuration says it is, both ways', () => {
    const dir = holding({ 'part/package.json': '{ "name": "part", "scripts": { "dev": "serve-pages" } }', 'part/api/index.ts': '' });
    const part = join(dir, 'part');
    const config = join(dir, 'flowatlas.config.json');
    try {
      expect(submodulesApartBelow(dir)).toEqual([part]);
      rememberServices(config, [dir], [[part, 'part']]);
      expect(submodulesApartBelow(dir)).toEqual([]);
      rememberServices(config, [dir, join(part, 'api')], [[part, 'part']]);
      expect(submodulesApartBelow(dir)).toEqual([]);
      rememberServices(config, [dir, part], [[part, 'part']]);
      expect(submodulesApartBelow(dir)).toEqual([part]);
      writeFileSync(join(part, 'package.json'), '{ "name": "part" }');
      rememberServices(config, [dir]);
      expect(submodulesApartBelow(dir)).toEqual([]);
      rememberServices(config, [dir], [[part, 'apart']]);
      expect(submodulesApartBelow(dir)).toEqual([part]);
      takeAsParts(dir, [part]);
      expect(submodulesApartBelow(dir)).toEqual([part]);
    } finally {
      takeAsParts(dir, []);
      rememberServices(config, []);
    }
  });

  it('is passed by for its code alone when it is only guessed to be an application', () => {
    const dir = holding({ 'part/package.json': '{ "name": "part", "scripts": { "dev": "serve-pages" } }' });
    const names = (list: typeof ownEntriesOf): string[] => list(dir).map((entry) => entry.name).filter((name) => name === 'part');
    const config = join(dir, 'flowatlas.config.json');
    expect([names(ownEntriesOf), names(deploymentEntriesOf), submodulesSetApartBelow(dir)]).toEqual([[], ['part'], []]);
    try {
      for (const [dirs, roles] of [[[dir, join(dir, 'part')], []], [[dir], [[join(dir, 'part'), 'apart']]]] as const) {
        rememberServices(config, dirs, roles);
        expect([names(deploymentEntriesOf), submodulesSetApartBelow(dir)]).toEqual([[], [join(dir, 'part')]]);
      }
    } finally {
      rememberServices(config, []);
    }
  });

  it('is what a comparison was told, whatever its scripts say now', () => {
    const dir = holding({ 'part/package.json': '{ "name": "part" }' });
    const before = submoduleStartsBelow(dir);
    expect(before).toEqual({ part: false });
    writeFileSync(join(dir, 'part/package.json'), '{ "name": "part", "scripts": { "dev": "serve-pages" } }');
    expect(submoduleStartsBelow(dir)).toEqual({ part: true });
    giveStarts(dir, before);
    expect(submodulesApartBelow(dir)).toEqual([]);
  });

  it('is a configured service, or one that holds one, whatever is in it', () => {
    const dir = holding({ 'part/api/index.ts': '' });
    const config = join(dir, 'flowatlas.config.json');
    try {
      rememberServices(config, [dir]);
      expect(submodulesApartBelow(dir)).toEqual([]);
      rememberServices(config, [dir, join(dir, 'part')]);
      expect(submodulesApartBelow(dir)).toEqual([join(dir, 'part')]);
      expect(inSubmoduleService(join(dir, 'part/api'))).toBe(true);
      rememberServices(config, [dir, join(dir, 'part/api')]);
      expect(isApartSubmodule(join(dir, 'part'))).toBe(true);
    } finally {
      rememberServices(config, []);
    }
    expect(withServices([join(dir, 'part')], () => isApartSubmodule(join(dir, 'part')))).toBe(true);
    expect(isApartSubmodule(join(dir, 'part'))).toBe(false);
  });

  it('is not one a framework builds into the service, though a script starts it, unless it is configured', () => {
    const dir = holding({ 'part/package.json': '{ "name": "part", "scripts": { "dev": "serve-pages" } }' });
    const part = join(dir, 'part');
    takeAsParts(dir, [part]);
    try {
      expect(isApartSubmodule(part)).toBe(false);
      expect(withServices([part], () => isApartSubmodule(part))).toBe(true);
    } finally {
      takeAsParts(dir, []);
    }
    expect(isApartSubmodule(part)).toBe(true);
  });

  it('is looked for inside a library too', () => {
    const dir = tree({
      '.git/': '',
      '.gitmodules': naming('lib'),
      'lib/.git': 'gitdir: x\n',
      'lib/.gitmodules': naming('demo'),
      'lib/index.ts': '',
      'lib/demo/.git': 'gitdir: x\n',
      'lib/demo/server.ts': 'app.listen(1);\n',
      'lib/demo/package.json': '{ "name": "demo", "scripts": { "start": "run server.ts" } }',
    });
    expect(submodulesApartBelow(dir)).toEqual([join(dir, 'lib/demo')]);
    expect(listRepoSources(dir)).toEqual(['lib/index.ts']);
  });

  it('knows a submodule that is not checked out from an empty folder', () => {
    const dir = tree({ '.git/': '', '.gitmodules': naming('gone'), 'gone/': '', 'empty/': '' });
    expect(uninitialisedIn(join(dir, 'gone'))).toBe(dir);
    expect(uninitialisedIn(join(dir, 'empty'))).toBeUndefined();
    expect(uninitialisedIn(join(dir, 'absent'))).toBeUndefined();
  });
});
