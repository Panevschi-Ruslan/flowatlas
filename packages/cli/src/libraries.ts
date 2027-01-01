import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { hasStartingEntry, hasStartScript, importableByName, isSubmoduleDir, type PackageJson } from '@flowatlas/core';
import './framework-starts.js';

/**
 * Whether a workspace member reads as a library rather than an application,
 * for `init` (R188).
 *
 * `init` offers a member when its manifest gives a framework away, and with the
 * workspace's dependencies to go by every member of a server's workspace gives
 * one away: a library of guards declares the framework as a peer, exactly as the
 * application that uses it declares it as a dependency. Offered as a service of
 * its own, a library's code was read once for itself and once more for every
 * application that imports it, so each row in it was reported four or five times
 * and every count of a gap was inflated.
 *
 * What a library says about itself, and an application does not, is what it
 * hands to whoever imports it: an entry into its build output. So a member is
 * a library when its manifest points `main`, `module`, `types`, `typings` or an
 * export into a build directory (`dist`, `lib`, `build`), and nothing says it
 * runs: no script that starts an application (`start`, `dev`, `serve`, or one
 * of them with a suffix, `start:prod`), and no entry file that starts one - a
 * Nest application created, a server listening. Precision first, both ways: a
 * member with no such entry point is offered as today, and so is one that
 * exports its build and also starts, which is the rare application that is
 * imported too. When unsure, it is offered, and the line `init` prints names
 * every member it took for a library, so a wrong guess is one edit away.
 *
 * A member a build tool's description calls a library is one whatever its
 * manifest says; that is decided where the description is read.
 */

/** A path into a build directory, as a manifest writes it: `./dist/index.js`, `lib/main.js`. */
const BUILD_OUTPUT = /^(?:\.\/)?(?:dist|lib|build)\//;

/** The manifest keys that say where an importer enters the package. */
const ENTRY_KEYS = ['main', 'module', 'types', 'typings'] as const;

/** Every string an `exports` field holds, however nested. */
const exportTargets = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(exportTargets);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(exportTargets);
  return [];
};

/**
 * What the package's whole is exported as: the `exports` string, or its `"."`
 * entry. An export map of subpaths only (`{"./*": "./dist/*"}`) is how a server
 * compiled in place and never imported as a whole is spelled, and says nothing
 * of a library (as `importableByName` reads it).
 */
const wholeExport = (exported: unknown): unknown => {
  if (typeof exported !== 'object' || exported === null || Array.isArray(exported)) return exported;
  const entries = exported as Record<string, unknown>;
  // Conditions at the top (`{ import, require }`) are the whole package's.
  return Object.keys(entries).some((key) => key.startsWith('.')) ? entries['.'] : entries;
};

/** Whether the manifest hands an importer of the whole package its build output. */
const exportsBuildOutput = (pkg: PackageJson): boolean =>
  [...ENTRY_KEYS.map((key) => pkg[key]), ...exportTargets(wholeExport(pkg['exports']))].some(
    (target) => typeof target === 'string' && BUILD_OUTPUT.test(target),
  );

/** Whether the member at `dir`, with this manifest, reads as a library (R188). */
export const readsAsLibrary = (dir: string, pkg: PackageJson): boolean =>
  exportsBuildOutput(pkg) && !hasStartScript(pkg) && !hasStartingEntry(dir);

/**
 * Whether the repository a submodule is reads as a library (R233).
 *
 * Asked more widely than of a workspace member: a repository is kept as a
 * submodule as often to vendor a library or a theme as to hold an application,
 * and such a library is usually entered through its source (`"main":
 * "index.js"`), since nobody builds it in place. So any entry an importer is
 * given counts, and nothing that starts it still decides: no script, no entry
 * file.
 */
export const submoduleReadsAsLibrary = (dir: string, pkg: PackageJson): boolean =>
  (exportsBuildOutput(pkg) || importableByName(pkg)) && !hasStartScript(pkg) && !hasStartingEntry(dir);

/** Folders the frameworks that start themselves keep an application's screens and routes in. */
const APPLICATION_FOLDERS = ['src', 'app', 'pages', 'routes'];

/**
 * Whether a repository runs an application its framework starts, where no file
 * of it says so (R233): a script that runs it (`dev`, `start`, `serve`) and a
 * folder of its own - not a submodule - for the framework to serve. A root that
 * is tooling for the submodules below it has the script and not the folder.
 */
export const startedByFramework = (dir: string, pkg: PackageJson): boolean =>
  hasStartScript(pkg) && APPLICATION_FOLDERS.some((folder) => existsSync(join(dir, folder)) && !isSubmoduleDir(join(dir, folder)));
