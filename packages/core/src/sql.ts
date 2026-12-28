import type { DbOp } from './adapters/db.js';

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
  [/^\s*select\b/i, 'read'],
  // `INSERT OR REPLACE INTO`, `INSERT IGNORE INTO`: SQLite's and MySQL's own.
  [/^\s*insert\s+(?:(?:or\s+\w+|low_priority|delayed|high_priority|ignore)\s+){0,3}into\b/i, 'write'],
  [/^\s*replace\s+into\b/i, 'write'],
  // One that fills the table it makes, and not one that only lasts as long as the connection.
  [/^\s*create\s+(?:or\s+replace\s+)?(?:unlogged\s+|transient\s+)?table\b[^;]*?\bas\s*(?:\(\s*)?(?:select|with|table|values)\b/i, 'write'],
  [/^\s*update\b/i, 'write'],
  // `DELETE o FROM orders o JOIN …`, of MySQL and SQL Server.
  [/^\s*delete\s+(?:(?:low_priority|quick|ignore)\s+)*(?:top\s*\([^()]*\)\s*)?(?:[\w."`[\]]+(?:\.\*)?(?:\s*,\s*[\w."`[\]]+(?:\.\*)?)*\s+)?from\b/i, 'delete'],
  [/^\s*truncate\b/i, 'delete'],
];

/** What the statement after a `WITH` does, by the word it opens with. */
const OP_OF_VERB: ReadonlyMap<string, DbOp> = new Map([
  ['select', 'read'],
  ['insert', 'write'],
  ['replace', 'write'],
  ['merge', 'write'],
  ['update', 'write'],
  ['delete', 'delete'],
]);

/**
 * What a statement that opens with `WITH` does: `WITH q AS (…) INSERT INTO a
 * SELECT …` writes (R253), whatever is inside the parentheses.
 */
const operationAfterWith = (sql: string): DbOp | null => {
  const tokens = readingsOf(sql)[0]?.match(TOKEN) ?? [];
  let depth = 0;
  for (let index = 1; index < tokens.length; index += 1) {
    if (tokens[index] === '(') depth += 1;
    if (tokens[index] === ')') depth -= 1;
    const op = depth === 0 ? OP_OF_VERB.get(wordAt(tokens, index)) : undefined;
    // Behind the last definition: any other word may be the name of one.
    if (op !== undefined && (op === 'read' || tokens[index - 1] === ')')) return op;
  }
  return null;
};

/** Whether a text that opens with the word `merge` is that statement: `Merge an ordered list` is not. */
const opensMerge = (sql: string): boolean => {
  const tokens = readingsOf(sql)[0]?.match(TOKEN) ?? [];
  return mergedAt(tokens, 0, lastMatched(tokens)) !== undefined;
};

export const sqlOperation = (sql: string): DbOp | null => {
  if (/^\s*with\b/i.test(sql)) return operationAfterWith(sql);
  if (/^\s*merge\b/i.test(sql)) return opensMerge(sql) ? 'write' : null;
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

const BEFORE_COMMON_TABLE: ReadonlySet<string> = new Set(['with', 'recursive', ',']);

/** A name of a `WITH`, and where in the text it stands for its definition. */
interface CommonTable {
  name: string;
  /** The parentheses of the definition. */
  opens: number;
  closes: number;
  visibleFrom: number;
  visibleTo: number;
}

/** What is between two parentheses, or outside all of them. */
interface Level {
  /** The name this is the definition of. */
  defines?: CommonTable | undefined;
  /** The `WITH` of the statement that is read, and the names it introduced. */
  clause?: { at: number; isRecursive: boolean } | undefined;
  names: CommonTable[];
}

/**
 * Names introduced by a `WITH` clause, in the order of their definitions. They
 * are query-local, not tables.
 *
 * Each counts for its own statement only: up to the `;` after it, or to the end
 * of the parentheses its `WITH` stands in.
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
const commonTables = (tokens: readonly string[]): CommonTable[] => {
  const found: CommonTable[] = [];
  if (!tokens.some((token) => token.toLowerCase() === 'with')) return found;
  const definitions = new Map<number, CommonTable>();
  const outer: Level[] = [];
  let level: Level = { names: [] };
  const endStatement = (at: number): void => {
    for (const each of level.names) each.visibleTo = at;
    level.names = [];
    level.clause = undefined;
  };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    const word = token.toLowerCase();
    if (word === '(') {
      outer.push(level);
      level = { defines: definitions.get(index), names: [] };
    } else if (word === ')') {
      endStatement(index);
      if (level.defines !== undefined) {
        level.defines.closes = index;
        level.defines.visibleFrom = Math.min(level.defines.visibleFrom, index);
      }
      level = outer.pop() ?? level;
    } else if (word === ';') endStatement(index);
    else if (word === 'union' && level.defines !== undefined) level.defines.visibleFrom = Math.min(level.defines.visibleFrom, index);
    const { clause } = level;
    if (clause !== undefined && isName(token) && BEFORE_COMMON_TABLE.has(wordAt(tokens, index - 1))) {
      const opens = definitionOf(tokens, index);
      if (opens !== undefined) {
        const visibleFrom = clause.isRecursive ? clause.at : tokens.length;
        const table: CommonTable = { name: bare(token), opens, closes: tokens.length, visibleFrom, visibleTo: tokens.length };
        found.push(table);
        level.names.push(table);
        definitions.set(opens, table);
        continue;
      }
    }
    if (word === 'with') level.clause = { at: index, isRecursive: wordAt(tokens, index + 1) === 'recursive' };
  }
  return found;
};

/**
 * What a name stands for at a place, asked from the start of the text to its
 * end. Where several `WITH` introduce it, that is the last to become visible.
 */
const commonTableAt = (tokens: readonly string[]): ((name: string, at: number) => CommonTable | undefined) => {
  const coming = new Map<string, CommonTable[]>();
  // The next one to come is the last of its list.
  for (const table of commonTables(tokens).sort((left, right) => right.visibleFrom - left.visibleFrom)) {
    const same = coming.get(table.name);
    if (same === undefined) coming.set(table.name, [table]);
    else same.push(table);
  }
  const visible = new Map<string, CommonTable[]>();
  return (name, at) => {
    const next = coming.get(name);
    if (next === undefined) return undefined;
    const known = visible.get(name) ?? [];
    visible.set(name, known);
    const leave = (to: number): void => {
      while ((known.at(-1)?.visibleTo ?? Infinity) <= to) known.pop();
    };
    for (let table = next.at(-1); table !== undefined && table.visibleFrom < at; table = next.at(-1)) {
      next.pop();
      leave(table.visibleFrom);
      known.push(table);
    }
    leave(at);
    return known.at(-1);
  };
};

/** The clauses that name a table, in the order their tables are listed. */
const CLAUSES = ['from', 'join', 'insert', 'update', 'truncate'] as const;

type Clause = (typeof CLAUSES)[number];

/** A table where a clause names it, and what is done to it there. */
interface NamedTable {
  name: string;
  clause: Clause;
  /** `null` where the statement only describes another: `EXPLAIN UPDATE a …`, `CREATE TRIGGER …`. */
  op: DbOp | null;
  /** Where it is named. */
  at: number;
  /** Named again for what is changed, and not read beside it: `UPDATE o SET … FROM orders o`. */
  isTarget?: true;
}

/** A table an `UPDATE` names before its `SET`, by the name its columns are written with. */
interface Candidate {
  table: NamedTable;
  calledBy: string;
}

/** What an `UPDATE` or a `DELETE` names before its `FROM`: a table, or what the `FROM` calls one. */
interface Target {
  table: NamedTable;
  isQualified: boolean;
  /** Listed before the `FROM` of a `DELETE`, which has to name it again: `DELETE orders FROM orders o`. */
  isListed: boolean;
  /** The table of that name in the `FROM`, unless another one there is called so. */
  byName?: NamedTable;
}

/** What is known inside one pair of parentheses, or outside them all. */
interface Scope {
  /** The clause whose table should be written next. */
  wants: Clause | null;
  /** The clause a comma goes on with: `FROM a, b`. */
  list: Clause | null;
  /** In the arguments of a function that has a `FROM` of its own. */
  inFunction: boolean;
  /** In the tables of a `DELETE FROM` or a `MERGE`, which may go on with `USING`. */
  deleting: boolean;
  /** Where the `FROM` of a `DELETE` stands: `DELETE TOP (5) FROM a`. */
  deletesAt: number;
  /** Between a `SELECT` and its `FROM`, where a word is a column. */
  selecting: boolean;
  /** What the `UPDATE` or `DELETE` of this statement names, which its `FROM` may turn out to call an alias. */
  targets: Map<string, Target>;
  /** What the `UPDATE` names so far; its `SET` says which of them it changes. */
  candidates: Candidate[] | null;
}

const scopeWith = (wants: Clause | null, inFunction: boolean, deleting = false): Scope => ({
  wants,
  list: null,
  inFunction,
  deleting,
  deletesAt: -1,
  selecting: false,
  targets: new Map(),
  candidates: null,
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

/** Words that may stand between `INSERT` and `INTO`. */
const IN_INSERT: ReadonlySet<string> = new Set([
  'or', 'replace', 'ignore', 'abort', 'fail', 'rollback', 'low_priority', 'delayed', 'high_priority',
]);

/** What a statement may begin after, inside a text or another statement. */
const BEFORE_STATEMENT: ReadonlySet<string> = new Set(['', ';', '(', ')', 'begin', 'then', 'else', 'do']);

const mayBegin = (tokens: readonly string[], index: number): boolean => BEFORE_STATEMENT.has(wordAt(tokens, index - 1));

/** Whether the `INTO` at `index` is of an `INSERT` or a `REPLACE`, and not of a `SELECT`. */
const isInserted = (tokens: readonly string[], index: number): boolean => {
  if (wordAt(tokens, index - 1) === 'replace' && mayBegin(tokens, index - 1)) return true;
  let at = index - 1;
  while (at > index - 5 && IN_INSERT.has(wordAt(tokens, at))) at -= 1;
  return wordAt(tokens, at) === 'insert';
};

/** Where the last `WHEN MATCHED` or `WHEN NOT MATCHED` of a text stands, which every `MERGE` has. */
const lastMatched = (tokens: readonly string[]): number =>
  tokens.findLastIndex((_token, at) => wordAt(tokens, at) === 'matched' && ['when', 'not'].includes(wordAt(tokens, at - 1)));

/** How far the hints of a `MERGE`'s table are followed. */
const MOST_OF_HINTS = 100;

/** Where the parentheses that open at `index` end, or `index` when none do. */
const pastHints = (tokens: readonly string[], index: number): number => {
  let depth = 0;
  for (let at = index; at < Math.min(tokens.length, index + MOST_OF_HINTS); at += 1) {
    if (tokens[at] === '(') depth += 1;
    if (tokens[at] === ')') depth -= 1;
    if (depth === 0) return at === index ? index : at + 1;
  }
  return index;
};

/**
 * Where the table that the `MERGE` at `index` changes is named: `MERGE TOP (5)
 * INTO a t USING …`. Nothing when it is no such statement, which has a `USING`
 * right behind its table, and a `WHEN MATCHED` (`matched`) where it has no
 * `INTO`: `Merge lines using a key` is a sentence.
 */
const mergedAt = (tokens: readonly string[], index: number, matched: number): number | undefined => {
  let start = index + 1;
  if (wordAt(tokens, start) === 'top') {
    const past = pastHints(tokens, start + 1);
    if (past > start + 1) start = wordAt(tokens, past) === 'percent' ? past + 1 : past;
  }
  const hasInto = wordAt(tokens, start) === 'into';
  if (hasInto) start += 1;
  if (wordAt(tokens, start) === 'only' && isName(tokens[start + 1]) && !['as', 'using'].includes(wordAt(tokens, start + 1))) start += 1;
  // A table the source leaves open is still one that is written: `MERGE INTO ${name}`.
  let at = nameEnd(tokens, start, 'insert');
  if (at === -1 && tokens[start] !== SQL_VALUE_HOLE) return undefined;
  if (at === -1) at = start;
  while (tokens[at] === SQL_VALUE_HOLE || tokens[at] === '.' || tokens[at - 1] === '.') at += 1;
  if (['with', 'partition'].includes(wordAt(tokens, at))) at = pastHints(tokens, at + 1);
  if (wordAt(tokens, at) === 'as') at += 2;
  else if (wordAt(tokens, at) !== 'using' && isName(tokens[at])) at += 1;
  if (wordAt(tokens, at) !== 'using') return undefined;
  return hasInto || matched > at ? start : undefined;
};

const BEFORE_DELETED: ReadonlySet<string> = new Set(['low_priority', 'quick', 'ignore']);

/**
 * What the `DELETE` at `index` says before its `FROM`: the names it deletes
 * from when it lists them, `DELETE o, l FROM orders o JOIN lines l`, and where
 * the `FROM` is. Nothing when it has none, as in `ON DELETE CASCADE`.
 */
const deletedAt = (tokens: readonly string[], index: number): { names: number[]; from: number } | undefined => {
  let at = index + 1;
  while (BEFORE_DELETED.has(wordAt(tokens, at))) at += 1;
  if (wordAt(tokens, at) === 'top' && tokens[at + 1] === '(' && tokens[at + 3] === ')') at += 4;
  const names: number[] = [];
  while (wordAt(tokens, at) !== 'from') {
    if (!isName(tokens[at])) return undefined;
    while (tokens[at + 1] === '.' && isName(tokens[at + 2])) at += 2;
    names.push(at);
    at += tokens[at + 1] === '.' && tokens[at + 2] === '*' ? 3 : 1;
    if (tokens[at] === ',') at += 1;
    else if (wordAt(tokens, at) !== 'from') return undefined;
  }
  return { names, from: at };
};

/** How far a `CREATE TABLE` is followed to its `AS`. */
const MOST_OF_A_TABLE = 500;

/**
 * The name of the table the `CREATE` at `index` makes and fills, `CREATE TABLE
 * a AS SELECT …`, from its start to its end. A temporary one is gone with the
 * connection, and is no table of the service.
 */
const filledAt = (tokens: readonly string[], index: number): { start: number; end: number } | undefined => {
  let start = index + 1;
  while (['or', 'replace', 'unlogged', 'transient'].includes(wordAt(tokens, start))) start += 1;
  if (wordAt(tokens, start) !== 'table') return undefined;
  start += 1;
  if (wordAt(tokens, start) === 'if' && wordAt(tokens, start + 2) === 'exists') start += 3;
  const end = nameEnd(tokens, start, 'insert');
  if (end === -1) return undefined;
  let depth = 0;
  for (let at = end; at < Math.min(tokens.length, end + MOST_OF_A_TABLE); at += 1) {
    if (tokens[at] === '(') depth += 1;
    if (tokens[at] === ')') depth -= 1;
    if (tokens[at] === ';') return undefined;
    if (depth !== 0 || wordAt(tokens, at) !== 'as') continue;
    const first = tokens[at + 1] === '(' ? at + 2 : at + 1;
    return ['select', 'with', 'table', 'values'].includes(wordAt(tokens, first)) ? { start, end } : undefined;
  }
  return undefined;
};

/** Words after which an `UPDATE` sets no more columns. */
const AFTER_SET: ReadonlySet<string> = new Set([';', 'where', 'from', 'returning', 'output', 'order', 'limit', 'update', 'select']);

/**
 * What the columns set after the `SET` at `index` are written with: `o` and
 * `l` of `SET o.x = 1, l.y = 2`. Nothing when one is written alone.
 */
const setOn = (tokens: readonly string[], index: number): Set<string> | undefined => {
  const found = new Set<string>();
  let depth = 0;
  for (let at = index + 1; at < tokens.length && depth >= 0; at += 1) {
    if (tokens[at] === '(') depth += 1;
    if (tokens[at] === ')') depth -= 1;
    if (depth !== 0) continue;
    if (AFTER_SET.has(wordAt(tokens, at)) && tokens[at - 1] !== '.') break;
    if (at > index + 1 && tokens[at - 1] !== ',') continue;
    let last = at;
    while (tokens[last + 1] === '.' && tokens[last + 3] === '.') last += 2;
    if (tokens[last + 1] !== '.') return undefined;
    found.add(bare(tokens[last] ?? ''));
  }
  return found;
};

/**
 * Says which of the tables before a `SET` it changes: `UPDATE a JOIN b ON …
 * SET b.x = a.x` changes `b` and reads `a`. Where the columns do not say, the
 * ones after `UPDATE` are changed and the joined ones read.
 */
const settle = (candidates: readonly Candidate[], tokens: readonly string[], index: number): void => {
  if (candidates.length < 2) return;
  const set = setOn(tokens, index);
  const names = new Set(candidates.map((each) => each.calledBy));
  if (set === undefined || ![...set].every((name) => names.has(name))) return;
  for (const { table, calledBy } of candidates) table.op = set.has(calledBy) ? 'write' : 'read';
};

/** Notes in `scope` what the word at `index` says about the tables after it. */
const readWord = (scope: Scope, tokens: readonly string[], index: number): void => {
  const word = wordAt(tokens, index);
  const before = wordAt(tokens, index - 1);
  if (LIST_ENDS.has(word)) {
    if (word === 'set' && scope.candidates !== null) settle(scope.candidates, tokens, index);
    scope.candidates = null;
    scope.list = null;
    scope.deleting = false;
    if (UPDATE_ENDS.has(word)) scope.targets.clear();
    if (word === 'select') {
      scope.inFunction = false;
      scope.selecting = true;
    }
    return;
  }
  switch (word) {
    case 'from':
      if (scope.inFunction || isOtherFrom(tokens, index)) return;
      scope.wants = 'from';
      scope.list = null;
      scope.deleting = index === scope.deletesAt;
      scope.selecting = false;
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
      if (isInserted(tokens, index)) scope.wants = 'insert';
      return;
    case 'lateral':
      // `FROM a LATERAL VIEW explode(x) t AS k, v`: columns.
      if (wordAt(tokens, index + 1) === 'view') scope.list = null;
      return;
    case 'update':
      if (isColumn(tokens, index)) return;
      scope.list = null;
      if (isOtherUpdate(tokens, index)) return;
      scope.wants = 'update';
      scope.candidates = [];
      return;
    case 'truncate':
      if (isColumn(tokens, index)) return;
      scope.list = null;
      scope.wants = 'truncate';
      return;
    default:
  }
};

/** Words that go on after a table and are no name of it, beside those that go on with the statement. */
const NO_ALIAS: ReadonlySet<string> = new Set(['set', 'values', 'output', 'when', 'use', 'force', 'option', 'tablesample']);

/** The name a table that ends before `index` is given there, `orders o`, `orders AS o`, if it is. */
const aliasAt = (tokens: readonly string[], index: number): string | undefined => {
  const word = wordAt(tokens, index);
  if (word === 'as') return bare(tokens[index + 1] ?? '');
  const isAlias = isName(word) && !NEVER_A_TABLE.has(word) && !AFTER_TABLE.has(word) && !NO_ALIAS.has(word);
  return isAlias ? bare(word) : undefined;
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
  const commonAt = commonTableAt(tokens);
  /** The names of a `WITH` that are changed. */
  const through = new Map<CommonTable, DbOp>();
  let isDescribed = false;
  let isBody = false;
  const opOf = (scope: Scope, clause: Clause): DbOp => {
    if (clause === 'join' || (clause === 'from' && !scope.deleting)) return 'read';
    return clause === 'from' || clause === 'truncate' ? 'delete' : 'write';
  };
  /** `UPDATE o SET … FROM orders o` changes `orders`, and there is no `o`. */
  const markTarget = (scope: Scope, table: NamedTable, alias: string | undefined): void => {
    const called = scope.targets.get(alias ?? table.name);
    if (called !== undefined && (alias === undefined || !called.isQualified)) {
      called.table.name = table.name;
      if (called.byName !== undefined) delete called.byName.isTarget;
      table.isTarget = true;
      scope.targets.delete(alias ?? table.name);
      return;
    }
    const listed = scope.targets.get(table.name);
    if (listed === undefined || !listed.isListed || listed.byName !== undefined) return;
    listed.byName = table;
    table.isTarget = true;
  };
  const note = (scope: Scope, clause: Clause, start: number, end: number): void => {
    const name = bare(tokens[end - 1] ?? '');
    if (name === '') return;
    const isQualified = end > start + 1;
    const common = isQualified || clause === 'insert' ? undefined : commonAt(name, start);
    const op = opOf(scope, clause);
    if (common !== undefined) {
      // `WITH old AS (SELECT … FROM orders) DELETE FROM old`, of SQL Server, deletes from `orders`.
      if (op !== 'read' && !isDescribed) through.set(common, op);
      return;
    }
    const table: NamedTable = { name, clause, op: isDescribed ? null : op, at: start };
    const alias = aliasAt(tokens, end);
    if (op === 'read') markTarget(scope, table, alias);
    named.push(table);
    // One that is given a name here is the table: `DELETE FROM a AS b USING b AS a`.
    const isChangedHere = clause === 'update' || (clause === 'from' && op === 'delete');
    if (isChangedHere && alias === undefined) scope.targets.set(name, { table, isQualified, isListed: false });
    if (!isDescribed && (clause === 'update' || clause === 'join')) scope.candidates?.push({ table, calledBy: alias ?? name });
  };
  /** The statements themselves, and not a word in one of them. */
  const begin = (at: number): void => {
    if (isBody) return;
    isDescribed = DESCRIBES.has(wordAt(tokens, at));
    const filled = wordAt(tokens, at) === 'create' ? filledAt(tokens, at) : undefined;
    if (filled === undefined) return;
    isDescribed = false;
    note(scope, 'insert', filled.start, filled.end);
  };
  const deletes = (at: number): void => {
    const found = scope.selecting || isColumn(tokens, at) ? undefined : deletedAt(tokens, at);
    if (found === undefined) return;
    if (found.names.length === 0) scope.deletesAt = found.from;
    for (const each of found.names) {
      const name = bare(tokens[each] ?? '');
      const isQualified = tokens[each - 1] === '.';
      const table: NamedTable = { name, clause: 'from', op: isDescribed ? null : 'delete', at: each };
      named.push(table);
      scope.targets.set(name, { table, isQualified, isListed: true });
    }
  };
  const matched = lastMatched(tokens);
  /** Goes on to the table a `MERGE` changes, whose `USING` is still to come as that of a `DELETE` is. */
  const merges = (at: number): number => {
    const start = mergedAt(tokens, at, matched);
    if (start === undefined) return at;
    scope.wants = 'insert';
    scope.deleting = true;
    return start - 1;
  };
  const outer: Scope[] = [];
  let scope = scopeWith(null, false);
  let index = 0;
  begin(0);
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
      scope = scopeWith(grouped, FROM_FUNCTIONS.has(before), grouped === 'from' && scope.deleting);
    } else if (token === ')') scope = outer.pop() ?? scope;
    else if (token === ',') scope.wants = scope.list;
    // Not the field of `m.from`, but the clause of `SELECT ... FROM a`.
    else if (tokens[index - 1] !== '.' || tokens[index - 2] === '.') {
      const word = token.toLowerCase();
      readWord(scope, tokens, index);
      if (word === 'delete') deletes(index);
      // What follows is the body of a function or a trigger, to its end.
      if (word === 'begin' && isDescribed) isBody = true;
      if (word === ';' && outer.length === 0) begin(index + 1);
      if (word === 'merge') index = merges(index);
    }
    index += 1;
  }
  // The first table read in each of those definitions, found in one pass.
  const read = named.filter((table) => table.op === 'read');
  let at = 0;
  for (const [{ opens, closes }, op] of [...through].sort(([left], [right]) => left.opens - right.opens)) {
    while (at < read.length && (read[at]?.at ?? 0) < opens) at += 1;
    const table = read[at];
    if (table !== undefined && table.at < closes) table.op = op;
  }
  return named;
};

/** Statements that say what another would do, and run nothing themselves. */
const DESCRIBES: ReadonlySet<string> = new Set(['explain', 'create', 'alter', 'declare', 'prepare', 'comment']);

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
  const named = tablesOf(sql);
  const changed = operation === 'write' || operation === 'delete' ? named.filter(isChanged) : [];
  return namesOf([...changed, ...byClause(named)]);
};

const isChanged = (table: NamedTable): boolean => table.op === 'write' || table.op === 'delete';

const byClause = (named: readonly NamedTable[]): NamedTable[] =>
  CLAUSES.flatMap((clause) => named.filter((table) => table.clause === clause));

const namesOf = (named: readonly NamedTable[]): string[] => [...new Set(named.map((table) => table.name))];

/** The tables a text names in every way it can be read: one that only one of them finds may be a word of a quoted text. */
const tablesOf = (sql: string): NamedTable[] => {
  const readings = readingsOf(sql).map((text) => tablesNamed(text.match(TOKEN) ?? []));
  const names = readings.map((reading) => new Set(reading.map((table) => table.name)));
  return (readings[0] ?? []).filter((table) => names.every((each) => each.has(table.name)));
};

/** One thing a text does to the database, and the tables it does it to. */
export interface SqlQuery {
  op: DbOp | null;
  tables: string[];
}

/** What a text does beside what it is, in the order it is told. */
const OPS: readonly (DbOp | null)[] = ['write', 'delete', 'read', null];

/**
 * What a text does to each of its tables (R253): `INSERT INTO a SELECT … FROM
 * b` writes `a` and reads `b`, which are two queries and not one that writes
 * both. What the text opens with is the first, and a text that does one thing
 * is one query, on the tables `sqlTables` gives.
 *
 * A table that is changed and read, `INSERT INTO a SELECT … FROM a`, is in
 * both; one named again only to be changed, `UPDATE o SET … FROM orders o`, is
 * not.
 *
 * What is only read by a text whose own operation is not known, `/* x *\/
 * SELECT … FROM a`, stays with that: nothing says more about it here.
 */
export const sqlQueries = (sql: string): SqlQuery[] => {
  const own = sqlOperation(sql);
  const named = tablesOf(sql);
  const changes = named.filter(isChanged);
  if (changes.length === 0 && own !== 'write' && own !== 'delete') return [{ op: own, tables: sqlTables(sql) }];
  const tablesBy = (op: DbOp | null): string[] =>
    namesOf(op === 'write' || op === 'delete' ? changes.filter((table) => table.op === op) : byClause(named).filter((table) => table.op === op && table.isTarget !== true));
  const queries = OPS.map((op) => ({ op, tables: tablesBy(op) })).filter((query) => query.tables.length > 0);
  const first = queries.filter((query) => query.op === own);
  // A change whose table was not read is still one, on no table that is known.
  if (first.length === 0 && changes.length === 0) first.push({ op: own, tables: [] });
  return [...first, ...queries.filter((query) => query.op !== own)];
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
