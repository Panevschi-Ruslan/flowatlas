import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPackageJson, type PackageJson } from './package-json.js';

/**
 * What says that a package runs, and what says that others enter it.
 *
 * Asked of a workspace member by `init` (R188), and of a submodule by every
 * walk of the service around it (R233).
 */

/** A script that runs an application rather than building one. */
const STARTS = /^(?:start|dev|serve)(?::.+)?$/;

/** The files an application is usually started from, relative to the member. */
const ENTRY_FILES = ['src/main.ts', 'src/index.ts', 'src/server.ts', 'src/app.ts', 'main.ts', 'index.ts', 'server.ts', 'src/main.js', 'src/index.js', 'index.js', 'server.js'];

/** The entry files named for being run. The others are as often what an importer is given. */
const RUN_FILES = ENTRY_FILES.filter((file) => /(?:^|\/)main\./.test(file));

/** What starts an application in an entry file whatever it is written with: a server made, or one listening. */
const SERVER = /\.listen\s*\(|\bcreateServer\s*\(/;

/** How each framework that starts an application in code of its own does it, by the reader that knows the framework. */
const frameworkStarts = new Map<string, RegExp>();

/**
 * Says how an application of one framework is started in an entry file, by
 * whoever knows the framework. To be said before anything is walked: which
 * submodules are applications depends on it, and two processes told differently
 * would list different files. A listing made again later, by a process that was
 * told nothing, is handed the answer instead (`SourceRootOptions.apart`).
 */
export const rememberStarts = (reader: string, starting: RegExp): void => {
  frameworkStarts.set(reader, starting);
};

/** The commands of a script that start an application. */
export interface StartingCommands {
  /** Starts one by itself: a framework's own command. */
  readonly serves: RegExp;
  /** Runs a program, which is an application where the code it is given is one: a language's runtime. */
  readonly runs: RegExp;
}

let startingCommands: StartingCommands | undefined;

/** Says which commands start an application, by whoever knows the tools; to be said when {@link rememberStarts} is. */
export const rememberStartCommands = (commands: StartingCommands | undefined): void => {
  startingCommands = commands;
};

const startScripts = (pkg: PackageJson): Array<[name: string, command: unknown]> => {
  const scripts = pkg['scripts'];
  return typeof scripts === 'object' && scripts !== null ? Object.entries(scripts).filter(([name]) => STARTS.test(name)) : [];
};

/** Whether a script of the manifest runs the package. */
export const hasStartScript = (pkg: PackageJson): boolean => startScripts(pkg).length > 0;

const textAt = (dir: string, file: string): string => {
  try {
    return readFileSync(join(dir, file), 'utf8');
  } catch {
    return '';
  }
};

const startsAFramework = (text: string): boolean => [...frameworkStarts.values()].some((starting) => starting.test(text));

/**
 * Whether one of the usual entry files of `dir` starts an application: a server
 * listening, or what a framework said of itself ({@link rememberStarts}). A
 * script is not asked, because a workspace of applications keeps scripts that
 * start its members (R192).
 */
export const hasStartingEntry = (dir: string): boolean =>
  ENTRY_FILES.some((file) => {
    const text = textAt(dir, file);
    return SERVER.test(text) || startsAFramework(text);
  });

/** Keys by which a package offers itself to be imported under its name. */
const ENTRY_POINT_KEYS = ['main', 'module', 'browser', 'bin'] as const;

/**
 * Whether a package is something other packages import by name.
 *
 * The one distinction in a workspace that is written down rather than inferred:
 * a library says how to enter it, and an application does not, because nothing
 * imports an application. A `"."` export is the modern spelling of `main` and
 * counts the same; an export map of subpaths only — `{"./*": …}`, which is how a
 * server that is compiled in place but never imported as a whole is spelled —
 * does not, because there is no whole to import.
 */
export const importableByName = (pkg: PackageJson): boolean => {
  if (ENTRY_POINT_KEYS.some((key) => pkg[key] !== undefined)) return true;
  const exported = pkg['exports'];
  if (typeof exported === 'string') return true;
  return typeof exported === 'object' && exported !== null && '.' in exported;
};

/**
 * Whether what a directory holds is certainly an application that starts by
 * itself (R233): a framework started in a file named for being run, or, in a
 * package that offers nothing to an importer, a script with a command known to
 * start one, a runtime's only beside code that opens a server.
 *
 * Stricter than what `init` types a directory by, because of what hangs on it:
 * a submodule taken for an application is left out of the service around it. A
 * library has a script that compiles it, one that shows it, a function that
 * makes a server for its caller; none of those is a start, nor is a command
 * nobody said anything of.
 */
export const certainlyStarts = (dir: string): boolean => {
  if (RUN_FILES.some((file) => startsAFramework(textAt(dir, file)))) return true;
  const pkg = readPackageJson(dir);
  if (pkg === undefined || importableByName(pkg) || startingCommands === undefined) return false;
  const { serves, runs } = startingCommands;
  const commands = startScripts(pkg).flatMap(([, command]) => (typeof command === 'string' ? [command] : []));
  return commands.some((command) => serves.test(command)) || (commands.some((command) => runs.test(command)) && hasStartingEntry(dir));
};
