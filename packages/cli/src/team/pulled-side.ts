import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readFreshness, type LoadedConfig, type ProjectGraph, type RepoGraph } from '@flowatlas/core';
import type { DiffSource, LinkReport } from '@flowatlas/linker';
import type { BuildAtRefResult } from '../git/build-at-ref.js';
import { configurationOf } from '../report/other-configuration.js';
import { PULLED_DIR, pulledServiceGraphPath, pulledSource } from './bundle.js';
import { pulledBuilder, pulledReader, pulledReadHashes, readPulledGraph } from './stand-in.js';

/**
 * The team's pulled graph as one side of `diff` (P236): what main is, as CI
 * built it, so a branch of one repository is compared with it and no base is
 * built at all. Each service says the commit CI read it at.
 */
export const pulledSide = (loaded: LoadedConfig): BuildAtRefResult => {
  const dir = join(loaded.outputDir, PULLED_DIR);
  const source = pulledSource(loaded.outputDir);
  if (source === undefined || !existsSync(join(dir, 'project-graph.json'))) {
    throw new Error("nothing is pulled: run flowatlas pull first");
  }
  const graph = readPulledGraph<ProjectGraph>(join(dir, 'project-graph.json'));
  const report = readPulledGraph<LinkReport>(join(dir, 'link-report.json'));
  const linked = new Set(graph.nodes.map((node) => node.repo));
  const repoGraphs: Record<string, RepoGraph> = {};
  const sources: Record<string, DiffSource> = {};
  const otherVersion = pulledBuilder(loaded.outputDir, source.manifest);
  const readerOf = pulledReader(loaded.outputDir, source.manifest);
  const hashOf = pulledReadHashes(loaded.outputDir, source.manifest, loaded.config);
  for (const service of loaded.config.services) {
    const path = pulledServiceGraphPath(loaded.outputDir, service.name);
    if (existsSync(path)) repoGraphs[service.name] = readPulledGraph(path);
    const commit = source.manifest.services.find((item) => item.name === service.name)?.commit ?? null;
    const readBy = linked.has(service.name) ? readerOf(service.name) : undefined;
    // One that another configuration found nothing in has no node, and is as much a reading of it.
    const isRead = linked.has(service.name) || repoGraphs[service.name] !== undefined;
    sources[service.name] = {
      sha: commit,
      ref: 'pulled',
      cached: true,
      nodeModules: 'present',
      ...(readBy === undefined ? {} : { flowatlasVersion: readBy }),
      ...(isRead ? configurationOf(hashOf(service.name), loaded.config) : {}),
    };
  }
  const dbPath = join(dir, 'graph.db');
  return { ...(otherVersion === undefined ? {} : { otherVersion }), graph, report, repoGraphs, dbPath, sources, builtFrom: readFreshness(dbPath)?.services ?? {}, warnings: [], uncompared: [], worktrees: [], ms: 0 };
};
