# nest-rabbitmq fixture

`AmqpConnection.publish(exchange, routingKey, msg)` and `@RabbitSubscribe`, plus
a `ClientProxy` on the RMQ transport — the two ways a Nest repo talks to
RabbitMQ, side by side, because the `nestjs-rabbitmq` adapter owns both.

Type-checked, never executed:

```
./node_modules/.bin/tsc -p fixtures/nest-rabbitmq/tsconfig.json --noEmit
```

`node_modules/amqplib` and `node_modules/@golevelup/nestjs-rabbitmq` are
hand-written stubs (committed). `@nestjs/microservices` is installed for real in
`fixtures/node_modules`.

The channel is the **routing key**, never the exchange: the exchange is
`meta.exchange` on the producer and on a `@RabbitSubscribe` consumer (P411),
and the queue is `consumer.meta.queue`. `orders-x` is declared a topic exchange
in `src/app.module.ts`, and every key bound on it here is a name, so no
pattern is drawn. That is what
lets `channel:order.created` here be the same id as `channel:order.created` in
`nest-kafka` — channel ids carry no repo, no service and no transport (I6, §12).

## Why `@nestjs/microservices` is in `package.json`

This is the D4 case. `nestjs-tcp`, the framework's TCP transport, detects on
`@nestjs/microservices` (since R185; `nestjs-kafka` did before, and now needs
`kafkajs` or a read `Transport.KAFKA`), so a repo that talks RabbitMQ through a
`ClientProxy` puts two adapters on the same call. What the fixture pins down is the outcome,
not which adapters ran:

- `src/orders/orders.service.ts:55` produces **one** `producer` node on
  `channel:order.cancelled`, never two.
- The `RMQ_CLIENT` token is registered with `Transport.RMQ`
  (`src/app.module.ts:22`) and `Transport.KAFKA` appears nowhere in the source,
  so the resolvable-token tie-breaker points at `nestjs-rabbitmq`: that is the
  `meta.adapter` on the producer.
- The microservice is connected with `Transport.RMQ` (`src/main.ts`), so the
  `@EventPattern('order.cancelled')` handler is `nestjs-rabbitmq`'s too, and
  `channel:order.cancelled` carries that adapter alone: since P411 the
  `nestjs-rabbitmq` description reads the framework's shared shapes only where
  `Transport.RMQ` is read, and `nestjs-tcp` reads them only where TCP is, or no
  transport is read.
- If both adapters are nonetheless recorded, they belong in the channel's
  `meta.adapters` array (D4) — one channel node either way, since `channel:` ids
  carry no adapter name.

## Producers — `src/orders/orders.service.ts`

| Call site | Line | Channel | `meta.kind` | `meta.exchange` | Confidence | `unresolved.reason` |
|---|---|---|---|---|---|---|
| `amqp.publish('orders-x', 'order.created', event, opts)` | 34 | `order.created` | `message` | `orders-x` | static | — |
| `amqp.publish(ORDERS_EXCHANGE, RoutingKeys.ORDER_REFUNDED, event)` | 41 | `order.refunded` | `message` | `orders-x` | static | — |
| `amqp.publish('orders-x', routingKey, event)` | 48 | none | `message` | `orders-x` | heuristic | `channel-dynamic` |
| `client.emit('order.cancelled', event)` | 55 | `order.cancelled` | `event` | — | static | — |

`meta.channelVia`: `literal` (34, 55), `enum` (41), `dynamic` (48). Line 41 also
shows that both arguments are resolved independently — the exchange through a
`const`, the routing key through an enum member.

## Consumers

| Handler | File:line | Channel | `meta.queue` | `meta.entryId` | Confidence |
|---|---|---|---|---|---|
| `@RabbitSubscribe({ exchange: 'orders-x', routingKey: 'order.created', queue: 'orders-created-q' })` | `src/orders/orders.consumer.ts:21` | `order.created` | `orders-created-q` | `entry:nest-rabbitmq:event:order.created` | static |
| `@RabbitSubscribe({ exchange: ORDERS_EXCHANGE, routingKey: RoutingKeys.ORDER_REFUNDED, queue: 'orders-refunded-q' })` | `src/orders/orders.consumer.ts:33` | `order.refunded` | `orders-refunded-q` | `entry:nest-rabbitmq:event:order.refunded` | static |
| `@EventPattern('order.cancelled')` | `src/orders/orders.controller.ts:13` | `order.cancelled` | — | `entry:nest-rabbitmq:event:order.cancelled` | static |

`@RabbitSubscribe` is not a P01 entry decorator, so the channel reader draws the
way in for those two itself (R133); `@EventPattern` is one, so the third must
point back at the entry P01 already made rather than duplicating it (D1). Both
cases in one fixture, on purpose.

The two `@RabbitSubscribe` edges carry two `params` — the message and the raw
frame the library passes beside it — and a `meta.body` naming the first of them.
Which parameter is the message is the description's statement, not a count of
how many a handler declared.

`order.created`, `order.refunded` and `order.cancelled` each end up with one
`channel` node shared by the producer and the consumer in this repo.

## Deliberately unresolvable constructs

| Construct | Where | Reason it must produce |
|---|---|---|
| `routingKey` parameter | `src/orders/orders.service.ts:48` | `channel-dynamic`, hint `add @Emits('<topic>') on OrdersService.publishTo` |

The producer on line 48 still keeps `meta.exchange: "orders-x"`: a resolved
exchange and an unresolved routing key is the normal state of a partially
dynamic publish, and dropping the whole node would lose the site.

`amqplib` is used for its types only (`ConsumeMessage`, `Options.Publish`) and
never as a call receiver, which is what a real repo does once
`@golevelup/nestjs-rabbitmq` owns the connection. It is still the detection key
for the adapter (§7).

`expected.graph.json` is deliberately absent: it is generated once the P04 passes
exist and reviewed as a diff.
