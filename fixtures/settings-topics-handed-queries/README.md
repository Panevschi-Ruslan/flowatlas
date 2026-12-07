# settings-topics-handed-queries

A worker whose topics come from settings parsed once from the environment, and
a store whose queries are made on values a client hands back, with nothing
installed (R212, R215). `kafkajs`, `zod`, `pg`, `mongodb`, `envalid` and
`@t3-oss/env-core` are named by their imports alone.

- `src/settings.ts` parses `process.env` with a schema's `safeParse`, keeps
  each result in a record, takes its `data` through a helper of its own
  (`extract`), and builds `settings` from the keys it reads; `AUDIT_TOPIC` has
  a default in the schema, and `regional` is worked out by a function.
- `src/worker.ts` publishes with the topic written in place
  (`process.env.ORDERS_TOPIC`) and read through `settings`.
- `src/store.ts` queries `orders` on the client `pool.connect()` hands back
  and releases it, finds in `carts` on `mongo.db('shop').collection('carts')`,
  and inserts into `items` on a collection kept in a `const`.
- `src/feeds.ts` binds the queue `orders.feed` by its own name on `alerts` and
  on `broadcasts`, neither declared here (`amqplib` not installed either), and
  consumes it.

| Expected | Why |
|---|---|
| the publishes at lines 10 and 11 both wait on `ORDERS_TOPIC`, with the same meta and the same `channel-from-environment` row | a key of settings parsed from the environment is the variable it would be if written in place |
| line 13 waits on `AUDIT_TOPIC`, otherwise `orders.audit` | the schema's default is the fallback, as one written beside the read is |
| line 15 is `channel-const-unresolved`, its meta `settings: { object: settings, key: kafka.regional }` | the value under the key is not a variable; the row says which key of which object to look at |
| `orders`, `carts` and `items` are read, `heuristic` | the data layer follows a value a client hands back by the same stated origin the brokers do |
| `client.release()` and `.collection(…)` are no queries | on a handed-back value only what the library's description lists as touching data is read |
| the one edge from `orders.feed` to `FeedsWorker.onFeed` carries `exchangeUndeclaredMarks` for `alerts` and `broadcasts`, and `exchangeUndeclaredBeside` for the queue's own name | each guess keeps its own mark, so that the linker, taking one back, leaves the other's |

R215 adds:

- `src/env.ts` builds settings t3-env style: `createEnv` with a `runtimeEnv`
  object (`REFUNDS_TOPIC` read from `SHOP_REFUNDS_TOPIC`, `PAYMENTS_TOPIC`
  with a schema default), and one handed `process.env` whole.
- `src/validators.ts` hands `cleanEnv` validators kept in a `const`, built by
  helpers of the repository: a default one call deep, and one two calls deep.
- `src/stock.ts` publishes on each and consumes `ARCHIVE_TOPIC`.
- `src/store.ts` also listens for the pool's errors and ends it.

| Expected | Why |
|---|---|
| `src/stock.ts` lines 11-16 wait on `PAYMENTS_TOPIC` (otherwise `payments.settled`), `SHOP_REFUNDS_TOPIC`, `NOTICES_TOPIC`, `RESTOCK_TOPIC` (otherwise `stock.restocked`) and `CHANGES_TOPIC` (otherwise `stock.changed`) | a key of `createEnv` settings is the variable its runtime environment gives it; a default a helper writes one call deep is the fallback |
| the consumer at line 22 waits on `ARCHIVE_TOPIC` with no fallback, its row's hint saying the default is written in `topic`, which `archived` calls | a default two calls from the key is not read |
| `pool.connect()`, `client.release()`, `pool.on(…)` and `pool.end()` draw nothing and write no row | they manage the connection; only the calls the `pg` description lists are statements |

R218 adds:

- `src/validators.ts` hands `cleanEnv` keys laid out by `Object.fromEntries`:
  a `const` list mapped to a validator (`ledgerEnv`), a pair written in place
  with a default (`receiptsEnv`), and keys a function works out (`returnsEnv`).
- `src/ledger.ts` publishes on each; `src/stock.ts` also publishes on
  `ARCHIVE_TOPIC` (`publishArchive`).

| Expected | Why |
|---|---|
| `src/ledger.ts` lines 10, 11 and 13 wait on `LEDGER_TOPIC`, `LEDGER_RETRY_TOPIC` and `RECEIPTS_TOPIC` (otherwise `receipts.issued`) | keys `Object.fromEntries` lays out from literals are declared |
| line 15 is `channel-const-unresolved`, its meta `settings.computed` naming the `Object.fromEntries` call | keys a function works out are not read, and the row says they were computed |
| the producer at `src/stock.ts` line 34 waits on `ARCHIVE_TOPIC` with `defaultUnread` and no `otherwise` | it says what the consumer's row says |
| no `config_key` for `REFUNDS_TOPIC` or `RETURNS_TOPIC`; `SHOP_REFUNDS_TOPIC` is read by `publishStock`, `PAYMENTS_TOPIC`, `RESTOCK_TOPIC` and `RECEIPTS_TOPIC` carry their defaults, `ARCHIVE_TOPIC` is a read that goes on without it | the data reader's settings pass asks the same settings reading as the brokers |
