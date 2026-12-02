# settings-topics-handed-queries

A worker whose topics come from settings parsed once from the environment, and
a store whose queries are made on values a client hands back, with nothing
installed (R212). `kafkajs`, `zod`, `pg` and `mongodb` are named by their
imports alone.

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

`pool.connect()` reads as a `pg` call with no statement (`sql-parse-failed`),
as it does wherever a `Pool` is known: that is the `pg` reading of a call
with no statement, not this fixture's subject.
