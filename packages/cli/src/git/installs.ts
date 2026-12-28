/**
 * The installed packages of a repository, given to a tree of it at a commit (R235).
 *
 * A worktree has the tracked files and nothing installed, so each folder with a
 * manifest gets a link to the `node_modules` the same folder has in the
 * checkout. In a workspace such a folder holds links as well: a local package
 * by its name, pointing at its folder. Taken along, those would lead the tree
 * back to the checkout, and a package changed since would read the same on both
 * sides. So a folder with any of them is made anew, link by link, and each
 * local package is the tree's own.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync, type Dirent } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { real, type NodeModules } from './worktree.js';

const INSTALL = 'node_modules';

/** A junction on Windows (P199): a directory link there needs a privilege an ordinary account and a CI runner lack. */
const KIND = process.platform === 'win32' ? 'junction' : 'dir';

const slashed = (path: string): string => path.split(sep).join('/');
const above = (folder: string): string | undefined => (folder === '' ? undefined : dirname(folder) === '.' ? '' : dirname(folder));

const manifestAt = (dir: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const entriesOf = (dir: string): Dirent[] => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** What an install holds, a scoped package under its whole name. */
const packagesIn = (install: string): Array<{ name: string; isLink: boolean }> =>
  entriesOf(install).flatMap((entry) =>
    entry.name.startsWith('@') && !entry.isSymbolicLink()
      ? entriesOf(join(install, entry.name)).map((each) => ({ name: `${entry.name}/${each.name}`, isLink: each.isSymbolicLink() }))
      : [{ name: entry.name, isLink: entry.isSymbolicLink() }],
  );

/** The folder of the checkout a link in an install leads to; none for a package that is installed. */
const localFolder = (top: string, path: string): string | undefined => {
  const folder = slashed(relative(top, real(path)));
  return folder === '' || folder.startsWith('..') || folder.split('/').includes(INSTALL) ? undefined : folder;
};

export interface Installs {
  /** What the packages of a folder resolve against: its own install, or one above it in the repository. */
  at: (folder: string) => NodeModules;
  /** Takes every link away, and never what it leads to. */
  unlink: () => void;
}

/**
 * Links the installs of the checkout at `top` into its tree at `dir`.
 * `movedTo` says where a folder of the tree is today, for one that was moved.
 */
export const linkInstalls = (top: string, dir: string, movedTo: ReadonlyMap<string, string> = new Map()): Installs => {
  const links: string[] = [];
  const status = new Map<string, NodeModules>();
  const link = (target: string, path: string): boolean => {
    try {
      mkdirSync(dirname(path), { recursive: true });
      symlinkSync(target, path, KIND);
      links.push(path);
      return true;
    } catch {
      return false;
    }
  };

  let listed = '';
  try {
    listed = execFileSync('git', ['-C', dir, 'ls-files', '-z', '--', 'package.json', '*/package.json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  } catch {
    // Only the top's own install is linked then.
  }
  const folders = [...new Set(['', ...listed.split('\0').filter((file) => file !== '' && !file.split('/').includes(INSTALL)).map((file) => above(file) ?? '')])];
  let local: Map<string, string> | undefined;
  const localPackages = (): Map<string, string> => {
    if (local !== undefined) return local;
    local = new Map();
    for (const folder of folders) {
      const { name } = manifestAt(join(dir, folder));
      if (folder !== '' && typeof name === 'string' && name !== '' && !local.has(name)) local.set(name, folder);
    }
    return local;
  };
  const today = (folder: string): string => {
    for (let at: string | undefined = folder; at !== undefined && at !== ''; at = above(at)) {
      const now = movedTo.get(at);
      if (now !== undefined) return `${now}${folder.slice(at.length)}`;
    }
    return folder;
  };

  for (const folder of folders) {
    const target = join(dir, folder, INSTALL);
    // A repository that keeps its stubs in git already has them here, and
    // replacing them with the checkout's would be answering a question nobody asked.
    if (existsSync(target)) {
      status.set(folder, 'present');
      continue;
    }
    const source = join(top, today(folder), INSTALL);
    if (!existsSync(source)) continue;
    const held = packagesIn(source);
    const isLocal = new Set(held.filter(({ name, isLink }) => isLink && localFolder(top, join(source, name)) !== undefined).map(({ name }) => name));
    if (isLocal.size === 0) {
      if (link(source, target)) status.set(folder, 'linked');
      continue;
    }
    for (const { name } of held) if (!isLocal.has(name)) link(join(source, name), join(target, name));
    // Each local package as the tree has it: by its name, wherever its folder is there, one gone since included.
    const manifest = manifestAt(join(dir, folder));
    const wanted = new Set([...isLocal, ...['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((key) => Object.keys((manifest[key] ?? {}) as object))]);
    for (const name of wanted) {
      const there = localPackages().get(name);
      if (there !== undefined && !existsSync(join(target, name))) link(join(dir, there), join(target, name));
    }
    status.set(folder, 'linked');
  }

  return {
    at: (folder) => {
      const found = new Set<NodeModules>();
      for (let at: string | undefined = folder; at !== undefined; at = above(at)) {
        const own = status.get(at);
        if (own !== undefined) found.add(own);
      }
      return found.has('linked') ? 'linked' : found.has('present') ? 'present' : 'missing';
    },
    unlink: () => {
      for (const path of links.splice(0).reverse()) {
        try {
          if (lstatSync(path).isSymbolicLink()) unlinkSync(path);
        } catch {
          // Not there, which is the state we wanted it in.
        }
      }
    },
  };
};
