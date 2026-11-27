# nest-nats fixture

NATS read as a broker of its own (P410): a NestJS client registered with
`Transport.NATS`, a NATS microservice's handlers and the native `nats` client
are drawn under the `nats` description, and the subjects they subscribe by with
`*` and `>` are joined to every subject they hear.

Two services, built as a project (`flowatlas.config.json`).

`node_modules/nats` in each service is a hand-written stub of the client's
connection, subscription and codec surface. The framework's own packages are
the ones hoisted in `fixtures/node_modules`.

## orders - publishes

| Call | Client | Transport read from | Channel | Adapter |
|---|---|---|---|---|
| `this.events.emit('orders.created', …)` | `ORDER_EVENTS` | the `ClientsModule.register` entry of its token | `orders.created` | `nats` |
| `this.audit.emit('audit.recorded', …)` | `AUDIT` | the same, `Transport.TCP` | `audit.recorded` | `nestjs-kafka` (TCP is claimed by no description: read as before) |
| `this.events.emit('orders.eu.shipped', …)` | `ORDER_EVENTS` | token | `orders.eu.shipped` | `nats` |
| `` this.events.emit(`orders.eu.${reason}`, …) `` | `ORDER_EVENTS` | token | `orders.eu.*`, a part not read | `nats` |
| `this.events.send('orders.quote', …)` | `ORDER_EVENTS` | token | `orders.quote` (`rpc`) | `nats` |
| `this.nc.publish('orders.paid', …)` | native | the receiver's type | `orders.paid` (`message`) | `nats` |

## shipping - receives

The microservice is created with `Transport.NATS` and `queue: 'shipping-workers'`
in a constant (`src/main.ts`), so its handlers are NATS consumers in that queue
group (`meta.group`).

| Handler | Subscribes by | Hears |
|---|---|---|
| `ShippingController.onOrder` | `@EventPattern('orders.*')` | `orders.created`, `orders.paid`, `orders.quote` - one token |
| `ShippingController.onAnyOrder` | `@EventPattern('orders.>')` | every subject above, `orders.eu.shipped` and `orders.eu.*` included |
| `ShippingController.quote` | `@MessagePattern('orders.quote')` | `orders.quote`, by name |
| `CancellationsSubscriber.onCancelled` | `nc.subscribe('orders.*.cancelled', { queue: 'cancellations', callback })` | `orders.eu.*` as a maybe: the part not read may be `cancelled`; group `cancellations` |
| `CancellationsSubscriber.drainEurope` | `for await (const msg of nc.subscribe('orders.eu.>'))` | `orders.eu.shipped`, and `orders.eu.*` as a maybe |

`audit.recorded` is the one channel with no handler: nothing listens on TCP here.
