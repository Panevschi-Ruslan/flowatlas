import { ts } from 'ts-morph';
import { toPosixPath } from './ids.js';
import { mayClimbTo } from './upward-walk.js';

/** What no reading of this process sees, by real path: see {@link leaveOutBuilds}. */
let leftOut: readonly string[] = [];

/**
 * Has what was built from the packages of a repository not read, given by its
 * real path (R235). A commit has their source and nothing git ignores, so a
 * working tree compared with one is read from the source as well: a class out
 * of a declaration file has lost its decorators, and would differ from itself.
 */
export const leaveOutBuilds = (paths: readonly string[]): void => {
  leftOut = paths.map((path) => toPosixPath(path).replace(/\/+$/, ''));
};

/** Whether a path, as it really is, is one of those or below one. */
export const isBuildLeftOut = (path: string): boolean => {
  if (leftOut.length === 0) return false;
  const at = toPosixPath(path);
  return leftOut.some((each) => at === each || at.startsWith(`${each}/`));
};

/**
 * Whether a path is under an install whose directory lies above `ceiling`
 * (P340): the outermost `node_modules` the path is under decides, since one
 * inside the repository may hold another and both are the repository's. A
 * directory and the ceiling may be spelled through different links to the
 * same place - a temporary directory under `/var` that the compiler reaches
 * as `/private/var` - so each is also compared by the path it really is.
 *
 * An install a link inside the repository leads to is the repository's own
 * (R235): the tree a comparison reads a commit in has the checkout's
 * `node_modules` as such a link. The compiler asks what a file it found there
 * really is, and reads it by that name from then on, as it does everything
 * that file imports; `reach` hears of it. Hidden, the package was found and
 * could not be read, and the whole reading ended there.
 */
export const installsHiddenAbove = (ceiling: string, realpath: (path: string) => string): { hidden: (path: string) => boolean; reach: (path: string, real: string) => string } => {
  const allowed = new Map<string, boolean>();
  const realOf = (path: string): string | undefined => {
    try {
      return toPosixPath(realpath(path));
    } catch {
      return undefined;
    }
  };
  const ceilings = [...new Set([ceiling, realOf(ceiling)].filter((path): path is string => path !== undefined))];
  const within = (dir: string): boolean => {
    if (ceilings.some((top) => mayClimbTo(dir, top))) return true;
    const real = realOf(dir);
    return real !== undefined && real !== dir && ceilings.some((top) => mayClimbTo(real, top));
  };
  /** The directory holding the outermost `node_modules` a path is under. */
  const installOf = (path: string): string | undefined => {
    const posixPath = toPosixPath(path);
    let at = posixPath.indexOf('/node_modules');
    while (at >= 0) {
      const after = posixPath.charAt(at + '/node_modules'.length);
      if (after === '' || after === '/') break;
      at = posixPath.indexOf('/node_modules', at + 1);
    }
    return at < 0 ? undefined : at === 0 ? '/' : posixPath.slice(0, at);
  };
  /** A path as it is below the package an install links to, which is how a build inside a local package is reached. */
  const packages = new Map<string, string>();
  const throughLink = (path: string): string => {
    const [, link, rest = ''] = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(path) ?? [];
    if (link === undefined) return path;
    const real = packages.get(link) ?? realOf(link) ?? link;
    packages.set(link, real);
    return `${real}${rest}`;
  };
  const hidden = (path: string): boolean => {
    if (leftOut.length > 0 && isBuildLeftOut(throughLink(toPosixPath(path)))) return true;
    const dir = installOf(path);
    if (dir === undefined) return false;
    let may = allowed.get(dir);
    if (may === undefined) {
      may = within(dir);
      allowed.set(dir, may);
    }
    return !may;
  };
  return {
    hidden,
    reach: (path, real) => {
      const from = installOf(path);
      const to = installOf(real);
      if (from !== undefined && to !== undefined && from !== to && !hidden(path)) allowed.set(to, true);
      return real;
    },
  };
};

/** The disk's answer to what a path really is, the path itself where it cannot say. */
const realOnDisk = (path: string): string => (ts.sys.realpath === undefined ? path : ts.sys.realpath(path));

/**
 * The host a tsconfig is parsed with outside the compiler's own project
 * (P357): the disk, with every install above `ceiling` hidden, so that an
 * `extends` naming a package resolves as the project's compiler resolves it,
 * from an install inside the bound alone. With no ceiling, the disk as it is.
 */
export const boundedConfigHost = (ceiling: string | undefined): ts.ParseConfigHost & ts.ModuleResolutionHost => {
  const { hidden, reach } = ceiling === undefined ? { hidden: (): boolean => false, reach: (_path: string, real: string): string => real } : installsHiddenAbove(ceiling, realOnDisk);
  return {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    fileExists: (path) => !hidden(path) && ts.sys.fileExists(path),
    readFile: (path) => (hidden(path) ? undefined : ts.sys.readFile(path)),
    directoryExists: (path) => !hidden(path) && ts.sys.directoryExists(path),
    realpath: (path) => reach(path, realOnDisk(path)),
    getCurrentDirectory: () => ts.sys.getCurrentDirectory(),
    readDirectory: () => [],
  };
};
