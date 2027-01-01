import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { serviceSourceDirs, workspaceRootOf } from '@flowatlas/core';
import { hashText, stampFiles, type DependencyState, type FileStamp, type StandInsState } from './cache.js';

/**
 * Whether a service's dependencies are there, as the rebuild plan means it.
 *
 * The plan keyed on source hashes, the configuration and the tool's own version,
 * and it did not notice `node_modules` appearing. So the ordinary sequence —
 * clone, build, install, build — printed `cached (0 files changed)` the second
 * time and served the first graph. Measured on a notification service: installing moves entries
 * from 415 to 420, `http_out` from 8 to 71, `guarded_by` from 336 to 663 and
 * `external_api` from 1 to 7, and the second build kept the smaller answer
 * without a word (R92).
 *
 * The point is not that a file changed. It is that **a graph read without
 * dependencies present and one read with them are different answers to the same
 * question**: the checker resolves a type into a package or it does not, and
 * everything that type was going to say is either in the graph or missing from
 * it. A plan that cannot see the difference is comparing two readings that were
 * never comparable. So the state of the dependencies is an input to the plan in
 * the same way the tsconfig is, and a build that finds it changed re-reads.
 *
 * ## Where it looks, and why only there
 *
 * The same extent the reading itself uses: the service's own directory, the
 * workspace packages it declares — `serviceSourceDirs`, the one discoverer of
 * that question — and the workspace root above it, which is where a package
 * manager hoists what it installed and where the lockfile lives. Not further up.
 * A directory that is nobody's workspace member gets its own answer and nothing
 * else, so pointing the tool at a bare directory does not make its plan depend on
 * a lockfile belonging to whatever checkout happens to be above it.
 *
 * ## What is not used
 *
 * The modification time of `node_modules`, which was the other suggestion on the
 * ticket. A clock inside something the plan compares is the defect this project
 * has already closed once: `generatedAt` sat inside the artefact the plan hashed
 * and every extraction of an unchanged tree read as an edit (R82). An install
 * that changes a package without changing the lockfile is real and is not caught
 * here; catching it with a timestamp would mean every reinstall of the same
 * lockfile re-read everything, which is the expensive way to be wrong and the
 * one that teaches people to distrust the plan. The packages the last reading
 * said were missing are asked for by name instead (`missing-packages.ts`, R265).
 */

/**
 * The files a package manager writes down what it installed in.
 *
 * Data, not code: one line per file, and the list is what "a lockfile" means
 * here. Every one that is present is hashed, because a repository carrying two
 * of them has two answers and both of them moving is still a change.
 */
const LOCKFILES: readonly string[] = [
  'pnpm-lock.yaml',
  'yarn.lock',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'bun.lockb',
  'bun.lock',
];

/** Where an install lands, as a directory holding one. */
const INSTALLED_IN = 'node_modules';

/** Nothing installed and nothing written down: what a bare directory amounts to. */
export const NO_DEPENDENCIES: DependencyState = { installed: [], lockfiles: {} };

/** Paths are kept relative to the repository, so a checkout that moved is not a change. */
const asKey = (repoDir: string, path: string): string => {
  const rooted = relative(repoDir, path).split(sep).join('/');
  return rooted === '' ? '.' : rooted;
};

/**
 * Every directory that can hold this service's dependencies, nearest first.
 *
 * The service's own directory first because that is where a reader looks first,
 * then the packages it declares, then the workspace root, which is not part of
 * the service's source and is where most of an install actually is.
 */
export const rootsFor = (repoDir: string): readonly string[] => {
  const dirs = [...serviceSourceDirs(repoDir)];
  const workspace = workspaceRootOf(repoDir);
  if (workspace !== undefined && !dirs.includes(workspace)) dirs.push(workspace);
  return dirs;
};

/**
 * What a lockfile or a manifest says, without how it is laid out: a JSON one by
 * its values, any other by its lines, less the empty ones and the comments. A
 * YAML lockfile is not parsed, since one of a large workspace takes seconds.
 */
export const installSaid = (file: string, text: string): string => {
  if (file.endsWith('.lockb')) return text;
  if (file.endsWith('.json')) {
    try {
      return JSON.stringify(JSON.parse(text));
    } catch {
      return text;
    }
  }
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '' && !/^\s*#/.test(line))
    .join('\n');
};

const hashInstall = (path: string): string => {
  try {
    return hashText(installSaid(path, readFileSync(path, 'utf8')));
  } catch {
    return hashText('');
  }
};

/**
 * What is installed for this service right now, read from disk.
 *
 * `manifests` are the files a service with no `package.json` writes its
 * dependencies in, relative to it (P435): hashed beside the lockfiles, so an
 * edit to one is a reason to read the service again, and named in it.
 */
export const surveyDependencies = (repoDir: string, manifests: readonly string[] = []): DependencyState => {
  const installed: string[] = [];
  const lockfiles: Record<string, string> = {};
  for (const dir of rootsFor(repoDir)) {
    if (existsSync(join(dir, INSTALLED_IN))) installed.push(asKey(repoDir, dir));
    for (const lockfile of LOCKFILES) {
      const path = join(dir, lockfile);
      if (existsSync(path)) lockfiles[asKey(repoDir, path)] = hashInstall(path);
    }
  }
  for (const manifest of manifests) lockfiles[manifest] = hashInstall(join(repoDir, manifest));
  return { installed, lockfiles };
};

/**
 * What changed about the dependencies since the cache was written, in one phrase.
 *
 * Installs before lockfiles, because an install appearing is the change that
 * moves the answer most and the one a reader is likeliest to have just caused.
 * One phrase and not a list: it is the reason a repository is being re-read, and
 * a reason is a sentence somebody reads in a summary.
 */
export const dependencyChange = (
  before: DependencyState | undefined,
  after: DependencyState,
): string | undefined => {
  // Nothing recorded is not the same as nothing installed. The last reading of
  // this repository did not say whether its dependencies were there, so nothing
  // here can say the answer would be the same, and the cheap wrong answer is the
  // one this ticket is about.
  if (before === undefined) return 'dependencies not recorded by the last build';
  const had = new Set(before.installed);
  const has = new Set(after.installed);
  const arrived = after.installed.filter((dir) => !had.has(dir));
  if (arrived.length > 0) return `dependencies installed in ${arrived.join(', ')}`;
  const gone = before.installed.filter((dir) => !has.has(dir));
  if (gone.length > 0) return `dependencies removed from ${gone.join(', ')}`;

  const names = [...new Set([...Object.keys(before.lockfiles), ...Object.keys(after.lockfiles)])].sort();
  for (const name of names) {
    const was = before.lockfiles[name];
    const now = after.lockfiles[name];
    if (was === now) continue;
    if (was === undefined) return `${name} appeared`;
    if (now === undefined) return `${name} is gone`;
    return `${name} changed`;
  }
  return undefined;
};

/**
 * How many declaration files out of installed packages one repository records.
 *
 * A lockfile already answers for an install as a whole; these are here for an
 * edit made inside one, which is a handful of files and not a whole tree of
 * typings. The bound keeps a repository reading thousands of them from paying
 * a stat per file on every build, and it is a sorted prefix, so the same
 * reading records the same files.
 */
export const MAX_PACKAGE_FILES = 2000;

/** How many directories above the repository a recorded path climbs. */
const climbOf = (file: string): number => /^(?:\.\.\/)*/.exec(file)?.[0].length ?? 0;

/** Whether a recorded path is of an install, and not a file somebody writes here. */
export const isInstalled = (file: string): boolean => /(?:^|\/)node_modules\//.test(file);

/**
 * All the files read under no install, which is source somebody edits and no
 * lockfile answers for (R256, R261), and at most {@link MAX_PACKAGE_FILES} of
 * the installed ones, nearest the repository first and then by name, so what is
 * cut is what the workspace hoisted rather than what the repository installed
 * for itself.
 */
export const boundedPackageFiles = (files: readonly string[]): string[] => {
  const all = [...new Set(files)].sort((a, b) => climbOf(a) - climbOf(b) || (a < b ? -1 : a > b ? 1 : 0));
  return [...all.filter((file) => !isInstalled(file)), ...all.filter(isInstalled).slice(0, MAX_PACKAGE_FILES)];
};

/**
 * The recorded package files as they are on disk now.
 *
 * Size and modification time stand in for a read where they agree with the
 * record, so an unchanged install costs a stat per file; where they disagree the
 * file is hashed, so a reinstall that rewrote identical declarations is still
 * no change. A file that is gone hashes as empty and so reads as changed.
 */
export const stampPackageFiles = (
  repoDir: string,
  files: readonly string[],
  previous: Record<string, FileStamp> | undefined,
): Record<string, FileStamp> =>
  stampFiles(repoDir, boundedPackageFiles(files), previous, { trustTimestamps: true });

/**
 * The first recorded package file whose content moved, in one phrase.
 *
 * Only the files the last reading recorded are compared: a package file the
 * reading did not use cannot have changed its answer, and a new one being used
 * comes from a change to the repository's own files, which the plan sees there.
 */
export const packageChange = (
  before: Record<string, FileStamp> | undefined,
  after: Record<string, FileStamp>,
): string | undefined => {
  for (const [file, stamp] of Object.entries(before ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (after[file]?.hash === stamp.hash) continue;
    // One under no install was reached by an import: a submodule's (R233), a file outside the folder (R235), a declaration file in it (R261).
    return isInstalled(file) ? `installed ${file} changed` : `${file} changed`;
  }
  return undefined;
};

/**
 * The first declaration file of the service itself that was not there when it
 * was read (R261): an import may lead to it now, with no other file changed.
 * One that is gone or changed is among the package files, where it was read.
 */
export const declarationAdded = (before: readonly string[] | undefined, after: readonly string[] | undefined): string | undefined => {
  const known = new Set(before);
  const added = (after ?? []).find((file) => !known.has(file));
  return added === undefined ? undefined : `declaration file ${added} added`;
};

/** One package's answer, in the words of a plan reason. */
const answerWords = (answer: StandInsState['packages'][string] | undefined): string =>
  answer === null || answer === undefined
    ? 'answered by nothing'
    : 'dir' in answer
      ? `now at ${answer.dir}`
      : `now claimed by ${answer.ambiguous.length} directories (${answer.ambiguous.join(', ')})`;

/**
 * What changed about what stands in for a repository's missing packages since
 * it was read, in one phrase (P83).
 *
 * The files a stand-in was read from are {@link packageChange}'s; this is the
 * rest of what decides which stand-in is read at all: the shape files a glob
 * expands to now, and what the package index answers now for each name the
 * last reading wanted. A new shape file under a listed glob, a package
 * directory appearing for an import nothing answered and one of two
 * directories claiming a name going away each change a graph without changing
 * a file the cache stamped, so each is caught here or nowhere.
 *
 * Nothing recorded while something could stand in now is a change too: the
 * last reading did not say what it wanted, and the cheap wrong answer is a
 * stale graph. Nothing able to stand in now is no change, because the
 * configuration saying so moved the configuration's hash already.
 */
export const standInsChange = (
  before: StandInsState | undefined,
  after: StandInsState | undefined,
): string | undefined => {
  if (after === undefined) {
    // The last shape or pattern file under a glob that is still configured
    // went (P121, P180): the configuration did not change, and what is read
    // did. Nothing recorded and nothing now is no change.
    const shape = Object.keys(before?.shapes ?? {}).sort()[0];
    if (shape !== undefined) return `stand-ins changed: shape file ${shape} removed`;
    const gone = Object.keys(before?.patterns ?? {}).sort()[0];
    return gone === undefined ? undefined : `stand-ins changed: pattern file ${gone} removed`;
  }
  if (before === undefined) return 'stand-ins not recorded by the last build';
  const files = [...new Set([...Object.keys(before.shapes), ...Object.keys(after.shapes)])].sort();
  for (const file of files) {
    const was = before.shapes[file];
    const now = after.shapes[file];
    if (was === now) continue;
    if (was === undefined) return `stand-ins changed: shape file ${file} added`;
    if (now === undefined) return `stand-ins changed: shape file ${file} removed`;
    return `stand-ins changed: shape file ${file} changed`;
  }
  // A pattern file is compiled into the descriptions every reader reads (P121).
  const patterns = [...new Set([...Object.keys(before.patterns ?? {}), ...Object.keys(after.patterns ?? {})])].sort();
  for (const file of patterns) {
    const was = before.patterns?.[file];
    const now = after.patterns?.[file];
    if (was === now) continue;
    if (was === undefined) return `stand-ins changed: pattern file ${file} added`;
    if (now === undefined) return `stand-ins changed: pattern file ${file} removed`;
    return `stand-ins changed: pattern file ${file} changed`;
  }
  for (const name of Object.keys(before.packages).sort()) {
    const was = before.packages[name];
    const now = after.packages[name];
    if (JSON.stringify(was) === JSON.stringify(now ?? null)) continue;
    const moved = was === null || was === undefined || now === null || now === undefined || !('dir' in was) || !('dir' in now);
    if (!moved && was.dir === now.dir) return `stand-ins changed: package ${name} manifest changed`;
    return `stand-ins changed: package ${name} ${answerWords(now)}`;
  }
  return undefined;
};
