# in-process-buses fixture

Which emitter an in-process event goes through - the service's, a class's own, one instance's - and what it carries (R203, R209).
One NestJS service, `catalog`, on `@nestjs/event-emitter` over
`eventemitter2`; `node_modules/` holds the same hand-written stubs as
`fixtures/nest-event-emitter` (committed).

## The service's bus and a class's own

| Emitter | Read as | Channels |
|---|---|---|
| `OrdersService`: `EventEmitter2` injected | the service's bus (`forRoot()`, wildcards off) | `order.placed@catalog`, `price.changed@catalog` |
| `PriceFeed`: `private readonly ticks = new EventEmitter2({ wildcard: true })` | the class's own, patterns on for it alone | `price.changed@catalog#src/prices/price.feed.ts:PriceFeed`, `price.*@…:PriceFeed` |
| `StockFeed`: `this.bus = new EventEmitter2()` in its constructor | the class's own | `price.changed@catalog#src/stock/stock.feed.ts:StockFeed` |
| `Ticker`: made in the class and returned by a getter | the service's bus, with a `bus-instance-unread` row | `tick@catalog` |

Three `price.changed` channels, never joined to each other: the service's is
heard by `OrderListeners.repriced` (`@OnEvent`) alone; `PriceFeed`'s by its own
`on('price.*')` (a pattern, its construction turning wildcards on), its own
`onAny` (`trace`) and `audit`, whose `@Consumes('price.changed')` lands on the
class's own channel (R202); `StockFeed`'s by its own `recount`. The service's
settings are `forRoot()`'s alone: the classes' constructions are left out, so
they do not make the service's wildcards unread.

## The instances of a class with an emitter of its own

`Shelf` (`src/shelves/shelf.ts`) makes and keeps its emitter, listens to
`restocked` in its constructor and publishes it in `restock`, and lets a
caller listen and publish through `listen(name, listener)`,
`onRestocked(listener)` and `post(name, count)` (R209). `src/shelves/shelves.ts`
makes three: `front` and `back`, module `const`s, and `Shelves.spare`, a field
set once.

| Call | Read as | On |
|---|---|---|
| `front.listen('restocked', frontRestocked)` | `front`'s | `restocked@catalog#src/shelves/shelf.ts:Shelf@src/shelves/shelves.ts:front` |
| `back.onRestocked(backRestocked)` | `back`'s | `…@src/shelves/shelves.ts:back` |
| `this.spare.listen(…)` in `Shelves.start` | the field's | `…@src/shelves/shelves.ts:Shelves.spare` |
| `front.post('restocked', count)` in `Shelves.fillFront` | `front`'s alone: `backRestocked` and `spareRestocked` never hear it | `…:front` |
| the constructor's listener (`Shelf.count`) | the class's own, every instance's | each of the three, `onEveryInstance` on the edge |
| `restock`'s publish, called only as `back.restock(count)` in `Shelves.fillBack` | `back`'s (R211) | `…:back` |
| `shelf.listen(…)` in `Shelves.watch(shelf: Shelf)` | a parameter: not told apart, the class's | each of the three, `busInstanceUnread` on the edge |

The class's own `restocked` channel goes: its ends are on every instance's.

## Methods that listen with nothing handed in, and a holder set elsewhere

`Bin` (`src/bins/bin.ts`) keeps its emitter too, and its methods listen with
nothing a caller hands in (R211): `watchAll()` registers an `onAny`
(`Bin.trace`), `watchFilled()` a listener on `filled` (`Bin.filled`), reached
only through `setup()` on `this`. `src/bins/bins.ts` calls `left.watchAll()`
and `left.setup()`, posts `filled` through `right` and `emptied` through
`left`, and `Rack.slot`, set once in `Rack`, is set again by `Yard` through
`this.rack.slot = new Bin()`. `watchEmptied()` (`Bin.emptied`) is called only
as `bin.watchEmptied()` on a parameter of `watchEmpties` (R214).

| Call | Read as | On |
|---|---|---|
| `this.bus.onAny(…)` in `watchAll`, called as `left.watchAll()` | `left`'s: `busInstances: ['src/bins/bins.ts:left']` on `Bin.trace` | `emptied@…:left`, `filled@…:left` and the class's `loaded`; never `right`'s |
| `this.bus.on('filled', …)` in `watchFilled`, through `this.watchFilled()` in `setup`, called as `left.setup()` | `left`'s | `filled@…:left` alone: `right.post('filled', 3)` does not reach it |
| `fill`'s publish, which nothing read calls | the class's, every instance's | `filled@…:left` and `…:right`, `onEveryInstance` |
| `this.slot.post('loaded', count)` in `Rack.load` | not told apart: the field is set again through another object | the class's `loaded`, `busInstanceUnread` naming `this.rack.slot = new Bin()` |
| `this.bus.on('emptied', …)` in `watchEmptied`, called as `bin.watchEmptied()` on a parameter | not told apart: the class's, every instance's | `emptied@…:left`, `onEveryInstance`, `busInstanceUnread` saying `bin` is a parameter |

## Several values

`OrdersService.place` emits `order.placed` with two values, the order and its
source. The emit edge carries both types, and the contract check compares each
with the listener's parameter in its place: `placed(order, source: string)`
agrees; `counted(order, attempt: number)` is a `type_mismatch` on value 2,
keyed `<edge>#2`.

## A custom description of the emitter

`flowatlas.config.json` describes the emitter as `broker.custom`
`house-emitter`, as a project did before P408: `emit` and `on` on
`EventEmitter2`, `@OnEvent`. Every call and handler it matches is read once,
by the built-in `event-emitter`, on the service's or the class's channels; no
channel of no service is drawn, and one `description-redundant` row (`info`)
says the description can be removed.

The build says:

```
channels: 9 total, 8 joined (1 by pattern), 1 with no handler, 0 with no publisher
```
