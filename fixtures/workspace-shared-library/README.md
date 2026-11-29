# workspace-shared-library

A workspace that keeps one manifest for everything (R180), with three
applications under `apps/` sharing one library, `libs/catalog`, through the
`@store/catalog` alias the root tsconfig declares (R190). The library declares
a route (`StockController`, `GET /stock/:sku`, registered by
`CatalogHttpModule`) and a handler (`RestockConsumer`, `stock.low`, registered
by `CatalogModule.register(...)` only when it is configured with
`role: 'warehouse'`).

Every application imports the library, so each reads it whole. Before R190
each drew both ways in, and `stock.low` had a handler in every application.

| Expected | Why |
|---|---|
| `GET /stock/:param` in `storefront`, not `RestockConsumer.onLow` | `StorefrontModule` imports `CatalogHttpModule`, which registers the controller, and `CatalogModule.register({ role: 'storefront' })`, whose `controllers` the bound `role` leaves empty |
| `stock.low` consumed in `warehouse`, no `GET /stock/:param` there | `WarehouseModule` imports `CatalogModule.register({ role: 'warehouse' })` only |
| `storefront` still calls `CatalogService.find` in the library | only ways in are placed; the code they call is read by every application that imports it |
| both ways in in `reports`, and a `shared-ways-in-unplaced` row at its `main.ts` | the root module is chosen at run time (`roots[process.env.REPORTS_MODE]`, also `application-root-unread`), so nothing says what it registers, and the ways in are kept as before |

The `@nestjs/*` stubs come from `fixtures/node_modules`, as for every NestJS
fixture.
