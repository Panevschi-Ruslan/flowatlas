# nest-mqtt fixture

MQTT read as a broker of its own (P410): a NestJS client the factory makes with
`Transport.MQTT`, an MQTT microservice's handlers and the native `mqtt` client
are drawn under the `mqtt` description, and the topic filters they subscribe by
with `+` and `#` are joined to every topic they hear.

Two services, built as a project (`flowatlas.config.json`).

`node_modules/mqtt` in each service is a hand-written stub of the client's
publish, subscribe and `message` listener surface. The framework's own packages
are the ones hoisted in `fixtures/node_modules`.

## sensors - publishes

| Call | Client | Channel |
|---|---|---|
| `this.client.emit('orders/eu/created', …)` | `READINGS`, made by `ClientProxyFactory.create({ transport: Transport.MQTT })` in a provider's factory | `orders/eu/created` |
| `this.client.emit('orders/us/created', …)` | the same | `orders/us/created` |
| `this.client.publish('orders/eu/shipped', …)` | native | `orders/eu/shipped` |
| `this.client.publish('$SYS/orders/load', …)` | native | `$SYS/orders/load` |

The provider's factory is also where the calls reader stops
(`call-through-token`, twice): what the token holds is made by a function, not
a class it can follow.

## alerts - receives

An HTTP application with an MQTT microservice connected to it (`src/main.ts`).

| Handler | Subscribes by | Hears |
|---|---|---|
| `AlertsController.onCreated` | `@EventPattern('orders/+/created')` | `orders/eu/created`, `orders/us/created` |
| `AlertsController.onAnyOrder` | `@EventPattern('orders/#')` | every `orders/` topic |
| `AlertsController.onShared` | `@EventPattern('$share/workers/orders/#')` | the same, drawn on `orders/#`, in the group `workers` (`meta.group`) |
| `AlertsController.onEverything` | `@EventPattern('#')` | every topic but `$SYS/orders/load`: no wildcard at the first level hears a topic starting with `$` |
| `LoadWatcher.onMessage` | `client.subscribe({ '$SYS/orders/load': …, 'orders/+/shipped': … })` and its `message` listener | `$SYS/orders/load` by name, `orders/eu/shipped` |
