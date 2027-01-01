import {
  otherServiceDirs,
  outsideOf,
  silentLogger,
  type FlowatlasConfig,
  type OutsideRead,
  type RepoGraph,
  type ServiceConfig,
  type StandInsOfBuild,
} from '@flowatlas/core';
import {
  dependentsOf,
  extractRepoFull,
  extractRepoIncremental,
  globalFiles,
  importsOf,
  openRepo,
  packageFiles,
  repoFiles,
  standInWantsOf,
  useStandIns,
  type WarmRepo,
} from '@flowatlas/extractor-nestjs';
import { createRegistry, deployedRootsOf, EXTRA_PASSES } from './extractor.js';
import { NESTJS_EXTRACTOR, typesReadBy } from '../readers.js';
import type { IncrementalExtractor, PartialExtract } from './incremental.js';

export interface OpenOptions {
  service: ServiceConfig;
  repoDir: string;
  config: FlowatlasConfig;
  /** The configuration's directory, which the stand-ins of P78 resolve against. */
  configDir?: string;
  /** The stand-ins worked out once for every repository the watch opens (P82). */
  standInsOfBuild?: StandInsOfBuild;
}

/**
 * An extractor the command line can keep warm.
 *
 * The four members of {@link IncrementalExtractor} are the contract an
 * extractor must satisfy to take part in incremental rebuilds. The three added
 * here are what the build cache needs from a repository that is already open,
 * and cost nothing once it is.
 */
interface WarmExtractor<Ctx> extends IncrementalExtractor<Ctx> {
  open(options: OpenOptions): Ctx;
  files(ctx: Ctx): string[];
  imports(ctx: Ctx): Record<string, string[]>;
  packages(ctx: Ctx): string[];
  outside(ctx: Ctx, graph: RepoGraph): OutsideRead | undefined;
  wants(ctx: Ctx): string[];
  useStandIns(ctx: Ctx, given: StandInsOfBuild): void;
}

const nestjs: WarmExtractor<WarmRepo> = {
  open: ({ service, repoDir, config, configDir, standInsOfBuild }) =>
    openRepo({
      rootDir: repoDir,
      repo: service.name,
      service,
      config,
      ...(configDir === undefined ? {} : { configDir }),
      ...(standInsOfBuild === undefined ? {} : { standInsOfBuild }),
      registry: createRegistry(),
      extraPasses: EXTRA_PASSES,
      logger: silentLogger,
      deployed: deployedRootsOf(service, repoDir, config),
    }),
  files: repoFiles,
  imports: importsOf,
  packages: packageFiles,
  outside: ({ project, options }, graph) => outsideOf(project, options.rootDir, graph.types, otherServiceDirs(options)),
  wants: standInWantsOf,
  useStandIns,
  extractFull: extractRepoFull,
  extractFiles: (repo, files) => extractRepoIncremental(repo, { files }),
  dependentsOf,
  globalFiles,
};

/** One repository, parsed once and read many times. */
export interface ServiceSession {
  readonly name: string;
  readonly repoDir: string;
  /** What the repository's deployment is read with, for the files that reading loads. */
  readonly reading: Pick<OpenOptions, 'config' | 'service'>;
  files(): string[];
  imports(): Record<string, string[]>;
  /** Declaration files out of installed packages the open program read. */
  packages(): string[];
  /** What its imports lead to outside its own code that the graph read from it says nothing of (R235). */
  outside(graph: RepoGraph): OutsideRead | undefined;
  /** The package names the open program wanted something to stand in for (P83). */
  standInWants(): string[];
  /** The stand-ins a build worked out, for the next full read (P83). */
  useStandIns(given: StandInsOfBuild): void;
  globalFiles(): string[];
  dependentsOf(files: readonly string[]): string[];
  extractFull(): Promise<RepoGraph>;
  extractFiles(files: readonly string[]): Promise<PartialExtract>;
}

/** Binds an extractor to one repository, hiding whatever it holds open. */
const sessionOf = <Ctx>(extractor: WarmExtractor<Ctx>, options: OpenOptions): ServiceSession => {
  const ctx = extractor.open(options);
  return {
    name: options.service.name,
    repoDir: options.repoDir,
    reading: { config: options.config, service: options.service },
    files: () => extractor.files(ctx),
    imports: () => extractor.imports(ctx),
    packages: () => extractor.packages(ctx),
    outside: (graph) => extractor.outside(ctx, graph),
    standInWants: () => extractor.wants(ctx),
    useStandIns: (given) => extractor.useStandIns(ctx, given),
    globalFiles: () => extractor.globalFiles(ctx),
    dependentsOf: (files) => extractor.dependentsOf(ctx, files),
    extractFull: () => extractor.extractFull(ctx),
    extractFiles: (files) => extractor.extractFiles(ctx, files),
  };
};

/**
 * Repository types that can be rebuilt without being parsed again.
 *
 * Every type the TypeScript server reader handles, because what is held open is
 * the parsed project and that is the same whichever framework declares the
 * routes in it. Asked of that reader by name rather than of the half it reads:
 * this is a fact about one reader's session, and a browser reader that learned to
 * hold a project open would be a row of its own here.
 */
const OPENERS: ReadonlyMap<string, (options: OpenOptions) => ServiceSession> = new Map(
  typesReadBy(NESTJS_EXTRACTOR).map((type) => [
    type,
    (options: OpenOptions) => sessionOf(nestjs, options),
  ]),
);

/**
 * A `Map` for the reason the extractor table is one: the type asked about came
 * out of a configuration file, and an object literal would say that a service
 * typed `constructor` can be held open (R134).
 */
export const isIncremental = (type: string): boolean => OPENERS.has(type);

/**
 * Opens a repository and holds it open.
 *
 * Returns nothing for a repository no extractor can keep warm, which is how a
 * watch falls back to reading it in a process of its own.
 */
export const openSession = (options: OpenOptions): ServiceSession | undefined =>
  OPENERS.get(options.service.type)?.(options);
