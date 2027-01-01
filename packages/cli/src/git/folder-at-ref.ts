/**
 * Where a service that is a folder of a larger repository was at a commit (R235).
 *
 * A folder has no refs of its own: the repository around it has, and its tree
 * says whether the folder was there. Not there, the service is new since then,
 * unless its files were in another folder: it was moved, and is read where it
 * was. A folder in no commit because git ignores it is no part of the
 * repository, and nothing can be said of what it was.
 *
 * Everything here reads, and nothing is fetched.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { isNoRepositoryDir, isWithinDir, parseConfig, type FlowatlasConfig, type LoadedConfig, type ServiceConfig } from '@flowatlas/core';
import { isDeclared } from '../build/declared.js';
import { namesInGit } from './git-names.js';
import { commitAtRef, extentOf } from './superproject.js';
import { real } from './worktree.js';

const git = (dir: string, args: readonly string[], input?: string): string | undefined => {
  try {
    // `check-ignore` takes paths and no patterns, and refuses to be told so.
    return execFileSync('git', [...(args[0] === 'check-ignore' ? [] : ['--literal-pathspecs']), '-C', dir, ...args], {
      encoding: 'utf8',
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      maxBuffer: 256 * 1024 * 1024,
      ...(input === undefined ? {} : { input }),
    });
  } catch {
    return undefined;
  }
};

const rows = (text: string | undefined): string[] => (text ?? '').split('\0').filter((row) => row !== '');
const slashed = (path: string): string => path.split(sep).join('/');

/** The repository around a directory, and the directory's path in it as git writes one: '' for its root. */
export interface Enclosing {
  top: string;
  folder: string;
}

/**
 * The repository a service's directory is in, asked of its nearest directory
 * on disk. A link inside the repository is kept as it is spelled, since what it
 * points at may have been something else at another commit. The home directory
 * is no repository of a service below it, whatever is kept in git there.
 */
export const enclosingOf = (dir: string): Enclosing | undefined => {
  const spelled = resolve(dir);
  let there = spelled;
  while (!existsSync(there) && dirname(there) !== there) there = dirname(there);
  const said = git(there, ['rev-parse', '--show-toplevel'])?.replace(/\r?\n$/, '');
  if (said === undefined || said === '') return undefined;
  const top = real(said);
  for (let at = spelled; ; at = dirname(at)) {
    if (existsSync(at) && real(at) === top) {
      const folder = slashed(relative(at, spelled));
      return folder !== '' && isNoRepositoryDir(top) ? undefined : { top, folder };
    }
    if (dirname(at) === at) break;
  }
  // Reached through a link from outside the repository.
  const folder = slashed(relative(top, join(real(there), relative(there, spelled))));
  return isNoRepositoryDir(top) ? undefined : { top, folder };
};

/** What a commit has at a path: a folder, with its path once links are followed, or why there is none to read. */
export type FolderAt = { kind: 'there'; real: string } | { kind: 'absent' } | { kind: 'submodule'; path: string } | { kind: 'outside'; path: string };

/** How many links in one path are followed. */
const MOST_LINKS = 16;

export const folderAt = (top: string, sha: string, folder: string, links = 0): FolderAt => {
  if (folder === '' || folder === '.') return { kind: 'there', real: '' };
  const parts = folder.split('/');
  const modeAt = (path: string): string | undefined => /^(\d+) /.exec(git(top, ['ls-tree', '--full-tree', '-z', sha, '--', path]) ?? '')?.[1];
  // Asked whole first: that is the answer for nearly every service.
  if (modeAt(folder) === '040000') return { kind: 'there', real: folder };
  for (let count = 1; count <= parts.length; count += 1) {
    const path = parts.slice(0, count).join('/');
    const mode = modeAt(path);
    if (mode === '040000') continue;
    if (mode === '160000') return { kind: 'submodule', path };
    if (mode !== '120000') return { kind: 'absent' };
    const target = git(top, ['cat-file', 'blob', `${sha}:${path}`]);
    const next = target === undefined ? '..' : posix.normalize(posix.join(posix.dirname(path), target, ...parts.slice(count)));
    if (target === undefined || links >= MOST_LINKS || isAbsolute(target) || next === '..' || next.startsWith('../')) return { kind: 'outside', path };
    return folderAt(top, sha, next.replace(/\/+$/, ''), links + 1);
  }
  return { kind: 'absent' };
};

const nameIn = (manifest: string | undefined): string | undefined => {
  try {
    const name = (JSON.parse(manifest ?? 'null') as { name?: unknown } | null)?.name;
    return typeof name === 'string' && name !== '' ? name : undefined;
  } catch {
    return undefined;
  }
};

/** The least share of an old folder's files that are unchanged in the new one, by what the two manifests say. */
const SHARE = { sameName: 0.25, noName: 0.5, otherName: 0.75 } as const;

/**
 * The folder a service's files were in at a commit, when it is not there under
 * today's path: one that is gone since, holding the same files at the same
 * paths below it. The name in the manifest decides how many have to be the
 * same: two services made from one template share a good part of theirs.
 */
export const movedFrom = (top: string, sha: string, folder: string, claimed: ReadonlySet<string>): string | undefined => {
  const now = new Map<string, string>();
  for (const row of rows(git(top, ['ls-files', '--stage', '-z', '--', folder]))) {
    const [, blob, file] = /^\d+ ([0-9a-f]+) \d\t(.*)$/s.exec(row) ?? [];
    if (blob !== undefined && file !== undefined) now.set(file.slice(folder.length + 1), blob);
  }
  const added = rows(git(top, ['ls-files', '--others', '--exclude-standard', '-z', '--', folder])).filter((file) => !file.includes('\n'));
  if (added.length > 0) {
    const hashes = (git(top, ['hash-object', '--stdin-paths'], `${added.join('\n')}\n`) ?? '').split('\n');
    added.forEach((file, at) => {
      if (hashes[at] !== undefined && hashes[at] !== '') now.set(file.slice(folder.length + 1), hashes[at] as string);
    });
  }
  if (now.size === 0) return undefined;

  const then = rows(git(top, ['ls-tree', '-r', '--full-tree', '-z', sha])).flatMap((row) => {
    const [, blob, file] = /^\d+ blob ([0-9a-f]+)\t(.*)$/s.exec(row) ?? [];
    return blob === undefined || file === undefined ? [] : [{ blob, file }];
  });
  const paths = [...now.keys()];
  const same = new Map<string, number>();
  // Asked by the file's own name first, so a large tree is not multiplied by the service's files.
  const byName = new Map<string, string[]>();
  for (const path of paths) byName.set(posix.basename(path), [...(byName.get(posix.basename(path)) ?? []), path]);
  for (const { blob, file } of then) {
    for (const path of byName.get(posix.basename(file)) ?? []) {
      if (now.get(path) !== blob || !file.endsWith(`/${path}`)) continue;
      const was = file.slice(0, -path.length - 1);
      same.set(was, (same.get(was) ?? 0) + 1);
    }
  }
  const nameNow = nameIn(textOf(join(top, folder, 'package.json')));
  const tracked = new Set(rows(git(top, ['ls-files', '-z'])));
  const isGone = (was: string): boolean => then.every(({ file }) => !file.startsWith(`${was}/`) || !tracked.has(file) || !existsSync(join(top, file)));
  const found = [...same]
    .map(([was, count]) => ({ was, share: count / then.filter(({ file }) => file.startsWith(`${was}/`)).length }))
    .sort((a, b) => b.share - a.share || (a.was < b.was ? -1 : 1));
  return found.find(({ was, share }) => {
    if (claimed.has(was) || was === folder || was.startsWith(`${folder}/`) || folder.startsWith(`${was}/`)) return false;
    const nameThen = nameIn(git(top, ['cat-file', 'blob', `${sha}:${was}/package.json`]));
    const least = nameNow === undefined || nameThen === undefined ? SHARE.noName : nameNow === nameThen ? SHARE.sameName : SHARE.otherName;
    return share >= least && isGone(was);
  })?.was;
};

const textOf = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

/** Whether git leaves a folder out and has nothing of it: its files are no commit's, so none says what it was. */
const isIgnored = (top: string, folder: string): boolean =>
  rows(git(top, ['ls-files', '-z', '--', folder])).length === 0 && ignoredOf(top, [folder]).length > 0;

/** Where one service is in the tree of a commit. */
export type Place =
  /** `was` when that is not where it is today. */
  | { kind: 'there'; folder: string; was?: string }
  | Exclude<FolderAt, { kind: 'there' }>
  | { kind: 'ignored' };

/** The configuration as a commit has it, when it is kept in this repository and reads as one there. */
const configAt = (loaded: LoadedConfig, top: string, sha: string): { config: FlowatlasConfig; dir: string } | undefined => {
  const own = join(real(dirname(loaded.configPath)), basename(loaded.configPath));
  if (!isWithinDir(own, top)) return undefined;
  const path = slashed(relative(top, own));
  const text = git(top, ['cat-file', 'blob', `${sha}:${path}`]);
  if (text === undefined) return undefined;
  try {
    return { config: parseConfig(JSON.parse(text), loaded.configPath), dir: posix.dirname(path) };
  } catch {
    // Written for another version, or broken there: it names no service.
    return undefined;
  }
};

/** The folder an entry of a configuration names in the repository the configuration is in; none for one outside it. */
const folderOf = (entry: ServiceConfig, dir: string): string | undefined => {
  if (isAbsolute(entry.repo)) return undefined;
  const folder = posix.normalize(posix.join(dir, slashed(entry.repo))).replace(/\/+$/, '');
  return folder === '..' || folder.startsWith('../') ? undefined : folder === '.' ? '' : folder;
};

/**
 * Where each service of a repository was at a commit. The configuration of that
 * commit is asked first, which says it outright; then today's path; then where
 * its files were.
 */
export const placesAt = (loaded: LoadedConfig, top: string, sha: string): Map<string, Place> => {
  const then = configAt(loaded, top, sha);
  const folderThen = new Map((then?.config.services ?? []).filter((entry) => !isDeclared(entry)).map((entry) => [entry.name, folderOf(entry, then?.dir ?? '.')]));
  const places = new Map<string, Place>();
  const claimed = new Set<string>();
  const waiting: Array<{ name: string; folder: string; found: FolderAt }> = [];
  for (const service of loaded.config.services) {
    if (isDeclared(service)) continue;
    const around = enclosingOf(loaded.repoDir(service));
    if (around === undefined || around.top !== top) continue;
    const { folder } = around;
    const said = folderThen.get(service.name);
    if (said !== undefined && said !== folder && folderAt(top, sha, said).kind === 'there') {
      places.set(service.name, { kind: 'there', folder: said, was: said });
      claimed.add(said);
      continue;
    }
    const found = folderAt(top, sha, folder);
    if (found.kind === 'there') {
      places.set(service.name, { kind: 'there', folder });
      claimed.add(folder);
    } else waiting.push({ name: service.name, folder, found });
  }
  for (const { name, folder, found } of waiting) {
    const was = found.kind === 'absent' ? movedFrom(top, sha, folder, claimed) : undefined;
    if (was !== undefined) claimed.add(was);
    places.set(name, was !== undefined ? { kind: 'there', folder: was, was } : found.kind === 'absent' && isIgnored(top, folder) ? { kind: 'ignored' } : (found as Place));
  }
  return places;
};

/**
 * A project as a comparison takes it: today's configuration, and the services
 * the change took out of it together with their folders (R235). Without those a
 * call into one lands nowhere on either side, and nothing is said to have
 * broken.
 */
export interface ComparedProject extends LoadedConfig {
  /** The project as its configuration is today, when services were added to it. */
  today?: LoadedConfig;
  /** The services added, each with the commits whose configuration has it. */
  dropped?: ReadonlyMap<string, ReadonlySet<string>>;
}

/** The project over `refs`: only a folder of the configuration's own repository is added, since only that repository's commits say what was in the project. */
export const comparedProject = (loaded: LoadedConfig, refs: ReadonlyArray<string | null>): ComparedProject => {
  const around = enclosingOf(loaded.rootDir);
  if (around === undefined) return loaded;
  const names = new Set(loaded.config.services.map((service) => service.name));
  const added = new Map<string, { entry: ServiceConfig; commits: Set<string> }>();
  for (const ref of refs) {
    if (ref === null) continue;
    const at = commitAtRef(around.top, ref, extentOf(loaded));
    if (at.kind !== 'commit' && at.kind !== 'own-ref') continue;
    const then = configAt(loaded, around.top, at.sha);
    const gone = (then?.config.services ?? []).filter((entry) => !isDeclared(entry) && !names.has(entry.name));
    if (then === undefined || gone.length === 0) continue;
    // One renamed in the configuration is the service it is called now, compared under that name.
    const taken = new Set([...placesAt(loaded, around.top, at.sha).values()].flatMap((place) => (place.kind === 'there' ? [place.folder] : [])));
    for (const entry of gone) {
      const folder = folderOf(entry, then.dir);
      if (folder === undefined || taken.has(folder) || folderAt(around.top, at.sha, folder).kind !== 'there') continue;
      const known = added.get(entry.name);
      if (known === undefined) added.set(entry.name, { entry, commits: new Set([at.sha]) });
      else known.commits.add(at.sha);
    }
  }
  if (added.size === 0) return loaded;
  const entries = [...added.values()].map(({ entry }) => entry);
  const dirOf = new Map(entries.map((entry) => [entry.name, resolve(loaded.rootDir, entry.repo)]));
  return {
    ...loaded,
    config: { ...loaded.config, services: [...loaded.config.services, ...entries] },
    repoDir: (service) => dirOf.get(typeof service === 'string' ? service : service.name) ?? loaded.repoDir(service),
    today: loaded,
    dropped: new Map([...added].map(([name, { commits }]) => [name, commits])),
  };
};

/**
 * The tracked files that differ between a commit and what is on disk, and those
 * git lists as new, by path in the repository. What flowatlas writes itself is
 * none of them, ignored by git or not. With `head`, between two commits.
 */
export const changedSince = (loaded: LoadedConfig, top: string, sha: string, head: string | null = null): string[] => {
  const output = resolve(loaded.outputDir);
  const written = existsSync(output) ? `${slashed(relative(top, real(output)))}/` : undefined;
  return [
    ...rows(git(top, ['-c', 'diff.autoRefreshIndex=false', 'diff', '--name-only', '--no-renames', '-z', sha, ...(head === null ? [] : [head]), '--'])),
    ...(head === null ? rows(git(top, ['ls-files', '--others', '--exclude-standard', '-z'])) : []),
  ].filter((file) => written === undefined || written === '/' || !file.startsWith(written));
};

/** Whether the repository has a commit: a shallow checkout, or one behind the team's, may not. */
export const hasCommit = (top: string, sha: string): boolean => git(top, ['cat-file', '-e', `${sha}^{commit}`]) !== undefined;

/** A file of the repository at a commit, or on disk for none. */
export const textAt = (top: string, sha: string | null, file: string): string | undefined => (sha === null ? textOf(join(top, file)) : git(top, ['cat-file', 'blob', `${sha}:${file}`]));

/** Several files of the repository at a commit in one call to git, by path; one the commit does not have is left out. */
export const textsAt = (top: string, sha: string, files: readonly string[]): Map<string, string> => {
  const asked = files.filter((file) => !file.includes('\n'));
  const texts = new Map<string, string>();
  if (asked.length === 0) return texts;
  let output: Buffer;
  try {
    output = execFileSync('git', ['-C', top, 'cat-file', '--batch'], { input: asked.map((file) => `${sha}:${file}\n`).join(''), stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, GIT_NO_LAZY_FETCH: '1' }, maxBuffer: 256 * 1024 * 1024 });
  } catch {
    // Too much for one answer, or a git that failed: each is asked by itself.
    for (const file of asked) {
      const text = textAt(top, sha, file);
      if (text !== undefined) texts.set(file, text);
    }
    return texts;
  }
  let at = 0;
  for (const file of asked) {
    const end = output.indexOf('\n', at);
    if (end < 0) break;
    const size = /^[0-9a-f]+ \w+ (\d+)$/.exec(output.toString('utf8', at, end))?.[1];
    at = end + 1;
    if (size === undefined) continue;
    texts.set(file, output.toString('utf8', at, at + Number(size)));
    at += Number(size) + 1;
  }
  return texts;
};

/** The packages below the top of the repository at a commit, or on disk for none: the name in the manifest, by the folder. */
export const packagesAt = (top: string, sha: string | null): Map<string, string> => {
  const files = rows(git(top, sha === null ? ['ls-files', '--cached', '--others', '--exclude-standard', '-z'] : ['ls-tree', '-r', '--name-only', '--full-tree', '-z', sha]));
  return new Map(
    files
      .filter((file) => file.endsWith('/package.json') && !file.includes('node_modules/'))
      .flatMap((file) => {
        const name = nameIn(textAt(top, sha, file));
        return name === undefined ? [] : [[posix.dirname(file), name] as const];
      }),
  );
};

/**
 * Those of `paths` git ignores, as they are spelled here, asked by the name git
 * has for each. Asked with `./` before each: a leading `:` would be read as
 * pathspec magic.
 */
export const ignoredOf = (top: string, paths: readonly string[]): string[] => {
  if (paths.length === 0) return [];
  const nameOf = namesInGit();
  const asked = paths.map((path) => ({ path, name: `./${nameOf(top, path) ?? path}` }));
  const said = new Set(rows(git(top, ['check-ignore', '-z', '--stdin'], asked.map(({ name }) => `${name}\0`).join(''))));
  return asked.flatMap(({ path, name }) => (said.has(name) ? [path] : []));
};

/** What is on disk below the top of a repository that git ignores, a folder of nothing else as one path; no install. */
export const ignoredBelow = (top: string): string[] =>
  rows(git(top, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']))
    .map((path) => path.replace(/\/$/, ''))
    .filter((path) => !/(?:^|\/)node_modules(?:\/|$)/.test(path));

/** The files of a folder git has or would take. */
export const filesBelow = (top: string, folder: string): string[] => rows(git(top, ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', folder]));

/** Whether a sparse checkout leaves a folder out: it is in the index, marked so, and not on disk. */
export const isLeftOut = (top: string, folder: string): boolean => {
  const listed = rows(git(top, ['ls-files', '-z', '-t', '--', folder]));
  return listed.length > 0 && listed.every((row) => row.startsWith('S '));
};
