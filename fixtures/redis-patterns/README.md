# redis-patterns fixture

Subscriptions by pattern on Redis pub/sub (P409), read with the P407 join.
Three services and one configuration, so `flowatlas build` joins them:

- `orders` publishes on a plain client (`redis`) and through a Nest client
  registered with `Transport.REDIS` (`ClientsModule.register`), and subscribes
  on another plain client, by pattern (`pSubscribe`, `PSUBSCRIBE`) and by name
  (`subscribe`);
- `notifier` is a NestJS microservice on `Transport.REDIS` with
  `options.wildcards: true`, its options a `const` away from the call;
- `audit` is one on the same transport with `wildcards` left off.

Type-checked, never executed:

```
./node_modules/.bin/tsc -p fixtures/redis-patterns/orders/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/redis-patterns/notifier/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/redis-patterns/audit/tsconfig.json --noEmit
```

`redis` and the Nest types come from the shared fixture manifest.

## What it must produce

| Subscription | Selects (`via: pattern`) |
|---|---|
| `pSubscribe('orders:*')` (orders), `@EventPattern('orders:*')` (notifier) | `orders:created`, `orders:eu:created`, `orders:a:paid`, `orders:eu:paid` - `*` crosses `:` - and `orders:refunded`, published through the Nest client |
| `pSubscribe('orders:?:paid')` | `orders:a:paid`, not `orders:eu:paid` |
| `PSUBSCRIBE('parcel:[cs]hipped')`, `@EventPattern('parcel:?hipped')` | `parcel:shipped`, `parcel:chipped`, not `parcel:skipped` |
| `pSubscribe('alerts:\\*')` | nothing: an escaped star is a star, and `alerts:urgent` is not `alerts:*`; one `pattern-selects-nothing` row |
| `subscribe('parcel:skipped')` | a name, joined by its name |
| `@EventPattern('invoice.created')`, `@EventPattern('invoice.*')` (audit) | names: the first joined by its name, the second a channel called `invoice.*` that nothing publishes |
| `` pSubscribe(`stock:${warehouse}:*`) `` | kept as the name `stock:${…}:*` (the part not read is `${…}`, R183; the last `*` is the code's), one `pattern-unreadable` row; `doctor --missing` does not count it as a channel nothing publishes, the row saying it instead (R209) |

Every producer and consumer is on `redis-pubsub`, the Nest ones included: a
Nest client or handler registered with the Redis transport (P410's transport
split) and a plain client of it are one transport, so the notifier's patterns
select what `orders` publishes on either client.
