/**
 * Graphs of commits, kept so a second comparison against the same base is free.
 *
 * Keyed on the commit, never on the ref: a branch moves and a commit does not,
 * which is the fault R10 was about from the other side — a key that never moved
 * served an answer from a build that no longer existed. A commit is immutable,
 * so the only thing left to invalidate on is the reader: a schema this graph
 * was not written for, or a build of the tool that would read the same commit
 * differently.
 *
 * It lives under the project's own output directory rather than beside any
 * repository, which is what keeps two revisions of one repository from writing
 * over each other (R14).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION, parseRepoGraph, writtenWithoutCredentials, type RepoGraph } from '@flowatlas/core';
import type { MissingState } from '../build/cache.js';
import { missingChange } from '../build/missing-packages.js';
import { BUILD_STAMP } from '../version.js';

/** What a cached graph was, so a later run can tell whether it may be used. */
export interface CacheMeta {
  service: string;
  /** Path of the repository as the configuration wrote it. */
  repo: string;
  sha: string;
  /** The ref that named this commit when it was read. Descriptive only. */
  ref: string | null;
  extractedAt: string;
  schemaVersion: number;
  /**
   * The build of the tool that read it.
   *
   * `BUILD_STAMP` rather than the version, for R10's reason: within a release
   * the version never moves, so a graph read before a change to what the tool
   * finds would otherwise be handed back afterwards, unchanged and wrong.
   */
  flowatlasVersion: string;
  nodeModules: 'linked' | 'present' | 'missing';
  /** The packages it was read without, as they were in the working tree, whose install it was resolved against (R265). */
  missing?: MissingState;
  /** Whether each submodule it was read with was taken to start by itself, by path (R233). */
  starts?: Record<string, boolean>;
  /** What the configuration said of its submodules (`services[].submodules`), as it was read. */
  submodules?: Record<string, string>;
  /** Hash of the configuration it was read with (R236): the other side is read with the one there is now. */
  config?: string;
}

/** What is decided outside the commit about how it is read (R233). */
export type SubmodulesDecided = Pick<CacheMeta, 'starts' | 'submodules' | 'config'>;

/** Whether a graph was read as it would be now: the same configuration, its words on submodules, and no submodule taken for the other thing. */
const decidedAlike = (meta: SubmodulesDecided, now: SubmodulesDecided): boolean => {
  const words = (said: Record<string, string> | undefined): string => JSON.stringify(Object.entries(said ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
  return meta.config === now.config && words(meta.submodules) === words(now.submodules) && Object.entries(meta.starts ?? {}).every(([path, alone]) => (now.starts?.[path] ?? alone) === alone);
};

export interface CacheEntry {
  graph: RepoGraph;
  meta: CacheMeta;
}

/** One directory of `<output>/cache/`, as `flowatlas cache ls` reads it. */
export interface CacheRow {
  sha: string;
  service: string;
  repo: string;
  ref: string | null;
  extractedAt: string;
  bytes: number;
  /** True when this run of the tool would still accept it. */
  usable: boolean;
}

/** Where the graphs are in the output directory, a folder for each commit, and the two files of one. */
export const CACHE_DIR = 'cache';
export const CACHED_GRAPH = 'graph.json';
export const CACHED_META = 'meta.json';
const GRAPH = CACHED_GRAPH;
const META = CACHED_META;

const bytesOf = (path: string): number => {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
};

/** A temporary nothing else could be writing: two runs must not take one name. */
const temporaryFor = (path: string): string => `${path}.${process.pid}.tmp`;

const writeJson = (path: string, value: unknown): void => {
  const temporary = temporaryFor(path);
  writeFileSync(temporary, `${JSON.stringify(writtenWithoutCredentials(value), null, 2)}\n`, 'utf8');
  renameSync(temporary, path);
};

export class GraphCache {
  readonly root: string;

  constructor(outputDir: string) {
    this.root = join(outputDir, CACHE_DIR);
  }

  /** One directory for a commit, and one more for each service that is a folder of it (R235): a commit of a monorepo is several graphs. */
  directoryFor(sha: string, service: string, folder = ''): string {
    return join(this.root, folder === '' ? sha : `${sha}-${createHash('sha256').update(`${service}\0${folder}`).digest('hex').slice(0, 12)}`);
  }

  /**
   * The graph read from this commit, when there is one this run may believe.
   *
   * A directory recording another repository under the same commit is a miss
   * rather than an error: shas do not collide in practice, and if they ever did
   * the honest answer is to read the repository again.
   */
  get(sha: string, service: string, repo: string, decided: SubmodulesDecided = {}, folder = '', missingNow?: (names: readonly string[]) => MissingState): CacheEntry | null {
    const dir = this.directoryFor(sha, service, folder);
    try {
      const meta = JSON.parse(readFileSync(join(dir, META), 'utf8')) as CacheMeta;
      if (meta.schemaVersion !== SCHEMA_VERSION) return null;
      if (meta.flowatlasVersion !== BUILD_STAMP) return null;
      if (meta.service !== service || meta.repo !== repo) return null;
      if (!decidedAlike(meta, decided)) return null;
      // Read before a package came, it lacks what the other side has now: the install would read as a change of the code (R265).
      if (meta.missing !== undefined && missingChange(meta.missing, missingNow?.(Object.keys(meta.missing))) !== undefined) return null;
      const graph = parseRepoGraph(JSON.parse(readFileSync(join(dir, GRAPH), 'utf8')));
      return { graph, meta };
    } catch {
      return null;
    }
  }

  put(entry: { sha: string; service: string; repo: string; ref: string | null; graph: RepoGraph; nodeModules: CacheMeta['nodeModules']; missing?: MissingState; folder?: string } & SubmodulesDecided): CacheMeta {
    const dir = this.directoryFor(entry.sha, entry.service, entry.folder);
    mkdirSync(dir, { recursive: true });
    const meta: CacheMeta = {
      service: entry.service,
      repo: entry.repo,
      sha: entry.sha,
      ref: entry.ref,
      extractedAt: new Date().toISOString(),
      schemaVersion: SCHEMA_VERSION,
      flowatlasVersion: BUILD_STAMP,
      nodeModules: entry.nodeModules,
      ...(entry.missing === undefined || Object.keys(entry.missing).length === 0 ? {} : { missing: entry.missing }),
      ...(entry.starts === undefined || Object.keys(entry.starts).length === 0 ? {} : { starts: entry.starts }),
      ...(entry.submodules === undefined ? {} : { submodules: entry.submodules }),
      ...(entry.config === undefined ? {} : { config: entry.config }),
    };
    writeJson(join(dir, GRAPH), entry.graph);
    writeJson(join(dir, META), meta);
    return meta;
  }

  /** Every entry, newest first, whether or not this run would accept it. */
  list(): CacheRow[] {
    return this.#entries().map(({ row }) => row);
  }

  #entries(): Array<{ row: CacheRow; dir: string }> {
    if (!existsSync(this.root)) return [];
    const rows: Array<{ row: CacheRow; dir: string }> = [];
    for (const name of readdirSync(this.root)) {
      const dir = join(this.root, name);
      try {
        const meta = JSON.parse(readFileSync(join(dir, META), 'utf8')) as CacheMeta;
        const row = {
          sha: meta.sha,
          service: meta.service,
          repo: meta.repo,
          ref: meta.ref,
          extractedAt: meta.extractedAt,
          bytes: bytesOf(join(dir, GRAPH)),
          usable: meta.schemaVersion === SCHEMA_VERSION && meta.flowatlasVersion === BUILD_STAMP,
        };
        rows.push({ row, dir });
      } catch {
        // A half-written directory is not a cache entry. It is listed as one
        // nothing can read, so `prune` can still take it away.
        const row = {
          sha: name,
          service: '?',
          repo: '?',
          ref: null,
          extractedAt: '',
          bytes: bytesOf(join(dir, GRAPH)),
          usable: false,
        };
        rows.push({ row, dir });
      }
    }
    return rows.sort(({ row: a }, { row: b }) => (a.extractedAt < b.extractedAt ? 1 : a.extractedAt > b.extractedAt ? -1 : 0));
  }

  /** Keeps the newest `keep` entries and removes the rest. Returns what went. */
  prune(keep: number): CacheRow[] {
    const dropped = this.#entries().slice(Math.max(keep, 0));
    for (const { dir } of dropped) rmSync(dir, { recursive: true, force: true });
    return dropped.map(({ row }) => row);
  }

  clear(): number {
    const rows = this.list();
    rmSync(this.root, { recursive: true, force: true });
    return rows.length;
  }
}
