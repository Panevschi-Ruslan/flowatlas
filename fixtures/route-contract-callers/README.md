# route-contract-callers fixture

A route's contract with its callers, answered in one call (P428). Four Nest
repositories and one configuration, so `flowatlas build` joins them.

Type-checked, never executed.

## The routes - `stock` and `pricing` (Nest)

- `stock`'s `StockController` serves `POST /items` (reads `name`,
  `quantity`), `POST /bins` (reads `label`, `zone`) and `POST /counts`
  (reads `sku`, `counted`), each in its handler.
- `pricing`'s `PricingController` serves `POST /items` too: the same path,
  reading `name` and `quantity`.

## The callers - `gateway` and `worker` (Nest)

- `GatewayStockClient.createItem` posts `{ name, qty }` to stock's
  `POST /items`: `quantity` sent as `qty`. `createBin` posts `{ label, zone }`.
- `GatewayPricingClient.createItem` posts `{ name, quantity }` to pricing.
- `GatewayCountsClient` posts to `POST /counts` four times; `auditCount`
  sends `count` where the route reads `counted`.
- `WorkerStockClient.createBin` posts `{ label, area }`: `zone` sent as `area`.

## What it proves

- `check_contract({edge: 'POST /items', from: 'gateway', to: 'stock'})`
  answers the caller's comparison in the same answer: `settled` says
  `1 caller: 2 differences (qty sent, not read; quantity read, not sent)`,
  and names no further call.
- `to` picks the route among the two services serving `POST /items`; a `to`
  that serves no such route, or names no service, says so with the services
  that do.
- `check_contract({edge: 'POST /bins'})` compares both callers and says one
  of the two differs; `from: 'worker'` keeps the worker's caller alone, and a
  `from` that keeps none says where the callers are.
- `POST /counts` has four callers, past the three compared inline: the pair
  calls stay in `next`, the one that differs first, and `differ` counts it.
