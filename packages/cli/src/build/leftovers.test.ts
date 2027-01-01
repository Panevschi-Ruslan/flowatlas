import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildJson, buildProject, summariseBuild } from '../commands/build.js';
import { BUILD_STAMP } from '../version.js';
import { hashGraphFile } from './incremental.js';
import { cleanLeftovers, LEFTOVERS_FILE, notCleanedLine } from './leftovers.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-leftovers-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const OLD = 'http://shop:hush@orders.example.test/items';
const NOW = 'http://orders.example.test/items';
const asWritten = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const DOCTOR = asWritten({ doctorFormatVersion: 2, said: OLD });

let made = 0;
/** A folder with these files in it. */
const folder = (files: Record<string, string>): string => {
  const dir = join(scratch, String((made += 1)));
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};
const read = (...path: string[]): string => readFileSync(join(...path), 'utf8');
const isWindows = process.platform === 'win32';
/** Whether a file is open to whom it was; Windows keeps no such thing. */
const isStill = (path: string, mode: number): boolean => isWindows || (statSync(path).mode & 0o777) === mode;
const commit = (sha: string, over: object = {}): Record<string, string> => ({
  [`cache/${sha}/meta.json`]: asWritten({ service: 'shop', sha, schemaVersion: 8, flowatlasVersion: '0.8.0', ...over }),
  [`cache/${sha}/graph.json`]: asWritten({ schemaVersion: 8, nodes: [], edges: [], said: OLD }),
});

describe('what an earlier version left in the output directory (R249)', () => {
  it.each([
    ['doctor.json', 'doctorFormatVersion'],
    ['contracts.json', 'contractsFormatVersion'],
    ['diff.json', 'diffFormatVersion'],
    ['rules.json', 'rulesFormatVersion'],
    ['docs.json', 'docsFormatVersion'],
    ['spec-diff.json', 'specDiffFormatVersion'],
    ['spec-against.json', 'specAgainstFormatVersion'],
    ['observed.json', 'observedFormatVersion'],
    ['check.prod.json', 'checkFormatVersion'],
  ])('is cleaned where flowatlas wrote it, and left where the same name is somebody else\'s: %s', (name, field) => {
    const ours = folder({ [name]: asWritten({ [field]: 1, said: OLD, count: 3 }) });
    expect(cleanLeftovers(ours)).toEqual([]);
    expect(read(ours, name)).toBe(asWritten({ [field]: 1, said: NOW, count: 3 }));
    for (const text of [asWritten({ said: OLD }), asWritten({ [field]: 'one', said: OLD }), asWritten([OLD])]) {
      const theirs = folder({ [name]: text });
      expect(cleanLeftovers(theirs)).toEqual([]);
      expect(read(theirs, name)).toBe(text);
    }
  });

  it('leaves every file no name of the list says, whatever is in it', () => {
    const files = {
      'package.json': asWritten({ name: 'shop', dependencies: { orders: 'git+https://tok:hush@code.example.test/orders.git' } }),
      'accepted.json': asWritten({ acceptedFormatVersion: 2, gaps: [{ reason: 'a', note: OLD }] }),
      'flowatlas.baseline.json': asWritten({ baselineFormatVersion: 2, said: OLD }),
      'flowatlas.config.json': asWritten({ said: OLD }),
      'flowatlas.deployed.json': asWritten({ deployedFormatVersion: 1, said: OLD }),
      'mine.json': `{"doctorFormatVersion":2,"id":12345678901234567890,"said":"${OLD}"}`,
      'doctor.json.txt': DOCTOR,
      'nested/doctor.json': DOCTOR,
      'cache/notes.json': DOCTOR,
      'cache/abc/doctor.json': DOCTOR,
    };
    const dir = folder(files);
    chmodSync(join(dir, 'mine.json'), 0o600);
    expect(cleanLeftovers(dir)).toEqual([]);
    for (const [name, text] of Object.entries(files)) expect([name, read(dir, name)]).toEqual([name, text]);
    expect(isStill(join(dir, 'mine.json'), 0o600)).toBe(true);
  });

  it('cleans the graph of a commit another build read, and nothing that only lies where one would', () => {
    const dir = folder({
      ...commit('aaa'),
      ...commit('bbb', { flowatlasVersion: BUILD_STAMP }),
      ...commit('ccc', { sha: 'ddd' }),
      'cache/eee/graph.json': asWritten({ schemaVersion: 8, nodes: [], edges: [], said: OLD }),
      ...commit('fff'),
      'cache/fff/graph.json': asWritten({ said: OLD }),
    });
    expect(cleanLeftovers(dir)).toEqual([]);
    expect(['aaa', 'bbb', 'ccc', 'eee', 'fff'].filter((sha) => !read(dir, 'cache', sha, 'graph.json').includes('hush'))).toEqual(['aaa']);
  });

  it('cleans the graph in the folder of the service it is of, on the terms of every other file', () => {
    const graph = (over: object = {}): string => asWritten({ schemaVersion: 8, repo: 'shop', nodes: [], edges: [], said: OLD, ...over });
    const outside = folder({ 'services/shop/graph.json': graph() });
    const files = {
      'services/orders/graph.json': graph(),
      'services/orders/notes.json': graph({ repo: 'orders' }),
      'services/stores/graph.json': asWritten({ repo: 'stores', said: OLD }),
      'services/graph.json': graph(),
    };
    const dir = folder({ ...files, 'services/shop/graph.json': graph(), 'services/shop/pulled.json': graph(), 'services/catalog/graph.json': JSON.stringify(JSON.parse(graph({ repo: 'catalog' }))) });
    chmodSync(join(dir, 'services/shop/graph.json'), 0o600);
    symlinkSync(join(outside, 'services/shop'), join(dir, 'services/linked'));
    expect(cleanLeftovers(dir, [join(dir, 'services/shop/pulled.json')])).toEqual([{ file: 'services/catalog/graph.json', why: 'it was changed since flowatlas wrote it' }]);
    expect([read(dir, 'services/shop/graph.json').includes('hush'), isStill(join(dir, 'services/shop/graph.json'), 0o600)]).toEqual([false, true]);
    for (const [name, text] of Object.entries(files)) expect([name, read(dir, name)]).toEqual([name, text]);
    // One the build wrote itself is not read again, and is looked at by the next that did not.
    expect(read(dir, 'services/shop/pulled.json')).toContain('hush');
    cleanLeftovers(dir);
    expect(read(dir, 'services/shop/pulled.json')).not.toContain('hush');

    const linked = folder({});
    symlinkSync(join(outside, 'services'), join(linked, 'services'));
    expect(cleanLeftovers(linked)).toEqual([]);
    expect(read(outside, 'services/shop/graph.json')).toBe(graph());
    const own = folder({ 'mine/shop/graph.json': graph() });
    symlinkSync(join(own, 'mine'), join(own, 'services'));
    expect(cleanLeftovers(own)).toEqual([]);
    expect(read(own, 'mine/shop/graph.json')).toBe(graph());
  });

  it('follows no link, to a file or to a folder, and leaves the other name of a file as it was', () => {
    const outside = folder({ 'doctor.json': DOCTOR, ...commit('aaa') });
    const linked = folder({ 'contracts.json': '{}' });
    symlinkSync(join(outside, 'doctor.json'), join(linked, 'doctor.json'));
    symlinkSync(join(outside, 'cache'), join(linked, 'cache'));
    const inside = folder({ 'cache/keep.txt': '' });
    symlinkSync(join(outside, 'cache', 'aaa'), join(inside, 'cache', 'aaa'));
    linkSync(join(outside, 'doctor.json'), join(inside, 'doctor.json'));
    for (const dir of [linked, inside]) expect(cleanLeftovers(dir)).toEqual([]);
    expect(read(outside, 'doctor.json')).toBe(DOCTOR);
    expect(read(outside, 'cache', 'aaa', 'graph.json')).toContain('hush');
    // The link is still one, and not a file of its own in its place.
    expect(lstatSync(join(linked, 'doctor.json')).isSymbolicLink()).toBe(true);
    // Nor to a folder of somebody's inside the output directory.
    const own = folder(Object.fromEntries(Object.entries(commit('aaa')).map(([name, text]) => [name.replace('cache/', 'mine/'), text])));
    symlinkSync(join(own, 'mine'), join(own, 'cache'));
    expect(cleanLeftovers(own)).toEqual([]);
    expect(read(own, 'mine', 'aaa', 'graph.json')).toContain('hush');
    expect(read(inside, 'doctor.json')).not.toContain('hush');
    // The output directory may be a link itself: that is where it was said to be.
    const named = join(scratch, 'named');
    symlinkSync(outside, named);
    cleanLeftovers(named);
    expect(read(outside, 'doctor.json')).not.toContain('hush');
  });

  it.skipIf(isWindows).each([0o600, 0o640, 0o664])('keeps who may read a file: %o', (mode) => {
    const dir = folder({ 'doctor.json': DOCTOR });
    chmodSync(join(dir, 'doctor.json'), mode);
    cleanLeftovers(dir);
    expect(read(dir, 'doctor.json')).not.toContain('hush');
    expect(statSync(join(dir, 'doctor.json')).mode & 0o777).toBe(mode);
    expect(readdirSync(dir).sort()).toEqual(['doctor.json', LEFTOVERS_FILE]);
  });

  it.each([
    ['not JSON', '{ "doctorFormatVersion": 2, "said": ', 'it is not JSON'],
    ['with a number that would lose digits', DOCTOR.replace('"said"', '"id": 12345678901234567890,\n  "said"'), 'it was changed since flowatlas wrote it'],
    ['written in another way', JSON.stringify(JSON.parse(DOCTOR)), 'it was changed since flowatlas wrote it'],
  ])('leaves one %s, and says so again until it is gone', (_what, text, why) => {
    const dir = folder({ 'doctor.json': text, 'rules.json': asWritten({ rulesFormatVersion: 1, said: OLD }) });
    for (let time = 0; time < 2; time += 1) expect(cleanLeftovers(dir)).toEqual([{ file: 'doctor.json', why }]);
    expect(read(dir, 'doctor.json')).toBe(text);
    expect(read(dir, 'rules.json')).not.toContain('hush');
    expect(notCleanedLine([{ file: 'doctor.json', why }])).toContain(`doctor.json (${why})`);
    rmSync(join(dir, 'doctor.json'));
    expect(cleanLeftovers(dir)).toEqual([]);
  });

  it.skipIf(isWindows || process.getuid?.() === 0)('leaves one it may not write, or not put in its place, and says so', () => {
    const file = folder({ 'doctor.json': DOCTOR });
    chmodSync(join(file, 'doctor.json'), 0o444);
    expect(cleanLeftovers(file)).toEqual([{ file: 'doctor.json', why: 'it cannot be written' }]);
    const dir = folder({ 'doctor.json': DOCTOR });
    chmodSync(dir, 0o555);
    try {
      expect(cleanLeftovers(dir)).toEqual([{ file: 'doctor.json', why: 'it cannot be written' }]);
    } finally {
      chmodSync(dir, 0o755);
    }
    for (const at of [file, dir]) expect([read(at, 'doctor.json'), readdirSync(at).filter((name) => name.endsWith('.tmp'))]).toEqual([DOCTOR, []]);
    // Once it may, the next build does.
    chmodSync(join(file, 'doctor.json'), 0o644);
    for (const at of [file, dir]) expect([cleanLeftovers(at), read(at, 'doctor.json').includes('hush')]).toEqual([[], false]);
  });

  it('looks at a file once, and again where it was written since or by another build of the tool', () => {
    const dir = folder({ 'doctor.json': DOCTOR, ...commit('aaa') });
    cleanLeftovers(dir);
    const looked = JSON.parse(read(dir, LEFTOVERS_FILE)) as { flowatlasVersion: string; files: Record<string, string> };
    expect([looked.flowatlasVersion, Object.keys(looked.files).sort()]).toEqual([BUILD_STAMP, ['cache/aaa/graph.json', 'doctor.json']]);
    const { mtimeMs } = statSync(join(dir, LEFTOVERS_FILE));
    cleanLeftovers(dir);
    expect(statSync(join(dir, LEFTOVERS_FILE)).mtimeMs).toBe(mtimeMs);

    // An older version on the same folder, after this one.
    writeFileSync(join(dir, 'doctor.json'), DOCTOR);
    cleanLeftovers(dir);
    expect(read(dir, 'doctor.json')).not.toContain('hush');

    // Said to be looked at by another build of the tool, which knew less.
    writeFileSync(join(dir, 'doctor.json'), DOCTOR);
    const { size, mtimeMs: at } = statSync(join(dir, 'doctor.json'));
    const said = { ...looked, files: { ...looked.files, 'doctor.json': `${size} ${at}` } };
    writeFileSync(join(dir, LEFTOVERS_FILE), asWritten(said));
    cleanLeftovers(dir);
    expect(read(dir, 'doctor.json')).toContain('hush');
    writeFileSync(join(dir, LEFTOVERS_FILE), asWritten({ ...said, flowatlasVersion: '0.8.1' }));
    cleanLeftovers(dir);
    expect(read(dir, 'doctor.json')).not.toContain('hush');
  });

  it('makes up a run that was stopped half way, and writes its own file over nobody else\'s', () => {
    // Stopped after the first: one is clean, the second is not, and nothing says it was done.
    const dir = folder({ 'contracts.json': asWritten({ contractsFormatVersion: 5, said: NOW }), 'doctor.json': DOCTOR, 'doctor.json.1.1.tmp': '{ "doct' });
    cleanLeftovers(dir);
    expect(read(dir, 'doctor.json')).not.toContain('hush');

    const theirs = folder({ 'doctor.json': DOCTOR, [LEFTOVERS_FILE]: asWritten({ dinner: 'soup' }) });
    cleanLeftovers(theirs);
    expect(read(theirs, 'doctor.json')).not.toContain('hush');
    expect(read(theirs, LEFTOVERS_FILE)).toBe(asWritten({ dinner: 'soup' }));
    const outside = join(folder({}), 'elsewhere.json');
    const linked = folder({ 'doctor.json': DOCTOR });
    symlinkSync(outside, join(linked, LEFTOVERS_FILE));
    cleanLeftovers(linked);
    expect(existsSync(outside)).toBe(false);
    expect(cleanLeftovers(join(scratch, 'nowhere'))).toEqual([]);
  });
});

describe('a build over a directory an earlier version wrote (R249)', () => {
  const project = (output: string): { dir: string; config: string; out: string } => {
    const dir = folder({
      'shop/package.json': asWritten({ name: 'shop', dependencies: {} }),
      'shop/src/main.ts': 'export const main = (): number => 1;\n',
      'shop/tsconfig.json': asWritten({ compilerOptions: { strict: true }, include: ['src'] }),
    });
    const config = join(dir, 'flowatlas.config.json');
    writeFileSync(config, asWritten({ output, services: [{ name: 'shop', repo: './shop', type: 'nestjs' }] }));
    return { dir, config, out: join(dir, output) };
  };

  it('cleans it whatever became of the cache: after `--no-cache`, with no cache.json, and after a run stopped before it was done', async () => {
    const { config, out } = project('.flowatlas');
    await buildProject({ config, cache: false });
    for (const before of ['--no-cache', 'no cache.json', 'stopped'] as const) {
      writeFileSync(join(out, 'doctor.json'), DOCTOR);
      if (before !== 'stopped') rmSync(join(out, LEFTOVERS_FILE), { force: true });
      if (before === 'no cache.json') rmSync(join(out, 'cache.json'));
      const result = await buildProject({ config, ...(before === '--no-cache' ? { cache: false } : {}) });
      expect([before, result.notCleaned, read(out, 'doctor.json').includes('hush')]).toEqual([before, undefined, false]);
    }
  }, 240_000);

  it.each(['update', 'same version'])('cleans the graph of a service it was not asked for, which then looks neither changed nor newer than it is: %s', async (when) => {
    const { dir, config, out } = project('.flowatlas');
    const service = (name: string, text: string): void => {
      mkdirSync(join(dir, name, 'src'), { recursive: true });
      writeFileSync(join(dir, name, 'package.json'), asWritten({ name, dependencies: {} }));
      writeFileSync(join(dir, name, 'tsconfig.json'), read(dir, 'shop/tsconfig.json'));
      writeFileSync(join(dir, name, 'src/main.ts'), text);
    };
    service('orders', 'export const main = (): number => 2;\n');
    writeFileSync(config, asWritten({ output: '.flowatlas', services: ['shop', 'orders'].map((name) => ({ name, repo: `./${name}`, type: 'nestjs' })) }));
    const plans = async (options: object = {}) => Object.fromEntries(Object.entries((await buildProject({ config, ...options })).plan).map(([name, plan]) => [name, `${plan.mode}: ${plan.reason}`]));
    /** The same steps, with and without a secret in the graph of the service nobody asks for. */
    const after = async (isOld: boolean) => {
      await buildProject({ config, cache: false });
      const graph = join(out, 'services/orders/graph.json');
      const cache = join(out, 'cache.json');
      if (isOld) {
        const text = asWritten({ ...(JSON.parse(readFileSync(graph, 'utf8')) as object), said: OLD });
        const was = JSON.parse(readFileSync(cache, 'utf8')) as { repos: Record<string, { graphHash: string }> };
        writeFileSync(graph, text);
        was.repos['orders']!.graphHash = hashGraphFile(graph);
        writeFileSync(cache, asWritten(was));
      }
      if (when === 'update') writeFileSync(cache, asWritten({ ...(JSON.parse(readFileSync(cache, 'utf8')) as object), flowatlasVersion: '0.8.1' }));
      const named = await plans({ service: ['shop'] });
      expect(readFileSync(graph, 'utf8')).not.toContain('hush');
      const freshness = (JSON.parse(read(out, 'freshness.json')) as { services: Record<string, unknown> }).services['orders'];
      const quiet = await plans();
      writeFileSync(join(dir, 'orders/src/main.ts'), `export const main = (): number => ${(made += 1)};\n`);
      const edited = await plans({ service: ['shop'] });
      const seen = await plans();
      return { named, freshness, quiet, edited, seen };
    };
    const [plain, old] = [await after(false), await after(true)];
    expect({ ...old, freshness: undefined }).toEqual({ ...plain, freshness: undefined });
    expect(Object.keys(old.freshness as object)).toEqual(Object.keys(plain.freshness as object));
    expect(old.named['orders']).toBe('skip: not selected');
    expect(JSON.stringify(old)).not.toContain('graph changed outside the build');
    if (when === 'same version') {
      expect(old.quiet['orders']).toBe('skip: 0 files changed');
      expect(old.seen['orders']).not.toMatch(/^skip/);
    }
  }, 240_000);

  it('touches nothing of a project that is its own output directory, and says what it left', async () => {
    const { dir, config } = project('.');
    const theirs = {
      'package.json': asWritten({ name: 'all', dependencies: { orders: 'git+https://tok:hush@code.example.test/orders.git' } }),
      'accepted.json': asWritten({ acceptedFormatVersion: 2, gaps: [] }),
      'numbers.json': `{"id":12345678901234567890,"said":"${OLD}"}`,
      'rules.json': '// ours\n{}\n',
    };
    for (const [name, text] of Object.entries(theirs)) writeFileSync(join(dir, name), text, { mode: 0o600 });
    writeFileSync(join(dir, 'doctor.json'), DOCTOR);
    const result = await buildProject({ config });
    for (const [name, text] of Object.entries(theirs)) expect([name, read(dir, name), isStill(join(dir, name), 0o600)]).toEqual([name, text, true]);
    expect(read(dir, 'doctor.json')).not.toContain('hush');
    expect(result.notCleaned).toEqual([{ file: 'rules.json', why: 'it is not JSON' }]);
    expect(summariseBuild(result).filter((line) => line.includes('rules.json (it is not JSON)'))).toHaveLength(1);
    expect(buildJson(result).notes?.join('\n')).toContain('rules.json (it is not JSON)');
  }, 240_000);
});
