#!/usr/bin/env node
/**
 * Writes `action/` as a repository of its own, the one the GitHub Marketplace
 * lists (P433).
 *
 *   node scripts/action-mirror.mjs --out <folder>            write it, at a release's tag
 *   node scripts/action-mirror.mjs --out <folder> --check    write nothing; exit 1 when the folder differs
 *   node scripts/action-mirror.mjs --out <folder> --preview  without a tag or a clean tree, for tests and CI
 *
 * The Marketplace wants `action.yml` at a repository's root and nothing beside
 * it the action does not need, so that repository is output: this folder is the
 * source, and what is written there is never edited. Nothing is committed,
 * tagged or pushed; the commands that do it are printed for whoever releases.
 *
 * The folder is an earlier mirror, known by its `src/release.json`, or holds
 * nothing but `.git`: the clone of a repository made empty, for the first one.
 *
 * Exit 0 when written (or the same), 1 when `--check` finds a difference, 2
 * when it refuses, and then nothing was written.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

/** Every file of the mirror that is copied, and where from. A new file of the action is added here. */
const COPIED = {
  'action.yml': 'action/action.yml',
  'README.md': 'action/README.md',
  LICENSE: 'LICENSE',
  'src/lib.mjs': 'action/src/lib.mjs',
  'src/bases.mjs': 'action/src/bases.mjs',
  'src/prepare.mjs': 'action/src/prepare.mjs',
  'src/run.mjs': 'action/src/run.mjs',
  'src/publish.mjs': 'action/src/publish.mjs',
};
/** The one that is made: the version and commit written, which `prepare.mjs` reads. */
const RELEASE = 'src/release.json';
const MIRRORED = [...Object.keys(COPIED), RELEASE];

const MANIFEST = 'packages/cli/package.json';
/** What has to be as committed for the copy to be the tag's. */
const SOURCES = ['action', 'LICENSE', MANIFEST];

class Refusal extends Error {}

const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** The commit a name stands for, or null: no such name, no commit yet, or no repository. */
const commitOf = (name) => {
  try {
    return git('rev-parse', '--verify', '--quiet', `${name}^{commit}`);
  } catch {
    return null;
  }
};

/** Every entry under a folder as `a/b`, folders with nothing in them as `a/b/`; `.git` at its top is not looked at. */
const entriesUnder = (dir) => {
  const walk = (prefix) => {
    const items = readdirSync(join(dir, prefix), { withFileTypes: true }).filter((item) => prefix !== '' || item.name !== '.git');
    if (items.length === 0 && prefix !== '') return [{ path: prefix, file: false }];
    return items.flatMap((item) => {
      const path = `${prefix}${item.name}`;
      return item.isDirectory() ? walk(`${path}/`) : [{ path, file: item.isFile() }];
    });
  };
  return walk('');
};

/** Refuses a file of `action/` that is neither copied nor a test, so none is forgotten in the mirror. */
const refuseUnlisted = () => {
  const listed = new Set(Object.values(COPIED));
  const unlisted = entriesUnder(join(root, 'action'))
    .map(({ path }) => `action/${path}`)
    .filter((path) => !listed.has(path) && !path.endsWith('.test.mjs') && !path.endsWith('.DS_Store'));
  if (unlisted.length > 0) throw new Refusal(`not in this script's list of what the action is: ${unlisted.join(', ')}. Add it to COPIED in scripts/action-mirror.mjs, or take it out`);
};

/** Refuses a commit that is not the release's, or sources that are not that commit's. */
const refuseUnreleased = (version, head) => {
  const tag = `v${version}`;
  if (head === null || commitOf(`refs/tags/${tag}`) !== head) throw new Refusal(`HEAD is not the tag ${tag}, the version ${MANIFEST} says. Check out ${tag} first, or pass --preview for a copy that is not published`);
  const changed = git('status', '--porcelain', '--untracked-files=all', '--', ...SOURCES);
  if (changed !== '') throw new Refusal(`uncommitted changes in what is copied:\n${changed}`);
};

/** The README with every `flowatlas-action@v…` at this version. */
const readmeAt = (text, version) => {
  const written = text.replace(/flowatlas-action@v\d+\.\d+\.\d+(?:-[\w.]+)?/g, `flowatlas-action@v${version}`);
  const other = written.split('\n').filter((line) => line.replaceAll(`flowatlas-action@v${version}`, '').includes('flowatlas-action@'));
  if (other.length > 0) throw new Refusal(`action/README.md uses the action at something other than an exact version: ${other[0].trim()}`);
  return written;
};

/** What every file of the mirror holds. */
const contentsAt = (version, commit) => {
  const contents = new Map(Object.entries(COPIED).map(([to, from]) => [to, readFileSync(join(root, from), 'utf8')]));
  contents.set('README.md', readmeAt(contents.get('README.md'), version));
  contents.set(RELEASE, `${JSON.stringify({ version, commit }, null, 2)}\n`);
  return contents;
};

/** What the folder holds that the mirror does not; a link in a file's place counts, since writing would follow it. */
const foreignIn = (out) => {
  if (!existsSync(out)) return [];
  if (!lstatSync(out).isDirectory()) throw new Refusal(`${out} is not a folder`);
  return entriesUnder(out)
    .filter(({ path, file }) => !file || !MIRRORED.includes(path))
    .map(({ path }) => path);
};

/** Whether an earlier run of this script wrote the folder: files with the right names may still be somebody's. */
const isMirror = (out) => {
  try {
    const { version, commit } = JSON.parse(readFileSync(join(out, RELEASE), 'utf8'));
    return typeof version === 'string' && commit !== undefined;
  } catch {
    return false;
  }
};
const isEmpty = (out) => !existsSync(out) || entriesUnder(out).length === 0;

const differencesIn = (out, contents) =>
  [...contents].flatMap(([path, text]) => {
    const at = join(out, path);
    if (!existsSync(at)) return [`${path}: missing`];
    return readFileSync(at, 'utf8') === text ? [] : [`${path}: differs`];
  });

/** What the one who releases runs next; PUBLISHING.md says what comes after. */
const nextSteps = (out, version) => {
  // Without a repository of its own there, git would act on whichever one is above the folder.
  if (!existsSync(join(out, '.git'))) return `${out} is not a clone of the action's repository, so there is nothing to commit there. Clone it first (PUBLISHING.md, "Publish the action") and write into that.`;
  const mirror = `git -C ${JSON.stringify(out)}`;
  return [
    'Next, by hand:',
    '',
    `  ${mirror} status                      # only the listed files`,
    `  ${mirror} add -A`,
    `  ${mirror} commit -m "${version}"`,
    `  ${mirror} tag -a v${version} -m "${version}"`,
    `  ${mirror} push origin main v${version}`,
    '',
    'Then the trial pull request and the release: PUBLISHING.md, "Publish the action".',
  ].join('\n');
};

const optionsOf = (args) => {
  try {
    const { values } = parseArgs({ args, options: { out: { type: 'string' }, check: { type: 'boolean', default: false }, preview: { type: 'boolean', default: false } } });
    if (values.out === undefined || values.out === '') throw new Error('--out <folder> is required');
    return { ...values, out: resolve(values.out) };
  } catch (error) {
    throw new Refusal(`${error.message}\nnode scripts/action-mirror.mjs --out <folder> [--check] [--preview]`);
  }
};

/** Everything that can refuse comes before the first write. Returns the exit code. */
const main = (args) => {
  const { out, check, preview } = optionsOf(args);
  const { version } = JSON.parse(readFileSync(join(root, MANIFEST), 'utf8'));
  const head = commitOf('HEAD');
  refuseUnlisted();
  if (!preview) refuseUnreleased(version, head);
  const contents = contentsAt(version, head);
  const foreign = foreignIn(out);

  if (check) {
    const problems = [...differencesIn(out, contents), ...foreign.map((path) => `${path}: not the action's`)];
    for (const problem of problems) console.error(problem);
    console.log(problems.length === 0 ? `${out} is the action at ${version}` : `${out} is not the action at ${version}`);
    return problems.length === 0 ? 0 : 1;
  }
  if (foreign.length > 0) throw new Refusal(`${out} holds what the action does not, so it may be something else: ${foreign.join(', ')}`);
  if (!isEmpty(out) && !isMirror(out)) throw new Refusal(`${out} has files and no ${RELEASE}, so it is not an earlier copy of the action. The first one goes into an empty folder, or the clone of a repository made with no README, licence or .gitignore`);

  for (const [path, text] of contents) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), text, 'utf8');
  }
  console.log(`${contents.size} files of the action at ${version} written to ${out}`);
  console.log(preview ? 'A preview: not to be published.' : `\n${nextSteps(out, version)}`);
  return 0;
};

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  console.error(`refused, nothing written: ${error.message}`);
  process.exitCode = 2;
}
