import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  Project,
  ts,
  type DiagnosticWithLocation,
  type DiagnosticMessageChain,
  type Program,
  type ResolutionHostFactory,
  type SourceFile,
} from 'ts-morph';
import type { GraphBuilder } from './builder.js';
import { conventionAliases, installConventions, isConventionModule, type ProjectConventions } from './conventions.js';
import {
  installDeclarationShapes,
  isDeclarationShape,
  type DeclarationShape,
} from './declaration-shapes.js';
import { normalizeFilePath, toPosixPath } from './ids.js';
import type { MessageBridge, MessageCallsUnread } from './message-calls.js';
import type { Unresolved } from './model/graph.js';
import { keepLocalPackages, localPackagesOf, type LocalPackagesRequest } from './local-packages.js';
import { readPackageJson } from './package-json.js';
import {
  isWithinDir,
  mountedFileSystem,
  recordStandIns,
  virtualRootOf,
  type Mount,
  type StandInRequest,
} from './stand-ins.js';
import { absentSubmodulesBelow, noAddressFor, putApartInstead, submoduleRoleOf, submodulesApartBelow, type AbsentSubmodule } from './submodules.js';
import { isDeclarationName, isTestDirectory, isTestName } from './test-files.js';
import { findTsconfig } from './tsconfig-file.js';
import { mayClimbTo, pathsOf, upwardCeilingOf } from './upward-walk.js';
import { boundedInstalls } from './bounded-installs.js';
import { boundedConfigHost } from './installs-above.js';
import { tsconfigReachOf, type TsconfigReach } from './tsconfig-reach.js';
import {
  boundWalksBelow,
  installCeilingOf,
  readingCeilingOf,
  serviceExtent,
  serviceSourceDirs,
  widenServiceExtent,
  workspaceGlobs,
  workspacePackages,
  workspaceRootsAbove,
} from './workspace.js';

/**
 * What decides where a service's own code is (see {@link sourceRootsOf}).
 *
 * Every field is something the repository or its configuration states. The
 * reading and the build's file listing are both handed this, so the files one
 * opens and the files the other stamps are one answer to one question (R170).
 */
export interface SourceRootOptions {
  /**
   * Path to a tsconfig, absolute or relative to the root. Its `include` and
   * `files` name the roots; without one, the first of
   * {@link TSCONFIG_CANDIDATES} is asked.
   */
  tsconfig?: string;
  /**
   * Directories a deployment packages the service's functions from, relative
   * to the root. Roots whatever the tsconfig says, because what a deployment
   * runs is the service's code whether or not anything compiles it.
   */
  deployed?: readonly string[];
  /**
   * Where to read when the tsconfig names no root: `src` when the repository
   * has one and the whole repository otherwise (the default), or the whole
   * repository always — what a browser reader asks for, since a browser keeps
   * its screens wherever its framework's convention puts them.
   */
  fallback?: 'src' | 'repository';
  /**
   * Extensions of files a reader reads beside its sources without parsing them
   * as code: a template in a file of its own, a script the tsconfig may let the checker
   * resolve. {@link listRepoSources} lists them, so editing one is a change the
   * build sees; {@link createProject} never opens them.
   */
  companions?: readonly string[];
  /**
   * Directories of other services nested inside this one, relative to the root
   * (R205): left out of its reading and of the build's listing, as `include`
   * and `exclude` leave a directory out, so a service configured inside another
   * is read once, as itself. See {@link nestedServiceDirs}.
   */
  excluded?: readonly string[];
  /**
   * The submodules below the root that are no part of the service, relative to
   * it, as an earlier listing found them (R233). Absent, they are found here,
   * which only a process told what the build was told can do.
   */
  apart?: readonly string[];
  /**
   * The extensions a reader of another language keeps its code in, read in
   * place of {@link SOURCE_EXTENSIONS} (P435). A listing given them looks for
   * no tsconfig and follows no workspace of packages: neither says where such
   * a service's code is.
   */
  extensions?: readonly string[];
  /** Directories, by name at any depth, that hold no source of such a service: what its language installs into. */
  skipDirectories?: readonly string[];
  /** Regular expressions, as text, for the names of its tests that {@link isTestName} does not know. */
  testFiles?: readonly string[];
}

export interface CreateProjectOptions extends SourceRootOptions {
  /** Absolute path to the repository root. */
  rootDir: string;
  /**
   * Test directories to read after all, relative to the root: a `fixtures` or
   * `e2e` directory that holds code the application runs. Every other one is
   * skipped and reported (see {@link reportSkippedTestDirectories}).
   */
  readTestDirectories?: readonly string[];
  /**
   * Declarations read in place of a package that does not resolve from the
   * root (see {@link installDeclarationShapes}). None unless a reader hands
   * some over.
   */
  shapes?: readonly DeclarationShape[];
  /**
   * What stands in for a package that is not installed besides those shapes
   * (P78): the source of a repository that is that package, then a shape file
   * of the project's own. See `standInsFor`.
   */
  standIns?: StandInRequest;
  /**
   * What the frameworks the repository is written in would have written for
   * the compiler before it is asked (P240): aliases the tsconfig does not
   * name, and names files use with no import. Stated by the readers that know
   * those frameworks (`AdapterRegistry.conventions`); none unless one does.
   */
  conventions?: readonly ProjectConventions[];
  /**
   * The packages the configuration lists as shared (`sharedPackages`): one
   * whose source is in the repository is read from it, whatever was built of it.
   */
  sharedPackages?: readonly string[];
  /**
   * Has the types of the repository's own packages read with their fields, and
   * from their source where an import leads into a package's build (R256). See
   * `localPackagesFor`.
   */
  localPackages?: LocalPackagesRequest;
}

/** Directories that never hold sources worth reading. */
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build']);

/**
 * The extensions a TypeScript repository keeps its code in.
 *
 * All of them, for every reader, because the alternative was read for a long
 * time as a statement about the repository: globbing `.ts` alone meant a
 * directory that is a browser and a server at once could only ever be half read,
 * and the half that was missing was decided here rather than by anyone who could
 * see the consequence.
 *
 * The suffix carries no meaning beyond "this file may hold markup". A route
 * handler that answers with an image is written in `.tsx` for that reason
 * alone, and it is a route handler.
 *
 * `.mts` and `.cts` are the same language with the module kind written in the
 * name: an ES module and a CommonJS one (R216). They were left out, so a
 * server written as `server.mts` had none of its routes, publishes or calls
 * read, and nothing said so; a deployment could name a handler in one that the
 * project never opened. Their declaration files (`.d.mts`, `.d.cts`) are no
 * more a source than a `.d.ts` is ({@link isDeclarationName}).
 */
export const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts'] as const;

/**
 * What the compiler tries after a path written with no extension at all
 * (`./orders`): `.ts` and `.tsx`, never `.mts` or `.cts`, which are reached
 * only by the name of what they compile to (`./orders.mjs`, `./orders.cjs`).
 * See {@link STAND_INS}.
 */
const IMPLICIT_EXTENSIONS = ['.ts', '.tsx'] as const;

/**
 * The extensions a repository written in JavaScript alone keeps its code in
 * (P274).
 *
 * `allowJs` is off for a TypeScript repository because its JavaScript is what
 * it compiles to, or a configuration file beside its code. A service with no
 * TypeScript among its sources at all - a Node server written in CommonJS,
 * run as it is - has nothing else: its scripts are its source, and reading
 * none of them read the service as empty. So where the roots hold no
 * TypeScript, these are read instead, with `allowJs` on, and a repository with
 * one TypeScript file reads exactly as it did.
 */
export const SCRIPT_EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs'] as const;

/** A script nobody wrote by hand: a bundle's minified output. */
const MINIFIED_SUFFIX = '.min.js';

/**
 * The extensions a service's own roots are read with: TypeScript's, or a
 * script's where no TypeScript is there (see {@link SCRIPT_EXTENSIONS}).
 * Asked with the tests policy the reading has, recording nothing, so the
 * reading and the build's listing answer alike.
 */
const ownExtensionsOf = (
  rootDir: string,
  tests: TestDirectories,
  roots: readonly string[],
  leftOut: ReadonlySet<string> = NOTHING_LEFT_OUT,
): readonly string[] => {
  const quiet: TestDirectories = { reads: tests.reads, skipped: () => {} };
  if (sourceFilesUnder(rootDir, quiet, roots, SOURCE_EXTENSIONS, leftOut).length > 0) return SOURCE_EXTENSIONS;
  return sourceFilesUnder(rootDir, quiet, roots, SCRIPT_EXTENSIONS, leftOut).length > 0 ? SCRIPT_EXTENSIONS : SOURCE_EXTENSIONS;
};

// Files that are compiled but say nothing about the shape of the system are
// never listed: a declaration file of any module kind (`isDeclarationName`),
// and a test (`isTestName`, and a directory named like one unless the service
// names it; the one definition the coverage harness counts by too, R157).

export { findTsconfig, TSCONFIG_CANDIDATES } from './tsconfig-file.js';

/**
 * What the compiler is told when the repository tells it nothing.
 *
 * A repository with no tsconfig is not an exotic case: it is what `extract`
 * meets whenever it is pointed at a bare directory, and since
 * {@link SOURCE_EXTENSIONS} names both kinds of source, every reader meets it
 * with `.tsx` files in hand.
 *
 * `jsx` is here because without it the compiler answers `Cannot use JSX unless
 * the '--jsx' flag is provided` on every file of markup in such a repository.
 * Measured, that is a semantic complaint and not a parse failure — the file is
 * still parsed as markup, because the extension is what decides that, and the
 * two readers recognise a component from the syntax rather than from its type,
 * so the graph of the fixture beside this comment is the same either way. What
 * the setting fixes is the claim: a project configured to reject the only kind
 * of file half its globs match is describing a repository nobody has, and
 * anything that ever asks the checker about markup — a component's own return
 * type, a prop's shape — would be asking an error type. `Preserve` is the one
 * setting that asks for parsing and nothing else; the others each name a
 * runtime whose types would then have to resolve.
 *
 * `strict` is off because this reads other people's code and a shape that does
 * not typecheck is still a shape worth reading; `allowJs` is off because a
 * repository's compiled output is not its source.
 */
const FALLBACK_COMPILER_OPTIONS = {
  allowJs: false,
  strict: false,
  jsx: ts.JsxEmit.Preserve,
} as const;

/**
 * Which test directories a reading enters, and what it hears about the rest.
 *
 * A directory is told to be a test by its name alone (`isTestDirectory`), which
 * is right for nearly every repository and wrong for one that keeps runtime
 * code in, say, `src/fixtures`. So the name decides only by default: a
 * directory the service names is read, and every other one is recorded with how
 * many source files it held, so the skip is a row somebody can see rather than
 * code that silently is not there.
 */
interface TestDirectories {
  /** Whether the test directory at this absolute path is read after all. */
  reads(absoluteDir: string): boolean;
  /** Told of each test directory not read, with the source files it holds. */
  skipped(absoluteDir: string, files: readonly string[]): void;
}

/** Reads no test directory, and records nothing. */
const NO_TEST_DIRECTORIES: TestDirectories = { reads: () => false, skipped: () => {} };

/** A policy that reads the directories the service named, relative to its root. */
const testDirectoriesOf = (
  rootDir: string,
  read: readonly string[] | undefined,
  skipped: TestDirectories['skipped'] = () => {},
): TestDirectories => {
  const named = new Set((read ?? []).map((dir) => resolve(rootDir, dir)));
  return { reads: (dir) => named.has(resolve(dir)), skipped };
};

/**
 * The source files of one directory, relative to it and in a settled order.
 *
 * The one enumeration, used both to open a directory and to answer "has anything
 * in it changed" — two questions that must have the same answer, and used to be
 * asked by a glob on one side and a walk on the other with a fixture standing
 * between them to check that the two lists had not drifted.
 */
const sourceFilesUnder = (
  dir: string,
  tests: TestDirectories = NO_TEST_DIRECTORIES,
  roots: readonly string[] = sourceRootsOf(dir),
  extensions: readonly string[] = SOURCE_EXTENSIONS,
  leftOut: ReadonlySet<string> = NOTHING_LEFT_OUT,
  language: LanguageRules = OWN_LANGUAGE,
): string[] => {
  const files = roots.flatMap((root) => {
    const at = root === WHOLE ? '' : root;
    // A root inside a nested service's directory is that service's (R205).
    if (at !== '' && isLeftOut(at, leftOut)) return [];
    // A root is a directory like any other: one a tsconfig names that is named
    // like a test is left out and recorded, as it would be met on a walk.
    const testDir = skippingTestDirectory(dir, join(dir, at, '_'), tests);
    if (testDir === undefined) return walkSources(dir, at, tests, extensions, leftOut, language);
    tests.skipped(testDir, walkSources(dir, at, undefined, language.extensions, leftOut, language).map((file) => join(dir, file)));
    return [];
  });
  return [...new Set(files)].sort();
};

/** What a walk knows of the language it lists the files of, beside the extensions it lists (P435). */
interface LanguageRules {
  /** The extensions a skipped test directory's files are counted by. */
  readonly extensions: readonly string[];
  readonly skips: ReadonlySet<string>;
  readonly tests: readonly RegExp[];
  /** Whether it lists the declaration files, in place of the sources. */
  readonly isOfDeclarations?: boolean;
}

/** The rules every reader had before another language was read. */
const OWN_LANGUAGE: LanguageRules = { extensions: SOURCE_EXTENSIONS, skips: new Set(), tests: [] };

const DECLARATIONS: LanguageRules = { ...OWN_LANGUAGE, isOfDeclarations: true };

const languageOf = (roots: SourceRootOptions): LanguageRules => ({
  extensions: roots.extensions ?? SOURCE_EXTENSIONS,
  skips: new Set(roots.skipDirectories),
  tests: (roots.testFiles ?? []).map((pattern) => new RegExp(pattern)),
});

/** No directory left out of a walk. */
const NOTHING_LEFT_OUT: ReadonlySet<string> = new Set();

/** Whether a path relative to the root, POSIX, is a left-out directory or inside one (R205). */
const isLeftOut = (path: string, leftOut: ReadonlySet<string>): boolean => {
  if (leftOut.size === 0) return false;
  for (const dir of leftOut) if (path === dir || path.startsWith(`${dir}/`)) return true;
  return false;
};

/** Whether a relative path climbs out of the directory it is relative to, or is absolute. */
const outside = (rel: string): boolean => isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);

/**
 * The directories {@link SourceRootOptions.excluded} names, as a walk compares
 * them: relative to the root, POSIX, with no `./`. One outside the root, or the
 * root itself, leaves nothing out.
 *
 * And, whatever was named, every submodule below the root that is a service or
 * an application of its own (R233), read there through the imports that land in
 * it. Decided here rather than by who asks, so a reading and the build's listing of it cannot disagree; a
 * listing made again later is handed what the build found (`apart`, absolute).
 */
const leftOutOf = (rootDir: string, excluded: readonly string[] | undefined, apart?: readonly string[]): ReadonlySet<string> => {
  const dirs = [...(excluded ?? []), ...(apart ?? submodulesApartBelow(rootDir))].flatMap((dir) => {
    const rel = relative(rootDir, resolve(rootDir, dir));
    return rel === '' || outside(rel) ? [] : [rel.split(sep).join('/')];
  });
  return dirs.length === 0 ? NOTHING_LEFT_OUT : new Set(dirs);
};

/**
 * The directories of the other services nested inside a service's directory,
 * relative to it, POSIX and sorted (R205): what {@link SourceRootOptions.excluded}
 * is given.
 *
 * A service configured inside another - the applications in `apps/server/apps/*`
 * below an `apps/server` that is itself one - was read twice, once as itself and
 * once as part of the service around it, so each of its ways in was drawn in
 * both. Only a configured service is left out: a folder below that is not one
 * is the outer service's code, as it always was.
 */
export const nestedServiceDirs = (rootDir: string, serviceDirs: readonly string[]): string[] => {
  const own = resolve(rootDir);
  const nested = serviceDirs.flatMap((dir) => {
    const rel = relative(own, resolve(dir));
    return rel === '' || outside(rel) ? [] : [rel.split(sep).join('/')];
  });
  return [...new Set(nested)].sort();
};

/**
 * {@link nestedServiceDirs} of a configuration's services, each `repo` resolved
 * against the configuration's folder; `undefined` where there is no
 * configuration to ask or nothing is nested, so a reading given it changes
 * nothing then.
 */
export const nestedServicesOf = (
  rootDir: string,
  config: { readonly services: readonly { readonly repo: string }[] } | undefined,
  configDir: string | undefined,
): string[] | undefined => {
  if (config === undefined || configDir === undefined) return undefined;
  const nested = nestedServiceDirs(
    rootDir,
    config.services.map((service) => (isAbsolute(service.repo) ? service.repo : resolve(configDir, service.repo))),
  );
  return nested.length === 0 ? undefined : nested;
};

/** The whole repository, as a root. */
const WHOLE = '.';

/** Where a pattern stops being a path: the first segment with a wildcard in it. */
const WILDCARD = /[*?[{]/;

/**
 * The directory a tsconfig entry names, relative to the root, or nothing when it
 * is outside the root or not there.
 *
 * A pattern stands for the directory before its first wildcard, `src/**\/*.ts`
 * for `src`, because what is read below a root is decided by what a source is
 * and not by the pattern. A file stands for the directory it is in: `files`
 * names where the compiler starts and it follows imports from there, so
 * `src/main.ts` means the code in `src`.
 */
const rootOfEntry = (rootDir: string, base: string, entry: string): string | undefined => {
  const segments = entry.replace(/\\/g, '/').split('/');
  const cut = segments.findIndex((segment) => WILDCARD.test(segment));
  const path = resolve(base, ...(cut === -1 ? segments : segments.slice(0, cut)));
  if (!existsSync(path)) return undefined;
  const dir = cut === -1 && !isDirectory(path) ? dirname(path) : path;
  const rel = relative(rootDir, dir);
  if (rel === '') return WHOLE;
  if (isAbsolute(rel)) return undefined;
  const parts = rel.split(sep);
  // Outside the root, or somewhere a walk never enters: an output directory, a
  // dependency, a hidden one.
  if (parts.some((part) => part === '..' || SKIPPED_DIRECTORIES.has(part) || part.startsWith('.'))) {
    return undefined;
  }
  return parts.join('/');
};

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * A tsconfig read as the compiler reads it. The compiler keeps file names with
 * forward slashes and asserts that a parse error's file is the one it parsed,
 * so a Windows path handed in as written fails that assertion on the first
 * syntax error instead of returning it (P199).
 */
const readTsconfig = (configPath: string): ReturnType<typeof ts.readConfigFile> =>
  ts.readConfigFile(toPosixPath(configPath), ts.sys.readFile);

/**
 * The roots a tsconfig names through `include` and `files`, following a
 * relative `extends` when it names neither, as the compiler does. Empty when it
 * names none: a tsconfig with neither means "everything", which is not a
 * statement about where the code is, and a solution tsconfig's `files: []`
 * says the code is described elsewhere.
 */
const tsconfigRoots = (rootDir: string, configPath: string | undefined, depth = 0): string[] => {
  if (configPath === undefined || depth > 8) return [];
  const read = readTsconfig(configPath);
  const config = read.error === undefined ? (read.config as Record<string, unknown>) : undefined;
  if (config === undefined) return [];
  const entries = [config['include'], config['files']]
    .filter(Array.isArray)
    .flat()
    .filter((entry): entry is string => typeof entry === 'string');
  if (config['include'] === undefined && config['files'] === undefined) {
    // The last one wins, as it does for the compiler; a package's tsconfig is
    // the package's business and is not followed.
    const parent = [config['extends']]
      .flat()
      .filter((each): each is string => typeof each === 'string' && each.startsWith('.'))
      .pop();
    if (parent === undefined) return [];
    const path = resolve(dirname(configPath), parent);
    // A relative `extends` leading out of the checkout is not read (P334).
    if (!mayClimbTo(dirname(path), upwardCeilingOf(rootDir))) return [];
    return tsconfigRoots(rootDir, existsSync(path) ? path : `${path}.json`, depth + 1);
  }
  return entries.flatMap((entry) => rootOfEntry(rootDir, dirname(configPath), entry) ?? []);
};

/** The roots with every one inside another dropped, so nothing is read twice. */
const outermost = (roots: readonly string[]): string[] => {
  const unique = [...new Set(roots)].sort();
  if (unique.includes(WHOLE)) return [WHOLE];
  return unique.filter((root) => !unique.some((other) => other !== root && root.startsWith(`${other}/`)));
};

/**
 * Where a service's own code is, relative to its root and sorted (R170).
 *
 * One function, asked both by {@link createProject} for the files it opens and by
 * {@link listRepoSources} for the files a build stamps, so the two cannot answer
 * differently. Three things say where code is, in this order:
 *
 * 1. The tsconfig's `include` and `files`, which is the repository's own
 *    statement of where its code is.
 * 2. When it says nothing, `src` where there is one and the whole repository
 *    otherwise ({@link SourceRootOptions.fallback}). A fallback, not the rule:
 *    it was the rule, and a repository with handlers in `functions/` beside
 *    `src/` was read without them and never told.
 * 3. Beside either, the directories a deployment packages functions from, which
 *    are the service's code whatever the tsconfig compiles.
 *
 * Directories that are not there are left out, and so is anything outside the
 * root: another package's code is reached through the workspace
 * (`serviceSourceDirs`), never through a path that climbs out.
 */
export const sourceRootsOf = (rootDir: string, options: SourceRootOptions = {}): string[] => {
  const named = options.extensions === undefined ? tsconfigRoots(rootDir, findTsconfig(rootDir, options.tsconfig)) : [];
  const fallback =
    options.fallback !== 'repository' && existsSync(join(rootDir, 'src')) ? 'src' : WHOLE;
  const deployed = (options.deployed ?? []).flatMap((dir) => rootOfEntry(rootDir, rootDir, dir) ?? []);
  return outermost([...(named.length > 0 ? named : [fallback]), ...deployed]);
};

/**
 * Every source file under `at`, relative to `dir`.
 *
 * With `tests` undefined every directory is entered: that is how a skipped test
 * directory's own files are counted for the row that reports it.
 */
const walkSources = (
  dir: string,
  at: string,
  tests: TestDirectories | undefined,
  extensions: readonly string[] = SOURCE_EXTENSIONS,
  leftOut: ReadonlySet<string> = NOTHING_LEFT_OUT,
  language: LanguageRules = OWN_LANGUAGE,
): string[] => {
  const out: string[] = [];
  const walk = (under: string): void => {
    let entries;
    try {
      entries = readdirSync(join(dir, under), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = under === '' ? entry.name : `${under}/${entry.name}`;
      if (entry.isDirectory()) {
        if (SKIPPED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) continue;
        if (language.skips.has(entry.name) || isLeftOut(path, leftOut)) continue;
        if (tests !== undefined && isTestDirectory(entry.name) && !tests.reads(join(dir, path))) {
          tests.skipped(
            join(dir, path),
            walkSources(dir, path, undefined, language.extensions, leftOut, language).map((file) => join(dir, file)),
          );
          continue;
        }
        walk(path);
        continue;
      }
      if (!extensions.some((ext) => entry.name.endsWith(ext))) continue;
      if (isDeclarationName(entry.name) !== (language.isOfDeclarations === true) || entry.name.endsWith(MINIFIED_SUFFIX) || isTestName(entry.name)) continue;
      if (language.tests.some((pattern) => pattern.test(entry.name))) continue;
      out.push(path);
    }
  };
  walk(at);
  return out;
};

/**
 * The test directory a file is left out by, when one is: the first directory on
 * its path, below the root, that holds tests by its name and was not named.
 */
const skippingTestDirectory = (
  rootDir: string,
  file: string,
  tests: TestDirectories,
): string | undefined => {
  const segments = relative(rootDir, file).split(sep);
  segments.pop();
  for (let at = 0; at < segments.length; at += 1) {
    if (!isTestDirectory(segments[at] ?? '')) continue;
    const dir = join(rootDir, ...segments.slice(0, at + 1));
    if (!tests.reads(dir)) return dir;
  }
  return undefined;
};

/** The test directories a project was opened without, with the files each held. */
const SKIPPED_TEST_DIRECTORIES = new WeakMap<Project, ReadonlyMap<string, readonly string[]>>();

/**
 * The test directories {@link createProject} left out of a project, by absolute
 * path, with the absolute paths of the source files each held: all spelled
 * with forward slashes, as the compiler spells the files it opened (P199).
 */
export const skippedTestDirectories = (
  project: Project,
): ReadonlyMap<string, readonly string[]> => SKIPPED_TEST_DIRECTORIES.get(project) ?? new Map();

/**
 * The path aliases one package of a service's extent declares for its own files.
 *
 * `base` is the directory its patterns are written relative to, which is the
 * directory of the tsconfig that wrote them — or of the one it extends — unless
 * that tsconfig names a `baseUrl`.
 */
interface PackageAliases {
  /** Absolute path of the package, as the extent spells it. */
  readonly dir: string;
  readonly paths: ts.MapLike<string[]>;
  readonly base: string;
  readonly baseUrl: string | undefined;
}

/**
 * The `paths` a package's own tsconfig gives it, or nothing when it gives none.
 *
 * Only the aliases, not the rest of that configuration. A package's other
 * settings — which files it allows, how it resolves a bare name — would change
 * how every one of its imports lands, and nothing the service reads needs that;
 * its aliases are the one setting whose absence leaves an import resolving to
 * nothing at all. The directory listing is stubbed empty because the question is
 * about the options and not about which files the package compiles: asked of a
 * real tsconfig, the compiler would otherwise walk the whole package to answer
 * something nobody asked.
 */
const ALIASES = new Map<string, PackageAliases | undefined>();

/**
 * A package's own aliases, remembered for the process (P82): every service
 * that mounts a package, and every one whose extent holds it, asks the same
 * tsconfig the same question. Forgotten with {@link forgetPackageAliases}.
 */
const aliasesOf = (dir: string): PackageAliases | undefined => {
  if (ALIASES.has(dir)) return ALIASES.get(dir);
  const aliases = readAliases(dir);
  ALIASES.set(dir, aliases);
  return aliases;
};

/** Forgets the aliases {@link aliasesOf} remembered, for a process that reads the disk again (P83). */
export const forgetPackageAliases = (): void => {
  ALIASES.clear();
};

const readAliases = (dir: string): PackageAliases | undefined => {
  const configPath = findTsconfig(dir);
  if (configPath === undefined) return undefined;
  const read = readTsconfig(configPath);
  if (read.error !== undefined) return undefined;
  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    boundedConfigHost(installCeilingOf(dir)),
    dirname(configPath),
    undefined,
    configPath,
  );
  const { paths, baseUrl, pathsBasePath } = parsed.options;
  if (paths === undefined || Object.keys(paths).length === 0) return undefined;
  const base = typeof pathsBasePath === 'string' ? pathsBasePath : (baseUrl ?? dirname(configPath));
  return { dir, paths, base, baseUrl };
};

/** Whether one `paths` key names a specifier: exactly, or around its one `*`. */
const aliasMatches = (pattern: string, specifier: string): boolean => {
  const star = pattern.indexOf('*');
  if (star === -1) return pattern === specifier;
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  return (
    specifier.length >= prefix.length + suffix.length &&
    specifier.startsWith(prefix) &&
    specifier.endsWith(suffix)
  );
};

/**
 * The resolution mode of one import, the way the compiler would have asked it.
 *
 * The hook below is handed names rather than the literals they were written as,
 * and in a module system with two kinds of import the kind is part of the
 * question. The literal is found again by its text among the file's imports,
 * which the compiler keeps on the file without declaring; where it is not there
 * the file's own format is the answer the compiler would give most imports.
 */
const modeOf = (
  file: ts.SourceFile | undefined,
  name: string,
  options: ts.CompilerOptions,
): ts.ResolutionMode => {
  if (file === undefined) return undefined;
  const imports = (file as { imports?: readonly ts.StringLiteralLike[] }).imports;
  const literal = imports?.find((usage) => usage.text === name);
  return literal === undefined
    ? file.impliedNodeFormat
    : ts.getModeForUsageLocation(file, literal, options);
};

/**
 * A package of the workspace a bare name can reach without an install (R152).
 *
 * `manifest` is kept because the way in is written there: its `exports` map, or
 * the older fields a package without one is entered through.
 */
interface NamedMember {
  /** Absolute path of the package. */
  readonly dir: string;
  readonly manifest: Readonly<Record<string, unknown>>;
}

/**
 * The workspace packages of a service's extent, by the name each is imported by.
 *
 * Which packages is not a second answer to "which files are the repository's".
 * It is the extent {@link serviceSourceDirs} gives, the same list that decides
 * which files are opened (R96, R115): a named package whose directory is one of
 * those directories, or inside one, and no other. A service read at the root of
 * a workspace has the whole workspace in its extent, so every member is here; a
 * member read as a service has itself and what it declares. A package of the
 * workspace the service does not declare stays unresolved by name, exactly as
 * its files stay unopened.
 *
 * Nearest workspace first, so a nested workspace answers for its own names; a
 * name two members share is the first one's.
 */
const namedMembersOf = (rootDir: string): ReadonlyMap<string, NamedMember> => {
  const extent = serviceSourceDirs(rootDir);
  const own = extent[0] as string;
  const roots = [...(workspaceGlobs(own).length > 0 ? [own] : []), ...workspaceRootsAbove(own)];
  const inExtent = (dir: string): boolean => extent.some((at) => isWithinDir(dir, at));
  const found = new Map<string, NamedMember>();
  for (const root of roots) {
    for (const { name, dir } of workspacePackages(root)) {
      if (found.has(name) || !inExtent(dir)) continue;
      found.set(name, { dir, manifest: readPackageJson(dir) ?? {} });
    }
  }
  return found;
};

/** A bare specifier split into the package it names and the subpath inside it. */
const splitSpecifier = (specifier: string): { name: string; subpath: string } | undefined => {
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.includes('\\')) {
    return undefined;
  }
  const parts = specifier.split('/');
  const width = specifier.startsWith('@') ? 2 : 1;
  if (parts.length < width || parts.slice(0, width).some((part) => part === '')) return undefined;
  const rest = parts.slice(width).join('/');
  return { name: parts.slice(0, width).join('/'), subpath: rest === '' ? '.' : `./${rest}` };
};

/**
 * Every path a target of an `exports` map names, in the order the map names them.
 *
 * Under every condition rather than the one set a runtime would pick: the
 * question is which of the package's own files the specifier means, and on a
 * clone with nothing built the condition a runtime takes usually names an output
 * that is not there while the one beside it names the source. The first path
 * that is a file wins, so the map's own order still decides between two that
 * both are.
 */
const exportTargets = (target: unknown, star: string | undefined): string[] => {
  if (typeof target === 'string') {
    return [star === undefined ? target : target.split('*').join(star)];
  }
  if (Array.isArray(target)) return target.flatMap((item) => exportTargets(item, star));
  if (typeof target === 'object' && target !== null) {
    return Object.values(target).flatMap((item) => exportTargets(item, star));
  }
  return [];
};

/**
 * What a package's manifest says one of its subpaths is, as paths relative to it.
 *
 * The `exports` map when there is one, and then it is the whole answer: a
 * subpath the map does not name is not importable. Its keys either all name
 * subpaths or none do, in which case the object is the conditions of `.`. A
 * pattern key has one `*`, and of the patterns that match, the one with the
 * longest literal start wins, which is how a runtime reads the map too. Without
 * a map, `.` is the package's declared entry and anything else is a path inside
 * it.
 */
const manifestTargets = (manifest: Readonly<Record<string, unknown>>, subpath: string): string[] => {
  const map = manifest['exports'];
  if (map === undefined || map === null) {
    if (subpath !== '.') return [subpath];
    const entries = ['types', 'typings', 'module', 'main']
      .map((field) => manifest[field])
      .filter((value): value is string => typeof value === 'string');
    return [...entries, './index'];
  }
  if (typeof map !== 'object' || Array.isArray(map)) {
    return subpath === '.' ? exportTargets(map, undefined) : [];
  }
  const entries = map as Record<string, unknown>;
  const keys = Object.keys(entries);
  if (!keys.every((key) => key.startsWith('.'))) {
    return subpath === '.' ? exportTargets(entries, undefined) : [];
  }
  if (Object.hasOwn(entries, subpath)) return exportTargets(entries[subpath], undefined);
  let best: { key: string; star: string } | undefined;
  for (const key of keys) {
    const at = key.indexOf('*');
    if (at === -1 || !aliasMatches(key, subpath)) continue;
    if (best !== undefined && best.key.indexOf('*') >= at) continue;
    best = { key, star: subpath.slice(at, subpath.length - (key.length - at - 1)) };
  }
  return best === undefined ? [] : exportTargets(entries[best.key], best.star);
};

/**
 * The files one written path may stand for, source first.
 *
 * A manifest names what a runtime loads, which is usually the compiled `.js`
 * of a source file sitting beside it under another extension; the compiler
 * makes the same substitution for a relative import, and this is that
 * substitution for a path a manifest wrote. A path with no extension is tried
 * as a file and then as a directory's index.
 */
const STAND_INS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [/\.(ts|tsx|mts|cts)$/, ['']],
  [/\.js$/, ['.ts', '.tsx', '.d.ts']],
  [/\.jsx$/, ['.tsx', '.d.ts']],
  [/\.mjs$/, ['.mts', '.d.mts']],
  [/\.cjs$/, ['.cts', '.d.cts']],
];

/** The compiler's name for a file's kind; declaration suffixes before the rest. */
const EXTENSIONS: ReadonlyArray<readonly [string, ts.Extension]> = [
  ['.d.ts', ts.Extension.Dts],
  ['.d.mts', ts.Extension.Dmts],
  ['.d.cts', ts.Extension.Dcts],
  ['.tsx', ts.Extension.Tsx],
  ['.mts', ts.Extension.Mts],
  ['.cts', ts.Extension.Cts],
  ['.ts', ts.Extension.Ts],
];

const extensionOf = (file: string): ts.Extension =>
  EXTENSIONS.find(([suffix]) => file.endsWith(suffix))?.[1] ?? ts.Extension.Ts;

const candidateFiles = (path: string): string[] => {
  const standIn = STAND_INS.find(([pattern]) => pattern.test(path));
  if (standIn !== undefined) {
    const [pattern, replacements] = standIn;
    return replacements.map((ext) => (ext === '' ? path : path.replace(pattern, ext)));
  }
  if (/\.[cm]?jsx?$|\.json$/.test(path)) return [];
  return [
    ...IMPLICIT_EXTENSIONS.map((ext) => `${path}${ext}`),
    `${path}.d.ts`,
    ...IMPLICIT_EXTENSIONS.map((ext) => join(path, `index${ext}`)),
    join(path, 'index.d.ts'),
  ];
};

/** Directories a package's build is written to, beside the `src` it is built from. */
const BUILT = /^(?:\.\/)?(?:dist|lib|build|out|esm|cjs)\//;

/**
 * The files a package's source may be entered through, for a package nobody
 * built (P78): what its manifest names, then each of those under `src/` where
 * the manifest names a build output, then `src/index` and `index` for the
 * package itself, or the subpath under `src/` and under its root.
 */
const sourceTargets = (targets: readonly string[], subpath: string): string[] => {
  const rebuilt = targets.flatMap((target) => (BUILT.test(target) ? [target.replace(BUILT, './src/')] : []));
  const fallbacks = subpath === '.' ? ['./src/index', './index'] : [`./src/${subpath.slice(2)}`, subpath];
  return [...new Set([...targets, ...rebuilt, ...fallbacks])];
};

/**
 * The paths a package of the workspace, at `dir`, is entered through for one
 * of its subpaths (`.` for the package itself), absolute, the likeliest
 * first (P356): what its manifest names - its `exports` map, else its
 * `module` and `main` - and then the source each is built from, as
 * {@link sourceTargets} has it, the way a bare import of a workspace member
 * is resolved where nothing is installed. Only paths inside the package and
 * under no `node_modules`; a declaration file (`.d.ts`) names no code and is
 * left out. Whether each is a file is the caller's to ask, with the
 * extensions its runtime tries.
 */
export const workspaceMemberEntries = (dir: string, subpath: string): string[] => {
  const paths = pathsOf(dir);
  const manifest = readPackageJson(dir) ?? {};
  const targets = manifestTargets(manifest, subpath).filter((target) => !/\.d\.[cm]?ts$/.test(target));
  return sourceTargets(targets, subpath).flatMap((target) => {
    const path = paths.resolve(dir, target);
    const segments = paths.relative(dir, path).split(/[\\/]/);
    return segments[0] === '..' || segments.includes('node_modules') ? [] : [path];
  });
};

/**
 * Where the declarations or the code of a package's build would be, by what its
 * manifest names, absolute, there or not (R235). A pattern of its `exports`
 * names no file.
 */
export const builtEntriesOf = (dir: string): string[] => {
  const manifest = readPackageJson(dir) ?? {};
  const map = manifest['exports'];
  const targets = [
    ...['types', 'typings', 'module', 'main'].map((field) => manifest[field]).filter((value): value is string => typeof value === 'string'),
    ...exportTargets(map, undefined),
  ].filter((target) => BUILT.test(target) && !target.includes('*'));
  return [...new Set(targets.flatMap((target) => candidateFiles(resolve(dir, target))))].filter((path) => isWithinDir(path, dir));
};

/** A bare specifier split into the package it names and its subpath inside it (`.` for the package itself), or nothing for a relative or absolute path (P356). */
export const packageSpecifierParts = (specifier: string): { name: string; subpath: string } | undefined => splitSpecifier(specifier);

/**
 * The compiler options a root is read with, for asking what resolves before
 * anything is mounted: an `extends` naming a package found from an install
 * inside the bound alone, as the project's compiler finds it (P357).
 */
const compilerOptionsAt = (configPath: string | undefined, ceiling: string | undefined): ts.CompilerOptions => {
  if (configPath === undefined) return { ...FALLBACK_COMPILER_OPTIONS };
  const read = readTsconfig(configPath);
  if (read.error !== undefined) return {};
  return ts.parseJsonConfigFileContent(
    read.config,
    boundedConfigHost(ceiling),
    dirname(configPath),
    undefined,
    configPath,
  ).options;
};

/** A file at the root, which need not exist, that a package is resolved from. */
const INSTALL_PROBE = '__flowatlas_install_probe__.ts';

/** Whether a package resolves from the root as the disk stands: installed, or aliased by the service's own paths. */
const installedFrom = (rootDir: string, configPath: string | undefined): ((name: string) => boolean) => {
  const ceiling = installCeilingOf(rootDir);
  const options = compilerOptionsAt(configPath, ceiling);
  // Resolved as the project's compiler resolves it: no install above the bound (P340, P357).
  const host = boundedConfigHost(ceiling);
  const answers = new Map<string, boolean>();
  return (name) => {
    let known = answers.get(name);
    if (known === undefined) {
      known =
        existsSync(join(rootDir, 'node_modules', name)) ||
        ts.resolveModuleName(name, join(rootDir, INSTALL_PROBE), options, host).resolvedModule !== undefined;
      answers.set(name, known);
    }
    return known;
  };
};

/**
 * Which package sources a service reads in place of an install (P78): each
 * one it has not installed, is not a package of its own extent, and is not
 * the directory the service itself is in.
 *
 * The virtual root is spelled with forward slashes and every directory is
 * compared that way (P83), so a mount on Windows is held where the compiler
 * will ask for it.
 */
const mountsFor = (
  rootDir: string,
  request: StandInRequest | undefined,
  members: ReadonlyMap<string, NamedMember>,
  installed: (name: string) => boolean,
): Mount[] => {
  if (request === undefined || request.packages.length === 0) return [];
  const extent = serviceSourceDirs(rootDir).map((dir) => resolve(dir));
  const root = resolve(rootDir);
  return request.packages
    .filter(
      (pkg) =>
        !members.has(pkg.name) &&
        !extent.some((dir) => isWithinDir(pkg.dir, dir)) &&
        !isWithinDir(root, pkg.dir) &&
        !installed(pkg.name),
    )
    .map((pkg) => ({ source: pkg, virtual: virtualRootOf(root, pkg.name) }))
    .sort((a, b) => (a.source.name < b.source.name ? -1 : a.source.name > b.source.name ? 1 : 0));
};

/** A mounted package's own aliases (R141), spelled at the path it is mounted at. */
const mountedAliases = (mount: Mount): PackageAliases | undefined => {
  const own = aliasesOf(mount.source.dir);
  if (own === undefined) return undefined;
  // Compared and moved with forward slashes (P83): the compiler's paths are
  // spelled so on every OS, and the source's directory is the OS's own.
  const dir = toPosixPath(mount.source.dir).replace(/\/+$/, '');
  const moved = (path: string): string =>
    isWithinDir(path, dir) ? mount.virtual + toPosixPath(path).slice(dir.length) : path;
  return {
    dir: mount.virtual,
    paths: own.paths,
    base: moved(own.base),
    baseUrl: own.baseUrl === undefined ? undefined : moved(own.baseUrl),
  };
};

/**
 * A workspace package's file, reached by the name the package is imported by,
 * when nothing is installed (R152).
 *
 * Inside a workspace, one package importing another by its name is resolved
 * through the link the package manager puts under `node_modules`. A clone with
 * nothing installed has no such link, and unless a tsconfig happens to alias
 * that exact name the import resolves to nothing and every call through it is
 * lost. The repository has already said everything the link would: the member
 * is named in its manifest, and the manifest's `exports` map says which of its
 * files each subpath is.
 *
 * Three things keep this from reaching further than that.
 *
 * - It is asked last. Whatever the service's configuration resolves (an
 *   installed package, a `paths` alias, a package's own alias) wins, so a clone
 *   with dependencies installed reads what it read before.
 * - Only a package of the service's extent can be named ({@link namedMembersOf}),
 *   so the answer to which files are the repository's stays one answer.
 * - The file must be inside the package whose manifest named it and under no
 *   `node_modules`. A target written as `../elsewhere` is refused, not followed.
 *
 * What the manifest names is tried first, and then the source it is built from
 * ({@link sourceTargets}), for a member exactly as for a package mounted from
 * outside. A member whose `exports` name only its build - `./dist/types/index.d.ts`,
 * `./dist/types.mjs` - names files a fresh clone does not have, and reading the
 * targets alone left every import of it unresolved: a server whose controllers
 * all take their prefix from an enum of such a member read almost none of its
 * routes, every other prefix a `route-path-dynamic` row (R180). A
 * built member still answers with its build, because the written target is a
 * file and comes first. `source` says only whether the file is read as an
 * install would be: a member's files are the repository's own.
 *
 * One answer per specifier, remembered: it depends on the manifest and the file
 * system and on nothing about the file that asked.
 */
const workspaceMemberResolution = (
  members: ReadonlyMap<string, NamedMember>,
  fileExists: (path: string) => boolean,
  { source = false, isRead = () => true }: { source?: boolean; isRead?: (file: string) => boolean } = {},
): ((specifier: string) => ts.ResolvedModuleFull | undefined) => {
  const answers = new Map<string, ts.ResolvedModuleFull | undefined>();
  const answer = (specifier: string): ts.ResolvedModuleFull | undefined => {
    const split = splitSpecifier(specifier);
    const member = split === undefined ? undefined : members.get(split.name);
    if (split === undefined || member === undefined) return undefined;
    const targets = manifestTargets(member.manifest, split.subpath);
    // A subpath a member's map withholds stays withheld: there is no build of
    // it to stand in for.
    const tried = source || targets.length > 0 ? sourceTargets(targets, split.subpath) : [];
    for (const target of tried) {
      const path = resolve(member.dir, target);
      const inside = relative(member.dir, path);
      const segments = inside.split(sep);
      if (segments[0] === '..' || segments.includes('node_modules')) continue;
      const file = candidateFiles(path).find((each) => isRead(each) && fileExists(each));
      if (file === undefined) continue;
      // A package source is read as an install would be: from outside the
      // repository, at the path an install would have.
      // Spelled with forward slashes, as the compiler spells every path it
      // resolves, whatever the OS joined it with (P83).
      return {
        resolvedFileName: toPosixPath(file),
        extension: extensionOf(file),
        isExternalLibraryImport: source,
      };
    }
    return undefined;
  };
  return (specifier) => {
    if (!answers.has(specifier)) answers.set(specifier, answer(specifier));
    return answers.get(specifier);
  };
};

/** How a manifest says that a dependency is a folder and nothing to install. */
const IS_FOLDER = /^(?:file|link|portal|workspace):/;

/** The dependencies a service declares as folders, each with the path it is written with, if any. */
export const folderDependencies = (rootDir: string): Array<{ name: string; path: string | undefined }> => {
  const manifest = readPackageJson(rootDir);
  return [manifest?.dependencies, manifest?.devDependencies].flatMap((section) =>
    Object.entries(section ?? {}).flatMap(([name, spec]) =>
      typeof spec === 'string' && IS_FOLDER.test(spec) ? [{ name, path: spec.startsWith('workspace:') ? undefined : spec.replace(IS_FOLDER, '') }] : [],
    ),
  );
};

/** Whether an install holds a package as something of its own, which a registry gave it, and no link to a folder. */
const isFromRegistry = (rootDir: string, top: string, name: string): boolean => {
  for (let dir = resolve(rootDir); ; dir = dirname(dir)) {
    const at = join(dir, 'node_modules', name);
    if (existsSync(at)) return toPosixPath(realpathSync.native(at)).includes('/node_modules/');
    if (dir === top || dirname(dir) === dir) return false;
  }
};

/**
 * The packages whose source is in the service's repository, by name, of those
 * `isWanted` says. For the listed ones (R235): what `sharedPackages` says is one
 * type for every service has to be read from one place by all of them, and a
 * build is there for some and not for others, is as old as whoever last made it,
 * and has lost what its source says by annotations.
 */
const membersWithSource = (rootDir: string, isWanted: (name: string, dir: string) => boolean): ReadonlyMap<string, NamedMember> => {
  const members = new Map<string, NamedMember>();
  const top = resolve(installCeilingOf(rootDir));
  const folders = folderDependencies(rootDir);
  const isFolder = new Set(folders.map(({ name }) => name));
  const places = [
    ...workspacePackages(top).map(({ name, dir }) => ({ name, dir })),
    ...folders.flatMap(({ name, path }) => (path === undefined ? [] : [{ name, dir: resolve(rootDir, path) }])),
  ];
  for (const { name, dir } of places) {
    if (members.has(name) || isWithinDir(rootDir, dir) || !isWithinDir(dir, top) || !isWanted(name, dir)) continue;
    const manifest = readPackageJson(dir);
    // A folder under another name than it is imported by would give its types that other name.
    if (manifest?.name !== name || (!isFolder.has(name) && isFromRegistry(rootDir, top, name))) continue;
    members.set(name, { dir, manifest });
  }
  return members;
};

/** Where the source a package is entered through would be, absolute, there or not. */
export const sourceEntriesOf = (dir: string): string[] => [...new Set(workspaceMemberEntries(dir, '.').flatMap(candidateFiles))].filter((file) => !isDeclarationName(file));

/** Whether what a package is entered through is there as source. */
const hasSource = (dir: string): boolean => sourceEntriesOf(dir).some((file) => existsSync(file));

const IS_SCRIPT = /\.[cm]?jsx?$/;

/** The directories of the packages each project reads from their source. */
const READ_FROM_SOURCE = new WeakMap<Project, ReadonlySet<string>>();

/** Whether a package at a directory is one a project reads from its source, whatever was built of it (R235). */
export const isReadFromSource = (project: Project, dir: string): boolean => READ_FROM_SOURCE.get(project)?.has(toPosixPath(resolve(dir))) === true;

/**
 * Module resolution for a service whose extent holds packages with aliases of
 * their own (R141), or packages it imports by name (R152).
 *
 * A service is its own directory and the workspace packages it declares, and the
 * project is compiled with the service's tsconfig. A package that imports its own
 * code as `@repositories` — an alias only its own tsconfig defines — asked the
 * service's configuration where that is, and the service's configuration had
 * never heard of it: the import resolved to nothing and the class behind it was
 * never reached.
 *
 * So an import written in a package's file is asked of that package's aliases
 * first, and of the service's configuration otherwise. The first half is narrow
 * on purpose: only a specifier one of the package's own `paths` keys names is
 * asked differently, and when the package's aliases lead nowhere it falls back
 * to the answer it had before. Everything else — every relative import, every
 * installed package, every file of the service itself — is resolved exactly as
 * the service's configuration resolved it, through one cache per configuration
 * so that taking over the hook costs no more than the compiler's own did.
 *
 * Which packages have a say is not decided here. It is the extent
 * {@link serviceSourceDirs} answers, the same list that decides which files are
 * opened below: a package whose files a reader may open is a package whose
 * aliases are honoured, and no other (R115). A package of the workspace the
 * service does not declare has no files in the project and no aliases in it.
 *
 * What neither configuration resolves is then asked of the workspace itself, by
 * the name a package of the extent is imported by
 * ({@link workspaceMemberResolution}). Last, so it only ever answers what would
 * otherwise have been nothing. A package `sharedPackages` lists is the one that
 * is asked first, for its source alone ({@link membersWithSource}); a subpath with
 * none is the compiler's to find in the build. Any other package of the
 * repository is asked last (R256): only where an import of it by its name led
 * into its own folder, to what was built of it, is its source taken instead.
 */
const workspaceResolution = (
  packages: readonly PackageAliases[],
  members: ReadonlyMap<string, NamedMember>,
  sources: ReadonlyMap<string, NamedMember> = new Map(),
  listed: ReadonlyMap<string, NamedMember> = new Map(),
  local: ReadonlyMap<string, NamedMember> = new Map(),
): ResolutionHostFactory => (host) => {
  const canonical = ts.sys.useCaseSensitiveFileNames
    ? (path: string) => path
    : (path: string) => path.toLowerCase();
  const cwd = host.getCurrentDirectory?.() ?? process.cwd();
  // One cache of package manifests for every configuration, because they are
  // the same files on disk whoever is asking about them.
  const packageJsonCache = ts.createModuleResolutionCache(cwd, canonical).getPackageJsonInfoCache();
  const configured = new Map<PackageAliases | undefined, { options: ts.CompilerOptions; cache: ts.ModuleResolutionCache }>();
  const configurationFor = (owner: PackageAliases | undefined, service: ts.CompilerOptions) => {
    let found = configured.get(owner);
    if (found === undefined) {
      // The service's `baseUrl` goes with its `paths`: both are the service's
      // spelling of where a bare name lives, and neither is the package's.
      const { baseUrl: _serviceBase, ...rest } = service;
      const options: ts.CompilerOptions =
        owner === undefined
          ? service
          : {
              ...rest,
              paths: owner.paths,
              pathsBasePath: owner.base,
              ...(owner.baseUrl === undefined ? {} : { baseUrl: owner.baseUrl }),
            };
      found = { options, cache: ts.createModuleResolutionCache(cwd, canonical, options, packageJsonCache) };
      configured.set(owner, found);
    }
    return found;
  };
  // Longest first, so a package nested inside another answers for its own files.
  const byDepth = [...packages].sort((a, b) => b.dir.length - a.dir.length);
  // Asked of every import of every file, and the answer is the directory's
  // (P82): a file is under a package exactly when its directory is the
  // package's or under it.
  const owners = new Map<string, PackageAliases | undefined>();
  const ownerOf = (file: string): PackageAliases | undefined => {
    if (byDepth.length === 0) return undefined;
    const dir = dirname(file);
    if (owners.has(dir)) return owners.get(dir);
    // The file as the compiler spells it, the package as the extent does: on
    // Windows forward slashes against backslashes (P199).
    const owner = byDepth.find((pkg) => isWithinDir(dir, pkg.dir));
    owners.set(dir, owner);
    return owner;
  };
  const byName = workspaceMemberResolution(members, (path) => host.fileExists(path));
  const bySource = workspaceMemberResolution(sources, (path) => host.fileExists(path), { source: true });
  const isRead = (file: string): boolean => !isDeclarationName(file);
  const pick = (from: ReadonlyMap<string, NamedMember>, isMounted: boolean): Map<string, NamedMember> =>
    new Map([...from].filter(([name]) => sources.has(name) === isMounted).map(([name, member]) => [name, sources.get(name) ?? member]));
  const listedOnDisk = workspaceMemberResolution(pick(listed, false), (path) => host.fileExists(path), { isRead });
  const listedMounted = workspaceMemberResolution(pick(listed, true), (path) => host.fileExists(path), { source: true, isRead });
  const localOnDisk = workspaceMemberResolution(pick(local, false), (path) => host.fileExists(path), { isRead });
  const localMounted = workspaceMemberResolution(pick(local, true), (path) => host.fileExists(path), { source: true, isRead });
  const localSource = (name: string): ts.ResolvedModuleFull | undefined => localOnDisk(name) ?? localMounted(name);
  const localDirs = new Map([...local].map(([name, { dir }]) => [name, [dir, realpathSync.native(dir), sources.get(name)?.dir ?? dir]]));
  const notBuilt = (name: string, found: ts.ResolvedModuleFull | undefined): ts.ResolvedModuleFull | undefined => {
    if (found === undefined || local.size === 0 || !(isDeclarationName(found.resolvedFileName) || IS_SCRIPT.test(found.resolvedFileName))) return found;
    const dirs = localDirs.get(splitSpecifier(name)?.name ?? '') ?? [];
    return dirs.some((dir) => isWithinDir(found.resolvedFileName, dir)) ? (localSource(name) ?? found) : found;
  };

  return {
    resolveModuleNames: (names, containingFile, _reused, redirected, options, containingSourceFile) => {
      const owner = ownerOf(containingFile);
      const resolve = (name: string, config: ReturnType<typeof configurationFor>) =>
        ts.resolveModuleName(
          name,
          containingFile,
          config.options,
          host,
          config.cache,
          redirected,
          modeOf(containingSourceFile, name, config.options),
        ).resolvedModule;
      const service = configurationFor(undefined, options);
      const own = owner === undefined ? undefined : configurationFor(owner, options);
      return names.map((name) => {
        const source = listedOnDisk(name) ?? listedMounted(name);
        if (source !== undefined) return source;
        const claimed =
          own !== undefined &&
          owner !== undefined &&
          Object.keys(owner.paths).some((pattern) => aliasMatches(pattern, name));
        return notBuilt(name, (claimed ? resolve(name, own) : undefined) ?? resolve(name, service) ?? byName(name) ?? bySource(name));
      });
    },
  };
};

/** How each project that has submodules below it opens the files its imports reach in them (R233). */
const REACHES = new WeakMap<Project, () => void>();

/**
 * Opens the files of submodules below a service that its imports reach, and
 * closes the ones none reaches any more (R233).
 *
 * A walk of the service stops at a submodule, so the file of a library kept in
 * one is opened as an import names it: that file, and what it imports in turn.
 * That is what tells a library the service runs, whose functions its calls land
 * in, from the application next to it in the same folder. {@link createProject}
 * has done it once; a project held open between rebuilds does it again after
 * its files changed, as opening it afresh would. Nothing happens for a project
 * with no submodule below it, or one whose submodules are all services of their
 * own, which are read as themselves and not again through an import.
 */
export const openReachedSubmoduleFiles = (project: Project): void => REACHES.get(project)?.();

const reachInto = (
  project: Project,
  inLibrary: (path: string) => boolean,
  extensions: readonly string[],
  factory: ResolutionHostFactory,
): (() => void) => {
  let reached = new Set<SourceFile>();
  return () => {
    const host = project.getModuleResolutionHost();
    const options = project.getCompilerOptions();
    const resolver = factory(host, () => options);
    const now = new Set<SourceFile>();
    const queue = project.getSourceFiles().filter((file) => !reached.has(file));
    for (const file of queue) {
      const names = ts.preProcessFile(file.getFullText(), true, true).importedFiles.map((each) => each.fileName);
      const resolved = resolver.resolveModuleNames?.(names, file.getFilePath(), undefined, undefined, options, file.compilerNode) ?? [];
      for (const target of resolved) {
        const path = target?.resolvedFileName;
        if (path === undefined || path.includes('/node_modules/') || isDeclarationName(path)) continue;
        if (!extensions.some((extension) => path.endsWith(extension)) || !inLibrary(path)) continue;
        const opened = project.addSourceFileAtPath(path);
        if (now.has(opened)) continue;
        now.add(opened);
        queue.push(opened);
      }
    }
    for (const file of reached) if (!now.has(file)) project.removeSourceFile(file);
    reached = now;
  };
};

/**
 * Loads a repository for analysis.
 *
 * Files are listed from the roots {@link sourceRootsOf} names rather than taken
 * from the tsconfig's own file list, because a repository usually compiles its
 * tests and build output too and reading those doubles the work for nothing.
 * The tsconfig is still honoured for compiler options and
 * path mappings, which is what type resolution depends on — and a declared
 * package's own path mappings are honoured for that package's own files, and a
 * package of the extent imported by its name is found without an install, which
 * is what {@link workspaceResolution} is about.
 */
export const createProject = (options: CreateProjectOptions): Project => {
  const { rootDir, tsconfig, readTestDirectories } = options;
  // A reading no build or command bounded reads no higher than its root,
  // widened to the workspace declaring it (P357).
  boundWalksBelow(rootDir);
  const skipped = new Map<string, string[]>();
  // Recorded with forward slashes, as the compiler names the files it opened
  // (P199), so one directory is one key and a path sliced from it is POSIX on
  // every OS.
  const tests = testDirectoriesOf(rootDir, readTestDirectories, (dir, files) => {
    const key = toPosixPath(dir);
    skipped.set(key, [...(skipped.get(key) ?? []), ...files.map(toPosixPath)]);
  });
  const tsConfigFilePath = findTsconfig(rootDir, tsconfig);
  const conventions = options.conventions ?? [];
  // What the framework builds in from outside the root is part of the extent
  // before the extent is asked (P243). `conventionsFor` has said so already
  // for every reader that asked it, and saying it twice changes nothing.
  widenServiceExtent(rootDir, conventions.flatMap((convention) => convention.extent ?? []));
  // Every package of the extent, one nested in the service's directory too: a
  // package whose files may be opened is one whose aliases are honoured (R115).
  const packages = extentMembers(rootDir);
  const members = namedMembersOf(rootDir);
  // The packages whose source stands in for an install (P78), decided before
  // the project exists: whether a package is installed is asked of the disk
  // as it is, before anything is mounted over it.
  const installed = installedFrom(rootDir, tsConfigFilePath);
  const mounts = mountsFor(rootDir, options.standIns, members, installed);
  const aliases = [
    ...packages.flatMap((dir) => aliasesOf(dir) ?? []),
    ...mounts.flatMap((mount) => mountedAliases(mount) ?? []),
  ];
  const sources = new Map<string, NamedMember>(
    mounts.map((mount) => [mount.source.name, { dir: mount.virtual, manifest: mount.source.manifest }]),
  );

  const shared = options.sharedPackages ?? [];
  const listed = shared.length === 0 ? new Map<string, NamedMember>() : membersWithSource(rootDir, (name) => shared.includes(name));
  const localPackages = options.localPackages === undefined ? undefined : localPackagesOf(rootDir, options.localPackages);
  const local =
    localPackages === undefined || options.localPackages?.isOff === true
      ? new Map<string, NamedMember>()
      : membersWithSource(rootDir, (name, dir) => !shared.includes(name) && localPackages.isRead(dir) && hasSource(dir));

  // Aliases the tsconfig does not name and the repository still resolves
  // (P240): those of the projects a solution tsconfig refers to, and those a
  // framework's build would have written. Merged under the tsconfig's own,
  // every target absolute, so the base each was written against does not matter.
  const own = compilerOptionsAt(tsConfigFilePath, installCeilingOf(rootDir));
  const supplied = conventionAliases(rootDir, tsConfigFilePath, own.paths, conventions);
  const extraPaths =
    Object.keys(supplied.paths).length === 0
      ? {}
      : {
          paths: { ...supplied.paths, ...(own.paths ?? {}) },
          ...(own.pathsBasePath === undefined && own.baseUrl === undefined
            ? { pathsBasePath: toPosixPath(tsConfigFilePath === undefined ? rootDir : dirname(tsConfigFilePath)) }
            : {}),
        };

  // A repository with no TypeScript among its own sources reads its scripts (P274).
  const roots = sourceRootsOf(rootDir, options);
  // The services nested inside this one are read as themselves (R205).
  const leftOut = leftOutOf(rootDir, options.excluded);
  const ownExtensions = ownExtensionsOf(rootDir, tests, roots, leftOut);
  const scripts = ownExtensions === SCRIPT_EXTENSIONS;

  const project = new Project({
    ...(tsConfigFilePath === undefined ? {} : { tsConfigFilePath }),
    skipAddingFilesFromTsConfig: true,
    compilerOptions: {
      ...(tsConfigFilePath === undefined ? FALLBACK_COMPILER_OPTIONS : {}),
      ...extraPaths,
      ...(scripts ? { allowJs: true, checkJs: false } : {}),
    },
    // An install above the repository is not the repository's (P340): the
    // compiler looks for `node_modules` and `@types` in every directory up to
    // the file system's root, and finds none above the checkout here.
    fileSystem: boundedInstalls(installCeilingOf(rootDir), mounts.length === 0 ? undefined : mountedFileSystem(mounts)),
    // Only inside a workspace, or where a package's source stands in. A service
    // with no package of its own to alias, none to import by name and no source
    // read in place of an install, which is every service outside a workspace,
    // keeps the compiler's own resolution untouched rather than an imitation of it.
    ...(aliases.length === 0 && members.size === 0 && sources.size === 0 && listed.size === 0 && local.size === 0
      ? {}
      : { resolutionHost: workspaceResolution(aliases, members, sources, listed, local) }),
  });
  READ_FROM_SOURCE.set(project, new Set([...[...listed.values()].filter(({ dir }) => hasSource(dir)), ...local.values()].map(({ dir }) => toPosixPath(resolve(dir)))));
  if (localPackages !== undefined) keepLocalPackages(project, localPackages);

  // The service's own roots first, then every other directory its code is in. A
  // test by its name is left out without a word; a directory named like a test
  // is left out and recorded with the files it held, unless the service named it
  // to be read (`readTestDirectories`).
  //
  // A workspace member whose handlers live in a sibling package used to have
  // those files opened anyway — the checker resolved into them, so they were in
  // the project — and then excluded from every walk, which is how a repository
  // came to have all of its routes and none of their bodies. Opening them here as
  // well as resolving them is what lets a clone with nothing installed read the
  // same code as one with everything installed.
  //
  // Listed rather than globbed, and that is not a style choice. A glob makes the
  // parser walk the directory tree under it, and the tree it walks is the one it
  // already holds — which includes any directory the tsconfig named. A scheduling app's
  // `apps/web` compiles a declaration file from a package that was deleted, so
  // `packages/app-store` holds a child that exists only in the tsconfig, and a
  // glob over that package walked into it and stopped the whole reading with
  // "Directory not found". The list comes from the file system and holds only
  // files that are there. It is also the list `listRepoSources` makes from the
  // same roots, so what a build stamps and what this opens are one answer (R170).
  const opened: SourceFile[] = [];
  for (const file of sourceFilesUnder(rootDir, tests, roots, ownExtensions, leftOut)) {
    opened.push(project.addSourceFileAtPath(join(rootDir, file)));
  }
  const builtIn = conventions.flatMap((convention) => convention.extent ?? []).map((dir) => resolve(dir));
  for (const dir of membersBeyond(rootDir, roots, leftOut)) {
    // A directory the framework builds in is the application's code, and gets
    // the imports the framework adds to it (P243); a package it declares does not.
    const application = builtIn.some((at) => isWithinDir(dir, at));
    for (const file of sourceFilesUnder(dir, tests, sourceRootsOf(dir), SOURCE_EXTENSIONS, leftOutOf(dir, undefined))) {
      const added = project.addSourceFileAtPath(join(dir, file));
      if (application) opened.push(added);
    }
  }
  // And what those reach in an application kept as a submodule, which no walk
  // enters (R233): where the service's roots or its packages take that place in, as
  // they would have were it a plain folder. One beside them stays unread, as a
  // plain folder beside them is.
  const services = (options.excluded ?? []).map((dir) => resolve(rootDir, dir));
  const libraries = submodulesApartBelow(rootDir).filter((dir) => !services.some((at) => isWithinDir(dir, at)));
  if (libraries.length > 0) {
    const covered = [...roots.map((root) => join(rootDir, root)), ...extentMembers(rootDir)];
    const inLibrary = (path: string): boolean =>
      libraries.some((dir) => isWithinDir(path, dir)) && covered.some((dir) => isWithinDir(path, dir)) && !services.some((at) => isWithinDir(path, at));
    REACHES.set(project, reachInto(project, inLibrary, ownExtensions, workspaceResolution(aliases, members, sources, listed, local)));
    openReachedSubmoduleFiles(project);
  }
  // Once every file is open, so an import is added for a name only where the
  // file that gives it is read (P240).
  installConventions(project, rootDir, conventions, supplied, opened);
  // After the sources are opened, before anything builds the program: a shape
  // is decided by whether the package resolves, and stands in from the first
  // import the checker resolves.
  //
  // A shape file of the project's own goes before a reader's built-in shape of
  // the same package, and neither is read for a package whose source is (D3).
  const mounted = new Set(sources.keys());
  const userShapes = (options.standIns?.shapeFiles ?? []).flatMap((reading) => reading.shapes);
  installDeclarationShapes(
    project,
    rootDir,
    [...userShapes, ...(options.shapes ?? [])].filter((shape) => !mounted.has(shape.package)),
  );
  if (options.standIns !== undefined) {
    recordStandIns(project, {
      rootDir,
      index: {
        sources: new Map(options.standIns.packages.map((source) => [source.name, source])),
        ambiguous: options.standIns.ambiguous,
      },
      mounts,
      ambiguous: new Map([...options.standIns.ambiguous].filter(([name]) => !installed(name) && !members.has(name))),
      shapeFiles: options.standIns.shapeFiles,
      ownShapeFiles: options.standIns.ownShapeFiles,
      speaksForProject: options.standIns.speaksForProject,
      installed: new Set(userShapes.map((shape) => shape.package).filter((name) => installed(name) || members.has(name))),
    });
  }
  TSCONFIG_REACH.set(project, tsconfigReachOf(tsConfigFilePath, readingCeilingOf(rootDir), installCeilingOf(rootDir)));
  SKIPPED_TEST_DIRECTORIES.set(
    project,
    new Map([...skipped].map(([dir, files]) => [dir, [...new Set(files)].sort()])),
  );
  return project;
};

/**
 * The reason written on a file the parser could not read.
 *
 * Exported because the advice catalogue in the command keys on it, and a reason
 * spelled in two places is a reason that will one day be spelled two ways.
 */
export const UNREADABLE_FILE_REASON = 'file-not-parsed';

/**
 * The shape {@link reportUnreadableSources} needs from whoever is reading.
 *
 * Deliberately narrower than the extraction context every reader already holds,
 * which satisfies it: this function has no business with the configuration, the
 * manifest or the adapters, and a parameter that named the whole context would
 * let it grow one.
 */
export interface UnreadableSourceContext {
  readonly project: Project;
  readonly repoDir: string;
  readonly builder: GraphBuilder;
}

/** The first sentence of a diagnostic, which may arrive as a chain of them. */
const firstSentence = (text: string | DiagnosticMessageChain): string =>
  typeof text === 'string' ? text : (text.getMessageText() ?? '');

/**
 * The parser's first complaint about a file, when it has one.
 *
 * Written once because two things ask it — the rows below and the counts beside
 * them — and a file that is unreadable for the report but readable for the
 * count would be the arithmetic this whole shape exists to remove.
 */
const firstSyntaxError = (program: Program, file: SourceFile): DiagnosticWithLocation | undefined =>
  program.getSyntacticDiagnostics(file)[0];

/**
 * How many source files a reading opened, and how many of them it could read.
 *
 * Every reader answers these three the same way, because the question is about
 * the files and not about what any reader makes of them. It used to be one
 * number per reader, named `files`, and it counted everything opened; a file
 * the parser gave up on was in it, so the only figure that said anything about
 * that file said it had been read. The difference is written out rather than
 * left to be worked out, because a reader who does not know to subtract reads
 * the first number as the second.
 */
export interface SourceCounts {
  /** Source files the reader opened. */
  readonly files: number;
  /** Of those, the ones the parser read. */
  readonly filesRead: number;
  /** The rest, each of which has a row of its own naming it. */
  readonly filesUnreadable: number;
}

/**
 * What every reader records about the repository it read.
 *
 * The part of a reader's counts that is not about that reader. A reader adds
 * what only it counts by extending this, so a count that is everyone's is
 * declared once and cannot be spelled three ways.
 */
export interface RepoStats extends SourceCounts {
  /**
   * Calls whose receiver is declared in an installed package, counted per
   * package. They are not edges and not unresolved rows: they are what a
   * reading decided not to follow, and counting them keeps that decision
   * visible instead of silent.
   */
  skippedExternalCalls: Record<string, number>;
  /**
   * Calls that publish or subscribe, by their name or their library, and that
   * no reader drew an end for (R254): kept with where they are, so that a
   * service nobody read the messages of is not taken for one that has none.
   * Written only when there were any.
   */
  messageCallsUnread?: readonly MessageCallsUnread[];
  /** The transports a library it imports or installs is of, beside those of the ends drawn: what one of those calls may be on where it does not say. */
  messageTransports?: readonly string[];
  /** The calls into a package that name two transports and what to carry from one to the other. */
  messageBridges?: readonly MessageBridge[];
}

/**
 * Counts the sources of a parsed project, readable and not.
 *
 * Takes the project rather than the whole reading context, because that is all
 * the question needs: a half of a reading that shares a project with another
 * half gets the same answer without either half having to ask the other.
 */
export const countSources = (project: Project): SourceCounts => {
  const program = project.getProgram();
  // A shape held in memory stands for a package, and is no file of this one;
  // nor is a module of names a framework would have written (P240).
  const files = project
    .getSourceFiles()
    .filter((file) => !isDeclarationShape(project, file.getFilePath()) && !isConventionModule(project, file.getFilePath()));
  const unreadable = files.filter((file) => firstSyntaxError(program, file) !== undefined);
  return {
    files: files.length,
    filesRead: files.length - unreadable.length,
    filesUnreadable: unreadable.length,
  };
};

/**
 * Records every file the parser could not read, as a row naming it.
 *
 * This is one function rather than one per reader on purpose. Every reader
 * opens its repository through {@link createProject} and every reader has a
 * builder to write into, so the question "could this file be parsed at all" is
 * the same question in all three and its answer should be worded once. Asked
 * three times it would drift: three reasons, three levels, three sentences, and
 * a report that groups by reason would show the same hole under three headings.
 *
 * The question asked is syntactic and nothing more. `getPreEmitDiagnostics`
 * over a project answers a much larger one — every unresolved import in every
 * repository whose dependencies are not installed — and that answer is noise
 * here, because a file whose types do not resolve is still read and still
 * produces nodes and edges. A file with a syntax error produces nothing at all.
 *
 * The row is left at the default level, which is `action`. A file that did not
 * parse is not the tool describing its own limits; it is a hole in the graph
 * with a cause somebody can go and fix. The other place the evidence survives
 * is {@link SourceCounts}, which since R75 says how many files were opened and
 * how many were read rather than leaving the two to be told apart by hand.
 *
 * One row per file, not one per diagnostic. A single missing brace produces a
 * cascade of complaints that are all the same event, and the first of them is
 * the one that points at where the reading came apart.
 */
export const reportUnreadableSources = (
  context: UnreadableSourceContext,
): readonly Unresolved[] => {
  const { project, repoDir, builder } = context;
  const program = project.getProgram();
  const rows: Unresolved[] = [];
  for (const file of project.getSourceFiles()) {
    const first = firstSyntaxError(program, file);
    if (first === undefined) continue;
    const row: Unresolved = {
      file: normalizeFilePath(file.getFilePath(), repoDir),
      line: first.getLineNumber(),
      reason: UNREADABLE_FILE_REASON,
      message: 'the parser could not read this file, so nothing in it is in the graph',
      // The compiler's own complaint goes in the advice rather than in the
      // message, because the report prints one sentence beside a place and that
      // sentence is this one. What the parser choked on is the only thing that
      // tells a reader where to start, and saying it twice in one row would
      // only make the row longer.
      hint: `${firstSentence(first.getMessageText())} Fix the syntax, or keep the file out of the globs the reader is given.`,
    };
    rows.push(builder.addUnresolved(row));
  }
  return rows;
};

/** The reason written on a test directory a reading left out. */
export const SKIPPED_TEST_DIRECTORY_REASON = 'test-directory-skipped';

/**
 * Records every test directory the project was opened without, as one row each.
 *
 * Informational: the tool describing a decision it made, not a hole somebody
 * must close. It is written because the decision is made from a directory's
 * name alone, and a `fixtures` or `e2e` directory can hold code the application
 * runs; a guess that is wrong must be visible, and the row says the one key
 * that overrides it. The row points at the directory's first source file and
 * stands for all of them (`sites`).
 */
export const reportSkippedTestDirectories = (
  context: UnreadableSourceContext,
): readonly Unresolved[] => {
  const { project, repoDir, builder } = context;
  return skippedTestDirectoryRows(skippedTestDirectories(project), repoDir).map((row) => builder.addUnresolved(row));
};

/** The rows {@link reportSkippedTestDirectories} writes, for a reading that opens no project (P435). */
export const skippedTestDirectoryRows = (
  skipped: ReadonlyMap<string, readonly string[]>,
  repoDir: string,
): Unresolved[] => {
  const rows: Unresolved[] = [];
  for (const [dir, files] of [...skipped].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const [first] = files;
    if (first === undefined) continue;
    const at = normalizeFilePath(dir, repoDir);
    const name = at.split('/').pop() ?? at;
    rows.push({
      file: normalizeFilePath(first, repoDir),
      line: 1,
      reason: SKIPPED_TEST_DIRECTORY_REASON,
      level: 'info',
      sites: files.length,
      message: `${files.length} source file(s) under ${at}/ were not read: a directory named \`${name}\` is taken to hold tests`,
      hint: `If it holds code the application runs, add "${at}" to readTestDirectories in this service's entry in flowatlas.config.json.`,
      symbol: at,
    });
  }
  return rows;
};

/** What each project's tsconfig names above the directory its reading is bounded by (P357). */
const TSCONFIG_REACH = new WeakMap<Project, readonly TsconfigReach[]>();

/** The reason on a file a tsconfig names above the bound and that is read all the same. */
export const TSCONFIG_READ_ABOVE_REASON = 'tsconfig-read-above-root';
/** The reason on a directory a tsconfig names above the bound and that is not read. */
export const TSCONFIG_NOT_READ_ABOVE_REASON = 'tsconfig-not-read-above-root';
/** The reason on a package a tsconfig extends that is installed only above the bound. */
export const TSCONFIG_EXTENDS_ABOVE_REASON = 'tsconfig-extends-installed-above';

/**
 * Records everything a service's tsconfig names above the directory its
 * reading is bounded by (P357), one row each: the top of its checkout, or the
 * directory the run was asked to read where that is narrower. A relative
 * `extends` and a project `references` names are read as the compiler reads
 * them, said at level `info`; a directory `include` or `files` names there is
 * no code of the service's, and an `extends` naming a package installed only
 * above the bound is not resolved - each a row a reader acts on.
 */
export const reportTsconfigReach = (context: UnreadableSourceContext): readonly Unresolved[] => {
  const { project, repoDir, builder } = context;
  const rows: Unresolved[] = [];
  for (const each of TSCONFIG_REACH.get(project) ?? []) {
    const file = normalizeFilePath(each.tsconfig, repoDir);
    const at = normalizeFilePath(each.path, repoDir);
    const named = `\`${each.key}\` names ${JSON.stringify(each.written)}`;
    const row: Unresolved =
      each.why === 'installed-above'
        ? {
            file,
            line: each.line,
            reason: TSCONFIG_EXTENDS_ABOVE_REASON,
            message: `${named} (${at}), installed only above the directory this reading is bounded by: not read, so the compiler options it gives are not this service's`,
            hint: 'Install the package inside the repository, or give the run a root that holds the install.',
            symbol: each.written,
          }
        : each.read
          ? {
              file,
              line: each.line,
              reason: TSCONFIG_READ_ABOVE_REASON,
              level: 'info',
              message: `${named} (${at}), above the directory this reading is bounded by: read as the compiler reads it`,
              hint: 'Give the run a root that holds it, if it is part of this repository.',
              symbol: each.written,
            }
          : {
              file,
              line: each.line,
              reason: TSCONFIG_NOT_READ_ABOVE_REASON,
              message: `${named} (${at}), above the directory this reading is bounded by: its code is not read`,
              hint: 'Name the directory as a service of its own, or give the run a root that holds it.',
              symbol: each.written,
            };
    rows.push(builder.addUnresolved(row));
  }
  return rows;
};

/**
 * The files {@link createProject} would add, listed without parsing any of them.
 *
 * What a build needs to answer "did anything change here" before deciding to
 * read a repository at all. The two agree by construction: both walk the roots
 * {@link sourceRootsOf} names, given the same `roots`, and the same directories
 * of the workspace. `sources.test.ts` still checks it against fixtures. Beside
 * them it lists the reader's {@link SourceRootOptions.companions}, which the
 * reading reads from disk and the build must see change.
 */
export const listRepoSources = (
  rootDir: string,
  readTestDirectories?: readonly string[],
  roots: SourceRootOptions = {},
): string[] => {
  if (roots.extensions !== undefined) return listLanguageSources(rootDir, readTestDirectories, roots).files;
  const tests = testDirectoriesOf(rootDir, readTestDirectories);
  // One walk per directory the service's code is in, so that a change in a
  // workspace package the service reads is a change to the service. Without
  // that, editing a handler body in a sibling package would leave the graph of
  // the service that calls it on disk unchanged and out of date.
  const own = sourceRootsOf(rootDir, roots);
  const apart = roots.apart?.map((dir) => resolve(rootDir, dir));
  const leftOut = leftOutOf(rootDir, roots.excluded, apart);
  const extensions = [...SOURCE_EXTENSIONS, ...(roots.companions ?? [])];
  const scripts = ownExtensionsOf(rootDir, tests, own, leftOut) === SCRIPT_EXTENSIONS;
  const out = [
    ...sourceFilesUnder(rootDir, tests, own, scripts ? [...new Set([...SCRIPT_EXTENSIONS, ...(roots.companions ?? [])])] : extensions, leftOut),
    ...membersBeyond(rootDir, own, leftOut).flatMap((dir) => {
      const prefix = relative(rootDir, dir).split(sep).join('/');
      return sourceFilesUnder(dir, tests, sourceRootsOf(dir), extensions, leftOutOf(dir, undefined, apart)).map((file) => `${prefix}/${file}`);
    }),
  ];
  return out.sort();
};

/**
 * The declaration files (`.d.ts`) where {@link listRepoSources} lists the
 * sources (R261). None is a source, and one the reading used is among
 * `outsideFilesRead`; a new one can decide what an import resolves to with no
 * other file changed, so a build has to hear of it.
 */
export const listDeclarations = (rootDir: string, readTestDirectories?: readonly string[], roots: SourceRootOptions = {}): string[] => {
  if (roots.extensions !== undefined) return [];
  const tests = testDirectoriesOf(rootDir, readTestDirectories);
  const own = sourceRootsOf(rootDir, roots);
  const apart = roots.apart?.map((dir) => resolve(rootDir, dir));
  const leftOut = leftOutOf(rootDir, roots.excluded, apart);
  return [
    ...sourceFilesUnder(rootDir, tests, own, SOURCE_EXTENSIONS, leftOut, DECLARATIONS),
    ...membersBeyond(rootDir, own, leftOut).flatMap((dir) => {
      const prefix = relative(rootDir, dir).split(sep).join('/');
      return sourceFilesUnder(dir, tests, sourceRootsOf(dir), SOURCE_EXTENSIONS, leftOutOf(dir, undefined, apart), DECLARATIONS).map((file) => `${prefix}/${file}`);
    }),
  ].sort();
};

/** The files of a service in another language, and the test directories left out of them. */
export interface LanguageSources {
  /** Relative to the root, sorted. */
  readonly files: string[];
  /** Each directory with the source files under it, by absolute path. */
  readonly skippedTests: ReadonlyMap<string, readonly string[]>;
}

/**
 * {@link listRepoSources} for a reader of another language (P435), which says
 * its {@link SourceRootOptions.extensions}: the one listing its reading and
 * the build's survey both ask, so the two agree. The reading also needs to
 * hear what was left out as a test, to say so.
 */
export const listLanguageSources = (
  rootDir: string,
  readTestDirectories: readonly string[] | undefined,
  roots: SourceRootOptions,
): LanguageSources => {
  const skippedTests = new Map<string, readonly string[]>();
  const tests = testDirectoriesOf(rootDir, readTestDirectories, (dir, files) => skippedTests.set(dir, files));
  const language = languageOf(roots);
  const extensions = [...language.extensions, ...(roots.companions ?? [])];
  const files = sourceFilesUnder(rootDir, tests, sourceRootsOf(rootDir, roots), extensions, leftOutOf(rootDir, roots.excluded), language);
  return { files, skippedTests };
};

/**
 * Every workspace package of a service's extent, its own directory aside,
 * including a member nested inside that directory.
 */
const extentMembers = (rootDir: string): string[] =>
  serviceExtent(rootDir)
    .slice(1)
    .map((pkg) => pkg.dir)
    .sort();

/**
 * The workspace packages of a service whose files its own roots do not already
 * list: every one outside its directory, and one inside it that is not under a
 * root, such as `packages/workflows` beside the `src/` a tsconfig names (R175).
 * One answer for {@link createProject} and {@link listRepoSources}, so a file is
 * walked once and both list the same files.
 */
const membersBeyond = (rootDir: string, roots: readonly string[], leftOut: ReadonlySet<string> = NOTHING_LEFT_OUT): string[] =>
  extentMembers(rootDir).filter((dir) => {
    const rel = relative(rootDir, dir).split(sep).join('/');
    if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return true;
    // A member inside a nested service's directory is that service's (R205).
    if (isLeftOut(rel, leftOut)) return false;
    return !roots.some((root) => root === WHOLE || rel === root || rel.startsWith(`${root}/`));
  });

/**
 * A file out of an installed package whose text the reading depends on: a
 * declaration of any module kind (`.d.ts`, `.d.mts`, `.d.cts`), or the source
 * of a workspace package linked in rather than built, which the program reads
 * as TypeScript.
 */
const INSTALLED_SOURCE = /\.[cm]?tsx?$/;

/**
 * Files out of installed packages that the program actually read,
 * repo-relative and sorted.
 *
 * What a type resolves to is decided as much by these as by the repository's
 * own files, so the build cache records them, whichever reader opened the
 * project: a package's declarations edited in place - a stub beside a fixture,
 * a patched install - would otherwise leave the cache answering with the graph
 * read against the old ones. Only files that are on disk: the checker's own
 * library files are held in memory and change only with the tool, which the
 * cache already keys on. Unbounded here; the build records a bounded, sorted
 * prefix of it (`stampPackageFiles` in the command line), whichever writes.
 */
export const installedFiles = (project: Project, rootDir: string): string[] =>
  project
    .getProgram()
    .compilerObject.getSourceFiles()
    .map((sourceFile) => sourceFile.fileName)
    .filter((path) => path.includes('/node_modules/') && INSTALLED_SOURCE.test(path) && existsSync(path))
    .map((path) => normalizeFilePath(path, rootDir))
    .sort();

/** The reason on a submodule below a service that is read as no part of it. */
export const SUBMODULE_APART_REASON = 'submodule-read-apart';

/** The reason on a submodule that is part of a service and is not checked out. */
export const SUBMODULE_ABSENT_REASON = 'submodule-not-checked-out';

/** What a person is told to do about a submodule whose files are not here. */
const bringing = ({ path, bring }: AbsentSubmodule): string =>
  bring === undefined
    ? noAddressFor(path)
    : `Run \`${bring}\` in the service's directory, then build again. Or, ${putApartInstead(path)}.`;

/**
 * Records each submodule below a service that no walk of it entered (R233), so
 * that nothing in one is missing in silence: one that is part of it and is not
 * checked out, and one that is no configured service itself and yet apart: put
 * there by the configuration, an application of its own, or a directory of
 * services that are. Each is a row that counts itself, so none is folded into
 * another and every one is named.
 * `nested` is {@link nestedServicesOf} of the reading.
 */
export const reportSubmodules = (context: Omit<UnreadableSourceContext, 'project'>, nested: readonly string[] = []): readonly Unresolved[] => {
  const { repoDir, builder } = context;
  const rows = absentSubmodulesBelow(repoDir).map((absent) =>
    builder.addUnresolved({
      file: absent.path,
      line: 1,
      reason: SUBMODULE_ABSENT_REASON,
      message: `${absent.path} is a git submodule that is not checked out, so a part of this service is not here and nothing in it was read`,
      hint: bringing(absent),
      symbol: absent.path,
    }),
  );
  for (const dir of submodulesApartBelow(repoDir)) {
    const at = normalizeFilePath(dir, repoDir);
    if (nested.includes(at)) continue;
    const told = submoduleRoleOf(dir) === 'apart';
    const what = told ? 'that the configuration puts apart' : nested.some((each) => each.startsWith(`${at}/`)) ? 'holding services of their own' : 'that is an application of its own';
    const part = `"submodules": { ${JSON.stringify(at)}: "part" }`;
    rows.push(
      builder.addUnresolved({
        file: at,
        line: 1,
        reason: SUBMODULE_APART_REASON,
        level: 'info',
        sites: 1,
        message: `${at} is a git submodule ${what}, so its code is not read as part of this service but for the files its imports reach${told ? ', and what deploys it is not read' : ''}`,
        hint: `If it is part of this service, set ${part} in the service's entry in flowatlas.config.json${told ? ' in place of "apart"' : '; "apart" there keeps it out'}. To read it as a service of its own, run \`flowatlas link <its directory>\`.`,
        symbol: at,
      }),
    );
  }
  return rows;
};

/**
 * Whether a file of a project is in a submodule its reading does not walk
 * (R233): below the root, opened because an import of the service landed in it.
 * Asked once per project, since the submodules are the disk's.
 */
export const inSubmoduleBelow = (rootDir: string): ((file: string) => boolean) => {
  const dirs = submodulesApartBelow(rootDir);
  return (file) => dirs.some((dir) => isWithinDir(file, dir));
};

/**
 * Files of submodules below a service that its imports reached, repo-relative
 * and sorted (R233). No walk lists them, so the build cannot stamp them as the
 * service's own files; it records them beside {@link installedFiles}, and an
 * edit to one is a change to what the service was read from.
 */
export const submoduleFilesRead = (project: Project, rootDir: string): string[] => {
  if (submodulesApartBelow(rootDir).length === 0) return [];
  const inside = inSubmoduleBelow(rootDir);
  // The program's files, not the ones opened: a type of another service is followed without being read.
  return project
    .getProgram()
    .compilerObject.getSourceFiles()
    .map((sourceFile) => sourceFile.fileName)
    .filter((path) => !path.includes('/node_modules/') && inside(path) && existsSync(path))
    .map((path) => normalizeFilePath(path, rootDir))
    .sort();
};
