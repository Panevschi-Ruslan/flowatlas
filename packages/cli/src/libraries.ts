import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PackageJson } from '@flowatlas/core';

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

/** A script that runs an application rather than building one. */
const STARTS = /^(?:start|dev|serve)(?::.+)?$/;

/** The files an application is usually started from, relative to the member. */
const ENTRY_FILES = ['src/main.ts', 'src/index.ts', 'src/server.ts', 'src/app.ts', 'main.ts', 'index.ts', 'server.ts', 'src/main.js', 'src/index.js', 'index.js', 'server.js'];

/** What starts an application in an entry file: a Nest application created, a server listening. */
const STARTING = /\bNestFactory\s*\.\s*create(?:Microservice)?\s*[<(]|\.listen\s*\(|\bcreateServer\s*\(/;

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

/** Whether a script of the manifest runs the package. */
const hasStartScript = (pkg: PackageJson): boolean => {
  const scripts = pkg['scripts'];
  return typeof scripts === 'object' && scripts !== null && Object.keys(scripts).some((name) => STARTS.test(name));
};

/**
 * Whether one of the usual entry files of `dir` starts an application: a Nest
 * application created, a server listening. A script is not asked, because a
 * workspace of applications keeps scripts that start its members (R192).
 */
export const hasStartingEntry = (dir: string): boolean =>
  ENTRY_FILES.some((file) => {
    try {
      return STARTING.test(readFileSync(join(dir, file), 'utf8'));
    } catch {
      return false;
    }
  });

/** Whether the member at `dir`, with this manifest, reads as a library (R188). */
export const readsAsLibrary = (dir: string, pkg: PackageJson): boolean =>
  exportsBuildOutput(pkg) && !hasStartScript(pkg) && !hasStartingEntry(dir);
