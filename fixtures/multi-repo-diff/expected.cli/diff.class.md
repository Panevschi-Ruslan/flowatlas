## flowatlas diff

`HEAD~1` → `working tree`

| service | base | head | read |
| --- | --- | --- | --- |
| `billing` | 392089da | working tree | base from cache |
| `gateway` | working tree | working tree | unchanged |
| `orders` | 08ad86ef | working tree | base from cache |

## Warnings

- **ref-not-found** — gateway: ref HEAD~1 not found, so it was read as it stands and assumed unchanged. Pass --service, or use a ref that exists in every repository.
- **service-read-in-part** — billing was read in part: @nestjs/axios is not installed, so a request from it to gateway or orders may be missing here (src/invoices/orders.client.ts:10). Install it in billing, then run flowatlas build

## Impact

| changed | service | reachable from |
| --- | --- | --- |
| `InvoicesConsumer.onOrderCreated` | billing | 2 http entries (gateway, orders), 1 consumer (billing) |
| `ShipmentsService.track` | orders | 1 http entry (orders) |
| `billing` | billing | no entry points and nothing reaches it — see `flowatlas dead --config <scratch>/project/flowatlas.config.json` |
| `GET /shipments/:param` | orders | 1 http entry (gateway); as of base — this node is gone in head |
| `OrdersService.legacy` | orders | no entry points and nothing reaches it — see `flowatlas dead --config <scratch>/project/flowatlas.config.json` (as of base) |

<details><summary>InvoicesConsumer.onOrderCreated — ways in</summary>

| entry | service | kind | confidence |
| --- | --- | --- | --- |
| `entry:billing:event:order.created` | billing | event | static |
| `entry:orders:http:POST:/orders` | orders | http | static |
| `entry:gateway:http:POST:/orders` | gateway | http | static |

</details>

<details><summary>ShipmentsService.track — ways in</summary>

| entry | service | kind | confidence |
| --- | --- | --- | --- |
| `entry:orders:http:GET:/shipments/:param/status` | orders | http | static |

</details>

<details><summary>GET /shipments/:param — ways in</summary>

| entry | service | kind | confidence |
| --- | --- | --- | --- |
| `entry:gateway:http:GET:/orders/:param/shipment` | gateway | http | static |

</details>

## Changed flows

<details open><summary><code>POST /orders</code> (gateway) — 2 steps added, 2 changed; crosses gateway → orders → billing</summary>

```mermaid
sequenceDiagram
  autonumber
  actor n_caller as client
  box rgba(128,128,128,0.08) gateway
    participant n_gateway_GatewayController as GatewayController
    participant n_gateway_OrdersClient as OrdersClient
  end
  box rgba(128,128,128,0.08) orders
    participant n_orders_OrdersController as OrdersController
    participant n_orders_OrdersService as OrdersService
  end
  participant n_channel_order_created as order.created (channel)
  box rgba(128,128,128,0.08) billing
    participant n_billing_InvoicesConsumer as InvoicesConsumer
    participant n_billing_GiftWrapConsumer as GiftWrapConsumer
  end
  participant n_channel_order_gift_wrapped as order.gift-wrapped (channel)
  n_caller->>n_gateway_GatewayController: POST /orders
  n_gateway_GatewayController->>n_gateway_OrdersClient: OrdersClient.create
  rect rgba(210,153,34,0.18)
    n_gateway_OrdersClient->>n_orders_OrdersController: ~ POST /orders
    Note over n_gateway_OrdersClient,n_orders_OrdersController: body: +channel (required)
    n_orders_OrdersController->>n_orders_OrdersService: ~ OrdersService.create
    Note over n_orders_OrdersController,n_orders_OrdersService: body: +channel (required)
  end
  Note over n_caller,n_channel_order_gift_wrapped: 2 unchanged steps
  rect rgba(46,160,67,0.18)
    n_orders_OrdersService-)n_channel_order_gift_wrapped: + order.gift-wrapped
    n_channel_order_gift_wrapped-)n_billing_GiftWrapConsumer: + order.gift-wrapped
  end
```

```diff
  client → GatewayController POST /orders  · gateway/src/orders/gateway.controller.ts:11
  GatewayController → OrdersClient OrdersClient.create  · gateway/src/orders/gateway.controller.ts:13
~ OrdersClient → OrdersController POST /orders (body: +channel (required))  · gateway/src/clients/orders.client.ts:21
~ OrdersController → OrdersService OrdersService.create (body: +channel (required))  · orders/src/orders/orders.controller.ts:25
  … 2 unchanged steps
+ OrdersService → order.gift-wrapped (channel) order.gift-wrapped  · orders/src/orders/orders.service.ts:23
+ order.gift-wrapped (channel) → GiftWrapConsumer order.gift-wrapped  · billing/src/invoices/gift-wrap.consumer.ts:15
```

</details>

… 5 more changed flows: `GET /orders/:param/shipment`, `POST /orders`, `event order.gift-wrapped`, `GET /shipments/:param`, `GET /shipments/:param/status`; every flow is in <scratch>/project/.flowatlas/diff.json

Ways in whose steps did not change: `event order.created` (billing)

## Docs this branch makes stale

- `docs/flows.md:9` — flow `POST /orders` (sequence): **changed**
  - `+ orders → order.gift-wrapped (channel) order.gift-wrapped`
  - `+ order.gift-wrapped (channel) → billing order.gift-wrapped`
- `docs/flows.md:33` — flow `GET /shipments/:id` (steps): **gone**
  - nearest: `entry:orders:http:GET:/shipments/:param/status`, `entry:orders:http:GET:/orders/:param`

Run `flowatlas build --config <scratch>/project/flowatlas.config.json && flowatlas docs --write --config <scratch>/project/flowatlas.config.json` on this branch to regenerate them.

## Contract changes

1 new, 0 fixed, 0 already there, 2 excused

### New

| severity | kind | between | direction | field | what |
| --- | --- | --- | --- | --- | --- |
| error | missing_required | gateway → orders | request | channel | receiver orders requires `channel: string`; sender gateway does not send it |

### Excused

`@ContractIgnore` or `contracts.ignoreEdges` says this drift is deliberate. Never counted, never hidden.

| kind | between | field | by |
| --- | --- | --- | --- |
| extra_field | orders → billing | customerId | `billing#src/invoices/invoices.consumer.ts:InvoicesConsumer.onOrderCreated` |
| missing_required | orders → billing | customerRef | `billing#src/invoices/invoices.consumer.ts:InvoicesConsumer.onOrderCreated` |

## API changes

Fields of bodies, answers and events compared: 2 breaking, 0 to check. `flowatlas diff 'HEAD~1' --spec --config <scratch>/project/flowatlas.config.json` lists each.

## Rules

1 new, 0 fixed, 0 already there, 0 excused

### New

| rule | severity | what crossed | where | confidence |
| --- | --- | --- | --- | --- |
| `billing-stays-out-of-gift-wrapping` | error | billing GiftWrapConsumer.onGiftWrapped consumes channel order.gift-wrapped | `billing src/invoices/gift-wrap.consumer.ts:15` | static |

- `billing-stays-out-of-gift-wrapping`: gift wrapping is fulfilment, which orders does

## Calls that stopped joining

| caller | joined | what happened |
| --- | --- | --- |
| `http_out:gateway#src/clients/orders.client.ts:26:12` | `entry:orders:http:GET:/shipments/:param` | its target is gone; now `target-route-not-found` |

## Gaps and findings

2 new, 0 gone

| kind | reason | where | in |
| --- | --- | --- | --- |
| gap | `target-route-not-found` | `gateway src/clients/orders.client.ts:26` | `http_out:gateway#src/clients/orders.client.ts:26:12` |
| gap | `call-dynamic-receiver` | `orders src/shipments/shipments.service.ts:21` | `orders#src/shipments/shipments.service.ts:ShipmentsService.track` |

## Types

| type | what changed |
| --- | --- |
| `type:orders#CreateOrderDto` | head declares `channel` as `string` and requires it; base did not send it |

Added: `type:billing#GiftWrappedEvent`, `type:orders#OrderGiftWrappedEvent`

## Graph

|  | added | removed | changed | moved |
| --- | --- | --- | --- | --- |
| nodes | 7 | 2 | 3 | 12 |
| edges | 6 | 3 | 1 | — |
| types | 2 | 0 | 1 | — |

---

unresolved: 8 rows over 8 sites in head (+2 rows, +2 sites against base)

base <ms> · head <ms> · diff <ms> · <ms> total

