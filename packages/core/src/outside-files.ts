/**
 * What a service reaches in its repository, outside its own code, that its
 * graph says nothing of (R235).
 *
 * The code of a workspace package the service declares is part of the service.
 * That leaves five things an import can lead to and a reading does not follow:
 * code nothing declares - a file by a path that climbs out of the folder, a
 * package the manifest does not name - whose routes and calls are therefore not
 * in the graph; a type of a package where `types.localPackages` is off and
 * `sharedPackages` does not list it, which the graph has by name alone; a package's build, which says what its source was
 * when somebody last built it; a copy an install made of a folder; and a
 * package of the repository that resolves to nothing. A graph with one of them
 * is a good graph of what was read. A comparison of two such graphs has nothing
 * to say about a change made there, so each is written down for it to ask.
 */
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Node, ts, type Decorator, type ExportDeclaration, type ImportDeclaration, type Project, type SourceFile } from 'ts-morph';
import { isWithinDir, normalizeFilePath, toPosixPath } from './ids.js';
import type { Unresolved } from './model/graph.js';
import { readPackageJson } from './package-json.js';
import type { TypeRegistry } from './model/types.js';
import { builtEntriesOf, folderDependencies, installedFiles, isReadFromSource, sourceEntriesOf } from './project.js';
import { mountedSourceOf } from './stand-ins.js';
import { installCeilingOf, isServiceSource, workspacePackages } from './workspace.js';

/** Where a repository's node keeps this. */
export const OUTSIDE_META = 'outside';

/** Paths are from the top of the repository, as git writes them. */
export interface OutsideRead {
  /** Files with code in them that was not followed. */
  readonly unread?: string[];
  /** Packages of the repository whose types the graph has by name alone. */
  readonly named?: string[];
  /** The files those types are written in, and what those import. */
  readonly behind?: string[];
  /** Declarations a package's types were taken from. */
  readonly built?: string[];
  /** Packages of the repository read from a copy an install made of them. */
  readonly copied?: string[];
  /** Packages of the repository an import names and nothing resolved. */
  readonly missing?: string[];
}

/**
 * Whether a decorator makes code of what it is on: a method, or a class that is
 * more than a list of properties - one with methods, or an empty one that is
 * there for its decorator alone. On a property, or on a class of nothing else,
 * it describes a shape.
 */
const marksCode = (decorator: Decorator): boolean => {
  const on = decorator.getParent();
  if (Node.isMethodDeclaration(on)) return true;
  if (!Node.isClassDeclaration(on) && !Node.isClassExpression(on)) return false;
  const members = on.getMembers();
  return members.length === 0 || members.some((member) => !Node.isPropertyDeclaration(member));
};

/** Whether a file does something when it runs, or gives a framework something to run. */
const holdsCode = (source: SourceFile): boolean =>
  source.forEachDescendant((node, traversal) => {
    if (Node.isDecorator(node)) {
      if (marksCode(node)) return true;
      traversal.skip();
    } else if (Node.isCallExpression(node) || Node.isNewExpression(node)) return true;
    return undefined;
  }) === true;

const packageIn = (specifier: string): string => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

/** The packages an import names and nothing resolved, of those the repository has. */
const missingOf = (read: readonly SourceFile[], names: ReadonlySet<string>): string[] => {
  const missing = new Set<string>();
  if (names.size === 0) return [];
  for (const source of read) {
    for (const declaration of [...source.getImportDeclarations(), ...source.getExportDeclarations()]) {
      const name = packageIn(declaration.getModuleSpecifierValue() ?? '');
      if (names.has(name) && !missing.has(name) && declaration.getModuleSpecifierSourceFile() === undefined) missing.add(name);
    }
  }
  return [...missing].sort();
};

/** Whether what an import or a re-export names is types alone, so that nothing of the file runs for it. */
const isOfTypes = (declaration: ImportDeclaration | ExportDeclaration): boolean => {
  if (declaration.isTypeOnly()) return true;
  if (Node.isImportDeclaration(declaration) && (declaration.getDefaultImport() !== undefined || declaration.getNamespaceImport() !== undefined)) return false;
  const named = Node.isImportDeclaration(declaration) ? declaration.getNamedImports() : declaration.getNamedExports();
  return named.length > 0 && named.every((each) => {
    if (each.isTypeOnly()) return true;
    const symbol = each.getNameNode().getSymbol();
    const real = symbol?.getAliasedSymbol() ?? symbol;
    // A name that resolves to nothing says nothing.
    return real !== undefined && !real.isAlias() && (real.getFlags() & ts.SymbolFlags.Value) === 0 && real.getDeclarations().length > 0;
  });
};

/**
 * The files that run when these do: each one imported for more than its types,
 * at whatever remove, but for what only another service leads to, which that
 * service answers for.
 */
const ranWith = (own: readonly SourceFile[], isOthers: (source: SourceFile) => boolean): ReadonlySet<SourceFile> => {
  const ran = new Set(own);
  for (const source of ran) {
    if (isOthers(source)) continue;
    for (const literal of source.getImportStringLiterals()) {
      const by = literal.getParent();
      if ((Node.isImportDeclaration(by) || Node.isExportDeclaration(by)) && isOfTypes(by)) continue;
      const to = literal.getSymbol()?.getDeclarations()[0];
      if (Node.isSourceFile(to)) ran.add(to);
      else if (Node.isImportDeclaration(by) || Node.isExportDeclaration(by)) {
        const file = by.getModuleSpecifierSourceFile();
        if (file !== undefined) ran.add(file);
      }
    }
  }
  return ran;
};

const listed = (names: readonly string[]): string => (names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`);

/** What has the types of packages read with their fields. */
export const sharingLine = (names: readonly string[]): string => `Add ${names.map((name) => JSON.stringify(name)).join(', ')} to "sharedPackages" in the configuration.`;

/**
 * What of it is in no graph, as rows (R235): said before a pull request meets
 * it, it can be put right. Notes, since such code is often a helper that calls
 * nobody. Builds and copies are left out: what they say is read, and is wrong
 * only once they are old.
 */
export const outsideRows = (repo: string, rootDir: string, { unread = [], missing = [], named = [] }: OutsideRead = {}): Unresolved[] => {
  const row = (reason: string, file: string, symbol: string, message: string, hint: string): Unresolved => ({ file, line: 1, reason, level: 'info', symbol, message: `${repo} ${message}`, hint });
  const one = unread.length === 1;
  return [
    ...(unread.length === 0
      ? []
      : [
          row(
            'outside-code-unread',
            normalizeFilePath(join(installCeilingOf(rootDir), unread[0] as string), rootDir),
            'files',
            `imports ${listed(unread)} from elsewhere in its repository, which no manifest makes part of it, so what ${one ? 'it serves and calls' : 'they serve and call'} is not read`,
            `Declare the package ${one ? 'it is' : 'they are'} in among the service's dependencies, or make it a package of the workspace first, and it is read as part of the service.`,
          ),
        ]),
    ...(missing.length === 0
      ? []
      : [
          row(
            'outside-code-unread',
            'package.json',
            'packages',
            `imports ${listed(missing)} from elsewhere in its repository, which ${missing.length === 1 ? 'does' : 'do'} not resolve`,
            "Run the package manager's install, or declare it among the service's dependencies as a package of the workspace.",
          ),
        ]),
    ...(named.length === 0
      ? []
      : [
          row(
            'shared-package-unlisted',
            'package.json',
            'types',
            `takes types from ${listed(named)}, ${named.length === 1 ? 'a package' : 'packages'} of its repository, and has them by name alone, so a change of their fields is not compared`,
            sharingLine(named),
          ),
        ]),
  ];
};

/** The package a directory is in, by the nearest manifest that has a name, up to the top of the repository. */
const packagesFrom = (top: string): ((dir: string) => { dir: string; name: string } | undefined) => {
  const known = new Map<string, { dir: string; name: string } | undefined>();
  const of = (dir: string): { dir: string; name: string } | undefined => {
    if (known.has(dir)) return known.get(dir);
    const name = readPackageJson(dir)?.name;
    const up = dirname(dir);
    const found = typeof name === 'string' ? { dir, name } : toPosixPath(dir) === toPosixPath(top) || up === dir ? undefined : of(up);
    known.set(dir, found);
    return found;
  };
  return of;
};

/**
 * The packages of the repository a graph has types of by name alone, and what
 * those types are made of: the files they are written in and all that these
 * import, a package behind the package among it.
 */
const namedAloneIn = (types: TypeRegistry, files: ReadonlyMap<SourceFile, { path: string; at: string }>, top: string): Pick<OutsideRead, 'named' | 'behind'> => {
  const names = new Map<string, Set<string>>();
  for (const { kind, name, meta } of Object.values(types)) {
    const from = meta?.['package'];
    if (kind !== 'external' || typeof from !== 'string') continue;
    names.set(from, (names.get(from) ?? new Set()).add(name));
  }
  if (names.size === 0) return {};
  const packageAt = packagesFrom(top);
  const inPackage = new Map<string, SourceFile[]>();
  for (const [source, { path }] of files) {
    const name = packageAt(dirname(path))?.name;
    if (name !== undefined && names.has(name)) inPackage.set(name, [...(inPackage.get(name) ?? []), source]);
  }
  const behind = new Set<SourceFile>();
  for (const [name, sources] of inPackage) {
    for (const type of names.get(name) ?? []) {
      const written = new RegExp(`\\b(?:interface|class|enum|type)\\s+${type.replace(/\$/g, '\\$')}(?![\\w$])`);
      const holding = sources.filter((source) => written.test(source.getFullText()));
      for (const source of holding.length === 0 ? sources : holding) behind.add(source);
    }
  }
  for (const source of behind) {
    for (const declaration of [...source.getImportDeclarations(), ...source.getExportDeclarations()]) {
      const to = declaration.getModuleSpecifierSourceFile();
      if (to !== undefined && files.has(to)) behind.add(to);
    }
  }
  return { named: [...inPackage.keys()].sort(), behind: [...behind].map((source) => files.get(source)?.at as string).sort() };
};

/** Each file of a program that is on disk under no install, with where it is there. */
const filesOnDisk = (project: Project): Array<{ fileName: string; path: string }> =>
  project
    .getProgram()
    .compilerObject.getSourceFiles()
    .flatMap(({ fileName }) => {
      // A package nothing declares and nothing installed may be read at its folder (P78), under the name an install would have.
      const path = toPosixPath(mountedSourceOf(project, fileName) ?? fileName);
      return path.includes('/node_modules/') || !existsSync(path) ? [] : [{ fileName, path }];
    });

/**
 * What a reading took from outside the service's folder and does not list as a
 * file of the service, relative to it and sorted (R235): a file an import led
 * to, and for each package that was entered its manifest and what that names
 * as its build and as its source, there or not: a build that comes may be read
 * in the source's place, and a source that comes in the build's (R256). Not for
 * a package that is read from its source whatever was built of it. For the
 * build to stamp, as it does an install's.
 *
 * With them a file inside the folder that no listing has and an import led to
 * (R261): a declaration file, or one beside the folders the code is kept in.
 */
export const outsideFilesRead = (project: Project, rootDir: string): string[] => {
  const listed = new Set<string>(project.getSourceFiles().map((source) => source.getFilePath()));
  const packageAt = packagesFrom(installCeilingOf(rootDir));
  const found = new Set<string>();
  const entered = new Set<string>();
  for (const { fileName, path } of filesOnDisk(project)) {
    // One that stands in for an install is among the stand-ins' own files.
    if (!listed.has(fileName) && !fileName.includes('/node_modules/')) found.add(path);
    if (isWithinDir(path, rootDir)) continue;
    const owner = packageAt(dirname(path));
    if (owner === undefined || isWithinDir(rootDir, owner.dir) || entered.has(owner.dir)) continue;
    entered.add(owner.dir);
    for (const file of [join(owner.dir, 'package.json'), ...(isReadFromSource(project, owner.dir) ? [] : [...builtEntriesOf(owner.dir), ...sourceEntriesOf(owner.dir)])]) found.add(file);
  }
  return [...found].map((path) => normalizeFilePath(path, rootDir)).sort();
};

/** What a service reaches outside its code; `others` are the folders of the services beside it, each of which is asked for itself. */
export const outsideOf = (project: Project, rootDir: string, types: TypeRegistry = {}, others: readonly string[] = []): OutsideRead | undefined => {
  const top = installCeilingOf(rootDir);
  // A project held in memory is in no repository.
  if (!existsSync(top)) return undefined;
  const tops = [...new Set([top, realpathSync.native(top)])];
  const own: SourceFile[] = [];
  const calling: Array<[path: string, source: SourceFile]> = [];
  const built: string[] = [];
  const read: SourceFile[] = [];
  const files = new Map<SourceFile, { path: string; at: string }>();
  // Asked of the program: what only an import led to is no file of the project.
  for (const { fileName, path } of filesOnDisk(project)) {
    const holds = tops.find((each) => isWithinDir(path, each));
    const source = holds === undefined ? undefined : project.getSourceFile(fileName);
    if (holds === undefined || source === undefined) continue;
    const at = normalizeFilePath(path, holds);
    files.set(source, { path, at });
    if (!source.isDeclarationFile()) read.push(source);
    if (isWithinDir(path, rootDir)) own.push(source);
    else if (source.isDeclarationFile()) built.push(at);
    else if (isServiceSource(path, rootDir)) own.push(source);
    else if (holdsCode(source)) calling.push([at, source]);
  }
  const beside = others.filter((dir) => !isWithinDir(rootDir, dir) && existsSync(dir)).flatMap((dir) => [dir, realpathSync.native(dir)]);
  const isOthers = (source: SourceFile): boolean => {
    const path = files.get(source)?.path;
    return path !== undefined && !isWithinDir(path, rootDir) && beside.some((dir) => isWithinDir(path, dir));
  };
  const ran = calling.length === 0 ? undefined : ranWith(own, isOthers);
  const unread = calling.flatMap(([path, source]) => (ran?.has(source) === true ? [path] : []));
  const folders = folderDependencies(rootDir).map(({ name }) => name);
  const installed = folders.length === 0 ? [] : installedFiles(project, rootDir);
  const found: OutsideRead = {
    unread: unread.sort(),
    ...namedAloneIn(types, files, top),
    built: built.sort(),
    copied: folders.filter((name) => installed.some((path) => path.includes(`/node_modules/${name}/`) || path.startsWith(`node_modules/${name}/`))).sort(),
    missing: missingOf(read.filter((source) => !isOthers(source)), new Set([...workspacePackages(top).map(({ name }) => name), ...folders])),
  };
  const said = Object.entries(found).filter(([, each]) => each.length > 0);
  return said.length === 0 ? undefined : Object.fromEntries(said);
};
