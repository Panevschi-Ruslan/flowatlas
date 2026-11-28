# rabbit-topics fixture

RabbitMQ exchanges read by their type (P411): a binding's routing key is a
pattern on a topic exchange, ignored on a fanout one, a name on a direct one,
and beside the point on a headers one. Two services, built as a project
(`flowatlas.config.json`).

`node_modules/@golevelup/nestjs-rabbitmq` and `node_modules/amqplib` in each
service are hand-written stubs in the libraries' shape. The framework's own
packages are the ones hoisted in `fixtures/node_modules`.

## Where the exchanges are declared

| Exchange | Type | Declared in |
|---|---|---|
| `orders` | topic | `orders/src/app.module.ts` (in place) and `shipping/src/messaging/exchanges.ts` (a constant in another file, handed to `RabbitMQModule.forRoot(rabbitConfig)`) |
| `audit` | fanout | `shipping/src/messaging/exchanges.ts` |
| `legacy` | headers | `shipping/src/messaging/exchanges.ts` |
| `payments` | direct | `shipping/src/messaging/exchange-setup.ts`: `channel.assertExchange('payments', 'direct')` |
| `stock` | - | nowhere: its type is not read |
| `notices` | topic | the RMQ microservice of `shipping` (`src/main.ts`): `wildcards: true`, no `exchange`, so the exchange is named for the queue, `topic` by default |

## orders - publishes

| Call | Exchange | Channel |
|---|---|---|
| `amqp.publish('orders', 'order.created', …)` | `orders` | `order.created` |
| `amqp.publish('orders', 'order.eu.shipped', …)` | `orders` | `order.eu.shipped` |
| ``amqp.publish('orders', `order.${kind}`, …)`` | `orders` | `order.${…}`, a part not read (R183) |
| `amqp.publish('orders', key, …)`, `key` from `this.keyFor(kind)` returning `keys[kind] \|\| 'order.unknown'` | `orders` | `order.created`, `order.cancelled`, `order.unknown`: one of them, chosen from the table when the code runs, each edge `heuristic` saying so (P416) |
| `amqp.publish('audit', 'audit.login', …)` | `audit` | `audit.login` |
| `amqp.publish('audit', '', …)` | `audit` | `audit`: an empty key names the exchange |
| `amqp.publish('payments', 'payment.settled', …)` | `payments` | `payment.settled` |
| `amqp.publish('legacy', 'invoice.created', …, { headers })` | `legacy` | `invoice.created` |
| `amqp.publish('stock', 'stock.low', …)` | `stock` | `stock.low` |
| `this.notices.emit('notice.created' \| 'notice.eu.sent', …)` | the RMQ client `NOTICES` | `notice.created`, `notice.eu.sent` |

## shipping - receives

Every `@RabbitSubscribe` consumer carries `meta.exchange`. A pattern on an
exchange of a known type is drawn on a channel of its own,
`<key> (exchange <name>)`, so that the publish with a built key (`order.${…}`) is
a channel the patterns select rather than the pattern's own node.

| Handler | Binding | Hears |
|---|---|---|
| `OrdersConsumer.onOrderWord` | `orders`, `order.*` | `order.created`; `order.${…}` as a maybe |
| `OrdersConsumer.onEveryOrder` | `orders`, `order.#` | `order.created`, `order.eu.shipped`, `order.${…}` |
| `OrdersConsumer.onEverything` | `orders`, `#` | every channel published on `orders`, and nothing on `audit` or `payments` |
| `OrdersConsumer.onCreated` | `orders`, `*.created` | `order.created`; `order.${…}` as a maybe |
| `OrdersConsumer.onTwoKeys` | `orders`, `['order.created', 'order.*.shipped']` | `order.created` by name; `order.eu.shipped` by the pattern; `order.${…}` as a maybe |
| `OrdersConsumer.onAudit` | `audit` (fanout), key `ignored` | `audit.login` and `audit`, `via: fanout`, static |
| `OrdersConsumer.onPaymentWord` | `payments` (direct), `payment.*` | nothing: on a direct exchange `payment.*` is a key like any other |
| `OrdersConsumer.onSettled` | `payments`, `payment.settled` | `payment.settled`, by name |
| `OrdersConsumer.onInvoice` | `legacy` (headers), `invoice.created` | `invoice.created` by name, and an `exchange-by-headers` row (info) |
| `OrdersConsumer.onStock` | `stock` (type not read), `stock.*` | `stock.low`, heuristic, `because` saying the exchange's type is not read |
| `NoticesController.onNotice` | `@EventPattern('notice.*')` on the RMQ server | `notice.created` |
| `NoticesController.onAnyNotice` | `@EventPattern('notice.#')` | `notice.created`, `notice.eu.sent` |

The RMQ handlers' patterns are not scoped to an exchange: the client that
publishes to them is registered with options of its own, which may sit in
another repository; they are scoped to the transport.
