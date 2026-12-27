/**
 * The half of a build that reads a document instead of a repository.
 *
 * A project has ends it cannot read — a payment provider, another team's
 * service, something written in another language — and until now those were
 * counted as third party and the answer stopped there. A document declares
 * exactly what the join needs, so reading one gives the graph a second end
 * without teaching anything downstream that a second kind of end exists.
 *
 * Which format the document is written in is not decided here. The service says
 * its kind and the linker's lookup says which reader that is, so this file reads
 * a file and knows nothing else about it — the difference between an OpenAPI
 * document and an AsyncAPI one never reaches the build.
 *
 * What this does not do is ask how old the document is. It used to, and the
 * answer went into the graph, where both of its dates moved whenever anybody
 * committed and no snapshot could hold them. A graph records what does not
 * move; the age is a question about today and is asked where it is reported,
 * in `packages/cli/src/doctor/age.ts` (R78).
 */
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { withoutCredentials, writtenWithoutCredentials, type RepoGraph, type ServiceConfig } from '@flowatlas/core';
import { DocumentError, documentReader } from '@flowatlas/linker';

export interface DeclaredServiceOptions {
  service: ServiceConfig;
  /** Directory the configuration file is in; every configured path is under it. */
  rootDir: string;
  /** Fixed timestamp, for reproducible output. */
  builtAt?: string;
  /** Reads a file by its absolute path, for a document as a git ref has it (R236); the disk when absent. */
  read?: (path: string) => string;
}

/** True for a service the configuration described rather than pointed at. */
export const isDeclared = (service: ServiceConfig): boolean => service.document !== undefined;

/** The document's path as a reader should see it: relative to the configuration. */
const documentPathOf = (service: ServiceConfig): string =>
  (service.document as { path: string }).path.replace(/\\/g, '/').replace(/^\.\//, '');

/** The document's absolute path. */
export const documentFileOf = (service: ServiceConfig, rootDir: string): string => {
  const path = documentPathOf(service);
  return isAbsolute(path) ? path : resolve(rootDir, path);
};

export interface DeclaredService {
  graph: RepoGraph;
  /** How many ends of the service the document declared. */
  declared: number;
  documentPath: string;
  /** Which format it was read as, for the line that names what read the service. */
  kind: string;
}

/**
 * One declared service, read.
 *
 * Read on every build rather than cached. A document is one file and parsing it
 * is nothing next to opening a type-checked program, and a cache keyed on file
 * hashes would be one more place for a stale answer to hide — on the one input
 * whose staleness this feature is most careful about.
 */
export const readDeclaredService = async (
  options: DeclaredServiceOptions,
): Promise<DeclaredService> => {
  const { service, rootDir } = options;
  const documentPath = documentPathOf(service);
  const absolute = documentFileOf(service, rootDir);

  let raw: unknown;
  try {
    // JSON, or text for a document written in a language of its own: GraphQL's SDL (P232).
    const text = options.read === undefined ? await readFile(absolute, 'utf8') : options.read(absolute);
    raw = /^\s*[[{]/.test(text) ? JSON.parse(text) : text;
  } catch (cause) {
    // What a parser says of a document may quote it.
    throw new DocumentError(withoutCredentials(`${documentPath} could not be read: ${cause instanceof Error ? cause.message : String(cause)}`));
  }

  const { kind, services } = service.document as { kind: string; services?: readonly string[] };
  const { graph, declared } = documentReader(kind)(raw, {
    service: service.name,
    documentPath,
    ...(services === undefined ? {} : { services }),
    ...(options.builtAt === undefined ? {} : { generatedAt: options.builtAt }),
    readBeside: (path) => {
      try {
        const beside = resolve(dirname(absolute), path);
        return options.read === undefined ? readFileSync(beside, 'utf8') : options.read(beside);
      } catch {
        return undefined;
      }
    },
  });

  // No builder made this graph, and a document's description, example or
  // server may hold an address with a password: here for every kind there is
  // and will be (R247).
  return { graph: writtenWithoutCredentials(graph), declared, documentPath, kind };
};
