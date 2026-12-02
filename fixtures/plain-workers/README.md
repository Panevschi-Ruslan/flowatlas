# plain-workers fixture

Services built on a broker's client alone, with no web framework (P415): each
manifest declares a broker client and nothing else, so `init` and `link` type it
`worker` and `build` reads it with the server reader - no routes to find, the
broker passes as for any service, its subscriptions its ways in. Five services
and one configuration, so `flowatlas build` joins them:

- `orders` publishes `order.placed` on a `kafkajs` producer;
- `billing` is a `kafkajs` consumer group on `order.placed`, its `eachMessage`
  handing each order to `charge`;
- `shipping` is a second consumer group on `order.placed`, and an `amqplib`
  publisher: it sends each order on as `shipment.requested` with
  `sendToQueue`;
- `dispatch` is an `amqplib` consumer of the `shipment.requested` queue, and
  announces `shipment.dispatched` on NATS;
- `dispatch` also binds queues to exchanges (P417): `dispatch.updates` is bound
  on the topic exchange `shipments` by `shipment.*.delayed`, on the direct
  exchange `carriers` by a key in a constant, and on an exchange not read by
  `shipment.lost`; a queue the broker names (`assertQueue('')`) is bound on the
  fanout exchange `broadcasts`; and `AuditTap` binds a queue it is handed,
  which no consumer reads. `shipping` publishes on each exchange with
  `channel.publish`;
- `notifier` is a NATS subscriber of `shipment.dispatched`, in a queue group,
  with a callback.

Subscriptions written with no class around them (R191), read like one in a
method, the consumer named for the handler:

- `orders` also publishes `order.refunded` and `order.disputed`, and adds a job to the `receipts`
  queue (`bullmq`);
- `billing/src/refunds.ts` is a `kafkajs` consumer written as module-level
  functions: `run` subscribes and hands `consumer.run` the `const` arrow
  `handleRefund` by name; `billing/src/disputes.ts` hands its runner a method
  of the options object that does more than hand the message on, drawn as
  `listenForDisputes.eachMessage@21`; `billing/src/receipts.ts` makes a `bullmq` worker at
  the module's top with the function `sendReceipt`;
- `shipping/src/returns.ts` sends `return.requested` and `return.cancelled`;
  `dispatch/src/returns.ts` consumes them in the exported function
  `startReturns`: one queue by the function declaration `onReturn`, the other
  by a callback written in place that does more than hand the message on,
  drawn as a function of its own, `startReturns.consume@22`;
- `dispatch/src/notices.ts` announces four more subjects on NATS, and
  `notifier/src/alerts.ts` subscribes at the module's top (an ES module, with
  a top-level `await`): a callback that only calls `onDelayed` is `onDelayed`;
  one that does more is the callback itself, `callback@34`, as the walk over
  the module names it; a handler looked up at run time names nothing, so the
  module's top, `alerts.ts:top`, stands for it, with a
  `consumer-handler-unresolved` row; and a subscription in a constructor is
  read as one in a method (R198): its callback only calls `onDelayed`, so the
  consumer is `onDelayed`;
- in a class, `NotifierWorker.listenForDeliveries`, a field holding a
  function, subscribes to `shipment.delivered` (announced by `dispatch`) and
  hands over the field `onDelivered` by reference: read as a method's
  subscription, the consumer `NotifierWorker.onDelivered`.

Read whole (R200):

- `billing/src/chargebacks.ts` subscribes in `subscribeChargebacks` and hands
  the same module-level consumer its handler in `runChargebacks`: the `run` is
  paired with the `subscribe` though another function holds it. The handler,
  the `const` arrow `route`, chooses on the topic with no class around it, one
  branch running the module's `onOpened`, the other the imported `charge`;
- `billing/src/payouts.ts` hands the consumer that subscribes to
  `payout.sent` to `startRun`, a function of the module whose `run` on its
  parameter hands over `onPayoutSent`: followed one step into it (R207); and
  subscribes to `payout.failed` in `subscribeFailures`, on the consumer its
  caller hands in and then runs with `onPayoutFailed`; and, further away
  (R211), hands the consumer that subscribes to `payout.held` to
  `startHolds`, which hands it on to `runHolds`, whose `run` hands over
  `onPayoutHeld`; and subscribes to `payout.reversed` in
  `subscribeReversals`, two callers in, the outer caller handing the same
  consumer to `runReversals`, whose `run` hands over `onPayoutReversed`;
- `dispatch/src/returns.ts` consumes the queue `return.*.audit`, which
  `shipping` sends to by that name: the `*` is a character of the queue's
  name, never a key pattern.

Type-checked, never executed:

```
./node_modules/.bin/tsc -p fixtures/plain-workers/orders/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/plain-workers/billing/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/plain-workers/shipping/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/plain-workers/dispatch/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/plain-workers/notifier/tsconfig.json --noEmit
```

`node_modules/kafkajs`, `node_modules/amqplib`, `node_modules/nats` and
`node_modules/bullmq` in each service are hand-written stubs (committed).

## What it must produce

| Channel | Published by | Consumed by |
|---|---|---|
| `order.placed` (Kafka topic) | `orders` `placeOrder` | `billing` `start`, `shipping` `start` |
| `shipment.requested` (queue) | `shipping` `requestShipment` | `dispatch` `start` |
| `shipment.dispatched` (NATS subject) | `dispatch` `onRequested` | `notifier` `start` |
| `shipment.eu.delayed` (exchange `shipments`) | `shipping` `reportDelay` | `dispatch` `onUpdate`, through the pattern `shipment.*.delayed (exchange shipments)` |
| `carrier.assigned` (exchange `carriers`) | `shipping` `assignCarrier` | `dispatch` `onUpdate`, by the key |
| `broadcasts` (exchange `broadcasts`, no key) | `shipping` `broadcastShipment` | `dispatch` `onBroadcast`, `via: fanout` |
| `dispatch.updates` (queue) | nothing | `dispatch` `onUpdate`, by the queue's name |
| `shipment.lost` | nothing | `dispatch` `onUpdate`, the key as a name: the exchange is not read |
| `order.refunded` (Kafka topic) | `orders` `refundOrder` | `billing` `handleRefund` |
| `order.disputed` (Kafka topic) | `orders` `disputeOrder` | `billing` `listenForDisputes.eachMessage@21` |
| `receipts` (queue) | `orders` `placeOrder` | `billing` `sendReceipt` |
| `return.requested` (queue) | `shipping` `requestReturn` | `dispatch` `onReturn` |
| `return.cancelled` (queue) | `shipping` `cancelReturn` | `dispatch` `startReturns.consume@22` |
| `return.*.audit` (queue) | `shipping` `auditReturn` | `dispatch` `onAudit`, by the name: no pattern |
| `chargeback.opened` (Kafka topic) | `orders` `openChargeback` | `billing` `route`, and its branch `onOpened` |
| `chargeback.closed` (Kafka topic) | `orders` `closeChargeback` | `billing` `route`, and its branch `charge` |
| `payout.sent` (Kafka topic) | `orders` `payOut` | `billing` `onPayoutSent`, run by `startRun` on its parameter |
| `payout.failed` (Kafka topic) | `orders` `failPayout` | `billing` `onPayoutFailed`, run by the caller of `subscribeFailures` |
| `payout.held` (Kafka topic) | `orders` `holdPayout` | `billing` `onPayoutHeld`, run by `runHolds` two functions on |
| `payout.reversed` (Kafka topic) | `orders` `reversePayout` | `billing` `onPayoutReversed`, run by `runReversals`, which the outer caller of `wireReversals` hands it to |
| `shipment.delayed` (NATS subject) | `dispatch` `announceDelay` | `notifier` `onDelayed` |
| `shipment.stranded` (NATS subject) | `dispatch` `announceLoss` | `notifier` `callback@34`, queue group `notifiers` |
| `shipment.returned` (NATS subject) | `dispatch` `announceReturn` | `notifier` `alerts.ts:top` |
| `shipment.delivered` (NATS subject) | `dispatch` `announceDelivery` | `notifier` `NotifierWorker.onDelivered` |
| `shipment.paged` (NATS subject) | `dispatch` `announcePage` | `notifier` `onDelayed`, subscribed in `Pager`'s constructor (R198) |

Each edge from a binding carries `meta.binding` (the queue where its name is
read, the exchange, the key). Two `queue-binding-unread` rows: the binding on
an exchange not read, and `AuditTap`'s, joined to no consumer (folded under one
reason in the graph, as every `info` row is). The queue the broker names has
no `channel-dynamic` row: it is fed by its binding alone.

Every service is typed `worker` and read; none is skipped as `unknown`.
