/**
 * Which file each shared declaration is in, and in what state it was read
 * (R235).
 *
 * Two services of one repository that read one file have one type, whatever
 * each made of it: one reads annotations, one compiles with other options, one
 * lacks a package the file imports. That holds while both read the file, and
 * what it leads to, with the same in them. A graph therefore says what was in
 * each; whether two graphs agree is for the one who has both to ask.
 *
 * Only the files both of them reached can be compared: what one could not
 * resolve is part of how it read, not of the state.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Node, type SourceFile, type StringLiteral } from 'ts-morph';
import { isWithinDir, toPosixPath } from '../ids.js';
import { mountedSourceOf } from '../stand-ins.js';

/** Where a repository's graph keeps the states, by the place of each file. */
export const DECLARED_FILES_META = 'declaredFiles';

/** What an import led to: the place of a file, or a hash of an installed package's manifest and, where its types are read, the place of the file. */
export type Import = string | readonly [manifest: string, place?: string];

/** A hash of what is in a file, and what each of its imports led to. One that led nowhere is not there. */
export type FileState = readonly [hash: string, imports?: Readonly<Record<string, Import>>];

/** What a place starts with that is not from the service's folder. */
export const ELSEWHERE = '#';

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Where a file the program holds is on disk; one that stands in for an install is held under another name. */
const onDisk = (source: SourceFile): string | undefined => {
  const path = source.getFilePath();
  const real = mountedSourceOf(source.getProject(), path) ?? path;
  return existsSync(real) ? toPosixPath(realpathSync.native(real)) : undefined;
};

/** The file an import names, however it is written. */
const importedBy = (literal: StringLiteral): SourceFile | undefined => literal.getSymbol()?.getDeclarations().find(Node.isSourceFile);

const inOrder = <T>(record: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));

export interface DeclaredFilesOptions {
  /** The service's folder, and the top of the repository it is in. */
  readonly repoDir: string;
  readonly top: string;
  readonly packageOf: (path: string) => { dir: string; name: string } | undefined;
  /** Whether a package's types are read with their fields. */
  readonly isListed: (name: string) => boolean;
  /** Whether a file is the language's own. */
  readonly isLib: (path: string) => boolean;
}

/**
 * How a file is named: from the service's folder, or, outside the repository -
 * the install a commit's tree is linked to - by a hash, since a path there is
 * this machine's.
 */
const placesFrom = ({ repoDir, top }: DeclaredFilesOptions): ((path: string) => string) => {
  const real = (dir: string): string => (existsSync(dir) ? realpathSync.native(dir) : dir);
  const [from, within] = [real(repoDir), real(top)];
  return (path) => (isWithinDir(path, within) ? toPosixPath(relative(from, path)) : `${ELSEWHERE}${hashOf(path)}`);
};

export interface DeclaredFiles {
  /** Where a folder is, named as a file is. */
  readonly folderOf: (dir: string) => string;
  readonly placeOf: (source: SourceFile) => string | undefined;
  /** The state of these files and of all they lead to. */
  readonly statesOf: (sources: Iterable<SourceFile>) => Record<string, FileState>;
}

/**
 * An installed package that is not listed is by name in the graph, but for what
 * a class of it leaves in one that extends it, so its manifest stands for it
 * and it is not entered. It does so at each file that imports it: where the
 * package is on disk may name its version.
 */
export const declaredFiles = (options: DeclaredFilesOptions): DeclaredFiles => {
  const place = placesFrom(options);
  const isInstalled = (path: string): boolean => path.includes('/node_modules/');
  const manifests = new Map<string, string>();
  const manifestOf = (dir: string): string => {
    const known = manifests.get(dir) ?? hashOf(readFileSync(join(dir, 'package.json'), 'utf8'));
    manifests.set(dir, known);
    return known;
  };
  return {
    folderOf: (dir) => place(existsSync(dir) ? realpathSync.native(dir) : dir),
    placeOf: (source) => {
      const path = onDisk(source);
      return path === undefined ? undefined : place(path);
    },
    statesOf: (sources) => {
      const states: Record<string, FileState> = {};
      const reached = new Set(sources);
      for (const source of reached) {
        const path = onDisk(source);
        if (path === undefined) continue;
        const imports: Record<string, Import> = {};
        for (const literal of source.getLiteralsReferencingOtherSourceFiles()) {
          const next = importedBy(literal);
          const to = next === undefined || options.isLib(next.getFilePath()) ? undefined : onDisk(next);
          if (next === undefined || to === undefined) continue;
          const other = isInstalled(to) ? options.packageOf(to) : undefined;
          const isOwn = other === undefined || other.dir === options.packageOf(path)?.dir;
          const isEntered = isOwn || options.isListed(other.name);
          if (isEntered) reached.add(next);
          imports[literal.getLiteralValue()] = isOwn ? place(to) : isEntered ? [manifestOf(other.dir), place(to)] : [manifestOf(other.dir)];
        }
        const text = hashOf(source.getFullText());
        states[place(path)] = Object.keys(imports).length === 0 ? [text] : [text, inOrder(imports)];
      }
      return inOrder(states);
    },
  };
};
