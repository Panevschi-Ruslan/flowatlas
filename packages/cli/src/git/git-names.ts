import { execFileSync } from 'node:child_process';

/** Pairs of this script, Balinese, are one character in NFC and stay two in git. */
const STAYS_TWO = /[\u1b00-\u1b7f]/;
/** One such character, an emoji for one, and git keeps the whole name of that file or folder as it is. */
const KEEPS_ALL = /[\u{10000}-\u{10ffff}]/u;

const composedName = (name: string): string => {
  if (KEEPS_ALL.test(name)) return name;
  const said: string[] = [];
  const isOwn = (character: string): boolean => character.normalize('NFC') === character;
  const isOne = (both: string, last: string, next: string): boolean =>
    [...both].length === 1 && !STAYS_TWO.test(both) && isOwn(last) && isOwn(next) && both.normalize('NFD') === `${last.normalize('NFD')}${next.normalize('NFD')}`;
  for (const next of name) {
    const last = said.at(-1) ?? '';
    const both = `${last}${next}`.normalize('NFC');
    if (last !== '' && isOne(both, last, next)) said[said.length - 1] = both;
    else said.push(next);
  }
  return said.join('');
};

/**
 * A path as git on macOS composes it, name by name: each character with the
 * one before it, where the two are one. NFC is not that. It puts another
 * character in place of some that stand alone, and marks in another order, and
 * git does neither.
 */
export const composed = (path: string): string => path.split('/').map(composedName).join('/');

/** Whether git composes the names of a repository; undefined where it does not say. */
const isComposing = (top: string): boolean | undefined => {
  // Git reads the setting on every system and composes on this one alone: a copy of the repository elsewhere has it too.
  if (process.platform !== 'darwin') return false;
  try {
    return execFileSync('git', ['config', '--type=bool', '--get', 'core.precomposeunicode'], { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim() === 'true';
  } catch (error) {
    // 1 is not set.
    return (error as { status?: number | null }).status === 1 ? false : undefined;
  }
};

/** The name git has for a path of the repository at `top`; undefined where that is not known. */
export type NameInGit = (top: string, path: string) => string | undefined;

/**
 * How a path on disk is called by git. A disk may keep `é` as a letter and a
 * mark; git composes what it reads from a folder and what it is given as an
 * argument, and neither what it is given on its standard input nor what a
 * caller compares with its answer. The setting is read once for a repository,
 * and only for a name that is not plain.
 */
export const namesInGit = (): NameInGit => {
  const composing = new Map<string, boolean | undefined>();
  return (top, path) => {
    if (!/[^ -~]/.test(path)) return path;
    if (!composing.has(top)) composing.set(top, isComposing(top));
    const isSo = composing.get(top);
    if (isSo === undefined) return undefined;
    return isSo ? composed(path) : path;
  };
};
