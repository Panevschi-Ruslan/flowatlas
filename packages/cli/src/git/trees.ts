/**
 * The trees one side of a comparison is read from: one for each repository and
 * commit, whichever of its services are read there (R235).
 *
 * A tree is made when the first service needs it and taken away when the last
 * one is done, so a repository read by itself is on disk no longer than its
 * reading, and ten services of one repository cost one checkout.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isBelowDir, isWithinDir, patternFilesFor, shapesFor, type ServiceConfig } from '@flowatlas/core';
import { isDeclared } from '../build/declared.js';
import { envFileReading } from '../build/settings/files.js';
import { linkedByUs } from '../build/settings/read.js';
import { enclosingOf, ignoredBelow, ignoredOf, placesAt, type ComparedProject, type Enclosing, type Place } from './folder-at-ref.js';
import { composed, namesInGit } from './git-names.js';
import { linkInstalls, type Installs } from './installs.js';
import { withLibraries, type LibrariesRead } from './libraries-at-ref.js';
import { pruneWorktrees, real, withWorktree } from './worktree.js';

export interface Tree {
  dir: string;
  installs: Installs;
  libraries: LibrariesRead;
}

interface Held {
  ready: Promise<Tree>;
  release: () => void;
  ended: Promise<void>;
}

const slashed = (path: string): string => path.split(sep).join('/');

/** A path git listed, as the disk spells it and a reading finds it; one that is a link is not followed. */
const asOnDisk = (path: string): string => {
  if (!/[^ -~]/.test(path)) return path;
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() !== true) return real(path);
  const [dir, name] = [real(dirname(path)), basename(path)];
  return join(dir, readdirSync(dir).find((each) => composed(each) === composed(name)) ?? name);
};

/**
 * Has a file of the checkout read where the tree would have it. An environment
 * file git ignores is where the secrets are: a copy of it would outlive a run
 * that was killed, and a tree that was asked to be kept. Where links to files
 * need a privilege (Windows) it is a second name of the same file, and where
 * neither can be made the tree goes without it.
 */
const linkFile = (from: string, to: string): void => {
  for (const make of [symlinkSync, linkSync]) {
    try {
      make(from, to);
      linkedByUs.add(to);
      return;
    } catch {
      // The next way, if there is one.
    }
  }
};

export class Trees {
  readonly #held = new Map<string, Held>();
  readonly #users = new Map<string, number>();
  readonly #around = new Map<string, Enclosing | undefined>();
  readonly #places = new Map<string, Map<string, Place>>();
  readonly #laid = new Map<string, { environment: string[]; named: string[] }>();

  constructor(
    private readonly loaded: ComparedProject,
    /** `alone`: each repository is read as one service, whatever else is in it. */
    private readonly options: { keep: boolean; alone: boolean },
  ) {}

  /** The repository a service's directory is in, and where in it. */
  around(service: ServiceConfig): Enclosing | undefined {
    if (!this.#around.has(service.name)) this.#around.set(service.name, enclosingOf(this.loaded.repoDir(service)));
    return this.#around.get(service.name);
  }

  /** The services of a repository, those read here or not. */
  servicesOf(top: string): ServiceConfig[] {
    return this.loaded.config.services.filter((service) => !isDeclared(service) && this.around(service)?.top === top);
  }

  /** Whether a repository holds a service in a folder of it, and not only the one it is. */
  isMonorepo(top: string): boolean {
    return !this.options.alone && this.servicesOf(top).some((service) => this.around(service)?.folder !== '');
  }

  /** Where each service of a repository was at a commit; one the change took out of the configuration only where the configuration then has it. */
  placesAt(top: string, sha: string): ReadonlyMap<string, Place> {
    const key = `${top}\0${sha}`;
    const known = this.#places.get(key);
    if (known !== undefined) return known;
    const places = placesAt(this.loaded, top, sha);
    for (const [name, commits] of this.loaded.dropped ?? []) if (places.has(name) && !commits.has(sha)) places.set(name, { kind: 'absent' });
    this.#places.set(key, places);
    return places;
  }

  /** Says that a reading of a repository is to come, so its tree is kept until {@link done}. */
  expect(top: string): void {
    this.#users.set(top, (this.#users.get(top) ?? 0) + 1);
  }

  async done(top: string): Promise<void> {
    const left = (this.#users.get(top) ?? 1) - 1;
    this.#users.set(top, left);
    if (left > 0) return;
    await this.#end([...this.#held].filter(([key]) => key.startsWith(`${top}\0`)).map(([key]) => key));
  }

  /** Takes away whatever is still there, for a run that ends before every reading is done. */
  async close(): Promise<void> {
    await this.#end([...this.#held.keys()]);
  }

  async #end(keys: readonly string[]): Promise<void> {
    const ending = keys.flatMap((key) => this.#held.get(key) ?? []);
    for (const key of keys) this.#held.delete(key);
    for (const { release } of ending) release();
    await Promise.all(ending.map(({ ended }) => ended));
  }

  /** The tree of a repository at a commit, made if it is not there. */
  open(top: string, sha: string): Promise<Tree> {
    const key = `${top}\0${sha}`;
    const known = this.#held.get(key);
    if (known !== undefined) return known.ready;
    let release = (): void => {};
    const released = new Promise<void>((done) => (release = done));
    let ended: Promise<void> = Promise.resolve();
    const ready = new Promise<Tree>((made, failed) => {
      ended = this.#make(top, sha, made, released).catch(failed);
    });
    // Whoever waits for it is told; nobody waiting is no unhandled rejection.
    ready.catch(() => {});
    this.#held.set(key, { ready, release, ended });
    return ready;
  }

  async #make(top: string, sha: string, made: (tree: Tree) => void, released: Promise<void>): Promise<void> {
    const isMonorepo = this.isMonorepo(top);
    const movedTo = new Map([...(isMonorepo ? this.placesAt(top, sha) : [])].flatMap(([name, place]) => (place.kind === 'there' && place.was !== undefined ? [[place.folder, this.#around.get(name)?.folder ?? ''] as const] : [])));
    // Another service's directory is read as that service, unless the repository is inside it (a submodule's own library).
    const apart = this.loaded.config.services.map((each) => real(this.loaded.repoDir(each))).filter((dir) => !isWithinDir(top, dir));
    await pruneWorktrees(top);
    let installs: Installs | undefined;
    const link = (dir: string): { nodeModules: ReturnType<Installs['at']>; unlink: () => void } => {
      installs = linkInstalls(top, dir, movedTo);
      return { nodeModules: installs.at(''), unlink: installs.unlink };
    };
    await withWorktree(
      top,
      sha,
      (checkout) => {
        if (isMonorepo) this.#layOver(top, checkout.dir);
        return withLibraries(
          top,
          checkout,
          apart,
          async (libraries) => {
            made({ dir: checkout.dir, installs: installs as Installs, libraries });
            await released;
          },
          { keep: this.options.keep },
        );
      },
      { keep: this.options.keep, link },
    );
  }

  /**
   * What is taken as it stands on both sides, from the top of the repository:
   * the environment files git ignores, which no commit has, and the shape and
   * pattern files the configuration names, since the configuration is today's
   * on both sides too.
   */
  #laidOver(top: string): { environment: string[]; named: string[] } {
    const known = this.#laid.get(top);
    if (known !== undefined) return known;
    const root = real(this.loaded.rootDir);
    const from = (path: string): string => slashed(relative(top, real(path)));
    const dirs = new Set<string>(['']);
    for (const start of [...this.servicesOf(top).map((service) => this.around(service)?.folder ?? ''), ...(isWithinDir(root, top) ? [from(root)] : [])]) {
      for (let at = start; at !== '' && at !== '.'; at = dirname(at)) dirs.add(at);
    }
    const environment = [...dirs].flatMap((dir) => {
      try {
        return readdirSync(join(top, dir), { withFileTypes: true }).flatMap((entry) => (entry.isFile() && envFileReading(entry.name) !== undefined ? [dir === '' ? entry.name : `${dir}/${entry.name}`] : []));
      } catch {
        return [];
      }
    });
    const named = this.loaded.config.services
      .flatMap((service) => [...shapesFor(this.loaded.config, service, this.loaded.rootDir), ...patternFilesFor(this.loaded.config, service, this.loaded.rootDir)])
      .filter((path) => existsSync(path) && isBelowDir(real(path), top))
      .map(from);
    const laid = { environment: ignoredOf(top, environment).sort(), named: [...new Set(named)].sort() };
    this.#laid.set(top, laid);
    return laid;
  }

  /**
   * What of a repository only its checkout has, as absolute paths: a build git
   * ignores is in no commit, so a working tree compared with one is read from
   * the source it was made of too. What is laid over a tree is on both sides,
   * and what is in the service's own folder is its own to read.
   */
  onlyHere({ top, folder: onDisk }: Enclosing): string[] {
    const { environment, named } = this.#laidOver(top);
    const nameOf = namesInGit();
    // Git lists them by its own names, so what they are compared with is called that too.
    const inGit = (path: string): string => nameOf(top, path) ?? path;
    const folder = inGit(onDisk);
    const laid = [...environment, ...named].map(inGit);
    const isLaid = (path: string): boolean => laid.some((file) => file === path || file.startsWith(`${path}/`));
    return ignoredBelow(top)
      .filter((path) => path !== folder && !path.startsWith(`${folder}/`) && !folder.startsWith(`${path}/`) && !isLaid(path))
      .map((path) => asOnDisk(join(top, path)));
  }

  #layOver(top: string, dir: string): void {
    const { environment, named } = this.#laidOver(top);
    for (const file of [...environment, ...named]) {
      const path = join(dir, file);
      // Through a link of the tree it could be written anywhere.
      let there = dirname(path);
      while (!existsSync(there)) there = dirname(there);
      if (!isWithinDir(real(there), real(dir))) continue;
      mkdirSync(dirname(path), { recursive: true });
      rmSync(path, { force: true });
      if (environment.includes(file)) linkFile(join(top, file), path);
      else copyFileSync(join(top, file), path);
    }
  }

  /** What was taken as it stands, as a hash: a graph kept for a commit was read with it. */
  laidOverHash(top: string): string | undefined {
    const { environment, named } = this.#laidOver(top);
    const files = [...environment, ...named];
    if (files.length === 0) return undefined;
    const hash = createHash('sha256');
    for (const file of files) hash.update(`${file}\0`).update(readFileSync(join(top, file))).update('\0');
    return hash.digest('hex').slice(0, 16);
  }
}
