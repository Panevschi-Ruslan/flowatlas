import { join, posix } from 'node:path';
import { readFreshness, type LoadedConfig, type RepoGraph } from '@flowatlas/core';
import type { DiffSource } from '@flowatlas/linker';
import { hashText } from '../build/cache.js';
import { isInstalled } from '../build/dependencies.js';
import { buildAtRef, type BuildAtRefResult } from '../git/build-at-ref.js';
import { enclosingOf, textsAt } from '../git/folder-at-ref.js';
import type { SinceBuild } from './build.js';

/**
 * What a build read before a package came in, read with it (R265).
 *
 * A service that got a package since the build is read whole now and was read
 * in part then: a call the package was hiding looked like one the change made,
 * and a contract it always broke was blamed on the change. Where the install
 * is all there is, one reading stands on both sides (`checkWorkingTree`).
 * Where the service was edited too, the built side is read again here, from
 * the commit the build was made at with the install there is now: it is what
 * the build read only where every file of it says the same in that commit, and
 * where it does not, that is said and nothing found decides the verdict.
 */
export interface InstalledSince {
  /** The services as they were built, with the packages there are now. */
  repoGraphs: Record<string, RepoGraph>;
  sources: Record<string, DiffSource>;
  /** What can't be told apart, a sentence for each service. */
  cannotTell: string[];
}

/** Whether a commit has every file a build read, outside the service's folder too, with the same text; one of another repository it has not. */
const isCommitted = (repoDir: string, commit: string, files: Readonly<Record<string, string>>): boolean => {
  const around = enclosingOf(repoDir);
  if (around === undefined) return false;
  const asked = new Map(Object.entries(files).map(([file, hash]) => [posix.join(around.folder, file), hash]));
  const texts = textsAt(around.top, commit, [...asked.keys()]);
  return [...asked].every(([path, hash]) => {
    const text = texts.get(path);
    return text !== undefined && hashText(text) === hash;
  });
};

/** Whether the reading has nothing in a file the build did not read: one deleted before that build is in the commit and was not in it. */
const isOfFiles = (graph: RepoGraph, files: Readonly<Record<string, string>>): boolean =>
  graph.nodes.every(({ file }) => file === undefined || file === '' || isInstalled(file) || file in files || !/\.[cm]?[jt]sx?$/.test(file));

const cannotTellSaid = (name: string, hasCommit: boolean): string =>
  `${name} was edited and a package it lacked was installed since the build, and ${hasCommit ? 'not all the code that build read is in its commit' : 'the build recorded no commit of it'}, ` +
  `so what differs may be the install and not the change: ${hasCommit ? 'run flowatlas check-change --base HEAD, which reads both sides with the package' : 'run flowatlas build, which takes both in'}`;

/** The built side of these services, each edited since and given a package it lacked. */
export const readWithInstall = async (input: {
  loaded: LoadedConfig;
  names: readonly string[];
  since: SinceBuild;
  built: BuildAtRefResult;
  workDir: string;
}): Promise<InstalledSince> => {
  const { loaded, names, since, built } = input;
  const found: InstalledSince = { repoGraphs: {}, sources: {}, cannotTell: [] };
  if (names.length === 0) return found;
  const services = readFreshness(join(loaded.outputDir, 'graph.db'))?.services;
  for (const service of loaded.config.services.filter(({ name }) => names.includes(name))) {
    const { name } = service;
    const commit = services?.[name]?.commit;
    const files = since.installed.get(name)?.files ?? {};
    if (commit !== undefined && commit !== null && isCommitted(loaded.repoDir(service), commit, files)) {
      const read = await buildAtRef(loaded, commit, {
        workDir: join(input.workDir, 'installed', name),
        cacheDir: loaded.outputDir,
        side: 'base',
        services: [name],
        inherit: built.repoGraphs,
        inheritSources: built.sources,
        standIn: built,
      });
      const graph = read.repoGraphs[name];
      const source = read.sources[name];
      if (graph !== undefined && source !== undefined && source.sha === commit && !read.uncompared.includes(name) && isOfFiles(graph, files)) {
        found.repoGraphs[name] = graph;
        found.sources[name] = source;
        continue;
      }
    }
    found.cannotTell.push(cannotTellSaid(name, commit !== undefined && commit !== null));
  }
  return found;
};
