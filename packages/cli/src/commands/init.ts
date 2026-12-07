import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import {
  allDependencies,
  CONFIG_FILENAME,
  DEFAULT_OUTPUT,
  FlowatlasError,
  isBelowDir,
  parseConfig,
  readPackageJson,
  readServiceManifest,
  workspaceGlobs,
  workspacePackages,
  workspaceApplicationOf,
  workspaceRootOf,
  type FlowatlasConfig,
  type PackageJson,
} from '@flowatlas/core';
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
import { hasStartingEntry, readsAsLibrary } from '../libraries.js';
import { NAMED_AT_MOST, unreadSummary } from './init-summary.js';
import { installMcp } from './mcp.js';
import { installHooks } from './hook.js';
import { installAgents } from './agents.js';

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
    if (!taken.has(candidate.name)) {
      taken.add(candidate.name);
      return candidate;
    }
    const scope = candidate.declared?.startsWith('@') === true
      ? candidate.declared.slice(1).split('/')[0]
      : basename(resolve(candidate.absPath, '..'));
    let name = `${scope}-${candidate.name}`;
    for (let nth = 2; taken.has(name); nth += 1) name = `${scope}-${candidate.name}-${nth}`;
    taken.add(name);
    return { ...candidate, name };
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
const librariesLine = (names: readonly string[]): string =>
  `Took ${names.length} workspace member(s) for libraries, not services: ${[...names].sort().join(', ')}. ` +
  'Each exports its build output with no script or entry file that starts it, or a build tool describes it as a library; add one with `flowatlas link <dir>` if it is an application.';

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
export const scanCandidates = (scanDir: string, configDir: string, notes: string[] = []): Candidate[] => {
  const root = resolve(scanDir);
  const self = resolve(configDir);
  const found: Candidate[] = [];
  for (const entry of foldersIn(root)) {
    const absPath = join(root, entry);
    if (absPath === self) continue;
    found.push(...candidatesAt(absPath, self, notes));
  }
  return ordered(found);
};

/** The folders directly under a directory that may be a repository: not hidden, not build output. */
const foldersIn = (root: string): string[] => {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED.has(entry.name))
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
 */
export const defaultScanDir = (configDir: string): DefaultScan => {
  const parent = trueDir(resolve(configDir, '..'));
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
 * proposed instead.
 */
export const scanDirectory = (scanDir: string, configDir: string): Scan => {
  const root = resolve(scanDir);
  if (!isRepositoryRoot(root)) {
    const notes: string[] = [];
    return { candidates: scanCandidates(root, configDir, notes), asRepository: false, notes };
  }
  const ownNotes: string[] = [];
  const own = ordered(candidatesAt(root, resolve(configDir), ownNotes));
  const readable = (candidate: Candidate): boolean => candidate.type !== UNKNOWN_TYPE;
  if (own.some(readable)) return { candidates: own, asRepository: true, notes: ownNotes };
  const childNotes: string[] = [];
  const children = scanCandidates(root, configDir, childNotes);
  return children.some(readable) || own.length === 0
    ? { candidates: children, asRepository: false, notes: childNotes }
    : { candidates: own, asRepository: true, notes: ownNotes };
};

/** What `init` says when it found nothing, naming where it looked (R182). */
const foundNothing = (scanDir: string, root: boolean): FlowatlasError => {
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
    const holding = children.filter((child) => existsSync(join(scanDir, folder, child, 'package.json'))).length;
    return holding === 0 ? [] : [`${folder} holds ${holding} folder(s) with a package.json: try --dir ${join(scanDir, folder)}`];
  });
  return new FlowatlasError(
    'init-found-nothing',
    `No repository found to read: ${looked}, and none holds a package.json, a deployment description or pages with their scripts. Nothing was written.`,
    [
      ...deeper.map((line) => `${line}.`),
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
  /**
   * Directory to scan for repositories. Defaults to the parent of the output, or
   * the output's own folder when that is a repository or workspace root with no
   * other repository beside it (R196, `defaultScanDir`).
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
    sharedPackages: [],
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
  const asked = resolve(options.out ?? join(process.cwd(), CONFIG_FILENAME));
  const configDir = trueDir(resolve(asked, '..'));
  const configPath = join(configDir, basename(asked));
  const chosen = options.dir === undefined ? defaultScanDir(configDir) : undefined;
  const scanDir = chosen?.dir ?? trueDir(resolve(options.dir ?? configDir));

  if (existsSync(configPath) && options.force !== true) {
    throw new FlowatlasError(
      'config-exists',
      `${configPath} already exists.`,
      'Pass --force to overwrite it.',
    );
  }

  // Which folder it read with no --dir, before anything that may fail (R196).
  if (chosen !== undefined) print(chosen.line);

  const { candidates, asRepository, notes } = scanDirectory(scanDir, configDir);
  if (candidates.length === 0 && options.force !== true) throw foundNothing(scanDir, isRepositoryRoot(scanDir));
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
  for (const note of notes) print(note);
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
      print('Run `flowatlas mcp --install` once the repositories are in place.');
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
        });
        for (const change of run.changes) print(`  ${change.state}: ${change.file}`);
      } catch (cause) {
        print(`Could not write them: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    } else {
      print('To tell each assistant when to ask the graph: flowatlas agents install');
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
      print('To rebuild in the background after every checkout and merge: flowatlas hook install');
    }
  }

  return { configPath, config, candidates };
};

export const registerInit = (program: Command): void => {
  program
    .command('init')
    .description('create flowatlas.config.json by looking for repositories next to this one')
    .option('--dir <path>', 'the folder holding the repositories, or one repository or workspace root (default: parent of the output, or the output’s folder when it is a repository or workspace root alone in its parent)')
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
    .action(async (opts: InitOptions) => {
      await runInit(opts);
    });
};
