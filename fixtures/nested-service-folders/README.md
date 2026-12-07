# nested-service-folders

A service whose folder holds two other services (R205): `server` is an Express
application (`main.ts`, `GET /health`) with no `src` and no tsconfig, so its
whole folder is its code, and `server/apps/orders` and `server/apps/billing` are
Express applications of their own, each configured as a service.
`server/shared` is a folder of the server's own and no service.

| Expected | Why |
|---|---|
| `server` has `GET /health` only | the directories of `orders` and `billing` are services in the configuration, so they are left out of the server's reading |
| `GET /orders`, `POST /orders` in `orders`, `GET /invoices/:param` in `billing`, once each | each is read as itself; before R205 each was drawn in `server` as well |
| `server` reads `shared/clock.ts` | a folder below that is no service stays the outer service's code |

The `express` stubs are in each service's `node_modules`.
