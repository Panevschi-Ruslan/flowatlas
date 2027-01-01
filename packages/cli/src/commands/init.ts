import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import {
  allDependencies,
  checkoutTopOf,
  CONFIG_FILENAME,
  DEFAULT_OUTPUT,
  FlowatlasError,
  isBelowDir,
  GITMODULES,
  hasStartingEntry,
  hasStartScript,
  importableByName,
  isWithinDir,
  refusedSubmodulesOf,
  type RefusedSubmodule,
  withServices,
  parseConfig,
  readPackageJson,
  readServiceManifest,
  submodulesOf,
  superprojectOf,
  workspaceGlobs,
  workspacePackages,
  workspaceApplicationOf,
  workspaceRootOf,
  type FlowatlasConfig,
  type PackageJson,
  type Submodule,
} from '@flowatlas/core';
import { nuxtLayerDirsOf } from '@flowatlas/adapters-entry';
import type { Command } from 'commander';
import { describedApplicationsIn, describedProject, describedProjects } from '../workspace-projects.js';
import {
  declaresDeployment,
  guessDirectoryType,
  guessUnread,
  guessUnreadIn,
  guessWorkspaceType,
  isPlainBrowserCode,
  looksLikeApplication,
  PLAIN_BROWSER_TYPE,
  UNKNOWN_TYPE,
  workerEvidence,
  type WorkerEvidence,
} from '../stacks.js';
import { READABLE_TYPES } from '../readers.js';
import { readsAsLibrary, startedByFramework, submoduleReadsAsLibrary } from '../libraries.js';
import { repositoryAround, submodulesUnder } from '../submodules-under.js';
import { NAMED_AT_MOST, unreadSummary } from './init-summary.js';
import { addPython, besideRepositoryLine, holdPythonService, pythonProjectAt, pythonNotesSaid, pythonProjectsBelow, unreadPythonLines, type PythonNote, type PythonProject } from '../python-projects.js';
import { installMcp } from './mcp.js';
import { installHooks } from './hook.js';
import { howToMend, installAgents } from './agents.js';
import { oneLine, shellPath } from '../shell-path.js';
import { MOVE_SUBMODULE } from '../git/build-at-ref.js';

/** Directories that are never a service of their own. */
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'coverage', 'tmp']);

export interface Candidate {
  /** Absolute path of the repository. */
  absPath: string;
  /** Path as it will be written to the configuration, relative and POSIX. */
  repo: string;
  /** Suggested service name. */
  name: string;
  /** Suggested type, or `unknown` when nothing gave it away. */
  type: string;
  /** The framework found when there is no reader for it. Absent otherwise. */
  unread?: string;
  /**
   * The name the manifest declares, scope and all.
   *
   * Kept beside the suggested name because the scope is what tells two members of
   * one workspace apart when the suggestion drops it and they collide.
   */
  declared?: string;
}

/** `@scope/name` becomes `name`; anything unusable falls back to the directory. */
export const suggestName = (pkg: PackageJson, dir: string): string => {
  const declared = typeof pkg.name === 'string' ? pkg.name.trim() : '';
  const withoutScope = declared.startsWith('@') ? (declared.split('/')[1] ?? '') : declared;
  return withoutScope !== '' ? withoutScope : basename(dir);
};

/**
 * A directory by the name the file system really calls it.
 *
 * Every path this command writes is relative to the configuration, and every
 * path `build` reads is resolved against where the configuration really is. If
 * one of them goes through a symbolic link and the other does not, they disagree
 * by however many levels the link skips: on macOS `--out /tmp/x/…` wrote paths
 * relative to `/tmp/x` and `build` resolved them against `/private/tmp/x`, so
 * every service failed to validate on the first build. Resolving both ends the
 * same way is the whole fix.
 *
 * Falls back to the path as given when it does not exist yet, because a
 * directory that is not there cannot be resolved and the caller is about to get
 * a better error about it anyway.
 */
const trueDir = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** A path as the configuration writes it: relative to the config, POSIX. */
export const toPosixRelative = (from: string, to: string): string => {
  const rel = relative(from, to).split(sep).join('/');
  if (rel === '') return '.';
  return rel.startsWith('.') ? rel : `./${rel}`;
};

/**
 * A repository's path as the configuration writes it (R170).
 *
 * Relative to the configuration, so a project checked out somewhere else still
 * loads — unless getting there climbs all the way to the root of the file
 * system. That is a configuration written far from its repositories, `--out`
 * in one tree and `--dir` in another, and the relative spelling of it is
 * `../../../../../../../Users/<name>/…`: correct, unreadable, and no more
 * portable than the absolute path it climbs to. So that one is written
 * absolute.
 */
export const repoPathFor = (configDir: string, dir: string): string => {
  const rel = relative(configDir, dir);
  const climbs = rel.split(sep).filter((part) => part === '..').length;
  const depth = relative(parse(configDir).root, configDir).split(sep).filter(Boolean).length;
  const toRoot = isAbsolute(rel) || (climbs > 0 && climbs >= depth);
  return toRoot ? dir.split(sep).join('/') : toPosixRelative(configDir, dir);
};

/** A name none in `taken` has, which then holds it: the one given, else with where it is from before it, and a number where that is taken too. */
const nameFrom = (scope: string, name: string, taken: Set<string>): string => {
  let free = name;
  for (let nth = 1; taken.has(free); nth += 1) free = `${scope}-${name}${nth === 1 ? '' : `-${nth}`}`;
  taken.add(free);
  return free;
};

/**
 * The same list, with no two services sharing a name.
 *
 * A service name is the key everything else in the configuration refers to, and
 * two of them the same is a configuration the schema refuses — which, now that
 * one directory can yield several services, is something a scan can produce
 * without anybody doing anything wrong: `@shop/web` and `@admin/web` are two
 * members of one workspace and both are called `web` once the scope is dropped.
 *
 * What tells them apart is the scope the name was declared with, so the scope
 * comes back: `shop-web`. A package with no scope to fall back on is named by the
 * directory it is in instead. The first of a repeated name keeps the plain one,
 * because renaming a service that was never ambiguous would be a worse surprise
 * than a long name, and this is a suggestion somebody is about to read anyway.
 */
const withDistinctNames = (candidates: readonly Candidate[]): Candidate[] => {
  const taken = new Set<string>();
  return candidates.map((candidate) => {
    const scope = candidate.declared?.startsWith('@') === true
      ? candidate.declared.slice(1).split('/')[0]
      : basename(resolve(candidate.absPath, '..'));
    const name = nameFrom(scope as string, candidate.name, taken);
    return name === candidate.name ? candidate : { ...candidate, name };
  });
};

/**
 * The services one directory holds, which is not always one.
 *
 * A directory with a manifest used to be a service, exactly one, and R107 is
 * what that cost. Run against a video platform, `init` wrote a single service and
 * silently left out the Angular client that is half the repository, because the
 * client is a directory below the one the manifest was in. Both halves are
 * declared, in `pnpm-workspace.yaml`, and had been all along.
 *
 * So a directory that declares a workspace is asked what is in it, and every
 * member that is an application — rather than a library the applications import —
 * becomes a service of its own. A directory that declares no workspace, and a
 * workspace with no application in it, are one service as before: the second
 * case matters, because a repository of nothing but libraries still has code
 * worth reading and offering nothing at all would be a worse answer than
 * offering the whole of it.
 *
 * A member that is itself the root of a nested workspace — a video platform's `client`
 * declares members of its own — is read as the application it is, because the
 * question asked of it is whether it looks like one and not what is beneath it -
 * unless members below it are offered as applications themselves, when it is
 * the workspace of applications it holds (R192, `withoutHolders`).
 */
const servicesIn = (absPath: string, configDir: string, pkg: PackageJson, notes: string[]): Candidate[] => {
  const asOne = (dir: string, manifest: PackageJson, root?: PackageJson): Candidate => {
    const type = guessDirectoryType(dir, manifest, root);
    const unread = type === UNKNOWN_TYPE ? guessUnreadIn(dir, manifest) : undefined;
    // Where a broker client declared only for the build decided the type, or
    // did not, the line says which file (R205).
    const evidence = workerEvidence(dir, manifest);
    if (evidence !== undefined) notes.push(workerEvidenceLine(suggestName(manifest, dir), repoPathFor(configDir, dir), type, evidence));
    return {
      absPath: dir,
      repo: repoPathFor(configDir, dir),
      name: suggestName(manifest, dir),
      ...(typeof manifest.name === 'string' ? { declared: manifest.name } : {}),
      type,
      ...(unread === undefined ? {} : { unread }),
    };
  };

  // A workspace that keeps one manifest for everything and says in its build
  // tool's description which projects are applications offers those, each built
  // with the root's manifest and named as the description names it (R180); the
  // root is not offered beside them, for the reason given below.
  const described = workspaceGlobs(absPath).length === 0 ? describedApplicationsIn(absPath) : { taken: [], refused: [] };
  const applications = described.taken;
  if (applications.length > 0) {
    const offered = applications.map((application) => {
      // The root's name is the workspace's, not the application's.
      const { declared: _workspace, ...candidate } = asOne(application.dir, pkg);
      return { ...candidate, name: application.name };
    });
    // The applications beside them that keep a manifest of their own (R187).
    const libraries: string[] = [];
    const beside = besideDescribed(absPath, configDir, applications.map((application) => application.dir), asOne, libraries);
    if (libraries.length > 0) notes.push(librariesLine(libraries));
    // One the description names and this does not read is said, never dropped
    // in silence (R186).
    for (const { project, reason } of described.refused) {
      if (beside.some((candidate) => candidate.absPath === project.dir)) continue;
      const why = declaresDependencies(readPackageJson(project.dir))
        ? 'its own package.json declares no framework a reader reads'
        : reason;
      notes.push(
        `Not offered: ${project.name} (${repoPathFor(configDir, project.dir)}), which ${project.from} describes as an application: ${why}.`,
      );
    }
    return [...offered, ...beside];
  }

  if (workspaceGlobs(absPath).length === 0) {
    // A directory scanned on its own may still be a member of a workspace
    // somewhere above it — `init --dir a video platform` finds `server` and `client` as
    // ordinary subdirectories — and a member's type is read the same way whether
    // the scan arrived from above it or beside it. Anything else would make the
    // suggestion depend on where the person happened to stand.
    const above = workspaceRootOf(absPath);
    const aboveManifest = above === undefined ? undefined : readPackageJson(above);
    // A root of tooling with its applications in folders of their own (R205).
    const folders = applicationFoldersOf(absPath, configDir, pkg, aboveManifest, asOne, notes);
    return folders ?? [asOne(absPath, pkg, aboveManifest)];
  }

  const found: Candidate[] = [];
  // A member a build tool's description calls a library, or whose manifest
  // reads as one, is not offered, and is named (R188).
  const describedLibraries = describedProjects(absPath).filter((project) => !project.application).map((project) => project.dir);
  const libraries: string[] = [];
  for (const member of workspacePackages(absPath)) {
    const manifest = readPackageJson(member.dir);
    if (manifest === undefined || !looksLikeApplication(manifest, pkg)) continue;
    if (describedLibraries.includes(member.dir) || readsAsLibrary(member.dir, manifest)) {
      libraries.push(suggestName(manifest, member.dir));
      continue;
    }
    found.push(asOne(member.dir, manifest, pkg));
  }
  if (found.length > 0 && libraries.length > 0) notes.push(librariesLine(libraries));
  // A workspace whose members include applications is a workspace and not one of
  // them: offering the root as well would read every application twice, once on
  // its own and once as part of the whole. A video platform is the case — its root
  // declares Express because that is where the server's dependencies are kept,
  // so the root looks exactly like the server it is not. The same holds of a
  // member with applications below it (R192).
  return found.length === 0 ? [asOne(absPath, pkg)] : withoutHolders(found, notes);
};

/**
 * The applications in the folders of a root that is tooling only, offered in
 * its place; `undefined` where the root is one service, as before (R205).
 *
 * A checkout whose `package.json` holds scripts and development tools, with the
 * application in `client/` and the server in `server/`, each with a manifest of
 * its own and no workspace naming them, was one service typed from whichever
 * nested manifest came first: read by the browser reader, its server half was
 * not read at all, or by the server reader, its screens through the wrong one.
 * So such a root is offered as the folders directly under it whose manifest
 * gives a framework away, each typed from its own, and the root is not offered;
 * one line says so. The root stays one service when it is anything more than
 * tooling: its own manifest (or a workspace's above it) gives a framework away,
 * read or not; one of its own entry files starts an application; or it
 * describes a deployment, which a repository of functions with a manifest per
 * function does (P21). A folder that reads as a library is named, not offered.
 */
const applicationFoldersOf = (
  absPath: string,
  configDir: string,
  pkg: PackageJson,
  above: PackageJson | undefined,
  asOne: (dir: string, manifest: PackageJson) => Candidate,
  notes: string[],
): Candidate[] | undefined => {
  if (guessWorkspaceType(pkg, above) !== UNKNOWN_TYPE || guessUnread(pkg) !== undefined) return undefined;
  if (hasStartingEntry(absPath) || declaresDeployment(absPath)) return undefined;
  const self = resolve(configDir);
  const found: Candidate[] = [];
  const libraries: string[] = [];
  let folders: string[];
  try {
    folders = foldersIn(absPath);
  } catch {
    return undefined;
  }
  for (const folder of folders) {
    const dir = join(absPath, folder);
    if (dir === self) continue;
    const manifest = readPackageJson(dir);
    if (manifest === undefined || !looksLikeApplication(manifest, undefined)) continue;
    if (readsAsLibrary(dir, manifest)) libraries.push(suggestName(manifest, dir));
    else found.push(asOne(dir, manifest));
  }
  if (found.length === 0) return undefined;
  const names = found.map((each) => each.name).sort();
  notes.push(
    `Read ${suggestName(pkg, absPath)} (${repoPathFor(configDir, absPath)}) as the application(s) in its folders, ${names.join(', ')}, each typed from its own package.json: ` +
      'its own package.json declares tooling only and no entry file of its own starts an application; add it with `flowatlas link <dir>` if it is one.',
  );
  if (libraries.length > 0) notes.push(librariesLine(libraries));
  return found;
};

/**
 * The members offered, less the ones that only hold others (R192).
 *
 * A member can be a workspace of applications in its own right: a root's
 * `apps/*` takes in `apps/server`, which keeps the framework among its
 * dependencies for the applications in `apps/server/apps/*`, themselves members
 * through a pattern of their own. Offered beside them, the server folder's
 * reading took in their code again. So a member with other offered members
 * below it is offered only when an entry file of its own starts an application
 * (`hasStartingEntry`; its scripts are not asked, because a workspace of
 * applications keeps scripts that start them), and named in one line when it is
 * not. One that is offered is read without the folders of the services below
 * it: the build leaves a nested service's directory out of the service around
 * it (R205).
 */
const withoutHolders = (found: readonly Candidate[], notes: string[]): Candidate[] => {
  const holders: string[] = [];
  const kept = found.filter((candidate) => {
    const inside = found.filter((other) => isBelowDir(other.absPath, candidate.absPath));
    if (inside.length === 0) return true;
    const names = inside.map((each) => each.name).sort();
    if (!hasStartingEntry(candidate.absPath)) {
      holders.push(`${candidate.name} (${candidate.repo}, holding ${names.join(', ')})`);
      return false;
    }
    return true;
  });
  if (holders.length > 0) {
    notes.push(
      `Took ${holders.length} workspace member(s) for workspaces of applications, not services: ${holders.sort().join('; ')}. ` +
        'Each keeps the dependencies of the applications below it and no entry file of its own starts one; add it with `flowatlas link <dir>` if it is an application.',
    );
  }
  return kept;
};

/** What `init` says of a worker's client declared only for the build (R205). */
const workerEvidenceLine = (name: string, repo: string, type: string, evidence: WorkerEvidence): string => {
  const clients = evidence.packages.join(', ');
  return evidence.importer === undefined
    ? `Did not type ${name} (${repo}) as a worker: ${clients} is only in its devDependencies and none of its source files imports it (tests and tool configuration aside)${type === UNKNOWN_TYPE ? '' : `; typed ${type} from what else it declares`}.`
    : `Typed ${name} (${repo}) ${type} from ${clients}, only in its devDependencies and imported by ${evidence.importer}.`;
};

/**
 * The line that names the workspace members `init` took for libraries (R188),
 * so a wrong guess is visible and one edit away.
 */
const librariesLine = (names: readonly string[], kind = 'workspace member'): string =>
  `Took ${names.length} ${kind}(s) for libraries, not services: ${[...names].sort().join(', ')}. ` +
  `Each ${kind === 'submodule' ? 'is entered by whoever imports it' : 'exports its build output'} with no script or entry file that starts it, or a build tool describes it as a library; add one with \`flowatlas link <dir>\` if it is an application.`;

/** Whether a manifest declares at least one dependency, in whichever section. */
const declaresDependencies = (pkg: PackageJson | undefined): boolean =>
  pkg !== undefined && Object.keys(allDependencies(pkg)).length > 0;

/** How deep under a workspace's root an application beside the described ones is looked for: `apps/<name>`, `apps/group/<name>`. */
const DEEPEST_BESIDE = 3;

/**
 * The applications of a workspace that keep a manifest of their own, beside
 * the ones its build tool's description names (R187).
 *
 * A Nest CLI monorepo's `nest-cli.json` lists the Nest applications, which
 * keep their dependencies at the root; the same `apps/` often holds a front
 * end and a site with a full `package.json` of their own, which no Nest
 * description names. Stopping at the described projects left those out with
 * no word. So the directories under the root, to `DEEPEST_BESIDE`, are looked
 * at too: one holding a manifest of its own is read the way a member of a
 * workspace is - offered when that manifest gives its framework away - and
 * what is below it is its own, never looked at again; a nested workspace root
 * among them is read as the application it is. A described application
 * already offered, anything inside it, a described library and the
 * configuration's own folder are passed by, so nothing is offered twice. A
 * described project with a real manifest of its own is not one of the
 * workspace's applications, and is found here, once, under its description's
 * name.
 */
const besideDescribed = (
  root: string,
  configDir: string,
  taken: readonly string[],
  asOne: (dir: string, manifest: PackageJson) => Candidate,
  libraries: string[],
): Candidate[] => {
  const projects = describedProjects(root);
  const self = resolve(configDir);
  const found: Candidate[] = [];
  const visit = (dir: string, depth: number): void => {
    let folders: string[];
    try {
      folders = foldersIn(dir);
    } catch {
      return;
    }
    for (const folder of folders) {
      const child = join(dir, folder);
      if (child === self || taken.includes(child)) continue;
      const project = projects.find((each) => each.dir === child);
      if (project !== undefined && !project.application) continue;
      const manifest = readPackageJson(child);
      if (manifest !== undefined) {
        // A library that gives its framework away is named, not offered (R188).
        if (looksLikeApplication(manifest, undefined) && project === undefined && readsAsLibrary(child, manifest)) {
          libraries.push(suggestName(manifest, child));
        } else if (looksLikeApplication(manifest, undefined)) {
          const candidate = asOne(child, manifest);
          found.push(project === undefined ? candidate : { ...candidate, name: project.name });
        }
        continue;
      }
      if (project === undefined && depth < DEEPEST_BESIDE) visit(child, depth + 1);
    }
  };
  visit(root, 1);
  return found;
};

/**
 * Looks for repositories directly under `scanDir`.
 *
 * A directory counts when it holds a `package.json`, and may hold more than one
 * service: see {@link servicesIn}. The directory holding the configuration is
 * skipped, so the tool never lists itself as a service.
 */
export const scanCandidates = (scanDir: string, configDir: string, notes: string[] = [], here: Here = HERE): Candidate[] => {
  const root = resolve(scanDir);
  const self = resolve(configDir);
  const found: Candidate[] = [];
  for (const entry of foldersIn(root)) {
    const absPath = join(root, entry);
    if (absPath === self) continue;
    notes.push(...missingLines(submodulesOf(absPath), root, here), ...refusedLines(refusedSubmodulesOf(absPath), root));
    // A superproject among the folders is the applications in its submodules (R233).
    const superproject = superprojectAt(absPath, self, notes, here);
    if (superproject !== undefined) notes.push(`${toPosixRelative(self, absPath)}: ${superproject.line}`);
    found.push(...(superproject?.candidates ?? candidatesAt(absPath, self, notes)));
  }
  return ordered(found);
};

// ------------------------------------------------------------ superprojects

/**
 * Where the person running `init` is, which every command it prints is
 * written for: it is pasted there, whatever folder was scanned and wherever the
 * configuration went (R233).
 */
interface Here {
  /** The working directory. */
  readonly cwd: string;
  /** ` --config <file>`, where a command run here would not find the configuration by itself. */
  readonly config: string;
  /** Whether a list is written whole, however long it is (`--list-unknown`). */
  readonly isAllNamed?: boolean;
}

/** The process's own directory, asked when needed: a watch or a test may move. */
const HERE: Here = {
  get cwd() {
    return process.cwd();
  },
  config: '',
};

/** A path as a command run here takes it. */
const fromHere = (here: Here, dir: string): string => shellPath(relative(here.cwd, dir).split(sep).join('/') || '.');

/** What `init` says when it reads a superproject's submodules (R233), or those in one folder of it (R260). */
const superprojectLine = (count: number, isWhole: boolean): string => {
  const named = `${count} submodule${count === 1 ? '' : 's'}`;
  return isWhole ? `read as a superproject: ${named} in .gitmodules` : `read as part of a superproject: ${named} of its .gitmodules ${count === 1 ? 'is' : 'are'} in this folder`;
};

/**
 * A line for each submodule whose files are not there, and the command that
 * brings them (R233). An uninitialised submodule is an empty directory, which
 * nothing can be said of but its name: it is never written to the
 * configuration, and never passed over in silence. It is named relative to
 * `from`, the folder scanned, and the command is for where it will be pasted.
 * One nested in another submodule is initialised from inside that one, because
 * git refuses its path from anywhere above.
 */
const missingLines = (submodules: readonly Submodule[], from: string, here: Here): string[] =>
  submodules
    .filter((submodule) => !submodule.checkedOut)
    .map(({ dir, superproject }) => {
      const at = fromHere(here, superproject);
      const git = at === '.' ? 'git' : `git -C ${at}`;
      const path = relative(superproject, dir).split(sep).join('/');
      return `${oneLine(relative(from, dir).split(sep).join('/'))} is a submodule with no checkout: run ${git} submodule update --init -- ${shellPath(path)}`;
    });

/** A line for each entry of a `.gitmodules` whose path is not read, and why: it may be an application, and is never passed over in silence (R233). */
const refusedLines = (refused: readonly RefusedSubmodule[], from: string): string[] =>
  refused.map(({ path, superproject, why }) => {
    const within = relative(from, superproject).split(sep).join('/');
    return `Not read: the submodule ${oneLine(path)} in ${oneLine(within === '' ? GITMODULES : `${within}/${GITMODULES}`)}: ${why}. ${MOVE_SUBMODULE}`;
  });

/**
 * The types whose application is started in code, so an entry file says whether
 * a repository declaring one of them runs anything. Every other type is started
 * by its framework: a browser's, and the ones that route by file.
 */
const STARTED_IN_CODE: ReadonlySet<string> = new Set(['nestjs', 'express', 'fastify', 'koa', 'grpc', 'lambda', 'worker']);

/**
 * Whether a superproject's root is an application in its own right (R233): it
 * has a way in of its own, and is offered beside its submodules.
 *
 * Its manifest alone does not say. A root often declares the framework of the
 * applications below it for a command-line tool or migrations run over all of
 * them, and offered on that evidence it was the one service `init` wrote. So
 * one of three things of its own must say it: an entry file that starts an
 * application or listens (`hasStartingEntry`: a Nest application context, which
 * serves nothing, is not one); for a framework that starts itself, a script
 * running it and a folder it serves (`startedByFramework`); or a deployment it
 * describes, whose functions are its ways in. Pages with their scripts need
 * none of them: opening one is the way in. Precision first: a root taken for
 * no application is named with the command that adds it.
 */
const isApplicationRoot = (root: string, type: string): boolean => {
  if (type === PLAIN_BROWSER_TYPE || hasStartingEntry(root) || declaresDeployment(root)) return true;
  const pkg = readPackageJson(root);
  return pkg !== undefined && !STARTED_IN_CODE.has(type) && startedByFramework(root, pkg);
};

/** What a superproject was read as (R233). */
interface Superproject {
  readonly candidates: Candidate[];
  /** What is said of it: how many submodules its own `.gitmodules` names. */
  readonly line: string;
}

/**
 * The services of a superproject: a repository whose `.gitmodules` names
 * others that are applications (R233). `undefined` for every other directory,
 * which is read as it was: one with no submodules, and one whose submodules are
 * a vendored library or a theme, is one repository.
 *
 * The R182 rule reads a repository's root as the one repository it is, which
 * is right of a monorepo and wrong of a folder of repositories that happens to
 * be one too. `.gitmodules` names each of those exactly, at any depth, so they
 * are read where it says, each as a repository is, and typed by its own
 * manifest. What the root holds beside them is still offered: its workspace's
 * applications, or the applications in its plain folders, and the root itself
 * when it is one ({@link isApplicationRoot}). None of those is read inside a
 * submodule: each is asked with the submodules taken for the services they are
 * about to be. A Nuxt layer is none: it is part of the application built from it.
 *
 * A folder inside one is read the same way by the submodules below it (R260).
 */
const superprojectAt = (root: string, self: string, notes: string[], here: Here = HERE): Superproject | undefined => {
  const all = submodulesUnder(root);
  if (all.length === 0) return undefined;
  const around = repositoryAround(root);
  // One in this folder may be a layer of an application outside it.
  const checkedOut = submodulesOf(around).filter((submodule) => submodule.checkedOut).map(({ dir }) => dir);
  const layers = checkedOut.length === 0 ? [] : [...new Set([around, root, ...checkedOut])].flatMap((dir) => nuxtLayerDirsOf(dir));
  const submodules = all.filter(({ dir }) => !layers.some((layer) => isWithinDir(layer, dir)));
  const line = superprojectLine(all.filter(({ superproject }) => superproject === around).length, around === root);
  return withServices(submodules.map(({ dir }) => dir), () => applicationsIn(root, self, notes, here, submodules, line));
};

/**
 * Whether a package of no framework known here is an application all the same:
 * an entry file that listens, or a script that starts it. A library keeps a
 * `dev` or `serve` script to build itself on every change, so either says it
 * only of a package nobody imports.
 */
const runsByItself = (dir: string): boolean => {
  const pkg = readPackageJson(dir);
  if (pkg === undefined) return false;
  const scripts = pkg['scripts'];
  const isStarted = typeof scripts === 'object' && scripts !== null && 'start' in scripts;
  return isStarted || hasStartingEntry(dir) || (hasStartScript(pkg) && !importableByName(pkg));
};

/**
 * A line for each application in the folders of a superproject that is not
 * offered: only the folders directly under it are read, and one in
 * `services/api` was passed over with no word (R260). As far down as the
 * root's Python services are looked for, and none in what is `passed`. Past a
 * few they are counted, as the other long lists here are.
 */
const furtherDown = (root: string, self: string, here: Here, passed: ReadonlySet<string>): string[] => {
  // The members of its workspace were each judged as one already.
  const judged = new Set(workspacePackages(root).map((member) => member.dir));
  const lines: string[] = [];
  const kinds = new Map<string, number>();
  const libraries: string[] = [];
  const visit = (dir: string, depth: number): void => {
    for (const folder of foldersIn(dir)) {
      const child = join(dir, folder);
      if (child === self || passed.has(child) || judged.has(child)) continue;
      const manifest = readPackageJson(child);
      if (manifest === undefined) {
        if (depth < DEEPEST_BESIDE) visit(child, depth + 1);
        continue;
      }
      for (const { name, repo, type, unread, absPath } of candidatesAt(child, self, [])) {
        const isUnknown = type === UNKNOWN_TYPE && unread === undefined;
        if (isUnknown && !runsByItself(absPath)) continue;
        if (absPath === child && submoduleReadsAsLibrary(child, manifest)) {
          libraries.push(name);
          continue;
        }
        const kind = unread ?? type;
        kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
        lines.push(
          `Not offered: ${name} (${repo}), ${isUnknown ? 'of an unknown type' : unread === undefined ? `typed ${type}` : `built on ${unread}`}, further down in a folder of the superproject: only the folders directly under it are read; add it with \`flowatlas link ${fromHere(here, absPath)}${here.config}\` if it is a service.`,
        );
      }
    }
  };
  visit(root, 1);
  const counted = [...kinds].sort(([a], [b]) => (a < b ? -1 : 1)).map(([kind, count]) => `${kind} (${count})`).join(', ');
  const said =
    here.isAllNamed === true || lines.length <= NAMED_AT_MOST
      ? lines
      : [`Not offered: ${lines.length} applications further down in folders of the superproject, ${counted}: only the folders directly under it are read. --list-unknown names each with the command that adds it.`];
  return libraries.length === 0 ? said : [...said, librariesLine(libraries, 'folder')];
};

const applicationsIn = (root: string, self: string, notes: string[], here: Here, submodules: readonly Submodule[], line: string): Superproject | undefined => {
  const found = new Map<string, Candidate>();
  const libraries = new Set<string>();
  const said: string[] = [];
  const readable = (candidate: Candidate): boolean => candidate.type !== UNKNOWN_TYPE;
  const take = (dir: string, candidates: readonly Candidate[]): void => {
    for (const candidate of candidates) {
      const pkg = candidate.absPath === dir ? readPackageJson(dir) : undefined;
      if (!readable(candidate) && candidate.unread === undefined) continue;
      if (pkg !== undefined && submoduleReadsAsLibrary(dir, pkg)) libraries.add(candidate.name);
      else if (!found.has(candidate.absPath)) found.set(candidate.absPath, candidate);
    }
  };
  for (const { dir, checkedOut } of submodules) if (checkedOut) take(dir, candidatesAt(dir, self, said));
  // A FastAPI service in one makes it a superproject as an application does (R260); `addPython` offers it.
  if (![...found.values()].some(readable) && !holdPythonService(submodules.filter(({ checkedOut }) => checkedOut).map(({ dir }) => dir))) return undefined;

  // One that is a layer is no folder of the root's own either.
  const all = submodulesUnder(root);
  const outside = (candidate: Candidate): boolean => !all.some(({ dir }) => isWithinDir(candidate.absPath, dir));
  const ownNotes: string[] = [];
  const own = candidatesAt(root, self, ownNotes).filter((candidate) => outside(candidate) && (readable(candidate) || candidate.unread !== undefined));
  const asRoot = own.find((candidate) => candidate.absPath === root);
  const beside = own.filter((candidate) => candidate !== asRoot);
  if (asRoot !== undefined && isApplicationRoot(root, asRoot.type)) {
    found.set(root, asRoot);
    said.push(...ownNotes);
  } else {
    if (asRoot !== undefined) {
      said.push(
        `Not offered: ${asRoot.name} (${asRoot.repo}), the superproject itself: its package.json declares ${asRoot.unread ?? asRoot.type}, and no entry file, start script or deployment of its own starts an application; add it with \`flowatlas link ${fromHere(here, root)}${here.config}\` if it is one.`,
      );
    }
    for (const candidate of beside) found.set(candidate.absPath, candidate);
    if (beside.length > 0) said.push(...ownNotes);
    // Nothing of the root's own was offered: the folders under it, as for a root nothing reads (R182).
    else {
      for (const folder of foldersIn(root)) {
        const dir = join(root, folder);
        if (dir !== self) take(dir, candidatesAt(dir, self, said).filter(outside));
      }
    }
    said.push(...furtherDown(root, self, here, new Set([...submodules.map(({ dir }) => dir), ...found.keys()])));
  }
  if (libraries.size > 0) said.push(librariesLine([...libraries], 'submodule'));
  notes.push(...said);
  return { candidates: [...found.values()], line };
};

/** The folders directly under a directory that may be a repository: not hidden, not build output, not a submodule said to be not read (R233). */
const foldersIn = (root: string): string[] => {
  const refused = new Set(refusedSubmodulesOf(root).map(({ superproject, path }) => resolve(superproject, path)));
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED.has(entry.name) && !refused.has(join(root, entry.name)))
      .map((entry) => entry.name);
  } catch (cause) {
    throw new FlowatlasError(
      'scan-failed',
      `Cannot read ${root}: ${cause instanceof Error ? cause.message : String(cause)}`,
      'Pass an existing directory with --dir.',
    );
  }
};

/**
 * By name, and then by where it is, because a workspace can hold two members
 * whose manifests were copied from each other and a list that reordered
 * between runs would make every snapshot of it a coin toss.
 */
const ordered = (found: Candidate[]): Candidate[] =>
  withDistinctNames(found.sort((a, b) => (a.name === b.name ? (a.repo < b.repo ? -1 : 1) : a.name < b.name ? -1 : 1)));

/** The services one directory is, read as a repository: none when it is not one. */
const candidatesAt = (absPath: string, self: string, notes: string[]): Candidate[] => {
  // An application of a workspace that keeps one manifest for everything and
  // gives it a stub of its own - a name and scripts, no dependencies - is read
  // as one with no manifest is (R186), below.
  const own = readPackageJson(absPath);
  const stubApplication = own !== undefined && workspaceApplicationOf(absPath) !== undefined;
  // A directory counts when it holds a manifest, or when it holds the files
  // that describe a deployment: a repository that is nothing but the
  // Terraform for a shared API is a service with no code (P21).
  const pkg = own ?? (declaresDeployment(absPath) ? {} : undefined);
  if (pkg !== undefined && !stubApplication) return servicesIn(absPath, self, pkg, notes);
  // Or a directory of pages and the scripts they load, with nothing to build
  // them (P284): a front end of its own.
  if (isPlainBrowserCode(absPath)) {
    return [{ absPath, repo: repoPathFor(self, absPath), name: basename(absPath), type: PLAIN_BROWSER_TYPE }];
  }
  // Or an application of a workspace that keeps one manifest for everything,
  // scanned from the directory its applications are kept in (R180).
  const application = workspaceApplicationOf(absPath);
  const manifest = application === undefined ? undefined : readServiceManifest(absPath);
  if (application === undefined || manifest === undefined) return [];
  const type = guessDirectoryType(absPath, manifest, undefined);
  if (type === UNKNOWN_TYPE) return [];
  // Named as the workspace's description names it, else as its own stub does.
  const name = describedProject(application)?.name ?? (own === undefined ? basename(absPath) : suggestName(own, absPath));
  return [
    {
      absPath,
      repo: repoPathFor(self, absPath),
      name,
      ...(typeof own?.name === 'string' ? { declared: own.name } : {}),
      type,
    },
  ];
};

/**
 * What marks a directory as the root of one repository rather than a folder
 * holding several (R182): a checkout's `.git` (a directory, or a worktree's
 * file), or what declares a workspace or a monorepo's build.
 */
const REPOSITORY_ROOT_MARKERS = ['.git', 'pnpm-workspace.yaml', 'nx.json', 'turbo.json', 'lerna.json', 'rush.json'];

/** Whether a directory is a repository's root or a workspace's (R182). */
export const isRepositoryRoot = (dir: string): boolean =>
  REPOSITORY_ROOT_MARKERS.some((marker) => existsSync(join(dir, marker))) || workspaceGlobs(dir).length > 0;

/** Whether a folder shows any sign of being a repository of its own: what `init` would look at in it (R196). */
const looksLikeRepository = (dir: string): boolean =>
  existsSync(join(dir, 'package.json')) || isRepositoryRoot(dir) || declaresDeployment(dir) || isPlainBrowserCode(dir);

/**
 * The outermost superproject of applications a directory is the root of, or is
 * inside a submodule of (R233).
 */
const superprojectAround = (dir: string): string | undefined => {
  const around: string[] = [];
  const top = checkoutTopOf(dir);
  // A folder of the superproject's own is not asked: what is beside it is there already.
  if (top === dir) around.push(dir);
  for (let at = top; at !== undefined; ) {
    at = superprojectOf(at);
    if (at !== undefined) around.push(at);
  }
  return around.reverse().find((each) => superprojectAt(each, resolve(dir), []) !== undefined);
};

/** Where `init` with no `--dir` looks, and the line that says so (R196). */
export interface DefaultScan {
  readonly dir: string;
  readonly line: string;
}

/**
 * Where `init` with no `--dir` looks (R196).
 *
 * The folder above the configuration, as it always has: the configuration kept
 * inside one of several sibling repositories, the way `init` is documented,
 * reads them all. But the quickstart run at the root of a monorepo without
 * `--dir .` read the root's parent, which holds other projects or nothing, and
 * never the monorepo itself. So the configuration's own folder is read, as
 * `--dir .` reads it (R182), when it is a repository or workspace root and no
 * other folder beside it looks like a repository - a manifest, a checkout, a
 * workspace, a deployment, pages with their scripts. Precision first: one
 * sibling that looks like a repository is the documented layout, and keeps
 * today's behaviour. The line printed names the choice and the `--dir` that
 * makes the other one.
 *
 * Before any of that, a superproject whose submodules are applications (R233):
 * its `.gitmodules` says which repositories belong together, which is what
 * looking beside a repository guesses at. So from its root it is read whatever
 * else its parent holds, and from inside one of its submodules, at whatever
 * depth, it is read rather than the folder above - which holds the submodules
 * kept beside this one and none of the others. The outermost such one, since it
 * names the nested ones as well.
 */
export const defaultScanDir = (configDir: string): DefaultScan => {
  const parent = trueDir(resolve(configDir, '..'));
  const superproject = superprojectAround(configDir);
  if (superproject !== undefined) {
    return {
      dir: superproject,
      line:
        superproject === configDir
          ? `No --dir given: reading ${configDir} itself, a superproject of applications; pass --dir ${parent} to look at the folders under it instead.`
          : `No --dir given: reading ${superproject}, the superproject this folder is in a submodule of; pass --dir ${parent} to look at the folders under it instead.`,
    };
  }
  const beside = (): string[] => {
    try {
      return foldersIn(parent).filter((folder) => join(parent, folder) !== configDir && looksLikeRepository(join(parent, folder)));
    } catch {
      return [];
    }
  };
  if (parent === configDir || !isRepositoryRoot(configDir)) {
    return { dir: parent, line: `No --dir given: looking at the folders under ${parent}, beside this one.` };
  }
  const siblings = beside();
  if (siblings.length === 0) {
    return {
      dir: configDir,
      line: `No --dir given: reading ${configDir} itself, a repository or workspace root with no other repository beside it; pass --dir ${parent} to look at the folders under it instead.`,
    };
  }
  return {
    dir: parent,
    line:
      `No --dir given: looking at the folders under ${parent}, which holds ${siblings.length} other repositor${siblings.length === 1 ? 'y' : 'ies'} beside this one; ` +
      `pass --dir ${configDir} to read it alone.`,
  };
};

/** What one scan proposed, and how it looked (R182). */
export interface Scan {
  readonly candidates: Candidate[];
  /** Whether `--dir` was read as one repository rather than as a folder of them. */
  readonly asRepository: boolean;
  /** What the scan looked past and why, one line each, printed after the services (R186). */
  readonly notes: readonly string[];
  /** The line saying `--dir` was read as a superproject, printed first; absent otherwise (R233). */
  readonly superproject?: string;
  /** The submodules there whose files are not checked out, and the ones whose path is not read, one line each (R233). */
  readonly missing: readonly string[];
  /** What is said of the Python services, after `notes` (P437). */
  readonly pythonNotes: readonly PythonNote[];
  /** Python projects nothing reads: named, and left out of the configuration (P437). */
  readonly python: readonly PythonProject[];
}

/**
 * The services `init --dir <dir>` proposes (R182).
 *
 * A folder holding repositories is looked into, one level down, which is
 * what `init` has always done. A repository's root, or a workspace's, is not
 * such a folder: its children are `apps/`, `packages/` and `docs/`, none of
 * them a repository, and looked into the same way they wrote an empty
 * configuration without a word. So a root is read as the one repository it is,
 * the way it is read as one child of a folder above it. When that finds only
 * repositories nothing reads, or nothing, and the folders under the root are
 * repositories of their own that something does read - a checkout with no
 * manifest at its root holding a `client/` and a `server/` - those are
 * proposed instead. A superproject whose submodules are applications is asked
 * first, being both (R233, {@link superprojectAt}).
 */
const scanPackages = (root: string, configDir: string, here: Here): Omit<Scan, 'python' | 'pythonNotes'> => {
  // Asked of the checkout the folder is in, so `--dir services` names the ones missing below it too.
  const top = checkoutTopOf(root) ?? root;
  const missing = missingLines(submodulesOf(top).filter(({ dir }) => isBelowDir(dir, root)), root, here);
  const refused = refusedSubmodulesOf(top).filter(({ path, superproject }) => isWithinDir(superproject, root) || isBelowDir(resolve(superproject, path), root));
  return { ...scanAt(root, configDir, here), missing: [...missing, ...refusedLines(refused, root)] };
};

const scanAt = (root: string, configDir: string, here: Here): Omit<Scan, 'missing' | 'python' | 'pythonNotes'> => {
  const said: string[] = [];
  // A plain folder is looked into, and each folder in it asked for submodules of its own.
  const superproject = isRepositoryRoot(root) || repositoryAround(root) === root ? superprojectAt(root, resolve(configDir), said, here) : undefined;
  if (superproject !== undefined) {
    return { candidates: ordered(superproject.candidates), asRepository: false, notes: said, superproject: superproject.line };
  }
  if (!isRepositoryRoot(root)) {
    const notes: string[] = [];
    return { candidates: scanCandidates(root, configDir, notes, here), asRepository: false, notes };
  }
  const ownNotes: string[] = [];
  const own = ordered(candidatesAt(root, resolve(configDir), ownNotes));
  const readable = (candidate: Candidate): boolean => candidate.type !== UNKNOWN_TYPE;
  if (own.some(readable)) return { candidates: own, asRepository: true, notes: ownNotes };
  const childNotes: string[] = [];
  // A submodule here is a library, or the superproject would have been read as its applications: named, not
  // offered as a service (R233). One of a framework nothing reads is still said to be there.
  const submodules = submodulesOf(root).filter(({ checkedOut }) => checkedOut);
  const isLibrary = ({ absPath, unread }: Candidate): boolean => unread === undefined && submodules.some(({ dir }) => isWithinDir(absPath, dir));
  const children = scanCandidates(root, configDir, childNotes, here).filter((candidate) => !isLibrary(candidate));
  const libraries = submodules.flatMap(({ dir }) => candidatesAt(dir, resolve(configDir), [])).filter(isLibrary);
  if (libraries.length > 0) childNotes.push(librariesLine([...new Set(libraries.map(({ name }) => name))], 'submodule'));
  return children.some(readable) || own.length === 0
    ? { candidates: children, asRepository: false, notes: childNotes }
    : { candidates: own, asRepository: true, notes: ownNotes };
};

/**
 * {@link scanPackages}, and the Python services in the same place on top of it
 * (P437). A directory that is a FastAPI service itself is looked at as one
 * repository for these, and what was found without them stays as it is.
 */
export const scanDirectory = (scanDir: string, configDir: string, here: Here = HERE): Scan => {
  const root = resolve(scanDir);
  const self = resolve(configDir);
  const found = scanPackages(root, configDir, here);
  const isOne = isRepositoryRoot(root) || pythonProjectAt(root)?.isRead === true;
  const folders = isOne ? undefined : foldersIn(root).map((folder) => join(root, folder));
  return { ...found, ...addPython(found, { root, folders, self, unknown: UNKNOWN_TYPE, repoOf: (dir) => repoPathFor(self, dir), nameApart: (name, dir, taken) => nameFrom(basename(dirname(dir)), name, taken) }) };
};

/** What `init` says when it found nothing, naming where it looked (R182). */
const foundNothing = (scanDir: string, root: boolean, { missing, notes, unreadPython }: { missing: readonly string[]; notes: readonly string[]; unreadPython: readonly string[] }): FlowatlasError => {
  // The libraries a superproject keeps are not what to try next, and are what it does hold (R233).
  const libraries = submodulesOf(scanDir).filter(({ checkedOut }) => checkedOut);
  const folders = foldersIn(scanDir);
  const looked = root
    ? `looked at ${scanDir} as one repository, and at the ${folders.length} folder(s) directly under it`
    : `looked at the ${folders.length} folder(s) directly under ${scanDir}`;
  // One level further down is where the repositories of a checkout that keeps
  // them in `src/` or `services/` are: named, as the --dir to try.
  const deeper = folders.flatMap((folder) => {
    let children: string[] = [];
    try {
      children = foldersIn(join(scanDir, folder));
    } catch {
      children = [];
    }
    const holding = children.filter((child) => existsSync(join(scanDir, folder, child, 'package.json')) && !libraries.some(({ dir }) => dir === join(scanDir, folder, child))).length;
    return holding === 0 ? [] : [`${folder} holds ${holding} folder(s) with a package.json: try --dir ${join(scanDir, folder)}`];
  });
  const services = folders.flatMap((folder) => {
    const holding = pythonProjectsBelow(join(scanDir, folder), new Set(), 1).filter(({ isRead }) => isRead).length;
    return holding === 0 ? [] : [`${folder} holds ${holding} FastAPI service(s): try --dir ${join(scanDir, folder)}`];
  });
  return new FlowatlasError(
    'init-found-nothing',
    `No repository found to read: ${looked}, and none ${libraries.length > 0 ? 'outside its submodules ' : ''}holds a package.json, a Python manifest that declares FastAPI, a deployment description or pages with their scripts. ` +
      `${unreadPython.length === 0 ? '' : 'What was found is Python that nothing here reads, named below. '}Nothing was written.`,
    [
      ...missing,
      ...(libraries.length > 0 ? new Set(notes) : []),
      ...[...deeper, ...services].map((line) => `${line}.`),
      ...unreadPython,
      'Pass --dir the folder that holds the repositories, or the repository itself; name them with `flowatlas link <repo...>`; or pass --force to write the empty configuration anyway.',
    ].join('\n'),
  );
};

export interface InitOptions {
  /** Also register the graph server in each repository. Defaults to true. */
  mcp?: boolean;
  /** Also install the git hooks that rebuild after a checkout or a merge (P230). Defaults to false: printed, not done. */
  gitHooks?: boolean;
  /** Also write each assistant's guide (P227). Defaults to false: printed, not done. */
  agents?: boolean;
  /** With `agents`, the marked block in AGENTS.md, CLAUDE.md and Copilot's instructions too. */
  instructions?: boolean;
  /** With `agents`, the Claude Code search hook too. */
  hook?: boolean;
  /** With `hook`, in the committed settings. */
  shared?: boolean;
  /** With `agents`, the review skill a person starts too (P431). */
  reviewSkill?: boolean;
  /**
   * Directory to scan for repositories. Defaults to the parent of the output, or
   * the output's own folder when that is a repository or workspace root with no
   * other repository beside it (R196, `defaultScanDir`), or the superproject of
   * applications it is the root of or in a submodule of (R233).
   */
  dir?: string;
  /** Where to write the configuration. Defaults to `./flowatlas.config.json`. */
  out?: string;
  /** Accept every suggestion without asking. */
  yes?: boolean;
  /** Overwrite an existing configuration. */
  force?: boolean;
  /**
   * Name every repository nothing reads, however many there are. Without it,
   * more than a handful are counted and grouped instead (R170).
   */
  listUnknown?: boolean;
  /** Where the command is run, which `dir` and `out` are relative to and what is printed is to be run in. Defaults to the working directory. */
  cwd?: string;
  /** Where messages go. Defaults to stdout. */
  print?: (message: string) => void;
}

export interface InitResult {
  configPath: string;
  config: FlowatlasConfig;
  candidates: Candidate[];
}

const buildConfig = (candidates: readonly Candidate[]): FlowatlasConfig =>
  parseConfig({
    services: candidates.map(({ name, repo, type }) => ({ name, repo, type })),
    adapters: { auto: true, force: {} },
    output: DEFAULT_OUTPUT,
  });

/** Interactive refinement. Loaded lazily so `--yes` never needs a terminal. */
const refine = async (candidates: readonly Candidate[]): Promise<Candidate[]> => {
  const { checkbox, input, select } = await import('@inquirer/prompts');
  if (candidates.length === 0) return [];

  const chosen = await checkbox({
    message: 'Which repositories belong to this project?',
    choices: candidates.map((candidate) => ({
      name: `${candidate.name}  (${candidate.repo}, ${candidate.unread === undefined ? candidate.type : `${candidate.unread}, no reader yet`})`,
      value: candidate,
      checked: candidate.type !== UNKNOWN_TYPE,
    })),
  });

  const refined: Candidate[] = [];
  for (const candidate of chosen) {
    const name = await input({ message: `Service name for ${candidate.repo}`, default: candidate.name });
    const picked = await select({
      message: `Type of ${name}`,
      choices: [...READABLE_TYPES, UNKNOWN_TYPE].map((type) => ({ name: type, value: type })),
      default: candidate.type,
    });
    // Picking a type by hand answers the question `unread` was asking. Keeping
    // it would print "no reader yet" beside a repository that is about to be
    // read in full.
    const { unread: _guessed, ...rest } = candidate;
    refined.push({
      ...rest,
      name,
      type: picked,
      ...(picked === UNKNOWN_TYPE && candidate.unread !== undefined
        ? { unread: candidate.unread }
        : {}),
    });
  }
  return refined;
};

export const runInit = async (options: InitOptions = {}): Promise<InitResult> => {
  const print = options.print ?? ((message: string) => process.stdout.write(`${message}\n`));
  const cwd = trueDir(resolve(options.cwd ?? process.cwd()));
  const asked = resolve(cwd, options.out ?? CONFIG_FILENAME);
  const configDir = trueDir(resolve(asked, '..'));
  const configPath = join(configDir, basename(asked));
  const chosen = options.dir === undefined ? defaultScanDir(configDir) : undefined;
  const scanDir = chosen?.dir ?? trueDir(resolve(cwd, options.dir ?? configDir));
  // Every other command looks for the configuration in the folder it is run in.
  const found = join(cwd, CONFIG_FILENAME) === configPath;
  const here: Here = { cwd, config: found ? '' : ` --config ${shellPath(relative(cwd, configPath).split(sep).join('/'))}`, isAllNamed: options.listUnknown === true };

  if (existsSync(configPath) && options.force !== true) {
    throw new FlowatlasError(
      'config-exists',
      `${configPath} already exists.`,
      'Pass --force to overwrite it.',
    );
  }

  // Which folder it read with no --dir, before anything that may fail (R196).
  if (chosen !== undefined) print(chosen.line);
  if (chosen?.dir === configDir) {
    const parent = resolve(configDir, '..');
    const beside = besideRepositoryLine(parent, foldersIn(parent).filter((folder) => join(parent, folder) !== configDir));
    if (beside !== undefined) print(beside);
  }

  const { candidates, asRepository, notes, superproject, missing, pythonNotes, python } = scanDirectory(scanDir, configDir, here);
  if (superproject !== undefined) print(superproject);
  const unreadPython = (taken: Set<string>): string[] =>
    unreadPythonLines(python, (dir) => repoPathFor(configDir, dir), { all: options.listUnknown === true, most: NAMED_AT_MOST, taken });
  if (candidates.length === 0 && options.force !== true) {
    throw foundNothing(scanDir, isRepositoryRoot(scanDir), { missing, notes: notes.filter((line) => !missing.includes(line)), unreadPython: unreadPython(new Set()) });
  }
  if (options.yes !== true && candidates.length > 0 && process.stdin.isTTY !== true) {
    throw new FlowatlasError(
      'not-interactive',
      'Cannot ask which repositories to include: this terminal is not interactive.',
      'Re-run with --yes to accept every suggestion.',
    );
  }
  const selected = options.yes === true ? [...candidates] : await refine(candidates);
  const config = buildConfig(selected);

  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  // A repository nothing reads is listed on its own line only while the list is
  // short enough to read, or when asked; past that it is counted, below (R170).
  const unread = selected.filter((service) => service.type === UNKNOWN_TYPE);
  const named = options.listUnknown === true || unread.length <= NAMED_AT_MOST;
  if (selected.length === 0) {
    print(`No repositories found under ${scanDir}.`);
    print('Wrote an empty configuration. Add services by hand, or re-run with --dir <parent>.');
  } else {
    if (asRepository) print(`Read ${scanDir} as one repository: it is a repository or workspace root.`);
    print(`Wrote ${configPath} with ${selected.length} service(s):`);
    for (const service of named ? selected : selected.filter((each) => each.type !== UNKNOWN_TYPE)) {
      const found = service.unread === undefined ? '' : `  (looks like ${service.unread})`;
      print(`  ${service.name}  ${service.repo}  ${service.type}${found}`);
    }
    if (!named) print(`  and ${unread.length} that nothing here reads:`);
  }
  // A name suggested here is one no service written above has (P437).
  const taken = new Set(selected.map(({ name }) => name));
  // A folder's scan may name what is missing in a child as well: said once.
  for (const line of new Set([...missing, ...notes, ...pythonNotesSaid(pythonNotes, taken), ...unreadPython(taken)])) print(line);
  for (const line of unreadSummary(unread, { readable: READABLE_TYPES, named })) print(line);

  // The repositories are known now, and the point of the tool is that a session
  // in any of them can ask about all of them. Registering the server is the last
  // step of setting up, not something to look up later.
  if (selected.length > 0 && options.mcp !== false) {
    print('Registering the graph server:');
    try {
      installMcp({ config: configPath, print });
    } catch (cause) {
      print(`Could not register it: ${cause instanceof Error ? cause.message : String(cause)}`);
      print(`Run \`flowatlas mcp --install${here.config}\` once the repositories are in place.`);
    }
  }

  // Telling each assistant when to ask the graph is offered, and done only
  // when asked (P227): every choice a flag, the defaults the quiet ones.
  if (selected.length > 0) {
    if (options.agents === true) {
      print('Telling each assistant when to ask the graph:');
      try {
        const run = installAgents({
          config: configPath,
          ...(options.instructions === true ? { instructions: true } : {}),
          ...(options.hook === true ? { hook: true } : {}),
          ...(options.shared === true ? { shared: true } : {}),
          ...(options.reviewSkill === true ? { reviewSkill: true } : {}),
        });
        for (const change of run.changes) {
          const help = howToMend(change.state);
          print(`  ${change.state}: ${change.file}${help === undefined ? '' : `; not changed: ${help}`}`);
        }
      } catch (cause) {
        print(`Could not write them: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    } else {
      print(`To tell each assistant when to ask the graph: flowatlas agents install${here.config}`);
    }
  }

  // Rebuilding after a checkout is offered, and done only when asked (P230):
  // a hook runs in somebody's repository on every branch switch.
  if (selected.length > 0) {
    if (options.gitHooks === true) {
      print('Installing the git hooks that rebuild after a checkout or a merge:');
      try {
        for (const change of installHooks({ config: configPath }).changes) print(`  ${change.state}: ${change.file}`);
      } catch (cause) {
        print(`Could not install them: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    } else {
      print(`To rebuild in the background after every checkout and merge: flowatlas hook install${here.config}`);
    }
  }

  return { configPath, config, candidates };
};

export const registerInit = (program: Command): void => {
  program
    .command('init')
    .description('create flowatlas.config.json by looking for repositories next to this one')
    .option('--dir <path>', 'the folder holding the repositories, or one repository or workspace root (default: parent of the output, or the output’s folder when it is a repository or workspace root alone in its parent, or the superproject it is in)')
    .option('--out <file>', `where to write the configuration (default: ./${CONFIG_FILENAME})`)
    .option('-y, --yes', 'accept every suggestion without asking')
    .option('--force', 'overwrite an existing configuration; write an empty one when nothing was found')
    .option('--list-unknown', 'name every repository nothing reads, however many there are')
    .option('--no-mcp', 'do not register the graph server in the repositories')
    .option('--git-hooks', 'also install the git hooks that rebuild after a checkout or a merge')
    .option('--agents', "also write each assistant's guide to when to ask the graph")
    .option('--instructions', 'with --agents, also a marked block in AGENTS.md, CLAUDE.md and Copilot instructions')
    .option('--hook', 'with --agents, also the Claude Code hooks: what a search could not see, who uses a name an edit took out, and the graph’s answer for what a prompt names')
    .option('--shared', 'with --hook, in the committed .claude/settings.json')
    .option('--review-skill', 'with --agents, also the flowatlas-review-change skill a person starts')
    .action(async (opts: InitOptions) => {
      await runInit(opts);
    });
};
