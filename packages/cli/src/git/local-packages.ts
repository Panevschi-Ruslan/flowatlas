/**
 * What changed in a repository where a comparison does not look (R235).
 *
 * A service is compared by its graph. What it reaches outside its own folder is
 * in that graph too - the code of a package it declares, a type of a package
 * `sharedPackages` lists or of none - but for what a reading writes down as not
 * followed (`outsideOf` in core), and a shared package that is installed. Where
 * one of those changed, both sides say the same of it, and the same is no
 * answer: the service is said not to have been compared, with what would have
 * it compared.
 *
 * A change nothing can come of is left out: a comment, a page, a test, the
 * settings of a linter.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, relative, sep } from 'node:path';
import { allDependencies, isTestFile, OUTSIDE_META, readPackageJson, sharingLine, type LoadedConfig, type OutsideRead, type RepoGraph } from '@flowatlas/core';
import type { DiffWarning } from '@flowatlas/linker';
import { ts } from 'ts-morph';
import { isDeclared } from '../build/declared.js';
import type { SinceBuild } from '../commands/build.js';
import type { BuildAtRefResult } from './build-at-ref.js';
import { changedSince, enclosingOf, filesBelow, hasCommit, ignoredOf, packagesAt, textAt } from './folder-at-ref.js';
import { namesInGit } from './git-names.js';
import { real } from './worktree.js';
import { shellPath } from '../shell-path.js';

/** What the reading a graph is of reached outside the service's code. */
export const outsideIn = (graph: RepoGraph | undefined, service: string): OutsideRead =>
  (graph?.nodes.find(({ id }) => id === `repo:${service}`)?.meta?.[OUTSIDE_META] as OutsideRead | undefined) ?? {};

/** Files that say how code is written, checked or presented, and never what it is. */
const SAYS_NOTHING = /(?:\.(?:mdx?|snap)$|(?:^|\/)(?:LICEN[CS]E[^/]*|CODEOWNERS|\.editorconfig|\.gitignore|\.gitattributes|\.npmignore|\.eslintrc[^/]*|\.eslintignore|eslint\.config\.[^/]+|\.prettierrc[^/]*|\.prettierignore|prettier\.config\.[^/]+|\.oxlintrc[^/]*|biome\.jsonc?|(?:jest|vitest)\.config\.[^/]+)$)/i;
const IS_CODE = /\.[cm]?[jt]sx?$/;
/** What a manifest says of a package to people and to its own tools. */
const TOLD = new Set(['version', 'description', 'keywords', 'license', 'author', 'contributors', 'homepage', 'repository', 'bugs', 'funding', 'scripts', 'devDependencies', 'private']);

/** A file's code word by word, with nothing of how it is laid out: no comment, no quote's kind, no comma before a closing bracket. */
const wordsOf = (file: string, text: string): string => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const words: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJSDoc(node)) return;
    const children = node.getChildren(source);
    if (children.length > 0) {
      children.forEach(visit);
      return;
    }
    const word = ts.isStringLiteral(node) ? JSON.stringify(node.text) : node.getText(source);
    if (/^[)\]}]$/.test(word) && words.at(-1) === ',') words.pop();
    if (word !== '') words.push(word);
  };
  visit(source);
  return words.join('\n');
};
const wayIn = (text: string): string => JSON.stringify(Object.entries(JSON.parse(text) as object).filter(([field]) => !TOLD.has(field)));

/** Whether two versions of a file could be told apart by whoever imports it. */
const isSame = (file: string, before: string | undefined, after: string | undefined): boolean => {
  if (before === undefined || after === undefined) return false;
  if (before === after) return true;
  try {
    if (posix.basename(file) === 'package.json') return wayIn(before) === wayIn(after);
    return IS_CODE.test(file) && wordsOf(file, before) === wordsOf(file, after);
  } catch {
    return false;
  }
};

/** Whether two versions of a manifest have the same packages resolve in the same way for the folders below it. */
export const isResolvedAlike = (before: string | undefined, after: string | undefined): boolean => {
  const said = (text: string | undefined): string => JSON.stringify(Object.entries(JSON.parse(text ?? '') as object).filter(([field]) => field === 'devDependencies' || !TOLD.has(field)));
  try {
    return said(before) === said(after);
  } catch {
    return false;
  }
};

export const LOCKFILES = /(?:^|\/)(?:pnpm-lock\.yaml|yarn\.lock|package-lock\.json|npm-shrinkwrap\.json|bun\.lockb?)$/;

/** Where a lockfile or a manifest names a package, each line with the one after it, which is where the version may be. */
const versionsIn = (text: string | undefined, name: string): string => {
  const lines = (text ?? '').split('\n');
  return lines.flatMap((line, at) => (line.includes(name) ? [`${line}\n${lines[at + 1] ?? ''}`] : [])).sort().join('\n');
};

/** The newest time a file below a directory was written; nothing for a directory that is not there. */
const newestIn = (dir: string): number => {
  try {
    return Math.max(0, ...readdirSync(dir, { recursive: true, withFileTypes: true }).flatMap((entry) => (entry.isFile() ? [statSync(join(entry.parentPath, entry.name)).mtimeMs] : [])));
  } catch {
    return 0;
  }
};

/** A folder a build writes into, by the name of it, where git keeps what is built. */
const BUILT = /(?:^|\/)(?:dist|build|out|lib|esm|cjs)\//;

/** The package a file is in, and its folder; none for a file in no package but the root's. */
const packageOf = (file: string, packages: ReadonlyMap<string, string>): { name: string; folder: string } | undefined => {
  for (let at = posix.dirname(file); at !== '.'; at = posix.dirname(at)) {
    const name = packages.get(at);
    if (name !== undefined) return { name, folder: at };
  }
  return undefined;
};

/** A path a reading wrote down as the disk has it, as git calls it: the packages and what changed are by git's names. */
const inGit = (top: string): ((path: string) => string) => {
  const nameOf = namesInGit();
  return (path) => nameOf(top, path) ?? path;
};

/** What is another on the head side, by path from the top of the repository as git has it. */
interface Moved {
  /** Every package of the repository, by its folder. */
  readonly packages: ReadonlyMap<string, string>;
  has(file: string): boolean;
  /** The files of a package that are. */
  in(name: string): string[];
}

/** What is another since a build: a file it stamped with other content now, and one of a package it knew by a build of it alone that was written since. */
class SinceBuilt implements Moved {
  readonly packages: ReadonlyMap<string, string>;
  readonly #moved: ReadonlySet<string>;

  constructor(
    private readonly top: string,
    moved: readonly string[],
    private readonly builtAt: number,
  ) {
    this.packages = packagesAt(top, null);
    this.#moved = new Set(moved.map((path) => relative(top, path).split(sep).join('/')).map(inGit(top)));
  }

  has(file: string): boolean {
    return this.#moved.has(file);
  }

  in(name: string): string[] {
    const folders = [...this.packages].flatMap(([folder, each]) => (each === name ? [folder] : []));
    const isWritten = (file: string): boolean => (statSync(join(this.top, file), { throwIfNoEntry: false })?.mtimeMs ?? 0) > this.builtAt;
    return folders.flatMap((folder) => filesBelow(this.top, folder)).filter((file) => !isTestFile(file) && !SAYS_NOTHING.test(file) && packageOf(file, this.packages)?.name === name && (this.has(file) || isWritten(file)));
  }
}

/** What differs between two commits, or a commit and what is on disk, as one who imports it would see it. Each file is looked into once it is asked for. */
class Changed implements Moved {
  readonly #matters = new Map<string, boolean>();
  readonly #files: ReadonlySet<string>;
  /** Every package of the repository, by its folder. */
  readonly packages: ReadonlyMap<string, string>;

  constructor(
    loaded: LoadedConfig,
    private readonly top: string,
    private readonly base: string,
    private readonly head: string | null,
  ) {
    this.#files = new Set(changedSince(loaded, top, base, head));
    this.packages = new Map([...packagesAt(top, base), ...packagesAt(top, head)]);
  }

  #isOther(file: string, isSame: (before: string | undefined, after: string | undefined) => boolean): boolean {
    return !isSame(textAt(this.top, this.base, file), textAt(this.top, this.head, file));
  }

  /** Whether a file changed in a way that could matter. */
  has(file: string): boolean {
    const known = this.#matters.get(file);
    if (known !== undefined) return known;
    const matters = this.#files.has(file) && !SAYS_NOTHING.test(file) && !LOCKFILES.test(file) && this.#isOther(file, (before, after) => isSame(file, before, after));
    this.#matters.set(file, matters);
    return matters;
  }

  /** The files of a package that did, its tests and those of a package inside it left out. */
  in(name: string): string[] {
    return [...this.#files].filter((file) => !isTestFile(file) && packageOf(file, this.packages)?.name === name && this.has(file));
  }

  /** Whether an installed package was moved to another version, by what the lockfiles and manifests say of it. */
  hasUpgraded(name: string): boolean {
    return [...this.#files].some((file) => (LOCKFILES.test(file) || posix.basename(file) === 'package.json') && (file.endsWith('.lockb') || this.#isOther(file, (before, after) => versionsIn(before, name) === versionsIn(after, name))));
  }
}

/** The packages whose types were taken from a build made before what changed in them. */
const oldBuilds = (top: string, built: readonly string[], head: string | null, changed: Moved): string[] => {
  const ignored = new Set(ignoredOf(top, built));
  const old = new Set<string>();
  for (const file of built) {
    const from = packageOf(file, changed.packages);
    if (from === undefined || old.has(from.name)) continue;
    const isBuild = (each: string): boolean => ignored.has(each) || BUILT.test(each.slice(from.folder.length));
    if (!isBuild(file)) continue;
    const files = changed.in(from.name);
    const sources = files.filter((each) => !isBuild(each));
    if (sources.length === 0) continue;
    const folder = posix.join(from.folder, file.slice(from.folder.length + 1).split('/')[0] as string);
    // A build git keeps is of its commit: it was made anew where it changed as well.
    const isOld = ignored.has(file)
      ? head === null && newestIn(join(top, folder)) < Math.max(...sources.map((each) => statSync(join(top, each), { throwIfNoEntry: false })?.mtimeMs ?? 0))
      : !files.some((each) => each.startsWith(`${folder}/`));
    if (isOld) old.add(from.name);
  }
  return [...old].sort();
};

const listed = (names: readonly string[]): string => (names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`);
const them = (names: readonly string[], one: string, more: string): string => (names.length === 1 ? one : more);

const quoted = (names: readonly string[]): string => names.map((name) => JSON.stringify(name)).join(', ');

type Say = (message: string, hint: string) => DiffWarning;
const sayingOf = (service: string): Say => (message, hint) => ({ reason: 'package-not-read', service, message: `${service}: ${message}`, hint });

interface Reached {
  top: string;
  /** The service's folder, from the top. */
  folder: string;
  /** What each side's reading reached and left unread. */
  outside: readonly OutsideRead[];
  /** The commit the head side is of; none for what is on disk. */
  head: string | null;
  changed: Moved;
  shared: readonly string[];
  /** The packages that are services of the configuration. */
  services: ReadonlySet<string>;
}

const servicePackages = (loaded: LoadedConfig): ReadonlySet<string> =>
  new Set(loaded.config.services.flatMap((service) => (isDeclared(service) ? [] : (readPackageJson(loaded.repoDir(service))?.name ?? []))));

const bothOf = (outside: readonly OutsideRead[], kind: keyof OutsideRead): string[] => [...new Set(outside.flatMap((side) => side[kind] ?? []))].sort();

/** The packages to list so that what changed behind types known by name alone is read: where it is, and what leads there. */
const toList = (top: string, names: readonly string[], from: readonly (string | undefined)[], packages: ReadonlyMap<string, string>, listed: readonly string[]): string[] => {
  const folders = new Map([...packages].map(([folder, name]) => [name, folder]));
  const declares = (name: string, on: string): boolean => {
    const manifest = readPackageJson(join(top, folders.get(name) ?? ''));
    return manifest !== undefined && Object.hasOwn(allDependencies(manifest), on);
  };
  const found = new Set<string>();
  for (const name of from) {
    if (name !== undefined) found.add(name);
    if (name !== undefined && names.includes(name)) continue;
    const leading = names.filter((each) => name !== undefined && declares(each, name));
    for (const each of leading.length === 0 ? names : leading) found.add(each);
  }
  return [...found].filter((name) => !listed.includes(name)).sort();
};

/** What of a service was not compared, of what it reaches outside its code: said the same against a commit and against a build. */
const leftUnread = ({ top, folder, outside, head, changed, shared, services }: Reached, say: Say): DiffWarning[] => {
  const warnings: DiffWarning[] = [];
  const manifest = shellPath(posix.join(folder, 'package.json'));
  const isMoved = (name: string): boolean => changed.in(name).length > 0;

  const toGit = inGit(top);
  const unread = bothOf(outside, 'unread').map(toGit).filter((file) => changed.has(file));
  if (unread.length > 0) {
    const names = [...new Set(unread.map((file) => packageOf(file, changed.packages)?.name))];
    const packages = names.filter((name) => name !== undefined);
    warnings.push(
      say(
        `it imports ${listed(unread)}, which changed in this repository and ${them(unread, 'is', 'are')} outside its code, so what ${them(unread, 'it serves and calls', 'they serve and call')} was not compared`,
        packages.length === names.length
          ? `Declare ${quoted(packages)} in the dependencies of ${manifest}, and ${them(packages, 'its', 'their')} code is read as part of the service.`
          : `Make ${them(unread, 'it', 'them')} a package of the workspace, declared in ${manifest}, and the code is read as part of the service.`,
      ),
    );
  }

  const named = bothOf(outside, 'named');
  // A build git ignores has no change to show: its package has.
  const behind = bothOf(outside, 'behind').map(toGit).flatMap((file) => {
    if (changed.has(file)) return [file];
    const from = /\.d\.[cm]?ts$/.test(file) ? packageOf(file, changed.packages) : undefined;
    return from === undefined ? [] : changed.in(from.name);
  });
  const files = [...new Set(behind)].sort();
  const packages = toList(top, named, files.map((file) => packageOf(file, changed.packages)?.name), changed.packages, shared);
  if (packages.length > 0) {
    // A package that is a service is none to list as shared (R262).
    const isService = packages.some((name) => services.has(name));
    warnings.push(
      say(
        `${listed(files)} changed in this repository, and it has the types of ${listed(packages)} by name alone, so their fields were not compared`,
        isService ? 'Take "localPackages": false out of "types" in the configuration, and they are read with their fields.' : sharingLine(packages),
      ),
    );
  }

  const old = oldBuilds(top, (outside.at(-1)?.built ?? []).map(toGit), head, changed).filter((name) => !packages.includes(name));
  if (old.length > 0) {
    warnings.push(say(`it takes types from a build of ${listed(old)} that is older than what changed there, so ${them(old, 'its', 'their')} types were not compared`, `Build ${listed(old)}, then compare again.`));
  }
  const copied = bothOf(outside, 'copied').filter(isMoved);
  if (copied.length > 0) {
    warnings.push(say(`${listed(copied)} changed in this repository, and it reads the copy of ${them(copied, 'it', 'them')} that was installed, on both sides`, 'Have the package manager link it in place of a copy, as a workspace does.'));
  }
  const missing = bothOf(outside, 'missing').filter(isMoved);
  if (missing.length > 0) {
    warnings.push(say(`it imports ${listed(missing)}, which changed in this repository and ${them(missing, 'does', 'do')} not resolve, so nothing of ${them(missing, 'it', 'them')} was compared`, `Declare ${quoted(missing)} in the dependencies of ${manifest}, or run the package manager's install.`));
  }
  return warnings;
};

/** A path as the disk has it, one that is gone too. */
export const realOf = (path: string): string => (existsSync(path) || dirname(path) === path ? real(path) : join(realOf(dirname(path)), basename(path)));

/** The same against the built graph, which has no commit to ask: what the build stamped, and what was written since. */
export const packagesNotReadSince = (loaded: LoadedConfig, since: Pick<SinceBuild, 'reached' | 'builtAt'>): DiffWarning[] =>
  loaded.config.services.flatMap((service): DiffWarning[] => {
    const reached = since.reached.get(service.name);
    if (isDeclared(service) || reached === undefined || Object.keys(reached.outside).length === 0) return [];
    const around = enclosingOf(loaded.repoDir(service));
    if (around === undefined) return [];
    const changed = new SinceBuilt(around.top, reached.moved.map(realOf), since.builtAt === undefined ? 0 : Date.parse(since.builtAt));
    return leftUnread({ ...around, outside: [reached.outside], head: null, changed, shared: loaded.config.sharedPackages, services: servicePackages(loaded) }, sayingOf(service.name));
  });

/** What a service has by name alone, where the commit the team's graph was built at is not here to compare it with. */
const notToldOf = (outside: readonly OutsideRead[], say: Say): DiffWarning[] => {
  const some = [...new Set((['unread', 'named', 'copied', 'missing'] as const).flatMap((kind) => bothOf(outside, kind)))].sort();
  if (some.length === 0) return [];
  return [
    say(
      `it does not read all it imports of this repository (${listed(some)}), and the commit the team's graph was built at is not here, so whether that changed is not known`,
      'Fetch that commit (in a shallow clone, git fetch --unshallow), or pull a graph built at one that is here.',
    ),
  ];
};

/** What each service imports and does not read, where it is another on the two sides. The base may be the team's graph: it has the commit of each service, and what was not read is asked of the head side alone, since no graph that is written says it. */
export const packagesNotRead = (loaded: LoadedConfig, base: BuildAtRefResult, head: BuildAtRefResult): DiffWarning[] => {
  const known = new Map<string, Changed>();
  return loaded.config.services.flatMap((service): DiffWarning[] => {
    const [then, now] = [base.sources[service.name], head.sources[service.name]];
    if (isDeclared(service) || then === undefined || now === undefined) return [];
    const isPulled = then.ref === 'pulled';
    if (then.sha === null && !isPulled) return [];
    const around = enclosingOf(loaded.repoDir(service));
    if (around === undefined) return [];
    const { top, folder } = around;
    const sides = [base.repoGraphs[service.name], head.repoGraphs[service.name]];
    const outside = sides.map((graph) => outsideIn(graph, service.name));
    const notTold = isPulled ? notToldOf(outside, sayingOf(service.name)) : [];
    if (then.sha === null || (notTold.length > 0 && !hasCommit(top, then.sha))) return notTold;
    // Types of a shared package that is installed are read, and from the one install there is. The team's graph was read from another.
    const shared = folder === '' || isPulled ? [] : loaded.config.sharedPackages.filter((name) => sides.some((graph) => Object.keys(graph?.types ?? {}).some((id) => id.startsWith(`type:${name}#`))));
    if (outside.every((side) => Object.keys(side).length === 0) && shared.length === 0) return [];
    const key = `${top}\0${then.sha}\0${now.sha ?? ''}`;
    const changed = known.get(key) ?? new Changed(loaded, top, then.sha, now.sha);
    known.set(key, changed);

    const say = sayingOf(service.name);
    const warnings = leftUnread({ top, folder, outside, head: now.sha, changed, shared: loaded.config.sharedPackages, services: servicePackages(loaded) }, say);
    const local = new Set(changed.packages.values());
    const upgraded = shared.filter((name) => !local.has(name) && changed.hasUpgraded(name));
    if (upgraded.length > 0) {
      warnings.push(say(`${listed(upgraded)} moved to another version, and the version installed now was read on both sides, so ${them(upgraded, 'its', 'their')} types were not compared`, `Compare the two versions of ${listed(upgraded)} by themselves: no commit has an install to read.`));
    }
    return warnings;
  });
};
