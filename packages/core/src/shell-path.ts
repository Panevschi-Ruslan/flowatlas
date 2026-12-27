/**
 * Paths in the commands flowatlas prints (R233).
 *
 * A repository names its own directories, and a command is printed to be
 * pasted: a submodule at `services/a;touch X` printed as it is would be a
 * second command.
 */

/** Characters that are not seen, or that end or reorder the line they are in. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}]/u;

/**
 * A path as a command line takes it: quoted where a shell would read more in it
 * than a path. One holding a line break or another control character is written
 * with `$'...'`, each such byte by its number, so that the command stays on one
 * line; bash, zsh and ksh read that, and a shell that does not finds no such path.
 */
export const shellPath = (path: string): string => {
  if (/^[\w@%+=:,./-]+$/.test(path)) return path;
  if (!UNSEEN.test(path)) return `'${path.replaceAll("'", `'\\''`)}'`;
  const bytes = [...Buffer.from(path, 'utf8')].map((byte) => {
    const char = String.fromCharCode(byte);
    return /[\w@%+=:,./ -]/.test(char) ? char : `\\${byte.toString(8).padStart(3, '0')}`;
  });
  return `$'${bytes.join('')}'`;
};

/** A path as a sentence takes it: as it is, unless it would break the line. */
export const oneLine = (path: string): string => (UNSEEN.test(path) ? shellPath(path) : path);
