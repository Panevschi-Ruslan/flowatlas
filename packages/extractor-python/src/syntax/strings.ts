/** What a string literal of Python says (P435): its prefix, its quotes and its escapes. */

const OPENING = /^([A-Za-z]*)('''|"""|'|")/;

export interface Literal {
  /** What stands before the opening quote, in lower case. */
  readonly prefix: string;
  /** Offsets of the text between the quotes, from the start of the literal. */
  readonly from: number;
  readonly to: number;
  /** The closing quote is there. The grammar ends a string at its line without saying so. */
  readonly closed: boolean;
}

export const literalOf = (text: string): Literal | undefined => {
  const match = OPENING.exec(text);
  if (match === null) return undefined;
  const [opening, prefix = '', quote = ''] = match;
  const from = opening.length;
  const closed = text.length >= from + quote.length && text.endsWith(quote);
  return { prefix: prefix.toLowerCase(), from, to: closed ? text.length - quote.length : text.length, closed };
};

const SIMPLE: ReadonlyMap<string, string> = new Map([
  ['\n', ''],
  ['\\', '\\'],
  ["'", "'"],
  ['"', '"'],
  ['a', '\u0007'],
  ['b', '\b'],
  ['f', '\f'],
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
  ['v', '\v'],
]);

const ESCAPE = /\\(?:([0-7]{1,3})|x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([\s\S]))/g;
const LAST_CODE_POINT = 0x10ffff;

/**
 * Text with its escapes read. `\N{...}` stays as written: the names of
 * characters are a table nothing here carries, and no address is spelt so.
 */
export const unescaped = (text: string, prefix: string): string => {
  if (prefix.includes('r') || !text.includes('\\')) return text;
  const wide = !prefix.includes('b');
  return text.replace(
    ESCAPE,
    (whole: string, octal?: string, hex?: string, short?: string, long?: string, other?: string) => {
      if (octal !== undefined) return String.fromCodePoint(Number.parseInt(octal, 8));
      if (hex !== undefined) return String.fromCodePoint(Number.parseInt(hex, 16));
      const code = short ?? long;
      if (code === undefined) return SIMPLE.get(other ?? '') ?? whole;
      const point = Number.parseInt(code, 16);
      return wide && point <= LAST_CODE_POINT ? String.fromCodePoint(point) : whole;
    },
  );
};
