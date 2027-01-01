import { execFileSync } from 'node:child_process';
import { readlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { checkoutTopOf, isWithinDir, submodulesOf } from '@flowatlas/core';
import { listed } from '../report/other-version.js';
import { enclosingOf } from './folder-at-ref.js';
import { namesInGit } from './git-names.js';
import { real } from './worktree.js';

const slashed = (path: string): string => path.split(sep).join('/');

/** How many times git is asked again for a part of the paths it refused together. One it cannot answer is found among 4,000 in 24. */
const MOST_ASKED_AGAIN = 60;

interface Asked {
  ignored: string[];
  /** Those git gives no answer for. */
  unknown: string[];
}

/**
 * Those of `files` git ignores. A file git tracks is not ignored, whatever a
 * rule says of it. Git refuses all of them for one it does not answer, so the
 * rest are asked without it. Each is asked with `./` before it: a leading `:`
 * would be read as pathspec magic, and answered as not ignored.
 */
const askedIn = (dir: string, files: readonly string[]): Asked => {
  const said: Asked = { ignored: [], unknown: [] };
  let left = MOST_ASKED_AGAIN;
  const ask = (some: readonly string[]): void => {
    if (some.length === 0) return;
    try {
      const out = execFileSync('git', ['check-ignore', '-z', '--stdin'], { cwd: dir, encoding: 'utf8', input: some.map((file) => `./${file}\0`).join(''), stdio: ['pipe', 'pipe', 'ignore'], timeout: 10_000, maxBuffer: 64 * 1024 * 1024 });
      said.ignored.push(...out.split('\0').flatMap((file) => (file === '' ? [] : [file.slice('./'.length)])));
    } catch (error) {
      const status = (error as { status?: number | null }).status;
      // 1 is none of them. With no status git did not run, or not to its end.
      if (status === 1) return;
      if (typeof status !== 'number' || some.length === 1 || left < 2) {
        said.unknown.push(...some);
        return;
      }
      left -= 2;
      const half = Math.ceil(some.length / 2);
      ask(some.slice(0, half));
      ask(some.slice(half));
    }
  };
  ask(files);
  return said;
};

/** How many files of one service a sentence names. */
const MOST_FILES = 3;

/** Files as a sentence names them: a few, and how many more. */
export const filesSaid = (files: readonly string[]): string => {
  const sorted = [...files].sort();
  return listed(sorted.length <= MOST_FILES ? sorted : [...sorted.slice(0, MOST_FILES), `${sorted.length - MOST_FILES} more`]);
};

/** As many links as a path may lead over, as most systems have it: one that leads to itself has no end. */
const MOST_LINKS = 40;

/** Where a file is, and every path on the way that is one of its own to git: a link is, and what it leads to is another. */
interface Trail {
  /** The links in the order they are met, and then the file. */
  places: string[];
  /** Whether a link on the way is one a checkout elsewhere follows to the same file: a full path, or one that leaves the repository. */
  isAway: boolean;
}

/** How to find the {@link Trail} of a file by its path relative to `dir`; undefined for one whose links have no end. `top` is the repository `dir` is in. */
const trailsFrom = (dir: string, top?: string): ((file: string) => Trail | undefined) => {
  const links = new Map<string, string | undefined>();
  const linkAt = (path: string): string | undefined => {
    if (links.has(path)) return links.get(path);
    let to: string | undefined;
    try {
      to = readlinkSync(path);
    } catch {
      // No link, or nothing there.
    }
    links.set(path, to);
    return to;
  };
  const partsOf = (path: string): string[] => path.split(sep === '\\' ? /[\\/]/ : '/');
  return (file) => {
    const climbs = /^(?:\.\.\/)*/.exec(file)?.[0] ?? '';
    // What is above is spelled as the configuration spells it, and may be a link itself.
    let at = real(resolve(dir, climbs));
    let left = partsOf(file.slice(climbs.length));
    const places: string[] = [];
    let isAway = false;
    while (left.length > 0) {
      const [name, ...rest] = left as [string, ...string[]];
      left = rest;
      if (name === '' || name === '.') continue;
      if (name === '..') {
        at = dirname(at);
        if (top !== undefined && !isWithinDir(at, top)) isAway = true;
        continue;
      }
      const path = join(at, name);
      const to = linkAt(path);
      if (to === undefined) {
        at = path;
        continue;
      }
      if (places.length === MOST_LINKS) return undefined;
      places.push(path);
      if (isAbsolute(to)) {
        isAway = true;
        at = real(dirname(to));
        left = [basename(to), ...left];
        continue;
      }
      left = [...partsOf(to), ...left];
    }
    return { places: [...places, at], isAway };
  };
};

/** Files of a service that a comparison with a commit of its repository says nothing of, or not surely. */
export interface NotCompared {
  /** Those git ignores, or that a link git ignores leads to. */
  ignored: string[];
  /** Those in another repository, or in none: tracked there or not, no commit of the service's own says what they were. */
  elsewhere: string[];
  /** Those of the repository read through a link that leads to them from a checkout elsewhere too, so both sides have them as they are here. */
  linked: string[];
  /** Those git does not say it of. */
  unknown: string[];
}

/**
 * The files among these, by paths relative to `dir`, that a comparison with a
 * commit does not see. Git answers for no path beyond a link, so a file is
 * asked of by where it is, and so is each link on the way: of the repository
 * it is in, a submodule's being part of the one that records it, since that
 * says which commit of it to read.
 */
export const notComparedAmong = (dir: string, files: readonly string[]): NotCompared => {
  const around = enclosingOf(dir);
  if (around === undefined) return { ignored: [], elsewhere: [], linked: [], unknown: [...files] };
  let parts: ReadonlySet<string> | undefined;
  const isOwn = new Map<string, boolean>();
  /** The repository of the service, or a submodule of it, that a path is in. */
  const placeOf = (path: string): string | undefined => {
    const top = checkoutTopOf(dirname(path));
    if (top === undefined) return undefined;
    let own = isOwn.get(top);
    if (own === undefined) {
      const at = real(top);
      own = at === around.top || (parts ??= new Set(submodulesOf(around.top).map((submodule) => real(submodule.dir)))).has(at);
      isOwn.set(top, own);
    }
    return own ? top : undefined;
  };
  const trailOf = trailsFrom(dir, around.top);
  const nameOf = namesInGit();
  // By the name git has for it, which more than one file may have.
  const byPlace = new Map<string, Map<string, string[]>>();
  const found = { elsewhere: new Set<string>(), linked: new Set<string>(), ignored: new Set<string>(), unknown: new Set<string>() };
  for (const file of files) {
    const trail = trailOf(file);
    if (trail === undefined) {
      found.unknown.add(file);
      continue;
    }
    if (placeOf(trail.places.at(-1) as string) === undefined) {
      found.elsewhere.add(file);
      continue;
    }
    if (trail.isAway) {
      found.linked.add(file);
      continue;
    }
    for (const path of trail.places) {
      const top = placeOf(path);
      if (top === undefined) continue;
      const name = nameOf(top, slashed(relative(top, path)));
      if (name === undefined) {
        found.unknown.add(file);
        continue;
      }
      const asked = byPlace.get(top) ?? new Map<string, string[]>();
      byPlace.set(top, asked);
      const led = asked.get(name);
      if (led === undefined) asked.set(name, [file]);
      else led.push(file);
    }
  }
  for (const [top, asked] of byPlace) {
    const said = askedIn(top, [...asked.keys()]);
    for (const path of said.ignored) for (const file of asked.get(path) ?? []) found.ignored.add(file);
    for (const path of said.unknown) for (const file of asked.get(path) ?? []) found.unknown.add(file);
  }
  const those = (some: ReadonlySet<string>): string[] => files.filter((file) => some.has(file));
  return { ignored: those(found.ignored), elsewhere: those(found.elsewhere), linked: those(found.linked), unknown: files.filter((file) => found.unknown.has(file) && !found.ignored.has(file)) };
};

/**
 * Those of `files`, by paths relative to `dir`, that a commit of the
 * repository they are in has, with every link that leads to them; `commitOf`
 * gives it by the top of that.
 */
export const filesInCommit = (dir: string, files: readonly string[], commitOf: (top: string) => string | undefined): Set<string> => {
  const known = new Map<string, ReadonlySet<string>>();
  const nameOf = namesInGit();
  const filesOf = (top: string): ReadonlySet<string> => {
    const sha = commitOf(top);
    if (sha === undefined) return new Set();
    try {
      const names = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', '--full-tree', sha], { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, maxBuffer: 256 * 1024 * 1024 }).split('\0');
      // A commit made where git does not compose has the name as that disk had it, and it is the same file here.
      return new Set(names.map((name) => nameOf(top, name) ?? name));
    } catch {
      return new Set();
    }
  };
  const isIn = (path: string): boolean => {
    const top = checkoutTopOf(dirname(path));
    if (top === undefined) return false;
    const has = known.get(top) ?? filesOf(top);
    known.set(top, has);
    const name = nameOf(top, posix.normalize(slashed(relative(top, path))));
    return name !== undefined && has.has(name);
  };
  const trailOf = trailsFrom(dir);
  return new Set(files.filter((file) => trailOf(file)?.places.every(isIn) === true));
};
