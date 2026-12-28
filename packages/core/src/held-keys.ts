/**
 * Keys made of ids and of quoted code with `|` between them (R249): what a
 * report names a row by, and what a project keeps in a file of its own - what
 * a baseline accepted, the edges a configuration excuses - and compares with
 * those of the graph.
 *
 * One written before the graph was cleaned holds what was taken out of it
 * since: the same secret, in a file that is committed. It is cleaned as it is
 * read, with the rule the graph is cleaned with, and then names what it
 * named. The file itself is not touched.
 *
 * Each part is cleaned by itself. Read as one text, the value of a query at
 * the end of one part goes on into the next, and the password of the second
 * of two addresses hides the first.
 */

/** What stands where an address was left out. */
const LEFT_OUT = '…';

const RULE = 'rule|';
const PARTS_OF_A_RULE_KEY = 4;
/** `from|type|to`: two ids, and the kind of the edge between them. */
const EDGE = /^(?=[^|]*[:#])[^|]+\|[a-z]+(?:_[a-z]+)*\|[^|]+$/;
/**
 * `service|file|symbol|reason`; the symbol is code, and may have a `|` of its
 * own (`a || b`). Code alone is none of these: `KEY||'secret'|a|b` has nothing
 * where the file is, and its name and its value are read together.
 */
const GAP = /^((?:[\w.@/-]+(?: [\w.@/-]+)*)?\|[^|'"`()]+\|)([\s\S]*)(\|[a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/;

/**
 * A key with each of its parts cleaned by itself, or nothing where the text
 * is no key. A rule's or an edge's that has a `|` in one of its ids is none:
 * which part that is in cannot be told, and it is read whole.
 */
export const cleanedByPart = (text: string, clean: (part: string) => string): string | undefined => {
  if (!text.includes('|')) return undefined;
  if (text.startsWith(RULE)) {
    const parts = text.split('|');
    return parts.length === PARTS_OF_A_RULE_KEY ? parts.map(clean).join('|') : undefined;
  }
  if (EDGE.test(text)) return text.split('|').map(clean).join('|');
  const [, where, symbol, reason] = GAP.exec(text) ?? [];
  return where === undefined || symbol === undefined || reason === undefined ? undefined : `${where}${clean(symbol)}${reason}`;
};

/**
 * Whether a key that was kept names what a key of the graph does.
 *
 * An id whose address was left out whole is named after what uses it,
 * `channel:… of shop#src/a.ts:Orders.send`, which the kept key cannot say.
 */
export const namesKey = (kept: string, key: string): boolean => {
  if (kept === key) return true;
  if (!kept.includes(LEFT_OUT)) return false;
  const now = key.split('|');
  const then = kept.split('|');
  return then.length === now.length && then.every((part, index) => part === now[index] || (part.includes(LEFT_OUT) && (now[index] as string).startsWith(`${part} of `)));
};
