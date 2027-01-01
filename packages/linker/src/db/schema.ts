import { WORDS_SQL } from './words.js';

/**
 * The shape of a graph database, as one string.
 *
 * It lived in a `schema.sql` the writer read from beside itself, which stopped
 * being true the moment the command was compiled into a single file: there was
 * no "beside itself" any more. Generating this from the `.sql` would only move
 * the problem to whether the generated copy is current, which is the bug this
 * project has spent a day removing in three other places. So the SQL lives
 * here, in the one place that is always shipped with the code that runs it.
 */
/**
 * Version of the database's own layout, beside the graph's `SCHEMA_VERSION`:
 * kept in `meta` as `db_format_version`, absent (1) from a database written
 * before it was. Bump it when a table gains or loses a column a reader asks
 * for; a reader says what an older layout lacks rather than refusing it.
 *
 * 2 stores each row's kind and a finding's risk on `unresolved` (P208).
 * 3 stores every name's words in `words`, an FTS5 table (P383); a reader of an
 * older database indexes them in memory on its first search.
 * 4 stores the parameters of a generic in `types.type_params` (R244), and
 * holds no password: a reader cleans what an older one kept (R249).
 */
export const GRAPH_DB_FORMAT_VERSION = 4;

export const SCHEMA_SQL = `-- Projection of the project graph, rebuilt from scratch on every build.
-- The JSON graph stays the canonical artefact; this exists so that questions
-- can be answered without loading the whole thing into memory.

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE nodes (
  id      TEXT PRIMARY KEY,
  type    TEXT NOT NULL,
  kind    TEXT,
  label   TEXT NOT NULL,
  service TEXT,                     -- NULL for what belongs to the whole project
  repo    TEXT,
  file    TEXT,
  line    INTEGER,
  col     INTEGER,
  meta    TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE edges (
  id         INTEGER PRIMARY KEY,
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL,
  type       TEXT NOT NULL,
  confidence TEXT NOT NULL,
  params     TEXT,
  returns    TEXT,
  file       TEXT,
  line       INTEGER,
  meta       TEXT NOT NULL DEFAULT '{}',
  UNIQUE (from_id, to_id, type)
);

CREATE TABLE types (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL,
  repo            TEXT,
  declared_in     TEXT,
  structural_hash TEXT NOT NULL,
  fields          TEXT NOT NULL,
  -- The values an enum or a union allows. Without them a set of values read
  -- back out of here is an empty set, and two enums that have drifted apart
  -- compare as though they agreed.
  members         TEXT NOT NULL DEFAULT '[]',
  meta            TEXT NOT NULL DEFAULT '{}',
  -- The names a generic is written with (R244). Without them a field of its
  -- parameter reads as a type of that name.
  type_params     TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE unresolved (
  id      INTEGER PRIMARY KEY,
  service TEXT,
  file    TEXT,
  line    INTEGER,
  reason  TEXT NOT NULL,
  level   TEXT NOT NULL DEFAULT 'action',
  sites   INTEGER NOT NULL DEFAULT 1,
  message TEXT NOT NULL,
  hint    TEXT,
  node_id TEXT,
  -- Why the step could not be followed, and the package it points into (P75).
  meta    TEXT NOT NULL DEFAULT '{}',
  -- What the row is, as core's kindOfRow decided when the graph was written
  -- (gap, note, finding), and a finding's risk (auth, performance, wiring):
  -- one stored answer every reader reads (P208). A database without them is
  -- read by deciding them again.
  kind    TEXT NOT NULL DEFAULT 'gap',
  risk    TEXT
);

CREATE INDEX idx_edges_from      ON edges(from_id);
CREATE INDEX idx_edges_to        ON edges(to_id);
CREATE INDEX idx_edges_type      ON edges(type);
CREATE INDEX idx_edges_from_type ON edges(from_id, type);
CREATE INDEX idx_edges_to_type   ON edges(to_id, type);
CREATE INDEX idx_nodes_type      ON nodes(type);
CREATE INDEX idx_nodes_type_kind ON nodes(type, kind);
CREATE INDEX idx_nodes_label     ON nodes(label);
CREATE INDEX idx_nodes_service   ON nodes(service);
CREATE INDEX idx_types_hash      ON types(structural_hash);
CREATE INDEX idx_unresolved_reason ON unresolved(reason);

${WORDS_SQL}
`;
