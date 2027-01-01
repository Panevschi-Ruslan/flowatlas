/**
 * Where the imports a file is written with lead, by its text (P387): for a file
 * that changed since the build, whose imports no reading has written down, and
 * for what one that changed since a ref imported there.
 *
 * A specifier is a path, a package, or an alias of the service's tsconfig. One
 * that is none of them may lead anywhere in the repository, and is said to.
 */
import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { allDependencies, boundedConfigHost, findTsconfig, installCeilingOf, type PackageJson } from '@flowatlas/core';
import { ts } from 'ts-morph';

const IMPORTED = /\b(?:from|import|require)\s*\(?\s*(['"])([^'"\n]+)\1/g;
/** What a specifier may be written with; anything else in quotes after `from` is a sentence of a comment. */
const IS_SPECIFIER = /^[\w@~$./-]+$/;
const ENDINGS = ['', '.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.json'];
export const EXTENSION = /(?:\.d)?\.[cm]?[jt]sx?$/;

const PYTHON_FROM = /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]*)/gm;
const PYTHON_IMPORT = /^[ \t]*import[ \t]+([\w., \t]+)/gm;

/** What a service's tsconfig says of its imports, and the files that say it: its own and those it extends, there or not. */
export interface Tsconfig {
  readonly files: readonly string[];
  readonly paths: ts.MapLike<string[]>;
  /** The folder the paths are written from. */
  readonly from: string;
  readonly baseUrl: string | undefined;
}

export const tsconfigOf = (dir: string, named: string | undefined): Tsconfig => {
  const path = findTsconfig(dir, named);
  if (path === undefined) return { files: [], paths: {}, from: dir, baseUrl: undefined };
  const host = boundedConfigHost(installCeilingOf(dir));
  const files = new Set([path]);
  const asked = <T>(ask: (file: string) => T) => (file: string): T => {
    files.add(file);
    return ask(file);
  };
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(path, ts.sys.readFile).config ?? {},
    { ...host, readFile: asked(host.readFile), fileExists: asked(host.fileExists) },
    dirname(path),
    undefined,
    path,
  );
  return { files: [...files], paths: options.paths ?? {}, from: typeof options['pathsBasePath'] === 'string' ? options['pathsBasePath'] : (options.baseUrl ?? dirname(path)), baseUrl: options.baseUrl };
};

/** Where the imports of some files lead: to a path, to a package by its name, or to nothing that is known. */
export interface Leads {
  readonly paths: string[];
  readonly names: string[];
  isAnywhere: boolean;
}

/** The paths an alias of the tsconfig gives a specifier, or `baseUrl` does. */
const aliased = ({ paths, from, baseUrl }: Tsconfig, specifier: string): string[] => {
  const found = Object.entries(paths).flatMap(([pattern, targets]) => {
    const [before = '', after] = pattern.split('*');
    if (after === undefined) return pattern === specifier ? targets.map((target) => resolve(from, target)) : [];
    if (specifier.length < before.length + after.length || !specifier.startsWith(before) || !specifier.endsWith(after)) return [];
    const rest = specifier.slice(before.length, specifier.length - after.length);
    return targets.map((target) => resolve(from, target.replace('*', () => rest)));
  });
  return baseUrl === undefined ? found : [...found, resolve(baseUrl, specifier)];
};

/** Where the files are read: on disk, or as a commit has them. */
export interface Source {
  readonly text: (file: string) => string | undefined;
  readonly exists: (file: string) => boolean;
}

export const ON_DISK: Source = { text: (file) => (existsSync(file) ? readFileSync(file, 'utf8') : undefined), exists: existsSync };

/** The disk with other texts for some files: what they were then, or undefined for one that was not there. */
export const sourceThen = (then: ReadonlyMap<string, string | undefined>): Source => ({
  text: (file) => (then.has(file) ? then.get(file) : ON_DISK.text(file)),
  exists: (file) => (then.has(file) ? then.get(file) !== undefined : existsSync(file)),
});

const isThere = (path: string, { exists }: Source): boolean => {
  const bare = path.replace(EXTENSION, '');
  return exists(path) || ENDINGS.some((ending) => exists(`${bare}${ending}`) || exists(join(bare, `index${ending}`)));
};

const manifestIn = (dir: string, { text }: Source): PackageJson => {
  try {
    return (JSON.parse(text(join(dir, 'package.json')) ?? '{}') as PackageJson | null) ?? {};
  } catch {
    return {};
  }
};

/** The directories from a service's up to the top of its repository. */
export const upTo = (dir: string, top: string | undefined): string[] => {
  const found = [dir];
  for (let at = dir; top !== undefined && at !== top && dirname(at) !== at; at = dirname(at)) found.push(dirname(at));
  return found;
};

export interface ImportsOf {
  readonly dir: string;
  readonly top: string | undefined;
  readonly tsconfig: Tsconfig;
  /** Whether the repository has a package of this name. */
  readonly isPackage: (specifier: string) => boolean;
  readonly source?: Source;
}

/** Of the JavaScript and TypeScript among `files`. */
export const writtenImports = (files: Iterable<string>, { dir, top, tsconfig, isPackage, source = ON_DISK }: ImportsOf): Leads => {
  const leads: Leads = { paths: [], names: [], isAnywhere: false };
  const dirs = upTo(dir, top);
  let declared: Set<string> | undefined;
  const isInstalled = (name: string): boolean => {
    declared ??= new Set(dirs.flatMap((at) => Object.keys(allDependencies(manifestIn(at, source)))));
    return isBuiltin(name) || declared.has(name) || declared.has(`@types/${name}`) || dirs.some((at) => existsSync(join(at, 'node_modules', name)));
  };
  for (const file of files) {
    if (!EXTENSION.test(file)) continue;
    for (const [, , written = ''] of (source.text(file) ?? '').matchAll(IMPORTED)) {
      const specifier = written.split('?')[0] as string;
      // `node:fs` and `bun:test` are the platform's, `#x` the package's own.
      if (!IS_SPECIFIER.test(specifier)) continue;
      if (specifier.startsWith('.')) {
        leads.paths.push(resolve(dirname(file), specifier));
        continue;
      }
      const there = aliased(tsconfig, specifier).filter((path) => isThere(path, source));
      if (there.length > 0) leads.paths.push(...there);
      else if (isPackage(specifier)) leads.names.push(specifier);
      else if (!isInstalled(specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/'))) leads.isAnywhere = true;
    }
  }
  return leads;
};

/**
 * The modules the Python among `files` imports, each as the end of a path
 * without its extension, or the whole of it for one named from where the file
 * is. One the service has itself is left out: Python takes the nearest.
 */
export const pythonImports = (files: Iterable<string>, dir: string, { text: textOf, exists }: Source = ON_DISK): { paths: string[]; ends: string[] } => {
  const [paths, ends]: [string[], string[]] = [[], []];
  const isOwn = (first: string): boolean => [dir, join(dir, 'src')].some((at) => exists(join(at, first)) || exists(join(at, `${first}.py`)));
  const add = (module: string): void => {
    const parts = module.trim().split(/[ \t]/)[0]?.split('.').filter((part) => part !== '') ?? [];
    if (parts.length > 0 && !isOwn(parts[0] as string)) ends.push(parts.join('/'));
  };
  for (const file of files) {
    const text = file.endsWith('.py') ? textOf(file) : undefined;
    if (text === undefined) continue;
    for (const [, dots = '', module = '', names = ''] of text.matchAll(PYTHON_FROM)) {
      if (dots === '') {
        add(module);
        continue;
      }
      const from = resolve(dirname(file), ...Array.from({ length: dots.length - 1 }, () => '..'), ...module.split('.').filter((part) => part !== ''));
      paths.push(from, ...names.split(',').flatMap((name) => /^[\s(]*(\w+)/.exec(name)?.[1] ?? []).map((name) => join(from, name)));
    }
    for (const [, modules = ''] of text.matchAll(PYTHON_IMPORT)) for (const module of modules.split(',')) add(module);
  }
  return { paths, ends };
};

/** Whether a Python file is the module an import ends in, one inside it, or the package it is in. */
export const isModule = (file: string, end: string): boolean => {
  if (!file.endsWith('.py')) return false;
  const parts = file.replace(/\.py$/, '').replace(/[\\/]__init__$/, '').split(/[\\/]/);
  const wanted = end.split('/');
  return parts.some((part, at) => part === wanted[0] && wanted.every((each, nth) => at + nth >= parts.length || parts[at + nth] === each));
};
