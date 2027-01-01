# multi-repo-tables-read-by-writes

A statement that writes one table and only reads another is two queries, so nobody
is told that `reports` writes the `orders` table (R253).

`orders` writes its own table. `reports` fills its archive from it, in every form
SQL has for that, and a rule says that only `orders` may write `orders`: it holds.

| Call site in `reports` | Written or deleted | Read |
|---|---|---|
| `INSERT INTO archive … SELECT … FROM orders` | `archive` | `orders` |
| the same in a loop | `archive`, the one query the loop is told for | `orders` |
| `UPDATE archive a SET … FROM orders o` | `archive` | `orders` |
| `UPDATE archive a JOIN orders o … SET a.total = …` | `archive` | `orders` |
| `DELETE FROM archive USING orders` | `archive` | `orders` |
| `DELETE a FROM archive a JOIN orders o` | `archive` | `orders` |
| `DELETE FROM archive WHERE order_id IN (SELECT … FROM orders)` | `archive` | `orders` |
| `MERGE INTO archive USING orders` | `archive` | `orders` |
| `REPLACE INTO archive SELECT … FROM orders` | `archive` | `orders` |
| `CREATE TABLE archive_copy AS SELECT … FROM orders` | `archive_copy` | `orders` |
| `WITH recent AS (SELECT … FROM orders) INSERT INTO archive …` | `archive` | `orders` |
| `WITH moved AS (DELETE FROM archive …) INSERT INTO archive_copy …` | `archive_copy`, `archive` | none |
| `INSERT INTO archive … SELECT … FROM archive` | `archive` | `archive` |
| two statements in one text | `archive`, `archive_copy` | `orders` |
| `INSERT INTO archive … VALUES …`, `SELECT … FROM orders` | one query each, as ever | |

The second query of a statement has the id of the first with `@2` after it.

`builders.service.ts` says it with query builders. The inner query is a call of its
own there, and a query of its own; a table joined by `.from()` is not read.
