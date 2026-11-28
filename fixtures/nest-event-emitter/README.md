# nest-event-emitter fixture

Events emitted inside one process (P408): `@nestjs/event-emitter` over
`eventemitter2`, read with no configuration. Three services, each with an
emitter of its own, so `flowatlas build` shows that an in-process channel is
the service's own and never joins another service's.

`node_modules/@nestjs/event-emitter` and `node_modules/eventemitter2` in each
service are hand-written stubs (committed): the module, the decorator and the
emitter, in the real packages' shape.

## shop - patterns on (`EventEmitterModule.forRoot({ wildcard: true })`)

The probe from P407, now read built in:

| Channel | Publisher | Handlers |
|---|---|---|
| `order.created@shop` | `OrdersService.create` (`emit`) | `created`, `StockService.hold` (`on`), `anyOrder` and `everything` by pattern, `AuditService.record` (`onAny`) |
| `order.shipped@shop` | `OrdersService.ship` (`emit`) | `notify` (`@OnEvent(['order', 'shipped'])`: a list is the segments of one name), `AuditService.firstShipments` (`many`), `anyOrder` and `everything` by pattern, `AuditService.record` |
| `payment.refunded@shop` | `OrdersService.refund` (`emitAsync`) | `everything` by pattern, `AuditService.record` |
| `Symbol(stock.low)@shop` | `StockService.reserve` | `everything` (a symbol is one segment to `**`), `AuditService.record` |
| `order.*@shop` | the pattern of `anyOrder`: selects `order.created`, `order.shipped` | |
| `**@shop` | the pattern of `everything`: selects the three named events and the symbol | |
| `**.*.shipped@shop` | the pattern of `neverHeard`: none | |

`order.*` and `**` have no "no publisher" row: each selects a channel with a
publisher.

The library is followed where it differs from a plain reading of its
patterns (checked against eventemitter2 6.4.9, P408 D1). With wildcards on
it never registers a listener on a symbol, so `StockService.restock`
(`@OnEvent(STOCK_LOW)`) is joined to nothing and a `pattern-unreadable` row
says why. It walks a name once, so `**.*.shipped` - `**` taking every segment
left - is handed no name: one `pattern-unreadable` row, and a channel with no
publisher, where a plain reading would join it to `order.shipped`.

## billing - patterns off (`EventEmitterModule.forRoot()`)

`InvoicesService.open` emits an `order.created` of its own, handled by
`InvoicesService.book`: the channel `order.created@billing`, never joined to
the shop's. `@OnEvent('invoice.*')` is a plain name here, as the library reads
it with `wildcard` off, so `invoice.*@billing` has no publisher and
`invoice.paid@billing` no handler - reported as any such channel is.

## warehouse - names split on `:` (`forRoot(EVENTS)`, a `const`)

`@OnEvent('stock:*')` selects `stock:received` and `stock:counted`;
`@OnEvent('stock.*')` holds no segment that is a wildcard once split on `:`,
so it is a plain name nothing sends. `emit('restock:*')` is a publish sent to
a pattern: joined to `restock:north` and `restock:south`, each handled, and
to the listener registered under `restock:**` (`anyRestock`), whose `**` the
published `*` takes as one segment, as the library does.

The build says:

```
channels: 18 total, 14 joined (9 by pattern), 1 with no handler, 3 with no publisher
```
