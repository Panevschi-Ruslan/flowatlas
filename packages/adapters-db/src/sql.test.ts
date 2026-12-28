import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isValuePosition, sqlIsBatch, sqlIsConditional, sqlOperation, sqlQueries, sqlTables } from './sql.js';

describe('reading tables out of a query', () => {
  it('finds the table a select reads from', () => {
    expect(sqlTables('SELECT id FROM orders WHERE status = $1')).toEqual(['orders']);
  });

  it('finds every table a join brings in', () => {
    expect(
      sqlTables('SELECT o.id, c.name FROM orders o JOIN customers c ON c.id = o.customer_id'),
    ).toEqual(['orders', 'customers']);
  });

  it('finds the table an insert writes to', () => {
    expect(sqlTables('INSERT INTO orders (total) VALUES ($1)')).toEqual(['orders']);
  });

  it('finds the table an update writes to', () => {
    expect(sqlTables('UPDATE orders SET status = $1 WHERE id = $2')).toEqual(['orders']);
  });

  it('finds the table a delete removes from', () => {
    expect(sqlTables('DELETE FROM orders WHERE id = $1')).toEqual(['orders']);
  });

  it('drops the schema a name is qualified by', () => {
    expect(sqlTables('SELECT * FROM public.invoices')).toEqual(['invoices']);
  });

  it('unquotes a name however it was quoted', () => {
    expect(sqlTables('SELECT * FROM public."Invoices"')).toEqual(['invoices']);
    expect(sqlTables('SELECT * FROM `orders`')).toEqual(['orders']);
    expect(sqlTables('SELECT * FROM [orders]')).toEqual(['orders']);
  });

  it('does not report a name that exists only inside the query', () => {
    const tables = sqlTables(
      'WITH recent AS (SELECT * FROM orders WHERE created_at > now()) SELECT count(*) FROM recent',
    );
    expect(tables).toEqual(['orders']);
    expect(tables).not.toContain('recent');
  });

  it('reports each table once, in the order it appears', () => {
    expect(
      sqlTables('SELECT * FROM orders JOIN orders o2 ON o2.parent = orders.id JOIN customers c ON 1=1'),
    ).toEqual(['orders', 'customers']);
  });

  it('finds nothing in text that is not a query', () => {
    expect(sqlTables('not a query at all')).toEqual([]);
  });
});

describe('reading what a query does', () => {
  it.each([
    ['SELECT 1', 'read'],
    ['  select * from orders', 'read'],
    ['WITH x AS (SELECT 1) SELECT * FROM x', 'read'],
    ['INSERT INTO orders VALUES (1)', 'write'],
    ['UPDATE orders SET a = 1', 'write'],
    ['DELETE FROM orders', 'delete'],
    ['TRUNCATE orders', 'delete'],
  ])('reads %s as %s', (sql, expected) => {
    expect(sqlOperation(sql)).toBe(expected);
  });

  it('says nothing when the verb is not one it knows', () => {
    expect(sqlOperation('EXPLAIN ANALYZE SELECT 1')).toBeNull();
  });
});

describe('names a WITH clause introduces (R155)', () => {
  it('leaves out every one of them, not only the first', () => {
    expect(
      sqlTables(
        'WITH a AS (SELECT id FROM orders), b AS (SELECT id FROM refunds) SELECT * FROM a JOIN b ON a.id = b.id',
      ),
    ).toEqual(['orders', 'refunds']);
  });

  it('leaves out one written with its columns, and one that is recursive', () => {
    expect(
      sqlTables(
        'WITH input_pairs(product_id, option_id) AS (VALUES (?, ?)) SELECT * FROM product_option po JOIN input_pairs ip ON ip.option_id = po.id',
      ),
    ).toEqual(['product_option']);
    expect(
      sqlTables(
        'WITH RECURSIVE tree AS (SELECT id FROM roles UNION ALL SELECT r.id FROM roles r JOIN tree t ON t.id = r.parent_id) SELECT * FROM tree',
      ),
    ).toEqual(['roles']);
  });
});

/** A text, and the tables it names, joined with a comma. */
type Read = [sql: string, tables: string];

const readsAs = (reads: Read[]): void => {
  it.each(reads)('reads %s as %j', (sql, tables) => {
    expect(sqlTables(sql).join(',')).toBe(tables);
  });
};

describe('words of a statement that are no table (R251)', () => {
  describe('an update that is no statement of its own', () => {
    readsAs([
      ['INSERT INTO a (x) VALUES (1) ON CONFLICT (x) DO UPDATE SET x = 2', 'a'],
      ['INSERT INTO a (x) SELECT x FROM b ON DUPLICATE KEY UPDATE y = 1, z = 2', 'a,b'],
      ['SELECT x FROM jobs FOR UPDATE SKIP LOCKED', 'jobs'],
      ['SELECT x FROM jobs FOR NO KEY UPDATE NOWAIT', 'jobs'],
      ['SELECT x FROM jobs j, runs r FOR UPDATE OF j, r NOWAIT', 'jobs,runs'],
      ['ALTER TABLE a ADD FOREIGN KEY (b) REFERENCES b (id) ON UPDATE CASCADE', ''],
      ['CREATE TRIGGER t BEFORE UPDATE OF x ON a', ''],
      ['UPDATE jobs SET x = 2', 'jobs'],
      ['WITH done AS (UPDATE jobs SET x = 2 RETURNING id) SELECT id FROM done', 'jobs'],
      ['SELECT x FROM jobs WHERE x = update RETURNING y', 'jobs'],
      ['SET NOCOUNT ON UPDATE jobs SET x = 2', 'jobs'],
      ['SELECT key UPDATE jobs SET x = 2', 'jobs'],
      ['UPDATE set SET x = 2', 'set'],
      ['UPDATE of o SET x = 2', 'of'],
      ['INSERT INTO jobs (set) VALUES (1) ON CONFLICT (set) DO UPDATE SET set = 2', 'jobs'],
    ]);
  });

  describe('a FROM that takes a value', () => {
    readsAs([
      ['SELECT EXTRACT(year FROM made) FROM orders', 'orders'],
      ["SELECT TRIM(BOTH ' ' FROM name), SUBSTRING (code FROM start) FROM orders", 'orders'],
      ["SELECT OVERLAY(name PLACING 'x' FROM start FOR 2), POSITION('x' IN name) FROM orders", 'orders'],
      ['SELECT EXTRACT(epoch FROM (SELECT max(made) FROM days)) FROM orders', 'days,orders'],
      ['INSERT INTO position (SELECT x FROM orders)', 'position,orders'],
      ['SELECT 1 FROM orders o WHERE o.a IS DISTINCT FROM o.b AND o.c IS NOT DISTINCT FROM o.d', 'orders'],
      ['CREATE TABLE p PARTITION OF orders FOR VALUES FROM (minvalue) TO (3)', ''],
      ['SELECT * FROM orders WHERE made > :from ORDER BY made', 'orders'],
      ['SELECT m.from sender FROM messages m', 'messages'],
      ['SELECT ... FROM messages WHERE id = ?', 'messages'],
      // The word before the `FROM` is a column here.
      ['SELECT key, values FROM settings', 'settings'],
      ['SELECT p.values FROM plans p', 'plans'],
      ['SELECT m, array_agg(v) AS values FROM metrics GROUP BY m', 'metrics'],
      ['INSERT INTO settings (id, values) SELECT id, values FROM users', 'settings,users'],
      ['SELECT x, distinct FROM orders', 'orders'],
      ['SELECT x AS for, values FROM orders', 'orders'],
    ]);
  });

  describe('comments', () => {
    readsAs([
      ['SELECT x FROM orders -- copied from legacy', 'orders'],
      ['SELECT x -- from legacy\nFROM orders', 'orders'],
      ['SELECT x /* from legacy, */ FROM /* the */ orders', 'orders'],
      ["SELECT x -- don't\nFROM orders", 'orders'],
      ["SELECT '--', '/*' FROM orders", 'orders'],
      ['SELECT x FROM "a--b" JOIN orders ON true', 'a--b,orders'],
      ['SELECT x FROM orders /* from legacy', 'orders'],
    ]);
  });

  describe('quoted text', () => {
    readsAs([
      ["SELECT 'moved from here' FROM orders", 'orders'],
      ["SELECT 'it''s from here' FROM orders", 'orders'],
      // One that never closes takes no table with it; what follows is read on.
      ["SELECT x, 'open FROM orders", 'orders'],
      ["SELECT x FROM orders WHERE a = 'from b", 'orders,b'],
      ['SELECT "moved from here" FROM orders', 'orders'],
      ['SELECT x FROM "it\'s" JOIN orders ON true', "it's,orders"],
    ]);
  });

  describe('a backslash before a quote', () => {
    readsAs([
      ["SELECT E'it\\'s from x' FROM orders", 'orders'],
      ["SELECT E'it\\'s from x, it\\'s from y' FROM orders", 'orders'],
      ["SELECT E'it\\'s from x' FROM orders WHERE a LIKE ? ESCAPE '\\' AND b IN (SELECT b FROM lines)", 'orders,lines'],
      ["SELECT 'it\\'s from x' FROM orders", 'orders'],
      ["SELECT x FROM orders WHERE a LIKE ? ESCAPE '\\' AND EXISTS (SELECT 1 FROM b WHERE c = 'x')", 'orders,b'],
      // Closed whichever way it is read: `from x` is in the text for one database only.
      ["SELECT 'it\\' from x, \\'s' FROM orders", 'orders'],
    ]);
  });

  describe('dollar quotes', () => {
    readsAs([
      ['SELECT $$ from users $$ FROM orders', 'orders'],
      ["SELECT $body$ it's $$ from users $body$ FROM orders", 'orders'],
      ['DO $$UPDATE orders SET x = 1$$', ''],
      ['SELECT x FROM orders WHERE a = $1 AND b IN (SELECT b FROM lines WHERE c = $2)', 'orders,lines'],
      ['SELECT x FROM a$b JOIN c$d ON true', 'a$b,c$d'],
      ['SELECT x FROM orders WHERE a = $$ from users', 'orders,users'],
    ]);
  });

  describe('functions that give rows', () => {
    readsAs([
      ['SELECT * FROM unnest($1::int[]) WITH ORDINALITY AS u(a, b), orders', 'orders'],
      ['SELECT * FROM orders o, jsonb_each(o.data) e, generate_series(1, 3)', 'orders'],
      ['SELECT * FROM orders o JOIN public.lines_of(o.id) l ON true', 'orders'],
      ['SELECT * FROM orders o LEFT JOIN LATERAL (SELECT 1 FROM lines) l ON true', 'orders,lines'],
      ['SELECT * FROM orders o JOIN LATERAL jsonb_each(o.data) e ON true', 'orders'],
      ['SELECT * FROM orders (NOLOCK)', 'orders'],
      ['INSERT INTO orders(a, b) VALUES (1, 2)', 'orders'],
      ['SELECT * FROM (VALUES (a, b), (c, d)) AS v(x, y), orders', 'orders'],
      ['SELECT * FROM values v', 'values'],
      ['SELECT * FROM (VALUES ROW(a, b)) v JOIN orders ON true', 'orders'],
      ['SELECT * FROM (values v JOIN orders ON true)', 'values,orders'],
      // The hints of SQL Server, which need no `WITH`.
      ['SELECT * FROM orders (XLOCK), lines (HOLDLOCK, ROWLOCK)', 'orders,lines'],
      ['SELECT * FROM orders (INDEX(i)) JOIN lines (INDEX = i) ON true', 'orders,lines'],
      ['SELECT * FROM lines_of(index), lines_of(snapshot.id)', ''],
    ]);
  });
});

describe('a # that opens a comment, and one that does not (R251)', () => {
  readsAs([
    ["SELECT x # don't\nFROM orders", 'orders'],
    ["SELECT x # don't\nFROM orders # won't", 'orders'],
    ["SELECT 'it\\'s from x' # don't\nFROM orders", 'orders'],
    ["SELECT data #> '{a}' FROM orders", 'orders'],
    ["SELECT 'a#b', data #>> '{from x}' FROM orders WHERE a # b = 1", 'orders'],
    ["SELECT data #> '{a}' || 'b\nc' FROM orders", 'orders'],
    ["SELECT a # b || 'x\nfrom y' FROM orders", 'orders'],
  ]);
});

describe('a word that may introduce a table, or be one (R251)', () => {
  readsAs([
    ['SELECT x FROM ignore i JOIN b ON true', 'ignore,b'],
    ['SELECT x FROM b JOIN low_priority l ON true', 'b,low_priority'],
    ['UPDATE ONLY jobs SET x = 2', 'jobs'],
    ['UPDATE ONLY jobs j SET x = 2', 'jobs'],
    ['UPDATE ONLY (jobs) SET x = 2', 'jobs'],
    ['UPDATE IGNORE jobs SET x = 2', 'jobs'],
    ['UPDATE LOW_PRIORITY IGNORE shop.jobs j SET x = 2', 'jobs'],
    ['SELECT x FROM ONLY jobs', 'jobs'],
    ['SELECT x FROM ONLY jobs j JOIN ONLY b ON true', 'jobs,b'],
    ['SELECT x FROM ONLY (jobs)', 'jobs'],
    ['DELETE FROM ONLY jobs WHERE x = 1', 'jobs'],
    ['TRUNCATE ONLY (jobs)', 'jobs'],
    ['TRUNCATE TABLE jobs', 'jobs'],
    ['INSERT INTO TABLE jobs SELECT x FROM b', 'jobs,b'],
    ['SELECT x FROM jobs, LATERAL lines_of(jobs.id) l', 'jobs'],
    ['SELECT x FROM jobs, LATERAL (SELECT y FROM b) l', 'jobs,b'],
    // With no table after it, the word is one.
    ['SELECT x FROM only', 'only'],
    ['SELECT x FROM only WHERE x = 1', 'only'],
    ['SELECT x FROM only (NOLOCK)', 'only'],
    ['SELECT x FROM b JOIN lateral USING (id)', 'b,lateral'],
    ['INSERT INTO ignore (x) VALUES (1)', 'ignore'],
    ['INSERT INTO table (x) VALUES (1)', 'table'],
    ['INSERT INTO values (x) VALUES (1)', 'values'],
    ['UPDATE ignore SET x = 2', 'ignore'],
    ['UPDATE only SET x = 2', 'only'],
    ['IF UPDATE(x) SELECT y FROM b', 'b'],
  ]);

  const AFTER = [
    'LEFT JOIN b ON true', 'RIGHT JOIN b ON true', 'INNER JOIN b ON true', 'FULL JOIN b ON true', 'CROSS JOIN b',
    'NATURAL JOIN b', 'UNION SELECT y FROM b', 'EXCEPT SELECT y FROM b', 'INTERSECT SELECT y FROM b',
  ];
  readsAs(AFTER.map((after) => [`SELECT x FROM only ${after}`, 'only,b']));

  const ENDS = ['GROUP BY x', 'ORDER BY x', 'HAVING x', 'LIMIT 1', 'OFFSET 1', 'FETCH FIRST ROW ONLY', 'WINDOW w AS ()', 'FOR UPDATE'];
  readsAs(ENDS.map((after) => [`SELECT x FROM only ${after}`, 'only']));
  readsAs([['DELETE FROM only RETURNING x', 'only']]);
});

/**
 * Every word `sql.ts` names, in every place a name of one's own can stand: the
 * file is read for them, so one added to a list there is asked about here.
 */
describe('a word of the lists as a name of one\'s own (R251)', () => {
  // The reader is the core's (P441), for the readers of every language; here is only its name.
  const source = readFileSync(new URL('../../core/src/sql.ts', import.meta.url), 'utf8');
  const words = [...new Set([...source.matchAll(/'([a-z_]{2,})'/g)].map((match) => match[1] ?? ''))];
  /** Reserved in PostgreSQL, MySQL and SQL Server alike, so a statement has to quote them. */
  const reserved = new Set(['select', 'where', 'with', 'from', 'join', 'on', 'as', 'and', 'or', 'using']);

  const PLACES: Array<[text: string, tables: string]> = [
    ['SELECT ? FROM orders', 'orders'],
    ['SELECT ?, a FROM orders', 'orders'],
    ['SELECT a, ? FROM orders', 'orders'],
    ['SELECT o.? FROM orders o', 'orders'],
    ['SELECT a AS ?, b FROM orders', 'orders'],
    ['SELECT a ? FROM orders', 'orders'],
    ['SELECT EXTRACT(year FROM ?) FROM orders', 'orders'],
    ['SELECT a FROM orders WHERE ? = 1 ORDER BY ?, b', 'orders'],
    // With a word after it that a statement would take for its table.
    ['SELECT ? n FROM orders', 'orders'],
    ['SELECT a, ? n FROM orders', 'orders'],
    ['SELECT DISTINCT ? n FROM orders', 'orders'],
    ["SELECT EXTRACT(year FROM ? AT TIME ZONE 'x') FROM orders", 'orders'],
    ['SELECT a FROM orders WHERE ? IS NULL AND ? IS NULL OR ? IS NULL', 'orders'],
    ['SELECT a FROM orders WHERE NOT ? IS NULL ORDER BY ? DESC', 'orders'],
    ['UPDATE orders SET a = 1 RETURNING ? n', 'orders'],
    ['SELECT a FROM orders, lines_of(o.?)', 'orders'],
    ['INSERT INTO orders (a, ?) SELECT a, ? FROM lines', 'orders,lines'],
    ['INSERT INTO orders (?) VALUES (1) ON CONFLICT (?) DO UPDATE SET ? = 2', 'orders'],
    ['INSERT INTO orders (a) VALUES (1) ON DUPLICATE KEY UPDATE ? = 2', 'orders'],
    ['UPDATE orders SET ? = 1 WHERE ? = 2', 'orders'],
    ['SELECT a FROM orders ? WHERE b = 1', 'orders'],
    ['SELECT a FROM orders ? JOIN lines l ON true', 'orders,lines'],
    ['SELECT a FROM orders AS ? JOIN lines l ON true', 'orders,lines'],
    ['SELECT a FROM orders ?, lines', 'orders,lines'],
    ['SELECT a FROM orders AS ?, lines', 'orders,lines'],
    ['UPDATE orders AS ? SET a = 1', 'orders'],
    ['DELETE FROM orders ? USING lines', 'orders,lines'],
    ['SELECT a FROM ?', '?'],
    ['SELECT a FROM ? t JOIN lines l ON true', '?,lines'],
    ['SELECT a FROM ? AS t JOIN lines l ON true', '?,lines'],
    ['SELECT a FROM lines JOIN ? t ON true', 'lines,?'],
    ['SELECT a FROM lines, ? WHERE b = 1', 'lines,?'],
    ['SELECT a FROM ?, lines', '?,lines'],
    ['SELECT a FROM public.? JOIN lines ON true', '?,lines'],
    ['SELECT a FROM ? (NOLOCK)', '?'],
    ['INSERT INTO ? (a) VALUES (1)', '?'],
    ['INSERT INTO ? VALUES (1)', '?'],
    ['INSERT INTO ? SELECT a FROM lines', '?,lines'],
    ['UPDATE ? SET a = 1', '?'],
    ['UPDATE ? t SET a = 1', '?'],
    ['DELETE FROM ? WHERE a = 1', '?'],
    ['TRUNCATE TABLE ?, lines', '?,lines'],
  ];

  it('knows the words', () => {
    expect(words.length).toBeGreaterThan(60);
    expect(words).toEqual(expect.arrayContaining(['values', 'only', 'nolock', 'returning', ...reserved]));
  });

  /** Where a word before the `t` makes `t` the table, unless it is quoted. */
  const introduces = (word: string, text: string): boolean => {
    if (text.includes('UPDATE ? t')) return ['only', 'ignore', 'low_priority'].includes(word);
    return /(?:FROM|JOIN) \? t /.test(text) && ['only', 'lateral'].includes(word);
  };

  it.each(PLACES)('in %s', (text, tables) => {
    const read = (word: string, written: string): string[] => {
      const sql = text.replaceAll('?', written);
      const found = sqlTables(sql).join(',');
      const table = written === word && introduces(word, text) ? 't' : word;
      return found === tables.replaceAll('?', table) ? [] : [`${sql}: ${found}`];
    };
    expect(words.flatMap((word) => (reserved.has(word) ? [] : read(word, word)))).toEqual([]);
    expect(words.flatMap((word) => [...read(word, `"${word}"`), ...read(word, `[${word}]`)])).toEqual([]);
  });
});

describe('words that go on with what stands before them (R251)', () => {
  const HINTS = [
    'fastfirstrow', 'forcescan', 'forceseek', 'holdlock', 'ignore_constraints', 'ignore_triggers', 'keepdefaults',
    'keepidentity', 'noexpand', 'nolock', 'nowait', 'paglock', 'readcommitted', 'readcommittedlock', 'readpast',
    'readuncommitted', 'repeatableread', 'rowlock', 'serializable', 'snapshot', 'spatial_window_max_cells = 512',
    'tablock', 'tablockx', 'updlock', 'xlock',
  ];
  readsAs(HINTS.map((hint) => [`SELECT x FROM orders (${hint})`, 'orders']));

  const ACTIONS = ['CASCADE', 'RESTRICT', 'NO ACTION', 'SET NULL', 'CURRENT_TIMESTAMP', 'NOW()', 'LOCALTIME', 'LOCALTIMESTAMP'];
  readsAs(ACTIONS.map((action) => [`CREATE TABLE a (x int REFERENCES b ON UPDATE ${action})`, '']));

  const AFTER = ['VALUES (1)', 'VALUE (1)', 'DEFAULT VALUES', 'SET x = 1', 'RETURNING x', 'OUTPUT x', 'OVERRIDING USER VALUE'];
  readsAs(AFTER.map((after) => [`INSERT INTO table ${after}`, 'table']));

  const JOINED = ['UNION', 'EXCEPT', 'INTERSECT'];
  readsAs(JOINED.map((word) => [`SELECT x FROM lateral ${word} (SELECT y FROM b)`, 'lateral,b']));

  readsAs([
    ['CREATE RULE r AS ON UPDATE TO a DO NOTHING', ''],
    ['SELECT values FROM (a JOIN b ON true)', 'a,b'],
    ['SELECT o.for values FROM orders o', 'orders'],
    ['DELETE FROM a WHERE using IS NULL', 'a'],
    ['SELECT x FROM a USE INDEX FOR JOIN (i)', 'a'],
    ['SELECT x FROM a FOR JOIN b ON true', 'a,b'],
  ]);
});

/** Every one of these calls its own `o`, so the table the `UPDATE` names is `o`. */
describe('a statement after an update (R251)', () => {
  readsAs([
    ['UPDATE o SET x = 1; FROM orders o', 'o,orders'],
    ['UPDATE o SET x = 1 SELECT y FROM orders o', 'o,orders'],
    ['UPDATE o SET x = 1 INSERT log FROM orders o', 'o,orders'],
    ['UPDATE o SET x = 1 DELETE o FROM orders o', 'o,orders'],
    ['UPDATE o SET x = 1 FROM orders o', 'orders'],
  ]);
});

describe('tables after the first one (R251)', () => {
  readsAs([
    ['SELECT x FROM a; CALL b, c', 'a'],
    ['UPDATE a SET x = 1, y[1] = 2', 'a'],
    ['SELECT x FROM a WHERE x MATCH y, z', 'a'],
    ['SELECT x FROM a UNION VALUES (1, 2), (b, c)', 'a'],
    ['SELECT x FROM a GROUP BY x, y', 'a'],
    ['SELECT x FROM a o FOR SHARE OF o, l', 'a'],
    ['SELECT x FROM a INSERT b, c', 'a'],
    ['SELECT x FROM a DELETE b, c', 'a'],
    ['SELECT x FROM a INTO v1, v2', 'a'],
    ['SELECT x FROM a LATERAL VIEW explode(x) t AS k, v', 'a'],
    ['DELETE FROM a OUTPUT deleted.x, deleted.y', 'a'],
    ['DELETE FROM a RETURNING x, y', 'a'],
    ['SELECT x FROM a WINDOW w AS (ORDER BY x), v AS (ORDER BY y)', 'a'],
    ['SELECT x FROM a HAVING x, y', 'a'],
    ['SELECT x FROM a LIMIT p, q', 'a'],
    ['SELECT x FROM a, b', 'a,b'],
    ['SELECT x FROM a AS x, b y', 'a,b'],
    ['SELECT x FROM a, (SELECT y, z FROM c) d, e', 'a,c,e'],
    ['SELECT x FROM a JOIN c ON c.i = a.i AND f(c.i, a.j) > 0, b', 'a,b,c'],
    ['SELECT x FROM (a JOIN b ON a.i = b.i)', 'a,b'],
    ['SELECT x FROM a WHERE y IN (1, z) GROUP BY u, v ORDER BY w, q', 'a'],
    ['SELECT x FROM a SETTINGS b = 1, c = 2', 'a'],
    ['SELECT x FROM orders o, o.items', 'orders'],
    ['SELECT a, b FROM c', 'c'],
    ['DELETE FROM a USING b, c WHERE a.i = b.i RETURNING x, y', 'a,b,c'],
    ['DELETE FROM a USING b JOIN c USING (id)', 'a,b,c'],
    ['SELECT x FROM a JOIN b USING (id)', 'a,b'],
    ['CREATE INDEX i ON a USING gin (x)', ''],
    ['UPDATE a SET x = 1, y = 2 FROM b, c', 'a,b,c'],
    ['TRUNCATE a, b', 'a,b'],
    ['TRUNCATE TABLE ONLY a, b', 'a,b'],
  ]);
});

describe('the table a statement changes comes first (R251)', () => {
  readsAs([
    ['INSERT INTO a SELECT x FROM b JOIN c ON b.i = c.i', 'a,b,c'],
    ['UPDATE a SET x = 1 FROM b JOIN c ON b.i = c.i', 'a,b,c'],
    ['UPDATE a JOIN b ON a.i = b.i SET x = 1', 'a,b'],
    ['UPDATE a SET x = (SELECT y FROM b)', 'a,b'],
    ['DELETE FROM a USING b', 'a,b'],
    ['DELETE FROM a WHERE x IN (SELECT x FROM b JOIN c ON true)', 'a,b,c'],
    ['SELECT x FROM b; DELETE FROM a', 'b,a'],
    ['DELETE FROM a; SELECT x FROM b; DELETE FROM c', 'a,c,b'],
    ['DELETE FROM a USING b; DELETE FROM c', 'a,c,b'],
    ['TRUNCATE a; SELECT x FROM b', 'a,b'],
    // What reads keeps its order, and so does what opens with no verb `sqlOperation` knows.
    ['SELECT x FROM b JOIN c ON b.i = c.i', 'b,c'],
    ['WITH gone AS (UPDATE a SET x = 1 RETURNING x) SELECT x FROM gone, b', 'b,a'],
    ['WITH r AS (SELECT x FROM b) INSERT INTO a TABLE r', 'a,b'],
    ['/* nightly */ INSERT INTO a SELECT x FROM b', 'b,a'],
  ]);

  describe('and is the table, where the UPDATE names its alias', () => {
    readsAs([
      ['UPDATE o SET x = 1 FROM lines l JOIN orders AS o ON l.o = o.i', 'orders,lines'],
      ['UPDATE o SET x = 1 FROM orders o', 'orders'],
      ['UPDATE o SET x = 1 FROM orders p', 'o,orders'],
      ['UPDATE public.o SET x = 1 FROM orders o', 'o,orders'],
      ['UPDATE o SET x = (SELECT 1 FROM orders o)', 'o,orders'],
      ['UPDATE o SET x = 1; SELECT x FROM orders o', 'o,orders'],
    ]);
  });
});

describe('names that are quoted (R251)', () => {
  readsAs([
    ['SELECT x FROM "Order", `Line`, [Item]', 'order,line,item'],
    ['SELECT x FROM [dbo].[Order Lines] JOIN `shop`.`line` ON true', 'order lines,line'],
    ['SELECT x FROM warehouse.public.orders', 'orders'],
    ['SELECT x FROM "select"', 'select'],
    ['SELECT ARRAY[(SELECT x FROM a)], b[1] FROM c', 'a,c'],
  ]);
});

describe('a WITH name and the table of the same name (R251)', () => {
  readsAs([
    ['WITH "recent" AS (SELECT * FROM orders) SELECT * FROM "recent"', 'orders'],
    ['WITH a AS (SELECT 1), /* , */ b (x) AS NOT MATERIALIZED (SELECT 2) SELECT * FROM a, b, c', 'c'],
    ['WITH "orders" AS (SELECT * FROM "orders") SELECT * FROM "orders"', 'orders'],
    ['WITH recent AS (SELECT * FROM orders) SELECT * FROM archive.recent', 'orders,recent'],
    ['WITH RECURSIVE a AS (SELECT * FROM b), b AS (SELECT * FROM c) SELECT * FROM a', 'c'],
    ['WITH tree AS (SELECT * FROM roles UNION ALL SELECT * FROM roles r JOIN tree t ON true) SELECT * FROM tree', 'roles'],
    ['WITH a AS (SELECT * FROM b), b AS (SELECT * FROM c) SELECT * FROM a, b', 'b,c'],
  ]);

  describe('a name counts for its own statement only', () => {
    readsAs([
      ['WITH orders AS (SELECT * FROM bills) SELECT * FROM orders; DELETE FROM orders WHERE id = 1', 'bills,orders'],
      ['WITH RECURSIVE orders AS (SELECT * FROM bills) SELECT * FROM orders; SELECT * FROM orders', 'bills,orders'],
      ['SELECT * FROM orders; WITH RECURSIVE orders AS (SELECT * FROM bills) SELECT * FROM orders', 'orders,bills'],
      // The one before does not decide what the next one's name stands for.
      ['WITH a AS (SELECT * FROM b) SELECT * FROM a; WITH a AS (SELECT * FROM a) SELECT * FROM a', 'b,a'],
      ['CREATE RULE r AS ON INSERT TO x DO (WITH a AS (SELECT 1) SELECT * FROM a; SELECT * FROM a)', 'a'],
    ]);
  });

  describe('a WITH in parentheses counts there only', () => {
    readsAs([
      ['SELECT * FROM (WITH a AS (SELECT * FROM b) SELECT * FROM a) x JOIN a ON true', 'b,a'],
      ['SELECT * FROM a WHERE x IN (WITH RECURSIVE a AS (SELECT * FROM b) SELECT x FROM a)', 'a,b'],
      ['WITH c AS (WITH a AS (SELECT * FROM b) SELECT * FROM a) SELECT * FROM c, a', 'b,a'],
      ['WITH a AS (SELECT * FROM b) SELECT * FROM (WITH c AS (SELECT * FROM a) SELECT * FROM c) x, a, c', 'b,c'],
      // A name in a list of a sub-query is none of the WITH around it.
      ['WITH c AS (SELECT * FROM b) SELECT * FROM (SELECT x FROM d WINDOW w AS (ORDER BY x), a AS (ORDER BY y) UNION SELECT x FROM a) q', 'b,d,a'],
    ]);
  });
});

describe('what a statement does, around an upsert and a comment (R251)', () => {
  it('stays as it was', () => {
    expect(sqlOperation('INSERT INTO a (x) VALUES (1) ON CONFLICT (x) DO UPDATE SET x = 2')).toBe('write');
    expect(sqlOperation('SELECT x FROM jobs FOR UPDATE SKIP LOCKED')).toBe('read');
    // The gap `unknown-db-operation` is made of: the verb is not the first word.
    expect(sqlOperation('/* nightly */ SELECT 1')).toBeNull();
  });
});

describe('a text that cannot be read (R251)', () => {
  // Read in milliseconds when each part is looked at once, and in minutes when it is not.
  const times = 200_000;
  it.each([
    ['colons', `SELECT x FROM a${':'.repeat(times)}`],
    ['at signs', `SELECT x FROM a ${'@'.repeat(times)}`],
    ['dollar signs', `SELECT x FROM a ${'$'.repeat(times + 1)}`],
    ['hash signs', `SELECT x FROM a ${'#'.repeat(times)}'`],
    ['lines of hash signs', `SELECT x FROM a ${"# don't\n".repeat(times)}`],
    ['words that introduce a table', `SELECT x FROM ${'only '.repeat(times)}`],
    ['quotes', "'".repeat(times + 1)],
    ['escaped quotes', `'${"\\'a".repeat(times)}`],
    ['dollar quotes', Array.from({ length: times }, (_, index) => `$t${index}$ `).join('')],
    ['comments that never close', '/*'.repeat(times)],
    ['brackets that never close', `SELECT x FROM a${',['.repeat(times)}`],
    ['parentheses that never close', `SELECT x FROM ${'('.repeat(times)}`],
    ['parentheses that never opened', ')'.repeat(times)],
    ['definitions that never close', `WITH ${'a AS (WITH '.repeat(times)}`],
    ['commas', `WITH ${', a('.repeat(times)}`],
    ['schemas', `SELECT x FROM ${'a.'.repeat(times)}`],
    ['conditions', `UPDATE a SET x = 1 ${'WHERE and '.repeat(times)}`],
    ['functions and spaces', `SELECT ${'extract('.repeat(times)}${' '.repeat(times)}x`],
  ])('is passed over once: %s', (_what, sql) => {
    const start = performance.now();
    expect(() => [sqlTables(sql), sqlQueries(sql), sqlOperation(sql), sqlIsBatch(sql), sqlIsConditional(sql)]).not.toThrow();
    expect(performance.now() - start).toBeLessThan(30_000);
  });

  it.each([
    ['statements', 'INSERT INTO a SELECT x FROM b; '.repeat(20_000)],
    ['deletes by alias', 'DELETE o FROM a o JOIN b ON true; '.repeat(20_000)],
    ['joined updates', 'UPDATE a o JOIN b p ON true SET p.x = 1; '.repeat(20_000)],
    ['tables of one update', `UPDATE a${', a'.repeat(100_000)} SET x = 1`],
    ['names of one delete', `DELETE a${', a'.repeat(100_000)} FROM a`],
    ['changes in WITH', `WITH ${Array.from({ length: 5_000 }, (_, at) => `c${at} AS (DELETE FROM a${at} RETURNING x)`).join(', ')} INSERT INTO z SELECT x FROM c1`],
    ['columns of joined tables', `UPDATE a0${Array.from({ length: 50_000 }, (_, at) => `, a${at + 1}`).join('')} SET a0.x = 1${Array.from({ length: 50_000 }, (_, at) => `, a${at + 1}.x = 1`).join('')}`],
    ['changes through WITH', `WITH ${Array.from({ length: 50_000 }, (_, at) => `c${at} AS (SELECT x FROM a${at})`).join(', ')} ${Array.from({ length: 50_000 }, (_, at) => `DELETE FROM c${at};`).join(' ')}`],
    ['one name of many WITH', 'WITH a AS (SELECT x FROM b) SELECT x FROM a; '.repeat(30_000)],
    ['one name many times in one WITH', `WITH ${'a AS (SELECT x FROM b), '.repeat(50_000)}c AS (SELECT 1) SELECT x FROM a`],
    ['one name of WITH in one another', `${'WITH a AS (SELECT x FROM a UNION '.repeat(50_000)}SELECT x FROM a${') SELECT x FROM a'.repeat(50_000)}`],
    ['merges','MERGE INTO a USING b ON true WHEN MATCHED THEN DELETE; '.repeat(20_000)],
    ['merges with hints that never close', 'BEGIN MERGE a WITH ('.repeat(40_000)],
    ['merges that are none', 'BEGIN MERGE a USING '.repeat(40_000)],
  ])('takes a time that grows with its length: %s', (_what, sql) => {
    const start = performance.now();
    sqlQueries(sql);
    sqlOperation(sql);
    expect(performance.now() - start).toBeLessThan(15_000);
  });
});

describe('what a statement does to each of its tables (R253)', () => {
  const said = (sql: string): string => sqlQueries(sql).map(({ op, tables }) => `${op} ${tables.join(',')}`).join(' | ');

  it.each([
    // One that does one thing is one query, as it was.
    ['SELECT x FROM a JOIN b ON true', 'read a,b'],
    ['INSERT INTO a (x) VALUES (1)', 'write a'],
    ['UPDATE a SET x = 1', 'write a'],
    ['DELETE FROM a WHERE x = 1', 'delete a'],
    ['TRUNCATE a, b', 'delete a,b'],
    ['CREATE TABLE a (x int)', 'null '],
    // An insert from a query.
    ['INSERT INTO a (x) SELECT x FROM b', 'write a | read b'],
    ['INSERT INTO a (x) VALUES ((SELECT max(x) FROM b))', 'write a | read b'],
    ['INSERT IGNORE INTO a SELECT x FROM b', 'write a | read b'],
    ['INSERT OR REPLACE INTO a SELECT x FROM b', 'write a | read b'],
    ['REPLACE INTO a SELECT x FROM b', 'write a | read b'],
    ['CREATE TABLE a AS SELECT x FROM b', 'write a | read b'],
    ['CREATE TABLE IF NOT EXISTS s.a (x) AS (SELECT x FROM b)', 'write a | read b'],
    // A temporary table is nobody else's.
    ['CREATE TEMP TABLE a AS SELECT x FROM b', 'null b'],
    // An update that reads others.
    ['UPDATE a SET x = b.x FROM b', 'write a | read b'],
    ['UPDATE a SET x = (SELECT y FROM b)', 'write a | read b'],
    ['UPDATE o SET x = 1 FROM a o JOIN b ON true', 'write a | read b'],
    ['UPDATE a JOIN b ON a.id = b.id SET a.x = b.x', 'write a | read b'],
    ['UPDATE a JOIN b ON a.id = b.id SET b.x = a.x', 'write b | read a'],
    ['UPDATE a, b SET a.x = 1, b.x = 1', 'write a,b'],
    // Nothing says whose column it is.
    ['UPDATE a, b SET x = 1', 'write a,b'],
    // A delete that reads others.
    ['DELETE FROM a USING b WHERE a.id = b.id', 'delete a | read b'],
    ['DELETE FROM a WHERE id IN (SELECT id FROM b)', 'delete a | read b'],
    ['DELETE o FROM a o JOIN b ON true', 'delete a | read b'],
    ['DELETE o, p FROM a o JOIN b p ON true', 'delete a,b'],
    ['DELETE FROM o USING a AS o JOIN b ON true', 'delete a | read b'],
    ['SELECT a delete FROM b', 'read b'],
    // Listed by its own name, and called another in the FROM.
    ['DELETE dbo.a FROM dbo.a o JOIN b ON true', 'delete a | read b'],
    ['DELETE a FROM a o JOIN b ON true', 'delete a | read b'],
    ['DELETE a FROM a o JOIN a p ON true', 'delete a | read a'],
    ['DELETE a FROM a o JOIN b a ON true', 'delete b | read a'],
    // Named here, and that name is not the other table's.
    ['DELETE FROM a AS b USING b AS a', 'delete a | read b'],
    ['UPDATE a AS b SET x = 1 FROM b AS a', 'write a | read b'],
    // A merge.
    ['MERGE INTO a t USING b s ON t.id = s.id WHEN MATCHED THEN UPDATE SET x = 1 WHEN NOT MATCHED THEN INSERT (x) VALUES (1)', 'write a | read b'],
    ['MERGE a USING (SELECT x FROM b) s ON true WHEN MATCHED THEN DELETE', 'write a | read b'],
    ['MERGE TOP (5) INTO a USING b ON true WHEN MATCHED THEN DELETE', 'write a | read b'],
    ['MERGE TOP (@n + 1) PERCENT a AS t USING b ON true WHEN NOT MATCHED THEN INSERT (x) VALUES (1)', 'write a | read b'],
    ['MERGE dbo.a WITH (HOLDLOCK, INDEX(i)) AS t USING b ON true WHEN MATCHED THEN DELETE', 'write a | read b'],
    ['MERGE INTO ONLY a USING b ON true WHEN MATCHED THEN DELETE', 'write a | read b'],
    ['MERGE INTO top USING b ON true WHEN MATCHED THEN DELETE', 'write top | read b'],
    ['WITH q AS (SELECT x FROM b) MERGE TOP (5) INTO a USING q ON true WHEN MATCHED THEN DELETE', 'write a | read b'],
    ['SET NOCOUNT ON MERGE INTO a USING b ON true WHEN MATCHED THEN DELETE', 'write a | read b'],
    // A sentence, and a hint after a query.
    ['Merge an ordered list', 'null '],
    ['Merge lines using a key', 'null '],
    ['Merge an ordered list into another, using a key', 'null '],
    ['SELECT x FROM a INNER MERGE JOIN b ON true', 'read a,b'],
    // A write after WITH, and one inside it.
    ['WITH q AS (SELECT x FROM b) INSERT INTO a SELECT x FROM q', 'write a | read b'],
    ['WITH q AS (SELECT x FROM b) SELECT x FROM q', 'read b'],
    ['WITH q AS (DELETE FROM a RETURNING x) INSERT INTO b SELECT x FROM q', 'write b | delete a'],
    ['WITH q AS (UPDATE a SET x = 1 RETURNING x) SELECT x FROM q JOIN b ON true', 'read b | write a'],
    ['WITH q AS (SELECT x FROM a) DELETE FROM q', 'delete a'],
    // The name is the first statement's, and the table the second's.
    ['WITH a AS (SELECT x FROM b) SELECT x FROM a; DELETE FROM a WHERE x = 1', 'read b | delete a'],
    ['WITH q AS (SELECT x FROM a) DELETE FROM q; WITH q AS (SELECT x FROM b) SELECT x FROM q', 'delete a | read b'],
    ['WITH q AS (SELECT x FROM a) SELECT x FROM q; WITH q AS (SELECT x FROM b) DELETE FROM q', 'read a | delete b'],
    ['WITH q AS (SELECT 1) DELETE FROM q; SELECT x FROM a', 'delete  | read a'],
    // Two of one name, one in the other.
    ['WITH RECURSIVE c AS (WITH q AS (SELECT x FROM a) DELETE FROM q), q AS (SELECT x FROM b) SELECT x FROM c, q', 'read b | delete a'],
    ['WITH q AS (WITH q AS (SELECT x FROM a) SELECT x FROM b UNION DELETE FROM q) SELECT x FROM q', 'read b | delete a'],
    // The same table, written and read.
    ['INSERT INTO a SELECT x FROM a', 'write a | read a'],
    ['UPDATE a SET x = 1 FROM a o WHERE o.id = a.id', 'write a | read a'],
    ['DELETE FROM a USING a o', 'delete a | read a'],
    ['MERGE INTO a USING a s ON true WHEN MATCHED THEN DELETE', 'write a | read a'],
    // Several statements in one text.
    ['DELETE FROM a; INSERT INTO b SELECT x FROM c', 'delete a | write b | read c'],
    ['BEGIN; INSERT INTO a SELECT x FROM b; COMMIT', 'write a | read b'],
    ['SELECT x FROM a; UPDATE b SET x = 1', 'read a | write b'],
    // A statement that is only described does nothing itself, and the one after it does.
    ['EXPLAIN UPDATE a SET x = 1', 'null a'],
    ['CREATE TABLE a (x int); INSERT INTO a SELECT x FROM b', 'write a | read b'],
    ['CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE b SET x = 1; DELETE FROM c; END', 'null c,b'],
    // Words before the table, and a name that is such a word.
    ['DELETE LOW_PRIORITY FROM a', 'delete a'],
    ['WITH merge AS (SELECT x FROM b) SELECT x FROM merge', 'read b'],
  ])('%s: %s', (sql, wanted) => {
    expect(said(sql)).toBe(wanted);
  });

  it.each([
    ['WITH q AS (SELECT 1) UPDATE a SET x = 1', 'write'],
    ['WITH q AS (SELECT 1) DELETE FROM a', 'delete'],
    ['WITH q AS (DELETE FROM a RETURNING x) SELECT x FROM q', 'delete'],
    ['MERGE INTO a USING b ON true WHEN MATCHED THEN DELETE', 'write'],
    // The table is the source's to say, and it is written all the same.
    ['MERGE INTO ? USING b ON true WHEN MATCHED THEN DELETE', 'write'],
    ['MERGE INTO ?.orders_? t USING b ON true WHEN MATCHED THEN DELETE', 'write'],
    ['REPLACE INTO a VALUES (1)', 'write'],
    ["SELECT REPLACE(x, 'a', 'b') FROM a", 'read'],
    ['CREATE TABLE a (x int)', null],
    ['CREATE TABLE a AS SELECT 1', 'write'],
  ])('the operation of %s is %s', (sql, op) => {
    expect(sqlQueries(sql)[0]?.op ?? null).toBe(op);
  });
});

describe('where a substitution can only be a value (R155)', () => {
  it.each([
    "SELECT * FROM orders WHERE region = '",
    'SELECT * FROM orders WHERE id = ',
    'SELECT * FROM orders WHERE total >= ',
    'SELECT * FROM orders WHERE name ILIKE ',
    'SELECT * FROM orders LIMIT ',
    'SELECT * FROM orders WHERE id IN (',
    'SELECT * FROM orders WHERE id IN (1, ',
    'INSERT INTO orders (a, b) VALUES (',
    'WITH input_pairs(a, b) AS (VALUES ',
    // After a comment that ends, and beside marks of one that is quoted (R251).
    "SELECT x -- don't\nFROM orders WHERE id = ",
    "SELECT x /* don't */ FROM orders WHERE region = '",
    'SELECT * FROM orders WHERE id = /* the id */ ',
    "SELECT * FROM orders WHERE note = '-- ",
    "SELECT '/*' FROM orders WHERE note = '*/ ",
    "SELECT concat('",
    // Inside a comment that is still open, a hole is what it was.
    "SELECT x FROM orders -- isn't ",
  ])('takes the hole after %j for a value', (before) => {
    expect(isValuePosition(before)).toBe(true);
  });

  it.each([
    'SELECT * FROM ',
    'SELECT * FROM orders JOIN ',
    'SELECT * FROM orders WHERE ',
    'SELECT * FROM orders WHERE a = 1 AND ',
    'SELECT * FROM (',
    'SELECT a, ',
    'INSERT INTO orders (a, ',
    'SELECT * FROM orders WHERE id IN (SELECT id FROM ',
    '"',
    "SELECT x -- don't\nFROM ",
    "SELECT x /* don't */ FROM ",
    "SELECT x -- won't (\nFROM orders WHERE id IN (SELECT id FROM ",
    "SELECT '--' FROM ",
    'SELECT x FROM orders WHERE a = -- by ',
  ])('does not take the hole after %j for one', (before) => {
    expect(isValuePosition(before)).toBe(false);
  });
});

describe('statements run per item or in one go (P89)', () => {
  it.each([
    'SELECT * FROM parcels WHERE id IN (?)',
    'SELECT * FROM parcels WHERE id = ANY($1)',
    'INSERT INTO parcels (id) SELECT * FROM UNNEST($1::text[])',
    'INSERT INTO parcels (id, status) VALUES ($1, $2), ($3, $4)',
  ])('reads a batch in %s', (sql) => {
    expect(sqlIsBatch(sql)).toBe(true);
  });

  it.each(['SELECT * FROM parcels WHERE id = $1', 'INSERT INTO parcels (id, status) VALUES ($1, $2)', 'INSERT INTO parcels (id) SELECT id FROM drafts JOIN x ON true'])(
    'reads one row at a time in %s',
    (sql) => {
      expect(sqlIsBatch(sql)).toBe(false);
    },
  );

  it('reads an update guarded by a second column, or handing the row back, as conditional', () => {
    expect(sqlIsConditional("UPDATE parcels SET status = 'claimed' WHERE id = $1 AND status = 'queued'")).toBe(true);
    expect(sqlIsConditional("UPDATE parcels SET status = 'claimed' WHERE id = $1 RETURNING id")).toBe(true);
    expect(sqlIsConditional("UPDATE parcels SET status = 'claimed' WHERE id = $1")).toBe(false);
    expect(sqlIsConditional("SELECT * FROM parcels WHERE id = $1 AND status = 'queued'")).toBe(false);
  });
});
