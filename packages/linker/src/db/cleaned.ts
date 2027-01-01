import type Database from 'better-sqlite3';
import { writtenWithoutCredentials } from '@flowatlas/core';
import { graphInMemory, type StoredGraph } from './writer.js';

/** What the `meta` table keeps as JSON, and so has texts of a graph in it. */
const KEPT_AS_JSON = new Set(['services', 'link_report', 'setting_names']);

export interface StoredWhole {
  graph: StoredGraph;
  meta: ReadonlyArray<{ key: string; value: string }>;
}

/**
 * A database of an earlier version without the passwords and tokens it kept
 * (R249), in memory; `undefined` where it kept none, and is read as it is.
 *
 * All of it at once and not each row as it is read: a password may stand in an
 * id, and what the reader is shown has to be what it can ask for next, by every
 * edge that names it.
 */
export const cleanedDatabase = ({ graph, meta }: StoredWhole): Database.Database | undefined => {
  const clean = writtenWithoutCredentials(graph);
  let isSame = clean === graph;
  const said = meta.map((row) => {
    if (!KEPT_AS_JSON.has(row.key)) return row;
    const value: unknown = JSON.parse(row.value);
    const without = writtenWithoutCredentials(value);
    if (without === value) return row;
    isSame = false;
    return { key: row.key, value: JSON.stringify(without) };
  });
  return isSame ? undefined : graphInMemory(clean, said);
};
