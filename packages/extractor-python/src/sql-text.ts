/**
 * What a statement written as SQL does, and to which tables (P441).
 *
 * The core's reading of SQL says it. Here is only what is asked of it: where a
 * statement begins, which tables are the database's own, and what is said of
 * one that has no answer.
 */
import { isValuePosition, SQL_VALUE_HOLE, sqlOperation, sqlQueries, type DbOp } from '@flowatlas/core';
import { joinedParts, partsOf, type Thing } from './settings.js';

/** One thing a text does, and the tables it does it to. */
export interface Asked {
  readonly op: DbOp;
  readonly tables: readonly string[];
}

export type SqlReading =
  /** `beside` is what it does besides (R253): `INSERT INTO a SELECT … FROM b` reads `b`. */
  | ({ readonly is: 'read'; readonly beside: readonly Asked[] } & Asked)
  /** No statement, or one on no table: `SELECT 1`, `created_at DESC`, `CREATE TABLE …`. */
  | { readonly is: 'nothing' }
  | { readonly is: 'unread'; readonly reason: 'sql-parse-failed' | 'unknown-db-operation'; readonly why: string; /** Whether as much as is known of it begins as a statement does. */ readonly isStatement: boolean };

const NOTHING: SqlReading = { is: 'nothing' };

/** What a database says of itself, which is no table of the service. */
const OF_DATABASE = /(?:\b(?:from|join)\s+|,\s*)(?:(?:information_schema|pg_catalog)\.\w+|pg_\w+|sqlite_(?:master|schema|sequence|temp_master))\b(?!\s*[.(])/gi;
/** What may stand before the first word of a statement: parentheses and comments. */
const BEFORE = /^(?:[\s(]|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/;
/** Statements that change what is in a table and that the core has no verb for; a `MERGE` is one where it could not be read. */
const UNKNOWN = /^(?:merge|upsert|copy|call|exec|execute|load)\b/i;

/** The statement from its first word on, with the tables of the database written as functions, which are no tables. */
const alone = (sql: string): string => sql.replace(OF_DATABASE, '$&()').replace(BEFORE, '');

/** What a statement says, once it is known word for word. */
export const sqlOf = (sql: string): SqlReading => {
  const text = alone(sql);
  const unknown = (why: string): SqlReading => ({ is: 'unread', reason: 'unknown-db-operation', why, isStatement: true });
  if (UNKNOWN.test(text) && sqlOperation(text) === null) return unknown(`it begins with ${(/^\w+/.exec(text)?.[0] ?? '').toUpperCase()}, which is not read`);
  // `created_at from orders` is a part of a statement, and `EXPLAIN …` only describes one.
  const [first, ...beside] = sqlQueries(text).flatMap(({ op, tables }) => (op === null ? [] : [{ op, tables }]));
  if (first === undefined) return /^with\b/i.test(text) ? unknown('what its WITH leads to was not read') : NOTHING;
  if (first.tables.length > 0) return { is: 'read', ...first, beside };
  return first.op === 'read' ? NOTHING : unknown('the table it changes was not read');
};

const BEGINS = /^[\s(]*(?:select|insert|update|delete|with|truncate|merge|replace)\s/i;

/** The same of a thing that is text, where it may have holes: one that can only be a value does not matter. */
export const sqlIn = (thing: Thing): SqlReading => {
  if (thing.is !== 'value') return { is: 'unread', reason: 'sql-parse-failed', why: (thing.is === 'unread' ? thing.why : undefined) ?? 'its text is not written here', isStatement: false };
  let text = '';
  for (const part of joinedParts(partsOf(thing))) {
    if (part.is === 'text') text += part.text;
    else if (isValuePosition(text)) text += SQL_VALUE_HOLE;
    else return { is: 'unread', reason: 'sql-parse-failed', why: 'a part of its text that may name a table is put in as the program runs', isStatement: BEGINS.test(text) };
  }
  return sqlOf(text);
};
