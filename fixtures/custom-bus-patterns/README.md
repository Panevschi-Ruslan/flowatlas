# custom-bus-patterns fixture

A bus of the project's own, described in the configuration, that says how it
subscribes by a pattern (R193): `tenant-bus` declares
`subscriptionSpelling.pattern` as `:`-separated segments with `*` for one
segment, so its subscriptions are patterns as NATS's or Redis's are.
`ledger-bus` declares nothing, so its names are names and `*` a character
like any other (R183). Two services and one configuration, so `flowatlas build`
joins them.

- `tenants` publishes on each bus twice: on a name built from the tenant, its
  middle part not read (`` `tenant:${tenantId}:events` ``, spelled
  `tenant:${…}:events`), and on a name written whole (`tenant:a:events`); the
  same for `ledger:…:entries`;
- `audit` subscribes `tenant:*:events` on the first bus and
  `ledger:*:entries` on the second, in `AuditListener.start`.

Type-checked, never executed:

```
./node_modules/.bin/tsc -p fixtures/custom-bus-patterns/tenants/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/custom-bus-patterns/audit/tsconfig.json --noEmit
```

## What it must produce

| Subscription | Joined to | How |
|---|---|---|
| `tenant:*:events` (`tenant-bus`) | `tenant:a:events` | a match, through the pattern |
| `tenant:*:events` (`tenant-bus`) | `tenant:${…}:events` | a maybe: some values of the part not read fit, some do not |
| `ledger:*:entries` (`ledger-bus`) | nothing | a name: no publish is to `ledger:*:entries` itself |
