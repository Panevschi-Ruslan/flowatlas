import { isUtf8 } from 'node:buffer';
import { readFileSync } from 'node:fs';

/**
 * Whether a file's bytes are no UTF-8 text: Latin-1, or UTF-16, whose ASCII
 * is UTF-8 with a zero after each letter. Read as text and written again such
 * a file is damaged, so a run names it and writes nothing (R238).
 */
export const isNotUtf8 = (path: string): boolean => {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    return false;
  }
  return bytes.includes(0) || !isUtf8(bytes);
};
