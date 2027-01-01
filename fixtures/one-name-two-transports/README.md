# one-name-two-transports fixture

Six services that use three names twice: two for two different things, one for one thing carried over.

Never executed. `kafkajs`, `ioredis` and `amqplib` are hand-written stubs.

## What it is for

R254. A channel is one node by its name, whatever carries it. What passes through it is what the transports and the bindings let pass:

| Name | Published by | Consumed by | Joined |
|---|---|---|---|
| `orders` | `orders`, on Kafka | `billing`, on Kafka | yes |
| `orders` | `orders`, on Kafka | `screens`, on Redis | no: one name on two transports, a `channel-ends-apart` row |
| `stock` | `stock`, on Kafka | `screens`, on Redis | yes: `relay` takes it on Kafka and publishes it on Redis |
| `refunds` | `orders`, a key on the exchange `sales` | `refunds`, the queue of that name | no: the queue is bound to `sales` by `refund.asked` alone, a `channel-ends-apart` row |

The two edges of a parted pair each name the other end under `meta.notReached`. `flow`, `impact`, `path`,
`dead`, the contracts, the rules, the page and the MCP tools read that word and nothing else.
