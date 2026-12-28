/**
 * Which files of a repository one of its services reads (R235), told from their
 * text: its folder, the packages of the repository its manifests declare or its
 * code imports, and the folders its code names by a path or an alias. Asked
 * where a library is missing and nothing can be resolved against it: what only
 * a test names, or a folder no service reads, is no part of any of them.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { allDependencies, isTestFile, parseJsonc, readPackageJson } from '@flowatlas/core';
import { ts } from 'ts-morph';

export interface ReadBy {
  /** Whether a file, by its path from the top, is one of them. */
  has: (file: string) => boolean;
  /** Whether a manifest of them declares a package that is neither in the repository nor installed: one that is missing may be it. */
  hasUnknown: () => boolean;
}

const IS_CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;
/** At the top, and above every folder: the manifest and what maps a name to a path. */
const IS_OF_ALL = /^[^/]*(?:package|tsconfig|jsconfig)[^/]*\.json$/;

/** The paths the tsconfigs at some folders map names to, each by the text before its `*`, from the top. */
const aliasesIn = (top: string, folders: readonly string[], files: readonly string[]): Array<{ name: string; to: string }> =>
  files
    .filter((file) => /(?:^|\/)tsconfig[^/]*\.json$/.test(file) && folders.includes(posix.dirname(file)))
    .flatMap((file) => {
      try {
        const options = (parseJsonc(readFileSync(join(top, file), 'utf8')) as { compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }).compilerOptions;
        const base = posix.join(posix.dirname(file), options?.baseUrl ?? '.');
        return Object.entries(options?.paths ?? {}).flatMap(([name, targets]) => targets.map((target) => ({ name: name.split('*')[0] as string, to: posix.join(base, target.split('*')[0] as string) })));
      } catch {
        return [];
      }
    });

/** The folders above a path and itself, the top as `.`. */
const upFrom = (folder: string): string[] => (folder === '' || folder === '.' ? ['.'] : [folder, ...upFrom(posix.dirname(folder))]);

export const readBy = (top: string, folder: string, readsTests: boolean): ReadBy => {
  const said = spawnSync('git', ['-C', top, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout ?? '';
  const files = said.split('\0').filter((file) => file !== '' && (readsTests || !isTestFile(file)));
  const packages = new Map(files.flatMap((file) => (file.endsWith('/package.json') ? [[readPackageJson(join(top, dirname(file)))?.name ?? '', posix.dirname(file)] as const] : [])));
  packages.delete('');
  const folders = new Set([folder === '' ? '.' : folder]);
  const isIn = (path: string, at: string): boolean => at === '.' || path === at || path.startsWith(`${at}/`);
  const isRead = (path: string): boolean => [...folders].some((at) => isIn(path, at));
  let hasUnknown = false;
  /** The package a path is in, or the folder it is or is in. */
  const add = (path: string): void => {
    if (path.startsWith('../') || isRead(path)) return;
    const owner = upFrom(path).find((at) => at !== '.' && [...packages.values()].includes(at));
    const isFolder = statSync(join(top, path), { throwIfNoEntry: false })?.isDirectory() === true;
    const own = owner ?? (isFolder ? path : posix.dirname(path));
    // A file at the top itself is one of all; the top is not a folder of any one service.
    if (own !== '.') folders.add(own);
  };
  for (const at of folders) {
    for (const name of Object.keys(allDependencies(readPackageJson(join(top, at)) ?? {}))) {
      const local = packages.get(name);
      if (local !== undefined) add(local);
      else if (!upFrom(at).some((up) => existsSync(join(top, up, 'node_modules', name)))) hasUnknown = true;
    }
    const aliases = aliasesIn(top, upFrom(at), files);
    for (const file of files) {
      if (!IS_CODE.test(file) || !isIn(file, at)) continue;
      let text: string;
      try {
        text = readFileSync(join(top, file), 'utf8');
      } catch {
        continue;
      }
      for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
        if (fileName.startsWith('.')) {
          add(posix.join(posix.dirname(file), fileName));
          continue;
        }
        const local = packages.get(fileName.split('/').slice(0, fileName.startsWith('@') ? 2 : 1).join('/'));
        if (local !== undefined) add(local);
        for (const { name, to } of aliases) if (fileName.startsWith(name)) add(posix.join(to, fileName.slice(name.length)));
      }
    }
  }
  return { has: (file) => (readsTests || !isTestFile(file)) && (IS_OF_ALL.test(file) || isRead(file)), hasUnknown: () => hasUnknown };
};
