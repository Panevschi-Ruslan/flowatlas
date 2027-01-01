/**
 * Which services that changed, and were not asked about, are joined to those
 * that were (P387).
 *
 * `check-change --service api` has every other service the same on both sides,
 * so what one of them breaks together with `api` is in no part of the answer.
 * Where nothing joins the two that is another change and takes nothing from the
 * verdict. Where a call, a channel, an API, or a type or file of the same
 * repository does, by whatever part of either, the change of the other one may
 * break the one asked about, and `safe` would say that it does not. What cannot
 * be told counts as joined.
 */
import { statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isWithinDir, uninitialisedIn, type GraphNode, type LoadedConfig, type ProjectGraph } from '@flowatlas/core';
import { pythonManifestsAmong } from '@flowatlas/extractor-python/sources';
import { isDeclared } from '../build/declared.js';
import { installSaid } from '../build/dependencies.js';
import type { BuildAtRefResult } from '../git/build-at-ref.js';
import { changedSince, enclosingOf, packagesAt, textAt, textsAt } from '../git/folder-at-ref.js';
import { isResolvedAlike, LOCKFILES, outsideIn, realOf } from '../git/local-packages.js';
import { commitAtRef, extentOf } from '../git/superproject.js';
import type { SinceBuild } from './build.js';
import { EXTENSION, isModule, pythonImports, sourceThen, tsconfigOf, upTo, writtenImports } from './written-imports.js';

/** What two services may both name without one reaching the other by it. */
const HUBS: ReadonlySet<string> = new Set(['channel', 'table', 'external_api', 'config_key', 'repo', 'service']);
const IS_DECLARATION = /\.d\.[cm]?ts$/;
/** A file of a folder above a service's that decides which packages it is read with. */
const isOfInstall = (file: string): boolean => /(?:^|[\\/])(?:package\.json|pnpm-workspace\.yaml)$/.test(file) || LOCKFILES.test(file.replaceAll('\\', '/')) || pythonManifestsAmong([basename(file)]).length > 0;

export interface BesideInput {
  readonly loaded: LoadedConfig;
  readonly base: string | undefined;
  readonly named: readonly string[];
  /** The services read again beside those, and which of them for something outside their folder alone. */
  readonly beside: readonly string[];
  readonly wider: readonly string[];
  readonly since: SinceBuild;
  readonly built: Pick<BuildAtRefResult, 'graph' | 'repoGraphs' | 'builtFrom'>;
  readonly sides: { readonly head: BuildAtRefResult; readonly base: BuildAtRefResult };
  /** Reads some of the others at the ref; asked for those that nothing joins to a named one now. */
  readonly atRef: (names: readonly string[]) => Promise<BesideAtRef>;
}

/** The project with those services as they were at the ref, and the ones that could not be read there. */
export interface BesideAtRef {
  readonly graph: ProjectGraph;
  readonly unread: readonly string[];
}

/**
 * The base side of a comparison with other services as they were at the ref too. One that has no commit there or cannot
 * be read is as it is now, and is said to be; one that is new since then is in no graph there, and was joined to nothing.
 */
export const readBeside = async (names: readonly string[], base: BuildAtRefResult, build: (names: readonly string[], onto: BuildAtRefResult) => Promise<BuildAtRefResult>): Promise<BesideAtRef> => {
  const unread: string[] = [];
  let side = base;
  const take = async (some: readonly string[]): Promise<void> => {
    side = await build(some, side);
    unread.push(...some.filter((name) => side.uncompared.includes(name) || (side.repoGraphs[name] !== undefined && typeof side.sources[name]?.sha !== 'string')));
  };
  if (names.length === 0) return { graph: base.graph, unread };
  try {
    await take(names);
  } catch {
    // One of them failed, and the others are still to be read.
    for (const name of names) await take([name]).catch(() => unread.push(name));
  }
  return { graph: side.graph, unread };
};

const isWrittenSince = (path: string, at: string | undefined): boolean => {
  const stat = statSync(path, { throwIfNoEntry: false });
  return at === undefined || stat === undefined || Math.max(stat.mtimeMs, stat.ctimeMs) > Date.parse(at);
};

/** What is known of one service's files, each by the path the disk has it at. */
interface Reading {
  readonly dir: string;
  readonly top: string | undefined;
  /** What it was read from, by the last build and now, in its folder and outside it. */
  readonly files: ReadonlySet<string>;
  /** Those that are not as the last build read them, or that it has no record of. */
  readonly moved: ReadonlySet<string>;
  /** What it takes types or code from without reading it. */
  readonly outside: ReadonlySet<string>;
  /** The packages of the repository it reads a copy of, or does not find. */
  readonly unfound: readonly string[];
  /** Its tsconfig, as the configuration names it. */
  readonly tsconfig: string | undefined;
}

const readingOf = ({ loaded, since, built, sides }: BesideInput, name: string): Reading | undefined => {
  const service = loaded.config.services.find((each) => each.name === name);
  if (service === undefined || isDeclared(service)) return undefined;
  const dir = realOf(loaded.repoDir(service));
  const top = enclosingOf(dir)?.top;
  const reached = since.reached.get(name);
  const recorded = Object.keys(built.builtFrom?.[name]?.files ?? {});
  const known = new Set(recorded);
  const at = (file: string): string => realOf(resolve(dir, file));
  const now = since.files.get(name) ?? [];
  const beside = (reached?.beside ?? []).filter((file) => !/[\\/]node_modules[\\/]/.test(file)).map(realOf);
  const moved = [...(reached?.moved ?? []).map(realOf), ...(reached === undefined ? [...now, ...recorded] : now.filter((file) => !known.has(file))).map(at)];
  const said = [reached?.outside ?? {}, ...[built, sides.head, sides.base].map((side) => outsideIn(side.repoGraphs[name], name))];
  return {
    dir,
    top,
    files: new Set([...now.map(at), ...recorded.map(at), ...beside]),
    moved: new Set(moved),
    outside: new Set(top === undefined ? [] : said.flatMap((each) => [...(each.unread ?? []), ...(each.behind ?? []), ...(each.built ?? [])]).map((file) => realOf(join(top, file)))),
    unfound: said.flatMap((each) => [...(each.copied ?? []), ...(each.missing ?? [])]),
    tsconfig: service.tsconfig,
  };
};

const packageFolders = (top: string, sha: string | null): Array<[name: string, folder: string]> => [...packagesAt(top, sha)].map(([folder, name]) => [name, realOf(join(top, folder))]);

/** Whether a service takes something from a file, and whether from any of another service. */
interface Takes {
  readonly from: (file: string) => boolean;
  readonly of: (other: Reading) => boolean;
  /** Whether that rests on an import nothing says the end of. */
  readonly isGuess: boolean;
}

/** What each service takes from which files, and the files that changed in the services and around them. */
class Imports {
  private readonly changed = new Set<string>();
  /** What those of them that say what is imported said at the ref; undefined for one that was not there. */
  private readonly then = new Map<string, string | undefined>();
  private readonly packages = new Map<string, Array<[name: string, folder: string]>>();
  private readonly readings = new Map<string, Reading>();
  private readonly takes = new Map<string, Takes>();

  constructor(private readonly input: BesideInput) {
    const { loaded, base, named, beside, since } = input;
    for (const name of [...named, ...beside]) {
      const reading = readingOf(input, name);
      if (reading !== undefined) this.readings.set(name, reading);
    }
    const extent = base === undefined ? [] : extentOf(loaded);
    const seen = new Set<string>();
    for (const reading of this.readings.values()) {
      if (base === undefined) {
        for (const file of reading.moved) this.changed.add(file);
        for (const file of reading.outside) if (isWrittenSince(file, since.builtAt)) this.changed.add(file);
        continue;
      }
      const { top, files } = reading;
      const at = top === undefined ? undefined : commitAtRef(reading.dir, base, extent);
      // With no commit to ask, any of its files may have changed.
      if (top === undefined || (at?.kind !== 'commit' && at?.kind !== 'own-ref')) for (const file of files) this.changed.add(file);
      else if (!seen.has(`${top}\0${at.sha}`)) {
        seen.add(`${top}\0${at.sha}`);
        const asked = new Map<string, string>();
        for (const file of changedSince(loaded, top, at.sha)) {
          const path = realOf(join(top, file));
          // Git lists a file that was written again as it was, too; in a service's folder that is no harm. And a manifest
          // whose layout changed, or a script of it, changes nothing for who takes from its package.
          const isManifest = basename(file) === 'package.json';
          if (isManifest || (this.ownerOf(path) === undefined && (isOfInstall(file) || EXTENSION.test(file) || file.endsWith('.json')))) {
            const [before, after] = [textAt(top, at.sha, file), textAt(top, null, file)];
            const said = (text: string): string => (isOfInstall(file) ? installSaid(file, text) : text);
            if (isManifest ? isResolvedAlike(before, after) : before !== undefined && after !== undefined && said(before) === said(after)) continue;
          }
          this.changed.add(path);
          if (isManifest || EXTENSION.test(file) || file.endsWith('.py')) asked.set(file, path);
        }
        const texts = textsAt(top, at.sha, [...asked.keys()]);
        for (const [file, path] of asked) this.then.set(path, texts.get(file));
        // A package may have had another name there.
        if ([...asked.keys()].some((file) => basename(file) === 'package.json')) this.packagesOf(top).push(...packageFolders(top, at.sha));
      }
    }
  }

  /** The packages of a repository, by name and folder: those it has now, and those it had at the ref. */
  private packagesOf(top: string | undefined): Array<[name: string, folder: string]> {
    if (top === undefined) return [];
    const known = this.packages.get(top) ?? packageFolders(top, null);
    this.packages.set(top, known);
    return known;
  }

  /** The folder of the service a path is in, the nearest where one is inside another. */
  private ownerOf(path: string): string | undefined {
    let found: string | undefined;
    for (const { dir } of this.readings.values()) if (isWithinDir(path, dir) && dir.length > (found?.length ?? 0)) found = dir;
    return found;
  }

  /**
   * What a service takes something from: by the record of its reading, and by what its own changed files import, since
   * no record has an import that is new; with a ref, by what those imported there as well, since one that is gone was
   * joined by it. A package that is not read at its source, or not at all, is all of its files. Of Python every file is
   * asked, since its reading writes down no import that leads out of the folder.
   */
  private takesOf(name: string, reading: Reading): Takes {
    const known = this.takes.get(name);
    if (known !== undefined) return known;
    const { dir, top } = reading;
    const packages = this.packagesOf(top);
    const isOf = (specifier: string, each: string): boolean => specifier === each || specifier.startsWith(`${each}/`);
    const own = [...this.then.keys()].filter((file) => this.ownerOf(file) === dir);
    const [asked, source] = [{ dir, top, tsconfig: tsconfigOf(dir, reading.tsconfig), isPackage: (specifier: string) => packages.some(([each]) => isOf(specifier, each)) }, sourceThen(this.then)];
    const written = [writtenImports(reading.moved, asked), writtenImports(own, { ...asked, source })];
    const python = [pythonImports(reading.files, dir), pythonImports(own, dir, source)];
    const ends = python.flatMap((each) => each.ends);
    const isAnywhere = written.some((each) => each.isAnywhere);
    const paths = new Set([...reading.files, ...reading.outside, ...[...written, ...python].flatMap((each) => each.paths).map(realOf)]);
    const names = [...reading.unfound, ...written.flatMap((each) => each.names)];
    const folders = packages.flatMap(([each, folder]) => (names.some((specifier) => isOf(specifier, each)) ? [folder] : []));
    // What git ignores shows no change: the package it was built from does.
    const built = [...paths].filter((path) => IS_DECLARATION.test(path) && !isWithinDir(path, dir));
    for (const [, folder] of packages) if (built.some((path) => isWithinDir(path, folder))) folders.push(folder);
    // An import nobody can follow may lead anywhere in the repository.
    if (isAnywhere && top !== undefined) folders.push(top);
    const bareOf = (path: string): string => path.replace(EXTENSION, '').replace(/\.py$/, '');
    const bare = new Set([...paths].map(bareOf));
    const isPython = (file: string): boolean => ends.some((end) => isModule(file, end));
    const takes: Takes = {
      from: (file) => {
        const own = bareOf(file);
        return paths.has(file) || bare.has(own) || bare.has(own.replace(/[\\/](?:index|__init__)$/, '')) || folders.some((folder) => isWithinDir(file, folder)) || isPython(file);
      },
      of: (other) =>
        folders.some((folder) => isWithinDir(other.dir, folder)) ||
        [...folders, ...paths].some((path) => this.ownerOf(path) === other.dir) ||
        [...other.files].some((file) => isPython(file) && this.ownerOf(file) === other.dir),
      isGuess: isAnywhere || ends.length > 0,
    };
    this.takes.set(name, takes);
    return takes;
  }

  /** Whether one of two services imports from the other, or both from a file that changed. */
  joining(one: string, other: string): 'joined' | 'unsure' | undefined {
    const [a, b] = [this.readings.get(one), this.readings.get(other)];
    if (a === undefined || b === undefined) return undefined;
    const [mine, theirs] = [this.takesOf(one, a), this.takesOf(other, b)];
    if (!mine.of(b) && !theirs.of(a) && ![...this.changed].some((file) => mine.from(file) && theirs.from(file))) return undefined;
    return mine.isGuess || theirs.isGuess ? 'unsure' : 'joined';
  }

  /**
   * Whether a service that was read again for something outside its folder changed by it: it takes something from what
   * changed there, or that decides how it is read.
   */
  isChangedFrom(name: string): boolean {
    const reading = this.readings.get(name);
    if (reading === undefined) return true;
    const { dir, top, tsconfig } = reading;
    const above = new Set(upTo(dir, top));
    const settings = new Set([...tsconfigOf(dir, tsconfig).files, this.input.loaded.configPath].map(realOf));
    const { from } = this.takesOf(name, reading);
    return [...this.changed].some((file) => from(file) || settings.has(file) || (above.has(dirname(file)) && isOfInstall(file)));
  }
}

const add = (into: Map<string, string[]>, from: string, to: string): void => {
  const known = into.get(from);
  if (known === undefined) into.set(from, [to]);
  else known.push(to);
};

/** What is reached from some nodes along edges; a set gives what is added to it while it is gone through. */
const walk = (from: Iterable<string>, edges: ReadonlyMap<string, readonly string[]>): Set<string> => {
  const met = new Set(from);
  for (const id of met) for (const next of edges.get(id) ?? []) met.add(next);
  return met;
};

/** The services the named ones reach in some graphs taken together, along the calls and against them. */
const reachedIn = (graphs: readonly ProjectGraph[], named: readonly string[]): Set<string> => {
  const byId = new Map<string, GraphNode>(graphs.flatMap((graph) => graph.nodes.map((node) => [node.id, node] as const)));
  const [down, up] = [new Map<string, string[]>(), new Map<string, string[]>()];
  for (const { from, to } of graphs.flatMap((graph) => graph.edges)) {
    add(down, from, to);
    add(up, to, from);
  }
  // Each way by itself: two services that call a third are not joined by it.
  const own = [...byId.values()].filter((node) => named.includes(node.repo) && !HUBS.has(node.type)).map((node) => node.id);
  const met = new Set<string>();
  for (const id of [...walk(own, down), ...walk(own, up)]) {
    const node = byId.get(id);
    if (node !== undefined && !HUBS.has(node.type)) met.add(node.repo);
  }
  return met;
};

/** Those of `beside` that changed: the ones known to be joined to a service that was asked about, the ones that may be, and the rest. */
export const besideNamed = async (input: BesideInput): Promise<{ joined: string[]; unsure: string[]; apart: string[] }> => {
  const { loaded, named, wider, built, sides } = input;
  const found = { joined: [] as string[], unsure: [] as string[], apart: [] as string[] };
  if (input.beside.length === 0) return found;
  const imports = new Imports(input);
  const beside = input.beside.filter((name) => !wider.includes(name) || imports.isChangedFrom(name));
  if (beside.length === 0) return found;

  const graphs = [built.graph, sides.base.graph, sides.head.graph];
  const met = reachedIn(graphs, named);
  const inGraph = new Set(graphs.flatMap((graph) => graph.nodes.map(({ id }) => id)));
  /** Not here to be read, or in no graph: what it is joined to is not known. */
  const isUnread = (name: string): boolean => {
    const service = loaded.config.services.find((each) => each.name === name);
    return (service !== undefined && !isDeclared(service) && uninitialisedIn(loaded.repoDir(service)) !== undefined) || sides.head.uncompared.includes(name) || !inGraph.has(`repo:${name}`);
  };
  const left: string[] = [];
  for (const name of beside) {
    const joins = named.map((each) => imports.joining(name, each));
    if (met.has(name) || joins.includes('joined')) found.joined.push(name);
    else if (isUnread(name) || joins.includes('unsure')) found.unsure.push(name);
    else left.push(name);
  }
  // The base side has the others as they are now. One that nothing joins may have been joined at the ref and have lost its
  // end, or the named one its own, before the last build: that is the side a comparison of all of them has.
  const then = input.base === undefined || left.length === 0 ? undefined : await input.atRef(left);
  const metThen = then === undefined ? new Set<string>() : reachedIn([...graphs, then.graph], named);
  // Against the last build: what it read of a service without a package that one lacked may have been a call that joined the
  // two, its own or that of a third one between them, and no graph has that call beside what the others had then (R265).
  const isPartly = input.base === undefined && input.since.installed.size > 0;
  for (const name of left) (metThen.has(name) ? found.joined : isPartly || then?.unread.includes(name) === true ? found.unsure : found.apart).push(name);
  return found;
};
