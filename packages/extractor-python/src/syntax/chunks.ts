/**
 * Where a file with an error in it can be read on from (P435).
 *
 * A bracket nobody closed swallows what follows it: the parser reads on inside
 * the bracket until something cannot be there, and takes a good route with
 * it. So a file with an error is cut before each statement that can only be
 * one of the module's own, and each piece is read by itself.
 *
 * Only a word that never starts a line inside a bracket cuts: a decorator, a
 * `def`, a `class` or an import at the first column. `name = value` does not,
 * since it is also how an argument is written, and one read as an assignment
 * would be a fact nobody wrote. A line inside a string is never one either,
 * which is why the strings are followed here.
 */

const DEFINITION = /(?:async[ \t]+)?def\b|class\b/y;
const IMPORT = /import\b|from[ \t]+\S+[ \t]+import\b/y;

const matchesAt = (pattern: RegExp, text: string, at: number): boolean => {
  pattern.lastIndex = at;
  return pattern.test(text);
};

/** The offset just past the string that opens at `at`; one of a single line ends with it. */
const pastString = (text: string, at: number): number => {
  const quote = text.charAt(at);
  const tripled = quote.repeat(3);
  const long = text.startsWith(tripled, at);
  const closing = long ? tripled : quote;
  let i = at + closing.length;
  while (i < text.length) {
    if (text[i] === '\\') i += 2;
    else if (text.startsWith(closing, i)) return i + closing.length;
    else if (!long && text[i] === '\n') return i;
    else i += 1;
  }
  return text.length;
};

/** Offsets of the lines that start outside a string. */
const lineStarts = (text: string): number[] => {
  const starts = [0];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'") {
      i = pastString(text, i);
    } else if (c === '#') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end;
    } else {
      i += 1;
      if (c === '\n') starts.push(i);
    }
  }
  return starts;
};

/** The offsets the pieces of a file start at, the first always 0. */
export const chunkStarts = (text: string): readonly number[] => {
  const cuts = [0];
  // A decorator and what it decorates are one statement.
  let decorating = false;
  for (const start of lineStarts(text)) {
    const decorator = text[start] === '@';
    const definition = !decorator && matchesAt(DEFINITION, text, start);
    if (!decorator && !definition && !matchesAt(IMPORT, text, start)) continue;
    const continues = decorating && (decorator || definition);
    if (!continues && start > 0) cuts.push(start);
    decorating = decorator;
  }
  return cuts;
};
