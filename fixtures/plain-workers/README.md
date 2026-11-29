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

Type-checked, never executed:

```
./node_modules/.bin/tsc -p fixtures/plain-workers/orders/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/plain-workers/billing/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/plain-workers/shipping/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/plain-workers/dispatch/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/plain-workers/notifier/tsconfig.json --noEmit
```

`node_modules/kafkajs`, `node_modules/amqplib` and `node_modules/nats` in each
service are hand-written stubs (committed).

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

Each edge from a binding carries `meta.binding` (the queue where its name is
read, the exchange, the key). Two `queue-binding-unread` rows: the binding on
an exchange not read, and `AuditTap`'s, joined to no consumer (folded under one
reason in the graph, as every `info` row is). The queue the broker names has
no `channel-dynamic` row: it is fed by its binding alone.

Every service is typed `worker` and read; none is skipped as `unknown`.
