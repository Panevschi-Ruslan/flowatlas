/**
 * Where a declaration begins and ends in a file whose blocks are written by
 * indentation (P437), and what a class of such a file holds.
 *
 * A brace count says nothing there: it stopped in the middle of a function at
 * the first dictionary. A body goes on while lines are indented deeper than
 * the line that opened it, except that a line inside a text over several
 * lines or an open bracket has no indentation of its own: it belongs to the
 * statement it is part of, wherever it begins.
 */

/** The extensions of files whose blocks are written by indentation. */
const INDENTED = /\.py$/;

export const isIndented = (file: string | undefined): boolean => file !== undefined && INDENTED.test(file);

/** What one line of a file is. `part` is a line inside a statement that began above it. */
interface Row {
  readonly kind: 'blank' | 'comment' | 'statement' | 'part';
  readonly indent: number;
  /** For a statement, the index of its last line; its own index for any other. */
  last: number;
}

/** What a declaration's own statement begins with. */
const DECLARES = /^\s*(?:async\s+def|def|class)\s/;
const DECLARES_CLASS = /^\s*class\s/;
const DECORATES = /^\s*@/;

/** A tab goes on to the next multiple of this, as the language counts it. */
const TAB = 8;

const indentOf = (line: string): number => {
  let width = 0;
  for (const character of line) {
    if (character === ' ') width += 1;
    else if (character === '\t') width = (Math.floor(width / TAB) + 1) * TAB;
    else break;
  }
  return width;
};

/** What is still open at the end of a line: a text's closing quotes, brackets, or a statement carried on by a backslash. */
interface Open {
  quote: string | undefined;
  brackets: number;
  carried: boolean;
}

/** Reads one line from what was open before it. */
const after = (line: string, before: Open): Open => {
  let { quote, brackets } = before;
  let index = 0;
  while (index < line.length) {
    const character = line[index] ?? '';
    if (quote !== undefined) {
      if (character === '\\') index += 2;
      else if (line.startsWith(quote, index)) {
        index += quote.length;
        quote = undefined;
      } else index += 1;
      continue;
    }
    if (character === '#') return { quote: undefined, brackets, carried: false };
    if (character === '"' || character === "'") {
      const triple = character.repeat(3);
      quote = line.startsWith(triple, index) ? triple : character;
      index += quote.length;
      continue;
    }
    if ('([{'.includes(character)) brackets += 1;
    else if (')]}'.includes(character)) brackets = Math.max(brackets - 1, 0);
    index += 1;
  }
  const carried = line.endsWith('\\');
  // A text in single quotes ends with its line, closed or not, unless a backslash carries it on.
  return { quote: quote !== undefined && quote.length === 1 && !carried ? undefined : quote, brackets, carried };
};

const NOTHING_OPEN: Open = { quote: undefined, brackets: 0, carried: false };

const read = (lines: readonly string[]): readonly Row[] => {
  const rows: Row[] = [];
  let open = NOTHING_OPEN;
  let statement: Row | undefined;
  lines.forEach((line, index) => {
    // No declaration stands inside brackets, so one that begins there says a bracket above was never closed.
    if (open.quote === undefined && open.brackets > 0 && DECLARES.test(line)) open = NOTHING_OPEN;
    const isPart = open.quote !== undefined || open.brackets > 0 || open.carried;
    if (isPart && statement !== undefined) {
      statement.last = index;
      rows.push({ kind: 'part', indent: statement.indent, last: index });
    } else {
      const text = line.trim();
      const kind = text === '' ? 'blank' : text.startsWith('#') ? 'comment' : 'statement';
      const row: Row = { kind, indent: indentOf(line), last: index };
      rows.push(row);
      if (kind !== 'statement') return;
      statement = row;
    }
    open = after(line, open);
  });
  return rows;
};

/** The rows of a file already read: one answer asks about many declarations of one file. */
const known = new WeakMap<readonly string[], readonly Row[]>();

const rowsOf = (lines: readonly string[]): readonly Row[] => {
  const found = known.get(lines);
  if (found !== undefined) return found;
  const rows = read(lines);
  known.set(lines, rows);
  return rows;
};

/** The next statement after a line, or undefined at the end of the file. */
const nextStatement = (rows: readonly Row[], from: number): number | undefined => {
  for (let index = from; index < rows.length; index += 1) if (rows[index]?.kind === 'statement') return index;
  return undefined;
};

/** The line the declaration itself is on, past the decorators a start may be on; undefined where the line declares nothing. */
const declarationAt = (lines: readonly string[], start: number): number | undefined => {
  const rows = rowsOf(lines);
  let index: number | undefined = start;
  while (index !== undefined && DECORATES.test(lines[index] ?? '')) index = nextStatement(rows, (rows[index]?.last ?? index) + 1);
  return index !== undefined && rows[index]?.kind === 'statement' && DECLARES.test(lines[index] ?? '') ? index : undefined;
};

/** Whether a line starts a function or a class, by itself or by a decorator of one. */
export const declaresHere = (lines: readonly string[], start: number): boolean => declarationAt(lines, start) !== undefined;

/** Whether what a line starts is a class. */
export const declaresClass = (lines: readonly string[], start: number): boolean => {
  const at = declarationAt(lines, start);
  return at !== undefined && DECLARES_CLASS.test(lines[at] ?? '');
};

/** The last line of the block a statement opens: its own last line where nothing under it is deeper. */
const blockEnd = (rows: readonly Row[], at: number): number => {
  const own = rows[at];
  if (own === undefined) return at;
  let end = own.last;
  for (let index = own.last + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row === undefined || row.kind === 'blank' || row.kind === 'part') continue;
    if (row.indent > own.indent) end = row.last;
    // A comment written further left ends nothing: only a statement does.
    else if (row.kind === 'statement') return end;
  }
  return end;
};

/** The last line of what begins at a line: a function or class with its body, or one statement. */
export const endOfIndented = (lines: readonly string[], start: number): number => {
  const rows = rowsOf(lines);
  const at = declarationAt(lines, start);
  return at === undefined ? (rows[start]?.last ?? start) : blockEnd(rows, at);
};

/** Where a declaration begins with its decorators: the graph names the line of the declaration itself. */
export const startOfIndented = (lines: readonly string[], start: number): number => {
  if (declarationAt(lines, start) === undefined) return start;
  const rows = rowsOf(lines);
  let first = start;
  for (let index = start - 1; index >= 0; index -= 1) {
    if (rows[index]?.kind !== 'statement') continue;
    if (!DECORATES.test(lines[index] ?? '')) break;
    first = index;
  }
  return first;
};

/** What stands for the lines left out of a skeleton. */
const FOLD = ' …';

/**
 * A class's outline, as `classSkeleton` gives one: its decorators and its
 * declaration whole, the first line of its description, and each member with
 * its whole signature and its body folded, every line with its number.
 */
export const indentedSkeleton = (lines: readonly string[], from: number, to: number): string => {
  const rows = rowsOf(lines);
  const at = declarationAt(lines, from) ?? from;
  const out: string[] = [];
  const say = (first: number, last: number): void => {
    for (let index = first; index <= last; index += 1) if ((lines[index] ?? '').trim() !== '') out.push(`${index + 1}  ${lines[index]}`);
  };
  const fold = (more = ''): void => {
    out.push(`${out.pop() ?? ''}${FOLD}${more}`);
  };
  const opened = rows[at]?.last ?? at;
  say(from, opened);
  let index = nextStatement(rows, opened + 1);
  while (index !== undefined && index <= to) {
    const last = rows[index]?.last ?? index;
    const line = lines[index] ?? '';
    const end = blockEnd(rows, index);
    // A decorator and a signature are said whole: what a method takes is what an outline is asked for.
    if (DECORATES.test(line) || DECLARES.test(line)) say(index, last);
    else {
      say(index, index);
      if (last > index) fold(` ${(lines[last] ?? '').trim()}`);
    }
    if (end > last) fold();
    index = nextStatement(rows, end + 1);
  }
  return out.join('\n');
};
