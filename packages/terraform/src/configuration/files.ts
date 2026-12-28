import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { deploymentEntriesOf, isWithinDir, submodulesSetApartBelow } from '@flowatlas/core';

/**
 * Directories that never hold configuration somebody wrote for this repository.
 *
 * `.terraform` is where an initialised working directory keeps the modules and
 * providers it downloaded; reading it would read somebody else's modules as this
 * repository's, and only exists where `terraform init` has run, which this
 * reader never asks for.
 */
const SKIPPED = new Set(['node_modules', '.terraform', '.git', 'dist', 'build', 'cdk.out', '.serverless', 'coverage']);

/** Files a deployment is read from: configuration, variable files and templates. */
const READ = /\.(?:tf|tf\.json|tfvars|tfvars\.json|tftpl)$/;

/** A local module's source, as either syntax writes it: `source = "./modules/queue"`. */
const LOCAL_SOURCE = /\bsource"?\s*[=:]\s*"(\.{1,2}\/[^"]*)"/g;

/** The directories a configuration file calls local modules from, repo-relative. */
const calledFrom = (repoDir: string, file: string): string[] => {
  let text: string;
  try {
    text = readFileSync(join(repoDir, file), 'utf8');
  } catch {
    return [];
  }
  return [...text.matchAll(LOCAL_SOURCE)].map((match) => posix.join(posix.dirname(file), match[1] as string).replace(/\/$/, ''));
};

/**
 * Every configuration file under a directory, repo-relative and sorted.
 *
 * The walk stops at a submodule that is a service, or that the configuration
 * puts apart, with deployments of its own (R233). A module called from one by a local path is the exception a
 * module call is: it is what an import is to code, so the directory it names
 * is read, and what that one calls in turn, and nothing else of the submodule.
 */
export const infrastructureFiles = (repoDir: string): string[] => {
  const out: string[] = [];
  const walk = (dir: string, prefix: string, depth: number): void => {
    if (depth > 12) return;
    let entries;
    try {
      entries = deploymentEntriesOf(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue;
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel, depth + 1);
      else if (READ.test(entry.name)) out.push(rel);
    }
  };
  walk(repoDir, '', 0);
  const apart = submodulesSetApartBelow(repoDir);
  if (apart.length === 0) return out.sort();
  const inSubmodule = (dir: string): boolean => apart.some((each) => isWithinDir(dir, each));
  const called = new Set<string>();
  // Grown while it is read: a module read from a submodule may call another.
  for (const file of out) {
    for (const dir of calledFrom(repoDir, file)) {
      const at = join(repoDir, dir);
      if (called.has(dir) || !inSubmodule(at)) continue;
      called.add(dir);
      try {
        for (const name of readdirSync(at)) if (READ.test(name)) out.push(`${dir}/${name}`);
      } catch {
        // Not there: the call's own row says so.
      }
    }
  }
  return out.sort();
};

/** The directory part of a repo-relative path, `""` for the repository itself. */
export const dirOf = (file: string): string => {
  const cut = file.lastIndexOf('/');
  return cut === -1 ? '' : file.slice(0, cut);
};

/** Whether `dir` is `ancestor` or below it, both repo-relative. */
export const isWithin = (dir: string, ancestor: string): boolean =>
  ancestor === '' || dir === ancestor || dir.startsWith(`${ancestor}/`);
