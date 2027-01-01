/**
 * Reads one Python service into the graph every other reader writes (P435).
 *
 * The files are text and are only ever read: nothing is imported, nothing is
 * run, and no Python need be installed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GraphBuilder,
  LISTEN_META,
  listLanguageSources,
  makeRepoId,
  skippedTestDirectoryRows,
  type RepoGraph,
  type RepoStats,
  type SourceRootOptions,
} from '@flowatlas/core';
import type { Work } from './asking.js';
import { decodeSource } from './decode.js';
import { Environment } from './environment.js';
import { Flow } from './flow.js';
import { Modules } from './modules.js';
import { otherBrokersRow, packagesAskedFor } from './other-brokers.js';
import { ModuleRoutes, Walked } from './routes.js';
import { PydanticVersions } from './pydantic-version.js';
import { PYTHON_SOURCE_ROOTS } from './sources.js';
import { Swallowing } from './swallowing.js';
import { parseModule, type BrokenStatement, type Module } from './syntax/index.js';
import { noteTransports } from './unread-messages.js';
import { FASTAPI_ROUTES, writeRoutes } from './write.js';

export interface PythonRepoOptions {
  /** Absolute path to the service's directory. */
  readonly rootDir: string;
  /** The service's name, which every id starts with. */
  readonly service: string;
  /** Where its files are, as the build's own listing is told it; {@link PYTHON_SOURCE_ROOTS} when absent. */
  readonly roots?: SourceRootOptions;
  /** Test directories to read after all, relative to the root. */
  readonly readTestDirectories?: readonly string[];
  /** The tags a comment above a function is kept by (`docs.commentTags`). */
  readonly noteTags?: readonly string[];
  /** Fixed timestamp, for reproducible output. */
  readonly generatedAt?: string;
}

export interface PythonReading {
  readonly graph: RepoGraph;
  /** Every file the reading is of, the environment files with the code, relative to the root and sorted. */
  readonly files: readonly string[];
  /** The steps it took to say what values are, so that a test can hold it to them. */
  readonly work: Work;
}


interface Problem {
  readonly problem: string;
  readonly hint: string;
}

interface ReadFile {
  readonly text: string;
  readonly broken: readonly BrokenStatement[];
  readonly module: Module;
}

const TOO_DEEP: Problem = {
  problem: 'something in it is nested deeper, or chained longer, than this can follow',
  hint: 'A generated table is the usual one: keep it in a file of its own, or as data the program loads.',
};

/** What one file holds, or why nothing of it is known. */
const read = (rootDir: string, file: string, modules: Modules): ReadFile | Problem => {
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(join(rootDir, file));
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : String(error);
    return { problem: `it could not be opened (${code})`, hint: 'See that the file is there and that whoever runs this may read it.' };
  }
  const decoded = decodeSource(bytes);
  if ('problem' in decoded) {
    return { problem: decoded.problem, hint: 'Save the file as UTF-8, or name its encoding in a comment on its first line.' };
  }
  const { text } = decoded;
  try {
    const module = parseModule(text);
    modules.declare(file, module);
    return { text, broken: module.broken, module };
  } catch (error) {
    if (error instanceof RangeError) return TOO_DEEP;
    throw error;
  }
};

/** The first decorator in what could not be parsed, which may have been a route's. */
const decoratorIn = (text: string, broken: readonly BrokenStatement[]): number | undefined => {
  const lines = text.split(/\r\n?|\n/);
  for (const { line, endLine } of broken) {
    for (let at = line; at <= endLine; at += 1) if (/^\s*@/.test(lines[at - 1] ?? '')) return at;
  }
  return undefined;
};

/** `# NOTE: …` as the core reads a comment, which knows the marks of the other languages only. */
const asNotes = (text: string): string => text.replace(/^([ \t]*)#+/gm, '$1//');

export const extractPythonRepo = (options: PythonRepoOptions): PythonReading => {
  const { rootDir, service } = options;
  const { files, skippedTests } = listLanguageSources(rootDir, options.readTestDirectories, options.roots ?? PYTHON_SOURCE_ROOTS);
  const texts = new Map<string, string>();
  const builder = new GraphBuilder({
    repo: service,
    ...(options.generatedAt === undefined ? {} : { generatedAt: options.generatedAt }),
    notesFrom: {
      text: (file) => {
        const text = texts.get(file);
        return text === undefined ? undefined : asNotes(text);
      },
      ...(options.noteTags === undefined ? {} : { tags: options.noteTags }),
    },
  });
  const modules = new Modules(files);
  const flow = new Flow(modules);
  const readModules: ModuleRoutes[] = [];
  const shared = new Walked();
  const walking = new Map<string, ReadFile | Problem>();
  /** Walks a file once, when the first module that imports from it asks. */
  const walked = (file: string, found: ReadFile | Problem | undefined): ReadFile | Problem => {
    const known = walking.get(file) ?? found;
    if (known === undefined || walking.has(file) || 'problem' in known) return known ?? TOO_DEEP;
    walking.set(file, known);
    try {
      flow.add(file, known.module.body);
      const routes = new ModuleRoutes(file, known.module, service, modules, shared);
      routes.walk();
      readModules.push(routes);
      return known;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      walking.set(file, TOO_DEEP);
      return TOO_DEEP;
    }
  };

  for (const row of skippedTestDirectoryRows(skippedTests, rootDir)) builder.addUnresolved(row);
  const unread = files.length === 0 ? undefined : otherBrokersRow(rootDir);
  if (unread !== undefined) builder.addUnresolved(unread);
  let unreadable = 0;
  const all = files.map((file) => ({ file, found: read(rootDir, file, modules) }));
  const parsed = new Map(all.map(({ file, found }) => [file, found]));
  const swallowing = new Swallowing(modules);
  for (const { file, found } of all) if (!('problem' in found)) swallowing.add(file, found.module.body);
  swallowing.find();
  modules.run = (file) => void walked(file, parsed.get(file));
  for (const { file, found: first } of all) {
    const found = walked(file, first);
    if ('problem' in found) {
      unreadable += 1;
      builder.addUnresolved({
        file,
        line: 1,
        reason: 'file-not-parsed',
        message: `nothing in this file is in the graph: ${found.problem}`,
        hint: found.hint,
      });
      continue;
    }
    texts.set(file, found.text);
    const { broken } = found;
    const [begin] = broken;
    if (begin === undefined) continue;
    const many = broken.length > 1;
    const { deep = false } = begin;
    const decorator = decoratorIn(found.text, broken);
    const missing = decorator === undefined ? '' : `. A decorator is in it, at line ${decorator}: a route may be missing there`;
    builder.addUnresolved({
      file,
      line: begin.line,
      reason: 'file-not-parsed',
      message: `${broken.length} statement${many ? 's' : ''} of this file could not be parsed and ${many ? 'are' : 'is'} not in the graph, ${many ? 'the first ' : ''}at line ${begin.line}${deep ? ', where it is nested deeper, or chained longer, than this parser follows' : ''}; the rest of the file was read${missing}`,
      hint: deep
        ? TOO_DEEP.hint
        : 'Fix the syntax there. Where the program runs as it is written, the form is one this parser does not know yet: write it another way, or report it.',
      meta: { statements: broken.length },
    });
  }
  const environment = new Environment(rootDir);
  const { external, listen, work } = writeRoutes(readModules, { service, builder, modules, flow, environment, versions: new PydanticVersions(rootDir) });
  noteTransports(builder, modules.survey.paths, packagesAskedFor(rootDir));

  const stats: RepoStats = {
    files: files.length,
    filesRead: files.length - unreadable,
    filesUnreadable: unreadable,
    skippedExternalCalls: { ...external },
    ...builder.messageCalls.stats(builder.nodes, builder.edges),
  };
  // With no file at all there is nothing to stand for, and an empty graph is what the build says that by.
  if (files.length === 0) return { graph: builder.build(), files, work };
  builder.addNode({
    id: makeRepoId(service),
    type: 'repo',
    label: service,
    repo: service,
    meta: { stats, adapters: { entry: [FASTAPI_ROUTES] }, ...(listen.length === 0 ? {} : { [LISTEN_META]: listen }) },
  });
  return { graph: builder.build(), files: [...files, ...environment.files].sort(), work };
};
