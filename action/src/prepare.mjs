/*
 * The action's first step (P231): install flowatlas, clone the other
 * repositories the configuration names, say in each what it is compared with
 * (R234), and say the key the base graphs are cached under.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { callingBase, clearBases, commitIn, fetchRecorded, holds, isCalling, isClone, isCommit, isRef, looksCloned, markClone, placed, repositoryOf, rootOf, strayedIn, superprojectsOf, writeBase } from './bases.mjs';
import { annotation, baseRefOf, checkoutPlan, cloneOf, parseRepositories, readJsonOrStop, servicesOf, versionOf } from './lib.mjs';

const input = (name) => process.env[`INPUT_${name.toUpperCase().replace(/-/g, '_')}`] ?? '';
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: 'inherit', ...options });
const warn = (text) => console.log(annotation('warning', text));
/** For what cannot run: one line saying why, and the exit code `run.mjs` uses for it. */
const stop = (text) => {
  console.log(annotation('error', text));
  process.exit(2);
};
const output = (name, value) => {
  // A line break would write a second output.
  if (/[\r\n]/.test(value)) stop(`${name} cannot hold a line break`);
  appendFileSync(process.env.GITHUB_OUTPUT ?? '/dev/null', `${name}=${value}\n`);
};

const configPath = resolve(input('config') || 'flowatlas.config.json');
const token = input('token');
// Read once: a configuration that does not parse stops the step before anything is installed or cloned.
const config = readJsonOrStop(configPath, 'the configuration');
if (config === null || typeof config !== 'object') stop(`the configuration ${configPath} is not an object`);
const event = readJsonOrStop(process.env.GITHUB_EVENT_PATH ?? '', 'the event file', {}) ?? {};
/** The pull request the event carries, if it does: GitHub leaves the field out, and may send it as null. */
const pull = event.pull_request ?? undefined;
const publishing = input('publish') === 'true';
const base = input('base') || pull?.base?.sha || (publishing ? 'HEAD' : '');
if (base === '') {
  console.log(annotation('error', 'no base: run on a pull request, or give the base input'));
  process.exit(1);
}
// Both reach git, so both are looked at before anything runs.
if (!isCommit(base)) stop(`base: ${JSON.stringify(base)} is not a commit, a branch or a tag`);
const repositories = (() => {
  try {
    return parseRepositories(input('repositories'));
  } catch (error) {
    return stop(error.message);
  }
})();
for (const { name, ref } of repositories) if (ref !== undefined && !isRef(ref)) stop(`repositories, ${name}: ${JSON.stringify(ref)} is not a branch or a tag`);

// flowatlas itself, at the version the action was released with unless told otherwise.
// `release.json` is beside this file only in the repository scripts/action-mirror.mjs writes, never in flowatlas's own.
const releaseFile = join(import.meta.dirname, 'release.json');
const released = existsSync(releaseFile) ? readJsonOrStop(releaseFile, 'the release file').version : undefined;
const version = versionOf(input('version'), process.env.GITHUB_ACTION_REF, released);
// `installed`: the flowatlas already on the path, as the repository's own test of this action uses.
if (version !== 'installed') run('npm', ['install', '--global', '--no-fund', '--no-audit', `@flowatlas/cli@${version}`]);

// The other repositories, where the configuration expects them.
const services = (() => {
  try {
    return servicesOf(configPath, config);
  } catch (error) {
    return stop(`the configuration ${configPath} does not say where its services are: ${error.message}`);
  }
})();
const plan = checkoutPlan(services, repositories);
/** What git needs to fetch more into each clone this run made, by its directory. */
const cloned = new Map();
for (const name of plan.unknown) warn(`repositories names ${name}, which the configuration does not`);
for (const name of plan.missing) warn(`${name} is not checked out and repositories does not name it; flowatlas cannot read the project without it, so the run fails`);
for (const item of plan.fetch) {
  mkdirSync(dirname(item.dir), { recursive: true });
  // The token rides in a header git reads from its environment, never in the clone's remote.
  const clone = cloneOf(item, token);
  if (clone.secret !== undefined) console.log(`::add-mask::${clone.secret}`);
  try {
    run('git', clone.args, { env: { ...process.env, ...clone.env } });
    markClone(item.dir);
    cloned.set(placed(item.dir), clone.env);
  } catch {
    warn(`could not clone ${item.repo} for ${item.name} with the token given; flowatlas cannot read the project without it, so the run fails`);
    continue;
  }
  if (input('install') === 'ci') {
    // Never a repository's own scripts: what an install is for here is types (D4).
    try {
      run('npm', ['ci', '--ignore-scripts', '--no-fund', '--no-audit'], { cwd: item.dir });
    } catch {
      warn(`npm ci failed in ${item.name}; it is read without its dependencies`);
    }
  }
}
if (input('install') === 'ci') {
  try {
    run('npm', ['ci', '--ignore-scripts', '--no-fund', '--no-audit'], { cwd: process.cwd() });
  } catch {
    warn('npm ci failed in this repository; it is read without its dependencies');
  }
}

/** The events whose GITHUB_SHA is the pull request merged into its base. For `pull_request_target` it is the default branch's. */
const MERGED = new Set(['pull_request', 'pull_request_review', 'pull_request_review_comment']);
/** The clones an earlier run left, which the comment says may be old. */
const old = [];

/** Whether this run's repository holds the change the run is about. Without a pull request it is what is checked out, unless the action cloned it. */
const holdsChange = (dir, isCloned) => {
  const isRunCommit = commitIn(dir, 'HEAD') === process.env.GITHUB_SHA;
  if (pull === undefined) return !isCloned || isRunCommit;
  return holds(dir, pull.head?.sha) || (MERGED.has(process.env.GITHUB_EVENT_NAME) && holds(dir, process.env.GITHUB_SHA));
};
const sayNotTheChange = (name, dir, isCloned) => {
  const at = `${name}: ${dir} is at ${commitIn(dir, 'HEAD')}, which is not the change`;
  if (pull === undefined) return warn(`${at} this run is for, so it is not compared and fail-on fails the check. Check it out there in the workflow before the action`);
  const number = pull.number ?? 'NUMBER';
  const how = `with actions/checkout and ref: refs/pull/${number}/head${isCloned ? ', before the action' : ''}`;
  warn(`${at} of pull request ${number} (${pull.head?.sha ?? 'whose commit the event does not say'}), so it is not compared and fail-on fails the check. Run on pull_request, where actions/checkout takes the pull request by itself, or check it out ${how}. Under pull_request_target that puts a fork's code beside a token that can write: never run it, and leave install at none`);
};
/** A name from the configuration as the comment can hold it. */
const plain = (name) => String(name).replace(/[^\w.@/-]/g, '-');
const sayOld = ({ name, dir }) => {
  old.push(repositoryOf(dir) ?? plain(name));
  warn(`${name}: ${dir} was cloned by an earlier run and may be old. Clean the workspace before the action, or check the repository out in the workflow`);
};

/**
 * What one repository is compared with, or null for nothing, which `diff` then
 * says and never calls safe.
 *
 * The pull request changes the repository it is in, and only that one. One the
 * action cloned is the same on both sides, and its base is the commit cloned.
 * One that was there already is used as it is, and compared at the base asked
 * for, which is fetched only into the repository of this run - and that one
 * only where it holds the change, since any other commit of it would be called
 * safe for a change nobody read.
 *
 * Services that are folders of one repository have its base, all of them. One
 * that is a submodule of the repository the change is in has what that
 * repository records, so the base is written there and not in the submodule
 * (R235); a submodule whose own repository the change is in keeps its own.
 */
const isThisRuns = (dir) => isCalling(dir, [process.env.GITHUB_REPOSITORY, pull?.head?.repo?.full_name]);
const baseOf = ({ dir, names, submodules }, ref) => {
  const name = names.join(', ');
  const calling = isThisRuns(dir);
  const env = cloned.get(placed(dir));
  const isCloned = env !== undefined || isClone(dir);
  if (!calling && isCloned) {
    if (env === undefined) sayOld({ name, dir });
    return commitIn(dir, 'HEAD');
  }
  if (calling && !holdsChange(dir, isCloned)) {
    sayNotTheChange(name, dir, isCloned);
    return null;
  }
  const strayed = submodules ? strayedIn(dir) : [];
  if (strayed.length > 0) {
    const at = strayed.map((each) => `${relative(dir, each.dir).split(sep).join('/')} is at ${commitIn(each.dir, 'HEAD')} and ${each.sha} is recorded`).join(', ');
    warn(`${name}: not compared, so fail-on fails the check: what is checked out in the submodules is not what the change records (${at}). Give actions/checkout submodules: recursive, and leave them out of repositories`);
    return null;
  }
  const commit = calling ? callingBase(dir, base, ref, env) : commitIn(dir, base);
  if (calling && commit !== null) fetchRecorded(dir, commit);
  const named = repositories.find((item) => names.includes(item.name));
  if (commit === null) {
    const what = calling
      ? `${base} is not in ${dir} and could not be fetched from its origin. Give a base it has`
      : `${base} is not in ${dir}, which was there before the action. Let the action clone it (name it in repositories, take its checkout out of the workflow, and clean a workspace the runner keeps, where an earlier run may have left it), or give a base it has, such as a branch`;
    warn(`${name}: not compared, so fail-on fails the check: ${what}`);
  } else if (!calling && named !== undefined && looksCloned(dir, named.repo)) sayOld({ name, dir });
  return commit;
};
/** Everywhere the project reaches, which is how far `diff` looks for a superproject (R233). */
const extent = [dirname(configPath), ...services.map(({ dir }) => dir)].map(placed);
/** The repository that says what a service was: the one its directory is in, or the superproject of it that the change is in. */
const holderOf = ({ name, dir }) => {
  const root = rootOf(dir);
  if (root === null) return { name, root };
  const above = superprojectsOf(root, extent);
  return { name, root, above, holder: [root, ...above].find(isThisRuns) ?? root };
};
/**
 * Why nothing of a pull request is compared, or '' where one of the services is
 * in its repository, or in a submodule of it: whatever it changes is in none of
 * the others, so `safe` would be said of a change nobody read.
 */
const whyUnseen = (there, placedIn) => {
  if (pull === undefined || placedIn.some(({ holder }) => holder !== undefined && isThisRuns(holder))) return '';
  const found = there.map(({ name, dir }) => `${plain(name)} is ${repositoryOf(dir) ?? 'a repository with no origin'}`).join(', ');
  return `no service is the repository of this pull request, ${process.env.GITHUB_REPOSITORY}, going by where each was fetched from (${found}). Run the action in a service's own repository, checked out from there and not from a mirror; or give fail-on: '' to be told and not stopped`;
};
const writeBases = (ref) => {
  const there = services.filter(({ dir }) => existsSync(dir));
  const placedIn = there.map(holderOf);
  const nowhere = placedIn.filter(({ root }) => root === null).map(({ name }) => name);
  if (nowhere.length > 0) warn(`${nowhere.join(', ')}: in no git repository, so nothing says what it was at the base: it is not compared and fail-on fails the check; give fail-on: '' to be told and not stopped`);
  const read = placedIn.filter(({ root }) => root !== null);
  const unseen = whyUnseen(there, read);
  // One ref for each repository, however many services are in it.
  const holders = new Map();
  for (const { name, root, holder } of read) {
    const known = holders.get(holder) ?? { dir: holder, names: [], submodules: false };
    holders.set(holder, { dir: holder, names: [...known.names, name], submodules: known.submodules || root !== holder });
  }
  for (const dir of new Set(read.flatMap(({ root, above }) => [root, ...above]))) clearBases(dir);
  if (unseen !== '') warn(`nothing of this pull request is compared and fail-on fails the check: ${unseen}`);
  return {
    unseen,
    commits: [...holders.values()].map((held) => {
      const commit = unseen === '' ? baseOf(held, ref) : null;
      writeBase(held.dir, ref, commit);
      return `${held.names.join('+')}=${commit}`;
    }),
  };
};
const baseRef = publishing ? '' : baseRefOf(base);
const { unseen, commits: compared } = (() => {
  try {
    return publishing ? { unseen: '', commits: [] } : writeBases(baseRef);
  } catch (error) {
    return stop(error.message);
  }
})();

// The base as a commit, so the cache is keyed by what was read, not by how it was named.
const baseCommit = (publishing ? null : commitIn('.', baseRef)) ?? commitIn('.', base) ?? base;

// The base graphs, cached under the commit, the configuration and the version that read them (D3).
const outputDir = resolve(dirname(configPath), config.output ?? '.flowatlas');
const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);
const cacheKey = `flowatlas-${hashOf(readFileSync(configPath))}-${baseCommit}-${version}-`;
output('cache-path', join(outputDir, 'cache'));
// Every repository's base is in the key: a key is saved once, so without them a clone that moved would be read again on every
// run. The graphs in it are each kept under their own commit, so those of a key that differs only there are still right.
output('cache-key', `${cacheKey}${hashOf(compared.join('\n'))}`);
output('cache-restore-key', cacheKey);
output('base', base);
output('base-ref', baseRef);
output('unseen', unseen);
output('old-clones', [...new Set(old)].join(', '));
output('config', configPath);
// Where run.mjs writes the SARIF log, relative to the workspace, as hashFiles and upload-sarif take it.
output('sarif-file', relative(process.env.GITHUB_WORKSPACE ?? process.cwd(), join(outputDir, 'flowatlas.sarif')).split(sep).join('/'));
