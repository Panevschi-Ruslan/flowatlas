import { lstatSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Installed packages have stamps of their own, and git's own directory is no source of anything. */
const APART: ReadonlySet<string> = new Set(['.git', 'node_modules']);

/**
 * Whether nothing in a directory was written, added, moved or taken away
 * since a moment (R236), its installed packages and `except` left out.
 *
 * By the time an entry last changed (`ctime`), which a copy, a checkout or a
 * move cannot set back as they can the time a file was written. A directory's
 * says that an entry of it came or went. A time kept to the second is taken as
 * the end of that second. A link to a directory leads where this does not
 * look, so with one the answer is no, as it is for whatever cannot be read.
 */
export const isUntouchedSince = (top: string, since: number, except: readonly string[] = []): boolean => {
  const skipped = new Set(except.map((path) => resolve(path)));
  const isOlder = (path: string): boolean => {
    const { ctimeMs } = lstatSync(path);
    return (ctimeMs % 1000 === 0 ? ctimeMs + 999 : ctimeMs) < since;
  };
  const isStill = (dir: string): boolean =>
    isOlder(dir) &&
    readdirSync(dir, { withFileTypes: true }).every((entry) => {
      const path = join(dir, entry.name);
      if (APART.has(entry.name) || skipped.has(path)) return true;
      return entry.isDirectory() ? isStill(path) : !entry.isSymbolicLink() && isOlder(path);
    });
  try {
    return isStill(resolve(top));
  } catch {
    return false;
  }
};
