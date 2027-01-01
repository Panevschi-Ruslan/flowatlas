import { lstatSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { causePartsOf, installCeilingOf, isWithinDir, type RepoGraph } from '@flowatlas/core';
import { hashText, type DependencyState, type MissingState } from './cache.js';
import { rootsFor } from './dependencies.js';

/**
 * The packages a reading said are not installed, and whether they are now (R265).
 *
 * "Install it, then run flowatlas build" was advice that did nothing where the
 * lockfile listed the package already: `node_modules` was there before and
 * after, the lockfile was the same, and the service came from the cache with
 * the call still missing. What an install brought is asked here for those
 * packages alone, each by its own folder: nothing walks `node_modules`, and a
 * package that is still missing is no reason to read anything.
 *
 * What was found is kept beside the name, and not only that something was: a
 * package with no types is there and still gives the reader nothing, and it
 * would have its service read again on every build. It is read again when what
 * is there is another thing than it was.
 *
 * A package that goes away needs nothing here: its declarations are among the
 * files the reading used, and one that is gone is a change (`packageChange`).
 */

const INSTALLED_IN = 'node_modules';
const MISSING = 'module-not-installed';

/** `name` or `@scope/name`; anything else is no folder of an install. */
const PACKAGE_NAME = /^(?:@[^/\\@]+\/)?[^/\\.@][^/\\]*$/;

/** The packages the rows of a graph say are not installed, in name order. */
export const missingPackagesOf = (graph: Pick<RepoGraph, 'unresolved'>): string[] => {
  const names = graph.unresolved.flatMap((row) =>
    causePartsOf(row).flatMap((part) => (part.cause === MISSING && part.package !== undefined && PACKAGE_NAME.test(part.package) ? [part.package] : [])));
  return [...new Set(names)].sort();
};

/** Where a package's declarations are published when it has none of its own: `@types/a`, `@types/scope__a`. */
const typesOf = (name: string): string => `@types/${name.replace(/^@/, '').replace(/\//, '__')}`;

const isDirectory = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/**
 * Every install the reader resolves a file of the service against, nearest
 * first: beside its sources and in the directories above them, no higher than
 * the reader looks (`installCeilingOf`, P340). One above that is hidden from
 * it, and would have the service read again for a package it does not find.
 */
const installsOf = (repoDir: string): string[] => {
  const found = new Set<string>();
  const ceiling = resolve(installCeilingOf(repoDir));
  for (const root of rootsFor(repoDir)) {
    for (let dir = resolve(root); isWithinDir(dir, ceiling); dir = dirname(dir)) {
      found.add(join(dir, INSTALLED_IN));
      if (dirname(dir) === dir) break;
    }
  }
  return [...found].filter(isDirectory);
};

/** The newer of a package's folder, which may be a link into a store, and its manifest. */
const arrivedAt = (dir: string, manifest: string): number =>
  Math.max(lstatSync(dir, { throwIfNoEntry: false })?.ctimeMs ?? 0, statSync(manifest, { throwIfNoEntry: false })?.ctimeMs ?? 0);

const textOf = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

/**
 * What is there for each package now, or null where nothing is.
 *
 * `readFrom` is when the reading that missed them began: one that came in
 * since may have come too late for it, so it counts as not there and the next
 * build reads the service once more.
 */
export const lookUpMissing = (repoDir: string, names: readonly string[], readFrom = Number.POSITIVE_INFINITY): MissingState => {
  if (names.length === 0) return {};
  const installs = installsOf(repoDir);
  const found = (name: string): string[] => {
    const install = installs.find((dir) => isDirectory(join(dir, name)));
    if (install === undefined) return [];
    const dir = join(install, name);
    const manifest = join(dir, 'package.json');
    if (arrivedAt(dir, manifest) > readFrom) return [];
    return [`${relative(repoDir, dir).split(sep).join('/')} ${hashText(textOf(manifest))}`];
  };
  return Object.fromEntries(
    names.map((name) => {
      const there = [...found(name), ...(name.startsWith('@types/') ? [] : found(typesOf(name)))];
      return [name, there.length === 0 ? null : there.join(' ')];
    }),
  );
};

/** What the plan knows of a service's packages: whether an install is there, and what it lacked. */
interface Installs {
  dependencies?: DependencyState | undefined;
  missing?: MissingState | undefined;
}

/** Whether a package came in since a service was read: an install where there was none, or a package it lacked. */
export const isInstalledSince = (before: Installs, now: Installs): boolean =>
  missingChange(before.missing, now.missing) !== undefined ||
  (before.dependencies !== undefined && (now.dependencies?.installed ?? []).some((dir) => before.dependencies?.installed.includes(dir) !== true));

/** The first package the last reading missed that is there now, in one phrase; one still missing is no change. */
export const missingChange = (before: MissingState | undefined, after: MissingState | undefined): string | undefined => {
  for (const [name, was] of Object.entries(before ?? {})) {
    const now = after?.[name] ?? null;
    if (now === null || now === was) continue;
    return was === null ? `${name} is installed now` : `installed ${name} changed`;
  }
  return undefined;
};
