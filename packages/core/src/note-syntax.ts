/**
 * How the files of another extension write the comments `notes.ts` reads
 * (P437): one row of data for each, and the reading of it.
 *
 * Files whose extension has no row are read as they always were, by `notes.ts`
 * itself: line comments, block comments, and decorators on one line.
 */

/** What is told of the files of one extension. */
export interface NoteSyntax {
  /** The marks a comment line may start with. */
  readonly marks: readonly string[];
  /** A comment after code on the same line. */
  readonly trailing: RegExp;
  /**
   * A declaration documented from inside: the string that is the first thing
   * after the line ending in `opens`. The longer quotes come first, and only
   * those of three may go over several lines.
   */
  readonly opens: string;
  readonly quotes: readonly string[];
  /** Letters that may stand before such a string. */
  readonly prefixes: readonly string[];
}

const ROWS: Readonly<Record<string, NoteSyntax>> = Object.freeze({
  py: {
    // The second is what a reader that spells the marks alike before it hands the text on makes of the first.
    marks: ['#', '//'],
    trailing: /\s#.*$/,
    opens: ':',
    quotes: ['"""', "'''", '"', "'"],
    prefixes: ['r', 'R', 'u', 'U'],
  },
});

/** The row for a file; undefined where its comments are the ones `notes.ts` knows. */
export const noteSyntaxOf = (file: string | undefined): NoteSyntax | undefined => {
  const extension = file?.split('.').pop() ?? '';
  return Object.hasOwn(ROWS, extension) ? ROWS[extension] : undefined;
};

/** How many lines a decorator, or the head of a declaration, is followed over. */
const MOST_LINES = 100;

const textAt = (lines: readonly string[], index: number): string => (lines[index] ?? '').trim();

const isComment = (line: string, { marks }: NoteSyntax): boolean => marks.some((mark) => line.startsWith(mark));

/** A comment line without its marks, however often the first is repeated. */
const unmarked = (line: string, { marks }: NoteSyntax): string => {
  let rest = line;
  for (const mark of marks) while (rest.startsWith(mark)) rest = rest.slice(mark.length);
  return rest.trim();
};

/** Brackets opened on a line, less those closed: one inside a string is counted with the others. */
const opened = (line: string): number => {
  let count = 0;
  for (const character of line) count += '([{'.includes(character) ? 1 : ')]}'.includes(character) ? -1 : 0;
  return count;
};

/** Where the decorator whose last line is `last` starts; undefined where that line ends none. */
const startOfDecorator = (lines: readonly string[], last: number): number | undefined => {
  let count = 0;
  for (let index = last; index >= Math.max(last - MOST_LINES, 0); index -= 1) {
    const line = textAt(lines, index);
    count += opened(line);
    if (count === 0) return line.startsWith('@') ? index : undefined;
    if (count > 0) return undefined;
  }
  return undefined;
};

/** The words of the comment directly above a line (its index), a string a line, over the decorators between them. */
export const commentAbove = (lines: readonly string[], at: number, syntax: NoteSyntax): string[] => {
  const words: string[] = [];
  let index = at - 1;
  while (index >= 0) {
    const line = textAt(lines, index);
    if (isComment(line, syntax)) words.unshift(unmarked(line, syntax));
    else {
      const start = startOfDecorator(lines, index);
      if (start === undefined) return words;
      index = start;
    }
    index -= 1;
  }
  return words;
};

/** The index of the first line of a declaration's body, from its own first line or from a decorator of it. */
const bodyOf = (lines: readonly string[], at: number, syntax: NoteSyntax): number | undefined => {
  let count = 0;
  let isDecorator = false;
  for (let index = at; index < Math.min(lines.length, at + MOST_LINES); index += 1) {
    const line = textAt(lines, index).replace(syntax.trailing, '').trimEnd();
    if (line === '' || isComment(line, syntax)) continue;
    if (count === 0) isDecorator = line.startsWith('@');
    count += opened(line);
    if (count > 0 || isDecorator) continue;
    return line.endsWith(syntax.opens) ? index + 1 : undefined;
  }
  return undefined;
};

/** The first paragraph of what documents a declaration from inside, a string a line; empty where nothing does. */
export const documentedInside = (lines: readonly string[], at: number, syntax: NoteSyntax): string[] => {
  let index = bodyOf(lines, at, syntax);
  if (index === undefined) return [];
  while (index < lines.length && (textAt(lines, index) === '' || isComment(textAt(lines, index), syntax))) index += 1;
  let line = textAt(lines, index);
  if (syntax.prefixes.includes(line.charAt(0))) line = line.slice(1);
  const quote = syntax.quotes.find((each) => line.startsWith(each));
  if (quote === undefined) return [];
  line = line.slice(quote.length);
  const words: string[] = [];
  for (const last = index + MOST_LINES; index < Math.min(lines.length, last); line = textAt(lines, index)) {
    const end = line.indexOf(quote);
    if (end >= 0) return [...words, line.slice(0, end).trim()];
    if (quote.length === 1) return [];
    if (line === '' && words.some((each) => each !== '')) return words;
    words.push(line);
    index += 1;
  }
  return words;
};
