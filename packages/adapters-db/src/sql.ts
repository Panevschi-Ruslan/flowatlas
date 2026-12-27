import type { DbOp } from '@flowatlas/core';

/**
 * Reading a query string.
 *
 * Some data layers put everything in a string, and the type system then says
 * nothing at all. This is the one place where text is parsed instead of types
 * being read, and it is deliberately shallow: it finds the tables a statement
 * names and what it does to them, and gives up honestly on anything else.
 */

/**
 * What a statement holds that is no part of it, and the names it quotes.
 *
 * A comment, a text in dollar quotes, an `E'…'`, a text in quotes, a name in
 * quotes. A name is matched so that an apostrophe or a `--` inside it opens
 * nothing. Each alternative also ends at the end of the text, so one that is
 * never closed takes the rest with it and is not looked for again.
 */
const ASIDES =
  /--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|(?<![\w$])\$((?:[A-Za-z_]\w*)?)\$[\s\S]*?(?:\$\1\$|$)|(?<![\w$])[eE]'[^'\\]*(?:\\[\s\S]?[^'\\]*)*(?:'|$)|'[^']*(?:'|$)|"[^"]*(?:"|$)|`[^`]*(?:`|$)/g;

/** The same, where a backslash keeps the quote after it from closing any text, as in MySQL. */
const ASIDES_WITH_ESCAPES =
  /--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|(?<![\w$])\$((?:[A-Za-z_]\w*)?)\$[\s\S]*?(?:\$\1\$|$)|'[^'\\]*(?:\\[\s\S]?[^'\\]*)*(?:'|$)|"[^"\\]*(?:\\[\s\S]?[^"\\]*)*(?:"|$)|`[^`]*(?:`|$)/g;

/** Either of them, where `#` begins a comment, as in MySQL. */
const withHashComments = (asides: RegExp): RegExp => new RegExp(`#[^\\r\\n]*|${asides.source}`, asides.flags);

const HASHED_ASIDES = withHashComments(ASIDES);
const HASHED_ASIDES_WITH_ESCAPES = withHashComments(ASIDES_WITH_ESCAPES);

/** A statement without what is no part of it. */
interface Reading {
  text: string;
  /** Whether every quote in it closes. */
  closed: boolean;
  /** Whether a `#` opens a line with a quote that does not close there: `# don't`. */
  hashed: boolean;
}

const hasOpenQuote = (line: string): boolean => ["'", '"', '`'].some((quote) => line.split(quote).length % 2 === 0);

/**
 * A quote that never closes is taken for a stray sign, and what comes after it
 * is read on: better a word too many than every table of the statement gone.
 */
const withoutAsides = (sql: string, asides: RegExp): Reading => {
  let closed = true;
  let hashed = false;
  // With a line end after it, what never closes ends in one and not in a quote.
  const text = `${sql}\n`.replace(asides, (aside) => {
    if (aside.startsWith('#')) hashed ||= hasOpenQuote(aside);
    if (aside.startsWith('--') || aside.startsWith('/*') || aside.startsWith('#')) return ' ';
    if (aside.endsWith('\n')) {
      closed = false;
      return aside;
    }
    return aside.startsWith('"') || aside.startsWith('`') ? aside : "''";
  });
  return { text, closed, hashed };
};

/**
 * The ways to read a statement alone: a comment becomes a space and a quoted
 * text an empty one, so no word in either is a part of the statement (R251).
 *
 * Whether a backslash escapes a quote depends on the database, which the text
 * does not name: `ESCAPE '\'` is whole in one and unclosed in another, and
 * `'it\'s'` the other way round. The way in which every quote closes is the
 * one it was written in; when that settles nothing, both are given.
 *
 * A `#` is an operator in PostgreSQL, `data #> '{a}'`, and opens a comment in
 * MySQL. It is taken for a comment where the line after it leaves a quote open
 * and the statement closes without that line: `# don't`.
 */
const readingsOf = (sql: string): string[] => {
  const hasEscapes = /\\['"]/.test(sql);
  if (sql.includes('#')) {
    const asides = hasEscapes ? [HASHED_ASIDES, HASHED_ASIDES_WITH_ESCAPES] : [HASHED_ASIDES];
    const hashed = asides.map((each) => withoutAsides(sql, each)).filter((reading) => reading.closed && reading.hashed);
    if (hashed.length > 0) return hashed.map((reading) => reading.text);
  }
  const plain = withoutAsides(sql, ASIDES);
  if (!hasEscapes) return [plain.text];
  const escaped = withoutAsides(sql, ASIDES_WITH_ESCAPES);
  if (plain.closed === escaped.closed) return [plain.text, escaped.text];
  return [plain.closed ? plain.text : escaped.text];
};

const VERB_OPS: Array<[RegExp, DbOp]> = [
  [/^\s*(?:with\b[\s\S]*?\)\s*)?select\b/i, 'read'],
  [/^\s*insert\s+into\b/i, 'write'],
  [/^\s*update\b/i, 'write'],
  [/^\s*delete\s+from\b/i, 'delete'],
  [/^\s*truncate\b/i, 'delete'],
];

export const sqlOperation = (sql: string): DbOp | null => {
  for (const [pattern, op] of VERB_OPS) if (pattern.test(sql)) return op;
  return null;
};

/**
 * The pieces a statement is read in: a quoted name, a placeholder, a word, a
 * number, or one sign.
 *
 * A placeholder is one piece with its mark, so `:from` is not the word `from`.
 * Brackets around a sub-select are an array and not a name.
 */
const TOKEN =
  /"[^"]*"|`[^`]*`|\[(?![^\][]*\(\s*select\b)[^\][]+\]|[:@$]+\w*|[\p{L}_][\p{L}\p{N}_$]*|\d[\w.]*|\S/giu;

const NAME = /^(?:[\p{L}_"`]|\[.)/u;

const isName = (token: string | undefined): token is string => token !== undefined && NAME.test(token);

/** Unquotes a name and drops the schema it may be qualified by. */
const bare = (raw: string): string => {
  const unquoted = raw.replace(/["`[\]]/g, '');
  const parts = unquoted.split('.');
  return (parts[parts.length - 1] ?? unquoted).toLowerCase();
};

/**
 * Where the definition of a `WITH` name opens, when the name at `index` is
 * one: `AS (`, with or without a list of columns before it and `MATERIALIZED`
 * inside it.
 */
const definitionOf = (tokens: readonly string[], index: number): number | undefined => {
  let at = index + 1;
  if (tokens[at] === '(') {
    at += 1;
    while (at < tokens.length && tokens[at] !== '(' && tokens[at] !== ')') at += 1;
    if (tokens[at] !== ')') return undefined;
    at += 1;
  }
  if (tokens[at]?.toLowerCase() !== 'as') return undefined;
  at += 1;
  if (tokens[at]?.toLowerCase() === 'not') at += 1;
  if (tokens[at]?.toLowerCase() === 'materialized') at += 1;
  return tokens[at] === '(' ? at : undefined;
};

/** For every parenthesis, where it closes or its first `UNION` stands. */
const firstPartEnds = (tokens: readonly string[]): Map<number, number> => {
  const ends = new Map<number, number>();
  const open: number[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]?.toLowerCase();
    if (token === '(') open.push(index);
    if (token !== ')' && token !== 'union') continue;
    const opener = token === ')' ? open.pop() : open.at(-1);
    if (opener !== undefined && !ends.has(opener)) ends.set(opener, index);
  }
  return ends;
};

const BEFORE_COMMON_TABLE: ReadonlySet<string> = new Set(['with', 'recursive', ',']);

/**
 * Names introduced by a `WITH` clause, each with the place from which it
 * stands for its definition. They are query-local, not tables.
 *
 * Inside its own definition a name is still the table's: `WITH orders AS
 * (SELECT * FROM orders)` reads `orders` (R251). Unless the definition is
 * recursive, which not every database says with a word, but every one writes
 * after a `UNION`.
 *
 * Every one of them, not only the first. The clause used to be taken as the
 * text up to the first `select`, which is inside the first definition, so the
 * second name of `WITH a AS (SELECT …), b AS (…)` and a name written with its
 * columns - `WITH input_pairs(product_id, option_id) AS (VALUES …)`, as a commerce monorepo
 * writes one - were read as tables (R155).
 */
const commonTables = (tokens: readonly string[]): Map<string, number> => {
  const visibleFrom = new Map<string, number>();
  if (!tokens.some((token) => token.toLowerCase() === 'with')) return visibleFrom;
  const ends = firstPartEnds(tokens);
  let recursive = false;
  for (let index = 1; index < tokens.length; index += 1) {
    const name = tokens[index];
    const before = (tokens[index - 1] ?? '').toLowerCase();
    if (before === 'with') recursive = name?.toLowerCase() === 'recursive';
    if (!isName(name) || !BEFORE_COMMON_TABLE.has(before)) continue;
    const definition = definitionOf(tokens, index);
    if (definition === undefined) continue;
    const from = recursive ? 0 : (ends.get(definition) ?? tokens.length);
    const known = visibleFrom.get(bare(name)) ?? from;
    visibleFrom.set(bare(name), Math.min(known, from));
  }
  return visibleFrom;
};

/** The clauses that name a table, in the order their tables are listed. */
const CLAUSES = ['from', 'join', 'insert', 'update', 'truncate'] as const;

type Clause = (typeof CLAUSES)[number];

/** A table where a clause names it, and whether that clause changes it. */
interface NamedTable {
  name: string;
  clause: Clause;
  changed: boolean;
}

/** What is known inside one pair of parentheses, or outside them all. */
interface Scope {
  /** The clause whose table should be written next. */
  wants: Clause | null;
  /** The clause a comma goes on with: `FROM a, b`. */
  list: Clause | null;
  /** In the arguments of a function that has a `FROM` of its own. */
  inFunction: boolean;
  /** In the tables of a `DELETE FROM`, which may go on with `USING`. */
  deleting: boolean;
  /** What the `UPDATE` of this statement names, which its `FROM` may turn out to call an alias. */
  updated: NamedTable | null;
}

const scopeWith = (wants: Clause | null, inFunction: boolean): Scope => ({
  wants,
  list: null,
  inFunction,
  deleting: false,
  updated: null,
});

/** `EXTRACT(year FROM made)`: the word before a value, not before a table. */
const FROM_FUNCTIONS: ReadonlySet<string> = new Set(['extract', 'substring', 'trim', 'overlay', 'position']);

const wordAt = (tokens: readonly string[], index: number): string => (tokens[index] ?? '').toLowerCase();

/**
 * Whether the `FROM` at `index` takes no table: `IS NOT DISTINCT FROM x`, and
 * the bounds of a partition, `FOR VALUES FROM (1)`. Not by the word before it
 * alone, which may be a column: `SELECT key, values FROM settings`.
 */
const isOtherFrom = (tokens: readonly string[], index: number): boolean => {
  const before = wordAt(tokens, index - 1);
  if (before === 'values') return wordAt(tokens, index - 2) === 'for' && tokens[index + 1] === '(';
  if (before !== 'distinct') return false;
  const negated = wordAt(tokens, index - 2) === 'not';
  return wordAt(tokens, index - (negated ? 3 : 2)) === 'is';
};

/** Words after which a value is written, and no statement begins. */
const BEFORE_VALUE: ReadonlySet<string> = new Set([',', 'select', 'distinct', 'from', 'by', 'where', 'and', 'or', 'not', 'returning']);

/** Whether the word at `index` is a column called as a statement is: `WHERE x = update`. */
const isColumn = (tokens: readonly string[], index: number): boolean =>
  BEFORE_VALUE.has(wordAt(tokens, index - 1)) || OPERATOR.test(tokens[index - 1] ?? '');

/** What `ON UPDATE` goes on with where it is no statement: `ON UPDATE CASCADE`. */
const AFTER_ON_UPDATE: ReadonlySet<string> = new Set([
  'cascade', 'restrict', 'no', 'current_timestamp', 'now', 'localtime', 'localtimestamp', 'to',
]);

/**
 * Whether the `UPDATE` at `index` is no statement of its own: `FOR UPDATE`,
 * `FOR NO KEY UPDATE`, `ON DUPLICATE KEY UPDATE`, `ON UPDATE CASCADE`. The
 * one of `SET NOCOUNT ON UPDATE orders SET …` is.
 */
const isOtherUpdate = (tokens: readonly string[], index: number): boolean => {
  const before = wordAt(tokens, index - 1);
  if (before === 'for') return true;
  if (before === 'key') return ['duplicate', 'no'].includes(wordAt(tokens, index - 2));
  return before === 'on' && AFTER_ON_UPDATE.has(wordAt(tokens, index + 1));
};

/** Words after which a comma no longer goes on with the tables. */
const LIST_ENDS: ReadonlySet<string> = new Set([
  ';', 'select', 'set', 'where', 'values', 'by', 'having', 'limit', 'returning', 'output', 'for', 'window', 'insert', 'delete',
]);

/** Words that begin another statement than the `UPDATE` before them. */
const UPDATE_ENDS: ReadonlySet<string> = new Set([';', 'select', 'insert', 'delete']);

/** Words no database takes for a table unless they are quoted. */
const NEVER_A_TABLE: ReadonlySet<string> = new Set(['select', 'where', 'with', 'from', 'join', 'on', 'as', 'and', 'or']);

/**
 * Whether the word at `index`, after an `UPDATE`, goes on with it: `DO UPDATE
 * SET x = 1`, `BEFORE UPDATE OF x`. With a `SET` still to come it is a table,
 * by another name or not: `UPDATE set SET x = 1`, `UPDATE of o SET x = 1`.
 */
const isPartOfUpdate = (tokens: readonly string[], index: number): boolean => {
  if (!['set', 'of'].includes(wordAt(tokens, index))) return false;
  if (wordAt(tokens, index + 1) === 'set') return tokens[index + 2] === '=';
  const alias = wordAt(tokens, index + 1) === 'as' ? index + 2 : index + 1;
  return !isName(tokens[alias]) || wordAt(tokens, alias + 1) !== 'set';
};

/** What SQL Server takes in the parentheses after a table, with or without `WITH` before them. */
const TABLE_HINTS: ReadonlySet<string> = new Set([
  'fastfirstrow', 'forcescan', 'forceseek', 'holdlock', 'ignore_constraints', 'ignore_triggers', 'index',
  'keepdefaults', 'keepidentity', 'noexpand', 'nolock', 'nowait', 'paglock', 'readcommitted', 'readcommittedlock',
  'readpast', 'readuncommitted', 'repeatableread', 'rowlock', 'serializable', 'snapshot', 'spatial_window_max_cells',
  'tablock', 'tablockx', 'updlock', 'xlock',
]);

/**
 * Whether the parenthesis at `index` holds hints, `FROM orders (NOLOCK)`, and
 * not the arguments of a function: `FROM lines_of(index)` has a column there.
 */
const hasHints = (tokens: readonly string[], index: number): boolean => {
  const hint = wordAt(tokens, index + 1);
  const next = tokens[index + 2];
  if (tokens[index] !== '(' || !TABLE_HINTS.has(hint)) return false;
  return hint === 'index' ? next === '(' || next === '=' : next !== '.';
};

/** `FROM (VALUES …)` and `FROM VALUES (…)` are rows written out; `FROM values v` is a table. */
const areRows = (tokens: readonly string[], index: number): boolean => {
  if (wordAt(tokens, index) !== 'values') return false;
  if (tokens[index + 1] === '(') return !hasHints(tokens, index + 1);
  return tokens[index - 1] === '(' && (!isName(tokens[index + 1]) || wordAt(tokens, index + 1) === 'row');
};

/** A sign that makes what stands before it a value: `SETTINGS a = 1, b = 2`. */
const OPERATOR = /^[=<>+*/|-]/;

const takesRows = (clause: Clause): boolean => clause === 'from' || clause === 'join';

/** Where the name at `index` ends, its schemas included, or -1 when no table is named there. */
const nameEnd = (tokens: readonly string[], index: number, clause: Clause): number => {
  const first = tokens[index];
  if (!isName(first) || NEVER_A_TABLE.has(first.toLowerCase())) return -1;
  if (takesRows(clause) && areRows(tokens, index)) return -1;
  if (clause === 'update' && isPartOfUpdate(tokens, index)) return -1;
  let end = index + 1;
  while (tokens[end] === '.') {
    while (tokens[end] === '.') end += 1;
    if (!isName(tokens[end])) return -1;
    end += 1;
  }
  return end;
};

/** Words that may stand between a clause and its table: `FROM ONLY a`. */
const BEFORE_TABLE: Record<Clause, readonly string[]> = {
  from: ['only', 'lateral'],
  join: ['only', 'lateral'],
  insert: ['table'],
  update: ['only', 'low_priority', 'ignore'],
  truncate: ['table', 'only'],
};

/** What an `INSERT INTO` goes on with after its table, which has no other name there. */
const AFTER_INSERTED: ReadonlySet<string> = new Set(['values', 'value', 'default', 'set', 'returning', 'output', 'overriding']);

/** What a statement goes on with after a table it reads or updates: `FROM only ORDER BY x`. */
const AFTER_TABLE: ReadonlySet<string> = new Set([
  'using', 'union', 'except', 'intersect', 'left', 'right', 'inner', 'full', 'cross', 'natural', 'group', 'order',
  'having', 'limit', 'offset', 'fetch', 'window', 'for', 'returning',
]);

/**
 * Whether the word at `index` only introduces the table: `ONLY a`, `LATERAL
 * f(x)`, `TRUNCATE TABLE a`, `UPDATE IGNORE a`.
 *
 * A database that has the word there takes it for no table unless it is quoted,
 * so a name or a parenthesis after it is what the clause is about. With neither
 * it is the table itself, in a database that does not: `UPDATE ignore SET …`.
 */
const introducesTable = (tokens: readonly string[], index: number, clause: Clause): boolean => {
  const word = wordAt(tokens, index);
  if (!BEFORE_TABLE[clause].includes(word)) return false;
  // The parenthesis of `INSERT INTO table (x)` holds columns.
  if (tokens[index + 1] === '(') return ['only', 'lateral'].includes(word) && !hasHints(tokens, index + 1);
  if (nameEnd(tokens, index + 1, clause) === -1) return false;
  if (clause === 'truncate') return true;
  const goesOn = clause === 'insert' ? AFTER_INSERTED : AFTER_TABLE;
  return !goesOn.has(wordAt(tokens, index + 1));
};

/** Whether the name from `start` to `end` is a table, and not a function, a value or a field. */
const isTable = (tokens: readonly string[], start: number, end: number, clause: Clause): boolean => {
  const next = tokens[end] ?? '';
  if (tokens[start - 1] === ',') {
    if (OPERATOR.test(next)) return false;
    // `FROM orders o, o.items`: a list inside the row before it.
    if (end > start + 1 && tokens[start - 2] === tokens[start]) return false;
  }
  return next !== '(' || !takesRows(clause) || hasHints(tokens, end);
};

/** Notes in `scope` what the word at `index` says about the tables after it. */
const readWord = (scope: Scope, tokens: readonly string[], index: number): void => {
  const word = wordAt(tokens, index);
  const before = wordAt(tokens, index - 1);
  if (LIST_ENDS.has(word)) {
    scope.list = null;
    scope.deleting = false;
    if (UPDATE_ENDS.has(word)) scope.updated = null;
    if (word === 'select') scope.inFunction = false;
    return;
  }
  switch (word) {
    case 'from':
      if (scope.inFunction || isOtherFrom(tokens, index)) return;
      scope.wants = 'from';
      scope.list = null;
      scope.deleting = before === 'delete';
      return;
    case 'using':
      if (scope.deleting) scope.wants = 'from';
      scope.deleting = false;
      return;
    case 'join':
      // `USE INDEX FOR JOIN (…)` names an index.
      if (before !== 'for' || tokens[index + 1] !== '(') scope.wants = 'join';
      scope.deleting = false;
      return;
    case 'into':
      // `SELECT x FROM a INTO v1, v2`: variables.
      scope.list = null;
      if (before === 'insert') scope.wants = 'insert';
      return;
    case 'lateral':
      // `FROM a LATERAL VIEW explode(x) t AS k, v`: columns.
      if (wordAt(tokens, index + 1) === 'view') scope.list = null;
      return;
    case 'update':
      if (isColumn(tokens, index)) return;
      scope.list = null;
      if (!isOtherUpdate(tokens, index)) scope.wants = 'update';
      return;
    case 'truncate':
      if (isColumn(tokens, index)) return;
      scope.list = null;
      scope.wants = 'truncate';
      return;
    default:
  }
};

/** The name a table that ends before `index` is given there: `orders o`, `orders AS o`. */
const aliasAt = (tokens: readonly string[], index: number): string => {
  const at = wordAt(tokens, index) === 'as' ? index + 1 : index;
  return bare(tokens[at] ?? '');
};

/**
 * Where a table that ends before `index` ends with the name it is given, when
 * that is sure to be one. A word after `AS` is, and one before a comma or a
 * `USING`, so that neither `orders AS update` nor `orders window, lines`
 * begins a clause.
 */
const aliasEnd = (tokens: readonly string[], index: number): number => {
  const word = wordAt(tokens, index);
  const next = wordAt(tokens, index + 1);
  if (word === 'as') return isName(next) ? index + 2 : index;
  if (!isName(word)) return index;
  // In `WHERE using = 1` it is a column.
  return next === ',' || (next === 'using' && word !== 'where') ? index + 1 : index;
};

/**
 * Every table that stands where a clause of the statement takes one, in the
 * order of the text, read once from its start to its end.
 *
 * A `FROM`, an `UPDATE` and a `TRUNCATE` take a list, which goes on after a
 * comma until another clause begins; what stands between two commas - an alias,
 * a sub-select, the condition of a join - is passed over.
 */
const tablesNamed = (tokens: readonly string[]): NamedTable[] => {
  const named: NamedTable[] = [];
  const local = commonTables(tokens);
  const note = (scope: Scope, clause: Clause, start: number, end: number): void => {
    const name = bare(tokens[end - 1] ?? '');
    const isQualified = end > start + 1;
    const isLocal = !isQualified && start > (local.get(name) ?? tokens.length);
    if (name === '' || isLocal) return;
    const reads = clause === 'join' || (clause === 'from' && !scope.deleting);
    const table = { name, clause, changed: !reads };
    named.push(table);
    if (clause === 'update') scope.updated = isQualified ? null : table;
    // `UPDATE o SET … FROM orders o` changes `orders`, and there is no `o`.
    else if (reads && scope.updated !== null && scope.updated.name === aliasAt(tokens, end)) {
      scope.updated.name = name;
      scope.updated = null;
    }
  };
  const outer: Scope[] = [];
  let scope = scopeWith(null, false);
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] ?? '';
    const wanted = scope.wants;
    if (wanted !== null && introducesTable(tokens, index, wanted)) {
      index += 1;
      continue;
    }
    scope.wants = null;
    const end = wanted === null ? -1 : nameEnd(tokens, index, wanted);
    if (wanted !== null && end !== -1) {
      if (isTable(tokens, index, end, wanted)) note(scope, wanted, index, end);
      if (wanted !== 'join' && wanted !== 'insert') scope.list = wanted;
      index = aliasEnd(tokens, end);
      continue;
    }
    if (token === '(') {
      const before = wordAt(tokens, index - 1);
      // `UPDATE ONLY (a)`, and not `UPDATE(a)`, which asks a trigger about a column.
      const grouped = wanted !== null && (takesRows(wanted) || before === 'only') ? wanted : null;
      if (grouped !== null && grouped !== 'join') scope.list = grouped;
      outer.push(scope);
      scope = scopeWith(grouped, FROM_FUNCTIONS.has(before));
    } else if (token === ')') scope = outer.pop() ?? scope;
    else if (token === ',') scope.wants = scope.list;
    // Not the field of `m.from`, but the clause of `SELECT ... FROM a`.
    else if (tokens[index - 1] !== '.' || tokens[index - 2] === '.') readWord(scope, tokens, index);
    index += 1;
  }
  return named;
};

/**
 * What a hole the source leaves in a statement is written as, once it is known
 * to hold a value.
 *
 * The placeholder every driver's own bindings use, and not a word: a table is
 * taken only where a name is written, so a `?` can never be read as one.
 */
export const SQL_VALUE_HOLE = '?';

/** Text that, written just before a hole, puts a value in it and never a name. */
const VALUE_AFTER = /(?:[=<>]|\blike|\bilike|\blimit|\boffset|\bvalues)\s*$/i;

/** A parenthesised list of values: `IN (…)`, `VALUES (…)`, `ANY (…)`, `ALL (…)`. */
const VALUE_LIST_OPENER = /\b(?:in|values|any|all)\s*$/i;

/**
 * The text before the innermost parenthesis still open at the end of `sql`,
 * ignoring any written inside a quoted string.
 */
const beforeOpenParenthesis = (sql: string): string | undefined => {
  const open: number[] = [];
  let quoted = false;
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    if (char === "'") quoted = !quoted;
    else if (quoted) continue;
    else if (char === '(') open.push(index);
    else if (char === ')') open.pop();
  }
  const last = open.at(-1);
  return last === undefined ? undefined : sql.slice(0, last);
};

/**
 * `sql` with a space for every comment that ends in it, and its quoted text
 * left alone. A comment still open at the end is left too: what comes next is
 * inside it, and not in the statement.
 */
const withoutComments = (sql: string): string =>
  sql.replace(ASIDES, (aside: string, _tag: string | undefined, offset: number) => {
    const isLine = aside.startsWith('--') && offset + aside.length < sql.length;
    const isBlock = /^\/\*[\s\S]*\*\/$/.test(aside);
    return isLine || isBlock ? ' ' : aside;
  });

/**
 * Whether a hole written after `before` can only hold a value.
 *
 * A statement built with a template is still readable when every substitution
 * is a value: `WHERE id = ${id}` touches the table it names whatever `id` is.
 * A substitution anywhere else - after `FROM`, after `WHERE`, a whole clause, a
 * sub-select in parentheses - may name a table or hide one, and the statement is
 * then as unread as one built from nothing. So the positions are few and each is
 * one no name can stand in: inside a quoted string, after a comparison, after
 * `LIKE`, `LIMIT` or `OFFSET`, the rows after `VALUES`, and as an item of an
 * `IN (…)` or `VALUES (…)` list. Deliberately shallow, like everything else here: a value this does not
 * recognise costs a statement its tables, never gives it a wrong one.
 *
 * Comments go first: the apostrophe of `-- don't` opens no text (R251).
 */
export const isValuePosition = (before: string): boolean => {
  const written = withoutComments(before);
  if ((written.match(/'/g)?.length ?? 0) % 2 === 1) return true;
  if (VALUE_AFTER.test(written)) return true;
  if (!/[(,]\s*$/.test(written)) return false;
  const opener = beforeOpenParenthesis(written);
  return opener !== undefined && VALUE_LIST_OPENER.test(opener);
};

/**
 * Tables a statement names: those it reads from first, then those it joins,
 * inserts into, updates and empties, each in the order they appear.
 *
 * Of a statement that writes or deletes, the tables it changes come before all
 * of them. The first one is what a query is said to be on, and `INSERT INTO a
 * SELECT … FROM b` is on `a` (R251).
 *
 * Names introduced by a `WITH` clause are excluded: they exist only for the
 * duration of the query, and reporting one as a table would invent a store that
 * is not there.
 */
export const sqlTables = (sql: string): string[] => {
  const operation = sqlOperation(sql);
  const changes = operation === 'write' || operation === 'delete';
  const readings = readingsOf(sql).map((text) => {
    const named = tablesNamed(text.match(TOKEN) ?? []);
    const changed = changes ? named.filter((table) => table.changed) : [];
    const listed = CLAUSES.flatMap((clause) => named.filter((table) => table.clause === clause));
    return new Set([...changed, ...listed].map((table) => table.name));
  });
  // A name that only one reading finds may be a word of a quoted text.
  return [...(readings[0] ?? [])].filter((name) => readings.every((reading) => reading.has(name)));
};

/**
 * A statement that handles many rows in one round trip (P89): a list handed
 * in with `IN (`, `ANY(` or `UNNEST(`, or an insert of several rows at once.
 * A loop around one is the chunking around a batch, not an N+1.
 */
const BATCH_SHAPES: readonly RegExp[] = [
  /\bin\s*\(/i,
  /\bany\s*\(/i,
  /\bunnest\s*\(/i,
  /\bvalues\s*\([^()]*\)\s*,\s*\(/i,
];

export const sqlIsBatch = (sql: string): boolean => BATCH_SHAPES.some((shape) => shape.test(sql));

/** A test after another one in a `WHERE`: `AND status = `. */
const FURTHER_TEST = /\band\s+[\w."]+\s*(?:=|<>|!=|\bis\b|\bin\b)/i;

/**
 * An update that changes a row only in the state it expects (P89): its
 * `WHERE` tests a column besides the one that picks the row, or it hands the
 * row back with `RETURNING` to say whether it moved. A compare-and-set has no
 * batch form, so running one per item is per item on purpose.
 */
export const sqlIsConditional = (sql: string): boolean => {
  if (!/^\s*update\b/i.test(sql)) return false;
  // The first `WHERE` only: a text of nothing but them is still read in one go.
  const where = sql.search(/\bwhere\b/i);
  return (where !== -1 && FURTHER_TEST.test(sql.slice(where))) || /\breturning\b/i.test(sql);
};
