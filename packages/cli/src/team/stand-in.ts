import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { hashReading, listRepoSources, readFreshness, serviceOutputDir, uninitialisedIn, type FlowatlasConfig, type Freshness, type LoadedConfig, type RepoGraph, type ServiceConfig } from '@flowatlas/core';
import type { DiffSource, DiffWarning } from '@flowatlas/linker';
import { isDeclared } from '../build/declared.js';
import { deploymentFiles } from '../build/deployment-files.js';
import { sourceRootOptionsOf } from '../build/extractor.js';
import { cannotRun } from '../exit.js';
import { configurationOf, readHashesIn, readHashSaid } from '../report/other-configuration.js';
import { builderOfDatabase, otherVersionOf, readerIn, type OtherVersion } from '../report/other-version.js';
import { PULLED_DIR, pulledServiceGraphPath, pulledSource, type BundleManifest } from './bundle.js';

/**
 * A service that is not checked out here, with the team's graph in its place
 * (P236), as a side of a comparison takes it (R236).
 *
 * Nothing here can have changed such a service, so it is one graph on both
 * sides. It has to be there on both: a side without it has no calls into it
 * and no routes of it, and the comparison then names what nobody removed, or
 * misses what the change broke in it.
 */
export type PulledRecord = NonNullable<Freshness['pulled']>[string];

/** The copy of a pulled service's graph that a build linked, beside where one it read itself would be. */
export const PULLED_COPY = 'pulled.json';

export const pulledCopyPath = (outputDir: string, service: string): string => join(serviceOutputDir(outputDir, service), PULLED_COPY);

/** The version that built the pulled graph where it is not this one: by the manifest it came with, and by its database. */
export const pulledBuilder = (outputDir: string, manifest: BundleManifest): OtherVersion => {
  let builtBy: string | undefined;
  try {
    builtBy = builderOfDatabase(join(outputDir, PULLED_DIR, 'graph.db'));
  } catch {
    return null;
  }
  const packedBy = manifest.flowatlasVersion as string | undefined;
  // One whose manifest names none is of another version, whatever its database says.
  return packedBy === undefined ? (otherVersionOf(builtBy) ?? null) : otherVersionOf(packedBy, builtBy);
};

/** The version that read each service of the pulled graph, where it is not this one (R242). */
export const pulledReader = (outputDir: string, manifest: BundleManifest): ((service: string) => OtherVersion) =>
  readerIn(readFreshness(join(outputDir, PULLED_DIR, 'graph.db')), pulledBuilder(outputDir, manifest));

/** What the configuration each service of the pulled graph was read under hashes to (R261), null where nothing says. */
export const pulledReadHashes = (outputDir: string, manifest: BundleManifest, config: FlowatlasConfig): ((service: string) => string | null) =>
  readHashesIn(readFreshness(join(outputDir, PULLED_DIR, 'graph.db')), readHashSaid(manifest, config));

/** What is known of the pulled graph each service would be taken from: the commit CI read, when it built it, when it was pulled, and what read it where that is another version or was under another configuration. */
export const pulledRecordsOf = (outputDir: string, config: FlowatlasConfig): ((service: string) => PulledRecord | undefined) => {
  const source = pulledSource(outputDir);
  let readerOf: ReturnType<typeof pulledReader> | undefined;
  let hashOf: ReturnType<typeof pulledReadHashes> | undefined;
  const here = hashReading(config);
  return (service) => {
    if (source === undefined || !existsSync(pulledServiceGraphPath(outputDir, service))) return undefined;
    const commit = source.manifest.services.find((item) => item.name === service)?.commit ?? null;
    readerOf ??= pulledReader(outputDir, source.manifest);
    const readBy = readerOf(service);
    hashOf ??= pulledReadHashes(outputDir, source.manifest, config);
    const readUnder = hashOf(service);
    return {
      commit,
      builtAt: source.manifest.builtAt,
      pulledAt: source.pulledAt,
      ...(readBy === undefined ? {} : { readBy }),
      ...(readUnder === here ? {} : { readUnder }),
    };
  };
};

const lines = (dir: string, args: readonly string[]): string[] => {
  try {
    return execFileSync('git', ['--literal-pathspecs', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).split('\0').filter((line) => line !== '');
  } catch {
    return [];
  }
};

const nearestDir = (path: string): string => {
  let at = dirname(path);
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return at;
};

/**
 * Whether files of a service were taken out: a repository around its directory
 * holds them, at HEAD or at one of `refs`, and they are not on disk. That is a
 * change, and no service that is only checked out elsewhere, whether the
 * directory went with them or is still there. A sparse checkout leaves files
 * out as well, and git marks each of those.
 */
export const wasTakenOut = (dir: string, refs: readonly string[] = []): boolean => {
  const around = existsSync(dir) ? dir : nearestDir(dir);
  const path = relative(around, dir).split(sep).join('/') || '.';
  const gone = ['HEAD', ...refs]
    .filter((ref) => !ref.startsWith('-'))
    .flatMap((ref) => lines(around, ['ls-tree', '-r', '-z', '--name-only', ref, '--', path]))
    .filter((file) => !existsSync(join(around, file)));
  if (gone.length === 0) return false;
  const leftOut = new Set(lines(around, ['ls-files', '-z', '-t', '--', path]).flatMap((line) => (line.startsWith('S ') ? [line.slice(2)] : [])));
  return gone.some((file) => !leftOut.has(file));
};

/** The files a build would read of a service, as its directory is now, by paths relative to it. */
export const serviceFilesOf = (loaded: LoadedConfig, service: ServiceConfig): string[] => {
  const dir = loaded.repoDir(service);
  const roots = sourceRootOptionsOf(service, dir, loaded.config, loaded.rootDir);
  return [...listRepoSources(dir, service.readTestDirectories, roots), ...deploymentFiles(dir, { config: loaded.config, service })];
};

/**
 * Whether a service is checked out here: its directory is on disk and holds a
 * file of it. An empty one, or one with only an install left in it, is as good
 * as none: read, it is a service that calls nothing (R236).
 */
export const isCheckedOut = (loaded: LoadedConfig, service: ServiceConfig): boolean => existsSync(loaded.repoDir(service)) && serviceFilesOf(loaded, service).length > 0;

/** Whether the team's graph may stand for a service: it is not checked out here, and no change took it away. */
export const isElsewhere = (loaded: LoadedConfig, service: ServiceConfig, refs: readonly string[] = []): boolean =>
  !isDeclared(service) && !isCheckedOut(loaded, service) && uninitialisedIn(loaded.repoDir(service)) === undefined && !wasTakenOut(loaded.repoDir(service), refs);

/** A pulled graph read from its file; one that is no JSON is named, with what puts it right (R236). */
export const readPulledGraph = <T = RepoGraph>(path: string, again = 'flowatlas pull'): T => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (cause) {
    throw cannotRun(`the team's graph in ${path} is damaged: ${cause instanceof Error ? cause.message : String(cause)}`, [`Run ${again} to put it right.`]);
  }
};

const DAY_MS = 86_400_000;

const at = (iso: string): string => iso.slice(0, 16).replace('T', ' ');

const ageOf = (iso: string, now: number): string => {
  const days = Math.floor((now - Date.parse(iso)) / DAY_MS);
  if (Number.isNaN(days)) return '';
  return days < 1 ? ' (less than a day ago)' : ` (${days} day${days === 1 ? '' : 's'} ago)`;
};

/** What a comparison says of a service the team's graph stands for: how old it is, since what it calls today may differ. */
export const pulledWarning = (service: ServiceConfig, record: PulledRecord, now = Date.now()): DiffWarning => ({
  reason: 'pulled-graph-used',
  service: service.name,
  message:
    `${service.name}: ${service.repo} is not checked out here, so the team's graph stands for it on both sides: ` +
    `built ${at(record.builtAt)}${ageOf(record.builtAt, now)}${record.commit === null ? '' : ` at commit ${record.commit.slice(0, 8)}`}, pulled ${at(record.pulledAt)}`,
  hint: 'For a newer one: flowatlas pull, then flowatlas build --on-pulled.',
});

export interface StandIns {
  repoGraphs: Record<string, RepoGraph>;
  sources: Record<string, DiffSource>;
  warnings: DiffWarning[];
}

/** Every service of a project that is not checked out here and that the team's pulled graph holds. */
export const pulledStandIns = (loaded: LoadedConfig, refs: readonly string[] = []): StandIns => {
  const found: StandIns = { repoGraphs: {}, sources: {}, warnings: [] };
  const recordOf = pulledRecordsOf(loaded.outputDir, loaded.config);
  for (const service of loaded.config.services) {
    const record = recordOf(service.name);
    if (record === undefined || !isElsewhere(loaded, service, refs)) continue;
    found.repoGraphs[service.name] = readPulledGraph(pulledServiceGraphPath(loaded.outputDir, service.name));
    found.sources[service.name] = { sha: record.commit, ref: 'pulled', cached: true, nodeModules: 'present', ...(record.readBy === undefined ? {} : { flowatlasVersion: record.readBy }), ...configurationOf(record.readUnder, loaded.config) };
    found.warnings.push(pulledWarning(service, record));
  }
  return found;
};
