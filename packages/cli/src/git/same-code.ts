import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { contentHash, type FileSelection, type FreshnessService, type ServiceConfig } from '@flowatlas/core';
import type { IsSameCode } from '@flowatlas/linker';
import { fileSelectionOf } from '../build/selection.js';
import type { BuildAtRefResult } from './build-at-ref.js';
import { changedSince, enclosingOf, hasCommit, type ComparedProject } from './folder-at-ref.js';
import { namesInGit } from './git-names.js';

/**
 * Whether the code of a service is the same on both sides of a comparison, so
 * that what is read otherwise there is read better and was not changed (R254).
 *
 * The whole repository is asked, its manifests with it: what is called may be
 * decided in another file, and a library that is gone is a change. A base that
 * was built from files, and not read at a commit, has a hash of each: where the
 * working tree is what it was then, it is the same whatever its commit says. It
 * has how the files were chosen as well, which the configuration decides and no
 * commit of the service shows: chosen in another way, or where that was not kept
 * (a pulled graph), it is not the same. Where the commit is not here, or there
 * is none, nobody can say, and then it is not the same.
 *
 * What is read otherwise is no better read where another version read the base
 * (R242), or this one under another configuration (R261): what it rested on may
 * be gone from the reading alone. Only the question whether a call was taken out
 * of the files is still answered for another version, since it is asked of the
 * files themselves; another configuration may not have read all of them.
 */
export const sameCodeOf = (loaded: ComparedProject, base: BuildAtRefResult, head: BuildAtRefResult): IsSameCode => {
  const known = new Map<string, boolean>();
  const chosenNow = (service: ServiceConfig): FileSelection => fileSelectionOf(service, loaded.repoDir(service), loaded.config, loaded.rootDir);
  const ask = (name: string): boolean => {
    const graph = base.repoGraphs[name];
    if (graph !== undefined && graph === head.repoGraphs[name]) return true;
    const service = loaded.config.services.find((each) => each.name === name);
    const [was, now] = [base.sources[name], head.sources[name]];
    if (service === undefined || was === undefined || now === undefined || was.sha === null) return false;
    if (was.flowatlasVersion !== undefined || was.configuration !== undefined) return false;
    const dir = loaded.repoDir(service);
    const place = enclosingOf(dir);
    if (place === undefined || !hasCommit(place.top, was.sha) || (now.sha !== null && !hasCommit(place.top, now.sha))) return false;
    const changed = changedSince(loaded, place.top, was.sha, now.sha);
    // A side read at a commit is what that commit has; one built from files is asked for each, where they are known.
    if (base.builtFrom === undefined) return changed.length === 0;
    const built = base.builtFrom[name];
    if (built?.select === undefined || !isDeepStrictEqual(built.select, chosenNow(service))) return false;
    if (now.sha !== null) return !built.dirty && changed.length === 0;
    const asBuilt = (file: string): boolean => isAsBuilt(dir, file, built);
    const folder = namesInGit()(place.top, place.folder);
    return folder !== undefined && Object.keys(built.files).every(asBuilt) && changed.every((file) => asBuilt(posix.relative(folder, file)));
  };
  /** Whether every file that was read is what it was, and is chosen as it was where that is known; a file that is new takes no call away. */
  const askFiles = (name: string): boolean => {
    const service = loaded.config.services.find((each) => each.name === name);
    const built = base.builtFrom?.[name];
    if (service === undefined || built === undefined || head.sources[name]?.sha !== null) return false;
    if (base.sources[name]?.configuration !== undefined) return false;
    if (built.select !== undefined && !isDeepStrictEqual(built.select, chosenNow(service))) return false;
    const files = Object.keys(built.files);
    return files.length > 0 && files.every((file) => isAsBuilt(loaded.repoDir(service), file, built));
  };
  return (name, by) => {
    const said = known.get(name) ?? ask(name);
    known.set(name, said);
    return said || (by === 'files' && askFiles(name));
  };
};

/** The paths a build stamped, by what is left of one where letter case and the form of a letter do not count. */
const spelled = new WeakMap<FreshnessService['files'], Map<string, string[]>>();
const looseOf = (path: string): string => path.normalize('NFC').toLowerCase();

/** Whether two paths are one file with one name on disk: no link beside it, which another system may have under such a name. */
const isOneFile = (dir: string, one: string, other: string): boolean => {
  const [parts, others] = [one.split('/'), other.split('/')];
  const entryOf = (path: string): string => {
    const { dev, ino } = lstatSync(resolve(dir, path), { bigint: true });
    return `${dev} ${ino}`;
  };
  try {
    return (
      realpathSync.native(resolve(dir, one)) === realpathSync.native(resolve(dir, other)) &&
      parts.every((part, at) => part === others[at] || entryOf(parts.slice(0, at + 1).join('/')) === entryOf(others.slice(0, at + 1).join('/')))
    );
  } catch {
    return false;
  }
};

/**
 * The path a build stamped a file by. It has the one an import spells, and a
 * disk may take `./Made/kind` for `made/kind.ts`: one file, by another name.
 */
export const builtNameOf = (dir: string, file: string, { files }: FreshnessService): string | undefined => {
  if (files[file] !== undefined) return file;
  let known = spelled.get(files);
  if (known === undefined) {
    known = new Map();
    for (const path of Object.keys(files)) known.set(looseOf(path), [...(known.get(looseOf(path)) ?? []), path]);
    spelled.set(files, known);
  }
  return known.get(looseOf(file))?.find((path) => isOneFile(dir, file, path));
};

/** Whether a file of a service is what the build read, or is not there as it was not then; false where the build knows none by that path. */
export const isAsBuilt = (dir: string, file: string, built: FreshnessService): boolean => {
  const name = builtNameOf(dir, file, built);
  const stamp = name === undefined ? undefined : built.files[name];
  if (stamp === undefined) return false;
  try {
    return contentHash(readFileSync(resolve(dir, file), 'utf8')) === stamp[2];
  } catch {
    // The stamp of a file a build looked for and did not find (R235).
    return stamp[0] === 0 && stamp[1] === 0 && !existsSync(resolve(dir, file));
  }
};
