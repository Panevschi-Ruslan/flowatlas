/**
 * The packages of a service's own repository, whose types are read with their
 * fields though nothing lists them (R256).
 *
 * A type two services share through a package of their workspace is their own
 * code, as much as one written in a file of either. `sharedPackages` says more
 * than that - that a package is one declaration wherever it is installed - and
 * still has to be written for one out of a registry.
 *
 * The package of another configured service is one of them, and is known apart:
 * that service has the type under an id of its own, so where the type is has to
 * be said by both (R262).
 */
import { existsSync, realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import type { Project } from 'ts-morph';
import type { FlowatlasConfig, ServiceConfig } from './config.js';
import { isWithinDir, toPosixPath } from './ids.js';
import { serviceDirOf } from './package-index.js';
import { installCeilingOf } from './workspace.js';

/** What tells the packages to read from the others: the folders of every configured service. */
export interface LocalPackagesRequest {
  readonly services: readonly string[];
  /** Set where `types.localPackages` is off: whose the types are is said, and none is read for it. */
  readonly isOff?: true;
}

interface ReadService {
  readonly rootDir: string;
  readonly config?: FlowatlasConfig | undefined;
  readonly configDir?: string | undefined;
  readonly service?: Pick<ServiceConfig, 'name'> | undefined;
}

/** What a reader asks `createProject` for. */
export const localPackagesFor = ({ rootDir, config, configDir, service }: ReadService): { localPackages: LocalPackagesRequest } => {
  // A configuration a caller made by hand may have no `types`.
  const isOff = (config?.types as Partial<FlowatlasConfig['types']> | undefined)?.localPackages === false;
  const dirs = configDir === undefined ? [] : (config?.services ?? []).flatMap(({ name, repo }) => (repo === undefined ? [] : [{ name, dir: serviceDirOf(configDir, repo) }]));
  const own = dirs.find(({ name }) => name === service?.name)?.dir;
  // From where this one is read: at a commit that is a worktree, with the others beside it as they are here.
  const beside = own === undefined ? [] : dirs.map(({ dir }) => resolve(rootDir, relative(own, dir)));
  return { localPackages: { services: [...dirs.map(({ dir }) => dir), ...beside], ...(isOff ? { isOff } : {}) } };
};

/** A folder as it is spelled and as it is, since the compiler names a linked package by where it is. */
const spellings = (dir: string): string[] => [...new Set([resolve(dir), ...(existsSync(dir) ? [realpathSync.native(dir)] : [])].map(toPosixPath))];

/** What of a repository a service is in is its own packages, and what is its other services'. */
export interface LocalPackages {
  /** Whether the types of the package in a folder are read with their fields for being of the repository. */
  readonly isRead: (dir: string) => boolean;
  /** Whether a file or a folder, as the disk has it, is of another service. */
  readonly isOfService: (path: string) => boolean;
  /** Whether another service is there at all, which may take this one's types. */
  readonly hasServices: boolean;
}

export const localPackagesOf = (rootDir: string, { services, isOff }: LocalPackagesRequest): LocalPackages => {
  const tops = spellings(installCeilingOf(rootDir));
  const own = spellings(rootDir);
  // One this service is in is no package beside it.
  const others = [...new Set(services.flatMap(spellings))].filter((dir) => tops.some((top) => isWithinDir(dir, top)) && !own.some((each) => isWithinDir(each, dir)));
  const known = new Map<string, boolean>();
  return {
    isRead: (dir) => {
      if (isOff === true) return false;
      const found = known.get(dir);
      if (found !== undefined) return found;
      // An install may hold a link to it.
      const path = toPosixPath(dir.includes('node_modules') && existsSync(dir) ? realpathSync.native(dir) : resolve(dir));
      // One above the service is the repository's own manifest, and what it holds is in no package.
      const isRead = !path.includes('/node_modules/') && tops.some((top) => isWithinDir(path, top)) && !own.some((each) => isWithinDir(each, path));
      known.set(dir, isRead);
      return isRead;
    },
    isOfService: (path) => !path.includes('/node_modules/') && others.some((dir) => isWithinDir(path, dir)),
    hasServices: others.length > 0,
  };
};

const LOCAL = new WeakMap<Project, LocalPackages>();

export const keepLocalPackages = (project: Project, local: LocalPackages): void => {
  LOCAL.set(project, local);
};

/** Whether a project reads the types of the package in a folder with their fields for being of the repository. */
export const isLocalPackage = (project: Project, dir: string): boolean => LOCAL.get(project)?.isRead(dir) === true;

/** Whether a file or a folder is of another service of the repository (R262). */
export const isOfOtherService = (project: Project, path: string): boolean => LOCAL.get(project)?.isOfService(path) === true;

/** Whether another service of the repository may take the types of the one a project reads (R262). */
export const hasOtherServices = (project: Project): boolean => LOCAL.get(project)?.hasServices === true;
