# own-decorator-listeners fixture

A service's own decorators round `@OnEvent`, and event names its own helpers
compute (R221). One NestJS service, `shop`, with `@nestjs/event-emitter` and
wildcards on (`EventEmitterModule.forRoot({ wildcard: true })`).
`node_modules/@nestjs/event-emitter` and `node_modules/eventemitter2` are the
hand-written stubs of `fixtures/nest-event-emitter`.

## Listeners marked by a decorator of the service's own

`src/events/decorators.ts` writes the framework's decorator inside decorators
of its own; each listener in `BatchListeners` is read as `@OnEvent` with what
its own decorator hands it, its consumer and edges carrying `meta.via` - the
decorator written on it:

| Listener | Decorator | Read as |
|---|---|---|
| `billed` | `@OnBatchEvent(ACCOUNT_BILLED)`: `OnEvent(event)(target, key, descriptor)` | `account.billed` |
| `closed` | `@OnBatchEvent(ACCOUNT_CLOSED)` beside `@Traced('closed')` | `account.closed` |
| `invoiceCreated` | `@OnRecordEvent('invoice', RecordAction.Created)`: `` const event = `${entity}.${action}` `` | `invoice.created` |
| `invoiceChanged` | `@OnRecordEvent('invoice', RecordAction.Updated)` and `@OnRecordEvent('invoice', RecordAction.Deleted)` | `invoice.updated` and `invoice.deleted` |
| `opened` | `@OnQuietEvent('account.opened')`: `applyDecorators(OnEvent(event, { async: true }))` | `account.opened` |
| `paused` | `@OnEventWith({ async: true }, 'account.paused')`: answers `OnEvent(event, options)`, the name second | `account.paused` |
| `reopened` | `@OnAccountEvent('reopened')`: ``OnBatchEvent(`account.${event}`)``, one of its own one level in | `account.reopened` |
| `counted` | `@OnStockCounted`: `const OnStockCounted = OnEvent('stock.counted')` | `stock.counted` |
| `fromSettings` | `@OnQuietEvent(settings.closedEvent)` | nothing: a `channel-const-unresolved` row |
| `idle` | `@Traced('idle')`, which applies nothing a description knows | nothing |

## Names computed by a helper

`RecordEvents` is the service's one emitter; every name it emits is computed
from what its callers hand it, and is read at each call that decides it:

| Publish | Name built as | Read at | Channel |
|---|---|---|---|
| `emitRecordBatch` | `recordEventName(entity, action)`, both taken out of the batch | `AccountsService.createInvoices` | `invoice.created`: `BatchListeners.invoiceCreated`, and `AuditListeners.created` by `*.created` |
| | | `AccountsService.updateAny` (the entity worked out when the code runs) | `${…}.updated`, no handler |
| `emitAudit` | `auditEventName({ entity, action })`, a destructured parameter | `AccountsService.deleteInvoices` | `audit.invoice.deleted`: `AuditListeners.deleted` by `audit.*.deleted` |
| `emitAccountEvent` | `` `account.${event}` `` | `AccountsService.bill`, `.close` | `account.billed`, `account.closed` |
| `emitCounted` | `stockEventName('north')`: `'stock.' + warehouse + '.counted'` | where it is written | `stock.north.counted`: `RecordEvents.watchCounted`, whose `on(stockEventName('north'), …)` is read through the same helper |

`account.opened`, `account.paused`, `account.reopened`, `invoice.updated`,
`invoice.deleted` and `stock.counted` have a handler and no publisher, and say
so; `${…}.updated` is a name read in part, which joins no name written out.
