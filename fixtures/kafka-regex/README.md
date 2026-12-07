# kafka-regex fixture

The native Kafka client (P412): a producer's `send` and `sendBatch`, and
consumers subscribed by name and by regular expression, read with the P407
join. Two services and one configuration, so `flowatlas build` joins them:

- `orders` publishes on a `kafkajs` producer: `send({ topic, messages })` to
  eight topics and one `sendBatch({ topicMessages })` with two entries, one
  publish each;
- `billing` subscribes on five `kafkajs` consumers, each with its own `run`:
  `ReturnsListener`'s is written in another method from its `subscribe` (R200).

Type-checked, never executed:

```
./node_modules/.bin/tsc -p fixtures/kafka-regex/orders/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/kafka-regex/billing/tsconfig.json --noEmit
```

`node_modules/kafkajs` in each service is a hand-written stub (committed); the
Nest types come from the shared fixture manifest.

## What it must produce

| Subscription (billing) | Handler | Selects (`via: pattern`) |
|---|---|---|
| `subscribe({ topic: /^orders\./ })` | `OrdersListener.start` (its `eachMessage` is written in place) | `orders.created`, `orders.cancelled` |
| `subscribe({ topics: [PAYMENTS, 'audit'] })`, `PAYMENTS` an imported `const` holding `/^payments\.(paid|refunded)$/` | `PaymentsListener.dispatch` (`eachMessage` delegates to it) | `payments.paid`, `payments.refunded`, not `payments.failed`; `audit` by its name |
| `subscribe({ topics: [new RegExp('^SHIPPING\\.', 'i')] })` | `ShippingListener.onBatch` (`eachBatch`) | `shipping.dispatched`: the `i` flag is kept |
| ``subscribe({ topic: new RegExp(`^${tenant}\\.`) })`` | `TenantListener.onTenant` | nothing: one `pattern-unreadable` row, no channel |
| `subscribe({ topic: /^returns\./ })` in `start`, `run` on the same field in `listen` (R200) | `ReturnsListener.listen` (its `eachBatch` is written in place there) | `returns.requested`, `returns.received`, `returns.refunded` |

Each regular expression is drawn on a channel named by its text
(`channel:/^orders\./`), marked with the `regex` pattern, and joined by the
linker to every topic it selects.

## Choices on the topic

| Where | Branch | Drawn on |
|---|---|---|
| `OrdersListener.start`, `switch (topic)` | `case 'orders.created'` -> `onCreated` | `orders.created` |
| | `case 'orders.cancelled'` -> `onCancelled` | `orders.cancelled` |
| | `case 'invoices.sent'` -> `onInvoice` | nothing: the subscription does not select it; one `topic-choice-unread` row |
| `PaymentsListener.dispatch`, `if (payload.topic === …)` | `'audit'` -> `onAudit` | `audit` |
| | `'payments.paid' \|\| 'payments.refunded'` -> `onPayment` | `payments.paid`, `payments.refunded` |
| `ReturnsListener.listen`, `switch (batch.topic)` in an `eachBatch` (R200) | `case 'returns.requested'` -> the method `onRequested` | `returns.requested` |
| | `case 'returns.received'` -> `restock`, a function of the module | `returns.received` |
| | `case 'returns.refunded'` -> `recordRefund`, imported from `returns.ledger.ts` | `returns.refunded` |

Each branch's method or function is a consumer of its own, on the topics it chooses only,
beside the subscription's consumer, which stays on everything it subscribes
to. `payments.failed` is in the link report's `noConsumers`: nothing selects
it.
