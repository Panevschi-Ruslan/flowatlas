import { outsideRows, readPackageJson, type Unresolved } from '@flowatlas/core';
import { cachePathFor, loadBuildCache } from '../build/cache.js';

/**
 * What each service takes from elsewhere in its repository that its graph says
 * nothing of (R235), as the build wrote it down beside the files it read: no
 * row of the build, since nothing in the project's graph is missing for it, and
 * said here so that it can be put right before a comparison meets it. Info: it
 * decides no exit code and moves no baseline. A package that is a service is
 * none to list as shared, as `init` has it.
 */
export const outsideCodeRows = (outputDir: string, dirOf: (service: string) => string | undefined): Unresolved[] => {
  const read = loadBuildCache(cachePathFor(outputDir));
  if (read === null || !('cache' in read)) return [];
  const repos = Object.entries(read.cache.repos);
  const services = new Set(
    repos.flatMap(([service]) => {
      const dir = dirOf(service);
      return (dir === undefined ? undefined : readPackageJson(dir)?.name) ?? [];
    }),
  );
  return repos.flatMap(([service, { outside }]) => {
    const dir = dirOf(service);
    if (dir === undefined || outside === undefined) return [];
    const named = (outside.named ?? []).filter((name) => !services.has(name));
    return outsideRows(service, dir, { ...outside, named }).map((row) => ({ ...row, service }));
  });
};
