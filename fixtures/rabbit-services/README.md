# rabbit-services fixture

A RabbitMQ topology split across services (R201): an exchange and a queue's
bindings are the broker's, so a binding written in one service feeds the
queue's consumer in another, and an exchange's type declared in one service is
read in every other. Three `amqplib` workers, built as a project
(`flowatlas.config.json`); `node_modules/amqplib` in each is the hand-written
stub in the library's shape.

## Who declares what

| Exchange | Type | Declared in |
|---|---|---|
| `orders` | topic | `shop` |
| `broadcasts` | fanout | `shop` |
| `payments` | direct | `setup` |

## setup - binds, consumes nothing

| Binding | Exchange |
|---|---|
| `billing.events` by `order.*` | `orders` (declared in shop) |
| `billing.events` by `payment.settled` | `payments` (declared here) |
| `billing.events` by `refund.issued` | `settings.refundsExchange`, not read |
| `billing.audit` with no key | `broadcasts` (declared in shop) |

## shop - declares and publishes

`order.created` and `order.eu.shipped` on `orders`, `payment.settled` on
`payments`, `audit.login` on `broadcasts`; `feedItem` sends to the queue `billing.feed` by its name.

## billing - consumes

| Consumer | Hears |
|---|---|
| `onEvent` (`billing.events`, bound in setup alone) | `order.created` through `order.* (exchange orders)`, static: `orders` is a topic exchange, as shop declares it; `payment.settled` by name; `refund.issued` as a name, its exchange not read, with a `queue-binding-unread` row. Each edge's `meta.binding` names `setup` and the line; one `queue-bound-in-another-service` note |
| `onAudit` (`billing.audit`, bound in setup) | `audit.login`, `via: fanout`; the queue's own name stays a channel of its own, never one the fan-out selects |
| `onNotice` (`billing.notices`, bound here on `orders`, which billing declares nowhere) | `order.eu.shipped` through `order.*.shipped (exchange orders)`, static, read as a topic pattern since shop declares `orders`: one `exchange-type-in-another-service` note, in place of the guess a single repository reads |
| `onLost` (`billing.lost`, bound here on `settings.lostExchange`) | `order.lost` as a name; the consumer's `meta.exchange` is `null` |

`FeedsWorker`, in the same file, binds queues of its own on exchanges only shop
declares (R208):

| Consumer | Hears |
|---|---|
| `onWire` (`billing.wire`, bound on `broadcasts` by `feedSettings.wireKey`, not read) | `audit.login`, `via: fanout`: shop declares `broadcasts` fanout, so the key does not matter. billing's `queue-binding-unread` row about the key gives way to one `exchange-type-in-another-service` note |
| `onRefund` (`billing.refunds`, bound on `orders` by `feedSettings.refundKey`, not read) | nothing but its queue's name: `orders` is a topic exchange, so the key decides; the `queue-binding-unread` row stays, saying so and naming shop |
| `onFeed` (`billing.feed`, bound on `broadcasts` by its own name) | `feedItem`'s `sendToQueue('billing.feed')` on the queue's name, which the guess on `broadcasts` also drew and which stays once the guess is taken back, and `audit.login`, `via: fanout` |
