# worker-scripts fixture

Workers written as scripts, classes that subscribe when they are made (R198),
and helpers that subscribe to what their callers hand in (R199). Two services
on a broker's client alone (`kafkajs` and `nats`), typed `worker`, and one
configuration, so `flowatlas build` joins them:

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

Subscription helpers read at their callers (R199):

- `alerts/src/listen.ts` holds three helpers that subscribe to whatever they
  are handed: `listen(subject, handler)` on NATS, its callback only handing
  the message on to `handler`; `consume(consumer, topic, eachMessage)` on a
  `kafkajs` consumer group, the handler handed to its runner; and the class
  method `Bus.on(subject, handler)`, handing `handler` over as the callback.
  None is a consumer of its own;
- `alerts/src/reservations.ts` calls each with a subject and a handler of its
  own: `listen('stock.reserved', onReserved)` (consumer `onReserved`),
  `consume(consumer, 'stock.recounted', onRecounted)` (`onRecounted`), and
  `bus.on('stock.shelved', ...)` with a callback that does more
  (`startReservations.on@23`);
- `alerts/src/returns.ts` calls `listen` with a const subject and a callback
  that does more (`watchReturns.listen@12`), and with a subject parsed out of
  text at run time: a `channel-dynamic` row naming that call, its handler
  `onRegional` drawn on no channel; and keeps `listen` in a record, a value no
  call is followed through: a `channel-dynamic` row there.

Classes no index holds, static members and patterns handed in (R207):

- `alerts/src/workers.ts`: `Restocker`, a class written as an expression, is
  read as a declaration is, named by the `const` it is bound to: its method
  `start` subscribes (consumer `Restocker.onDepleted`, the method its callback
  only calls) and publishes `stock.reordered` (a producer of `Restocker.start`);
  `Sweeper`, declared inside `startSweeper`, by its own name
  (`Sweeper.onStale`); `Tally`'s static field `subscription` subscribes
  (`Tally.onTallied`, reached by the class's name) and its static block
  subscribes (`Tally.onCorrected`, by `this`) and publishes `stock.tally.opened`
  (a producer of `Tally.static`). Held other than by a `const` (R211): a
  class handed straight to `register` is named by the call and its line
  (`register(arg 0)@62.onHanded`), one held by a property of the `const`
  object `crew` by its path (`crew.Picker.onPicked`), and `sorter.ts`'s
  `export default (class { … })` as `default` (`default.onSorted`);
  `counter.ts`'s `export default class { … }`, a declaration, is held by the
  index as `default` too (`default.onCounted`, R214). A class in the exported
  `const` array `pool` is named by its index (`pool[0].onPooled`, R217);
- classes a CommonJS module exports, named by the export (R214):
  `archiver.ts`'s `module.exports = class { … }` as `default`
  (`default.onArchived`), `pruners.ts`'s `exports.Pruner = class { … }` and
  `module.exports.Mover = class { … }` as `Pruner` and `Mover`, and
  `keepers.ts`'s `module.exports = { Keeper: class { … } }` as `Keeper`;
  `menders.ts`'s ES `export default { Mender: class { … } }` is
  `default.Mender`. `commonjs.d.ts` declares Node's `module` and `exports`
  so the files type-check;
- classes held in an array or returned from a function (R217):
  `stackers.ts`'s `module.exports = [class { … }]` as `default[0]`
  (`default[0].onStacked`), `loaders.ts`'s `makeLoader`, which returns a class,
  as `makeLoader()` (`makeLoader().onLoaded`), and the class in the array the
  `const` arrow `makeShift` returns as `makeShift()[0]`
  (`makeShift()[0].onShifted`). `pickCrew` returns one of two classes, which
  nothing tells apart, so each keeps its `subscription-unread` row (the only
  two in the fixture);
- `alerts/src/expiries.ts` hands `consume` the regular expression
  `/^stock\.expired\./`: read at that call as a pattern, as one written in place
  is (P412), so `onExpired` takes `stock.expired.daily`.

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
| `stock.reserved` (NATS subject) | `inventory` `main.ts:top` | `alerts` `onReserved`, through `listen` |
| `stock.recounted` (Kafka topic) | `inventory` `main.ts:top` | `alerts` `onRecounted`, through `consume` |
| `stock.shelved` (NATS subject) | `inventory` `main.ts:top` | `alerts` `startReservations.on@23`, through `Bus.on` |
| `stock.returned` (NATS subject) | `inventory` `main.ts:top` | `alerts` `watchReturns.listen@12`, through `listen` |
| `stock.depleted` (NATS subject) | `inventory` `main.ts:top` | `alerts` `Restocker.onDepleted` |
| `stock.stale` (NATS subject) | `inventory` `main.ts:top` | `alerts` `Sweeper.onStale` |
| `stock.tallied` (NATS subject) | `inventory` `main.ts:top` | `alerts` `Tally.onTallied` |
| `stock.corrected` (NATS subject) | `inventory` `main.ts:top` | `alerts` `Tally.onCorrected` |
| `stock.expired.daily` (Kafka topic) | `inventory` `main.ts:top` | `alerts` `onExpired`, by `/^stock\.expired\./` through `consume` |
| `stock.handed` (NATS subject) | `inventory` `main.ts:top` | `alerts` `register(arg 0)@62.onHanded` |
| `stock.picked` (NATS subject) | `inventory` `main.ts:top` | `alerts` `crew.Picker.onPicked` |
| `stock.sorted` (NATS subject) | `inventory` `main.ts:top` | `alerts` `default.onSorted` |
| `stock.recounted.shelf` (NATS subject) | `inventory` `main.ts:top` | `alerts` `default.onCounted` |
| `stock.archived` (NATS subject) | `inventory` `main.ts:top` | `alerts` `default.onArchived` (`archiver.ts`) |
| `stock.pruned`, `stock.relocated` (NATS subjects) | `inventory` `main.ts:top` | `alerts` `Pruner.onPruned`, `Mover.onMoved` |
| `stock.kept` (NATS subject) | `inventory` `main.ts:top` | `alerts` `Keeper.onKept` |
| `stock.mended` (NATS subject) | `inventory` `main.ts:top` | `alerts` `default.Mender.onMended` |
| `stock.pooled` (NATS subject) | `inventory` `main.ts:top` | `alerts` `pool[0].onPooled` |
| `stock.stacked` (NATS subject) | `inventory` `main.ts:top` | `alerts` `default[0].onStacked` (`stackers.ts`) |
| `stock.loaded`, `stock.shifted` (NATS subjects) | `inventory` `main.ts:top` | `alerts` `makeLoader().onLoaded`, `makeShift()[0].onShifted` |
| `stock.reordered`, `stock.tally.opened` (NATS subjects) | `alerts` `Restocker.start`, `Tally.static` | nothing read |

Every service is typed `worker` and read; none is skipped as `unknown`.
