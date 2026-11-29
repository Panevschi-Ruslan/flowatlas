# worker-scripts fixture

Workers written as scripts, and classes that subscribe when they are made
(R198). Two services on a broker's client alone (`kafkajs` and `nats`), typed
`worker`, and one configuration, so `flowatlas build` joins them:

- `inventory/src/main.ts` is an ES module that sends from its own statements,
  with a top-level `await` and no function around them: a `kafkajs` publish
  whose topic is a const imported from another file, NATS publishes whose
  subjects are a member of an imported const object or written in place, a
  call of a helper of its own (`announce`, in `announce.ts`) whose topic it
  decides (P267), and a publish whose topic is parsed out of text at run time.
  Each is a producer of the module's top, `main.ts:top` (a function node, as a
  plain script's top is, P334), joined like any other publish; the one whose
  topic is not read is a `channel-dynamic` row; the helper's is drawn at the
  call at the top;
- `inventory/src/restock.ts` sends from a function it runs at once at its top,
  read as the function it is, `(module)@6`;
- `alerts/src/main.ts` subscribes at its top (R191) to three topics, handing
  `consumer.run` the function `onLow`;
- `alerts/src/ledger.ts`: `Ledger` publishes in its constructor and in its
  getter `total`, producers of `Ledger.constructor` and `Ledger.total`, heard
  at the top of `alerts/src/main.ts` by `onLedger`;
- `alerts/src/watchers.ts`: `StockWatcher`'s constructor subscribes twice, once
  with a callback that only calls the method `onCounted` (the consumer is
  `StockWatcher.onCounted`) and once with one that does more (the constructor
  stands for it, `StockWatcher.constructor`, with a
  `consumer-handler-unresolved` row); its field `flagged` is set to a
  subscription when the class is made, read as the constructor's
  (`StockWatcher.onFlagged`); and `ShelfFeed`'s getter `moves` subscribes,
  read as a method's (`ShelfFeed.onMoved`). No `subscription-unread` row.

Type-checked, never executed:

```
./node_modules/.bin/tsc -p fixtures/worker-scripts/inventory/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/worker-scripts/alerts/tsconfig.json --noEmit
```

`node_modules/kafkajs` and `node_modules/nats` in each service are the
hand-written stubs `fixtures/plain-workers` uses (committed).

## What it must produce

| Channel | Published by | Consumed by |
|---|---|---|
| `stock.low` (Kafka topic) | `inventory` `main.ts:top` | `alerts` `onLow` |
| `stock.received` (Kafka topic) | `inventory` `main.ts:top`, at the call of `announce` | `alerts` `onLow` |
| `stock.restocked` (Kafka topic) | `inventory` `(module)@6` | `alerts` `onLow` |
| `ledger.opened` (NATS subject) | `alerts` `Ledger.constructor` | `alerts` `onLedger` |
| `ledger.totalled` (NATS subject) | `alerts` `Ledger.total` | `alerts` `onLedger` |
| `stock.counted` (NATS subject) | `inventory` `main.ts:top` | `alerts` `StockWatcher.onCounted` |
| `stock.audited` (NATS subject) | `inventory` `main.ts:top` | `alerts` `StockWatcher.constructor` |
| `stock.flagged` (NATS subject) | `inventory` `main.ts:top` | `alerts` `StockWatcher.onFlagged` |
| `stock.moved` (NATS subject) | `inventory` `main.ts:top` | `alerts` `ShelfFeed.onMoved` |

Every service is typed `worker` and read; none is skipped as `unknown`.
