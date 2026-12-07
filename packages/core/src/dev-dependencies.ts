import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packageOfSpecifier } from './adapters/manifest.js';
import type { PackageJson } from './package-json.js';
import { listRepoSources, type SourceRootOptions } from './project.js';

/**
 * A package declared only for a service's build, and whether its code uses it
 * (R205).
 *
 * `devDependencies` say what a package needs to be built and tested, and a
 * bundled service keeps there what it ships, because the bundler inlines it: a
 * worker built into one file declares its broker client beside its test
 * runner. So a name in that section is evidence of what the service runs only
 * where its own code imports it. A client a test harness starts, or one a
 * configuration file names, is not the service's.
 *
 * Asked of the manifest as detection reads it (the workspace's sections folded
 * in, `readResolvedPackageJson`), so a name declared for run time anywhere in
 * that chain is not "only for the build".
 */

const RUN_TIME_SECTIONS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;

/** The packages a manifest declares in `devDependencies` and in no other section, sorted. */
export const devOnlyDependencies = (pkg: PackageJson): string[] => {
  const runTime = new Set(RUN_TIME_SECTIONS.flatMap((section) => Object.keys(pkg[section] ?? {})));
  return Object.keys(pkg.devDependencies ?? {})
    .filter((name) => !runTime.has(name))
    .sort();
};

/** The same manifest without the named packages in its `devDependencies`. */
export const withoutDevDependencies = (pkg: PackageJson, names: readonly string[]): PackageJson => {
  const dev = pkg.devDependencies;
  if (dev === undefined || names.length === 0) return pkg;
  const kept = Object.fromEntries(Object.entries(dev).filter(([name]) => !names.includes(name)));
  const { devDependencies: _dev, ...rest } = pkg;
  return Object.keys(kept).length === 0 ? rest : { ...rest, devDependencies: kept };
};

/** What one import, re-export, `import()` or `require()` names. */
const SPECIFIER = /(?:\bfrom|\bimport|\brequire\s*\()\s*\(?\s*['"]([^'"\n]+)['"]/g;

/**
 * A file that configures a tool rather than holding the service's code:
 * `vite.config.ts`, `jest.config.js`, `eslint.config.mjs`.
 */
const CONFIGURATION = /(?:^|\/)[^/]*\.config\.[cm]?[jt]sx?$/;

/**
 * The first of the service's own source files that imports each package, by
 * the package's name, the file relative to the service and POSIX; a package
 * no such file imports is absent.
 *
 * The files are the build's own listing (`listRepoSources`), which leaves
 * tests out by their name and their directory and takes in the workspace
 * packages the service reaches; a tool's configuration file is left out here.
 * Read off the text, so a package that is not installed is found the same as
 * one that is.
 */
export const sourceImportersOf = (
  repoDir: string,
  names: readonly string[],
  roots: SourceRootOptions = {},
): Map<string, string> => {
  const found = new Map<string, string>();
  if (names.length === 0) return found;
  const wanted = new Set(names);
  for (const file of listRepoSources(repoDir, undefined, roots)) {
    if (CONFIGURATION.test(file)) continue;
    let text: string;
    try {
      text = readFileSync(join(repoDir, file), 'utf8');
    } catch {
      continue;
    }
    for (const match of text.matchAll(SPECIFIER)) {
      const name = packageOfSpecifier(match[1] ?? '');
      if (name !== undefined && wanted.has(name) && !found.has(name)) found.set(name, file);
    }
    if (found.size === wanted.size) break;
  }
  return found;
};
