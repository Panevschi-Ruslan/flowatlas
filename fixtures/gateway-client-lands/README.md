# gateway-client-lands fixture

A search row for a gateway's client class says where its requests land (P423), so "which service answers the
requests this class sends" is one call. Three Nest repositories and one configuration, so `flowatlas build` joins
them.

Type-checked, never executed:

```
./node_modules/.bin/tsc -p fixtures/gateway-client-lands/gateway/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/gateway-client-lands/shipping/tsconfig.json --noEmit
./node_modules/.bin/tsc -p fixtures/gateway-client-lands/orders/tsconfig.json --noEmit
```

## The services

- `shipping` serves `GET /slots`, `GET /slots/:id` and `DELETE /slots/:id`; `orders` serves `POST /orders` and
  `GET /orders/:id`. Each is reached through its `baseUrlEnv`.
- `gateway` has two clients, each an injectable class sending requests through `HttpService`:
  `ShippingClient`, whose three methods all land on `shipping`, and `FulfilmentClient`, whose `place` and `order`
  land on `orders`, `slots` on `shipping`, and `notifyCourier` on `${COURIER_URL}/messages`, an address no
  service of the project serves. `DeliveryController` hands each of its routes on to a client and sends no
  request itself. Nothing in the project calls the gateway, so its routes are judged `dead`.

## What the answers say

- `search({query: "ShippingClient"})`: the class's row says `lands: ["shipping"]`, and `next` names
  `find_symbol` on the class, which says each method's route and the code handling it there; not `impact` or
  `describe_for_prompt`, which add nothing to the question.
- `search({query: "FulfilmentClient"})`: `lands: ["orders", "shipping", "1 request joined to no route"]`, the
  service with most routes first, and the unjoined request counted, never left out.
- `search({query: "fulfilment place"})`, found by words: the method's row says `lands: ["POST /orders (orders)"]`;
  `notifyCourier`'s says the address as read, `(joined to no route)`.
- `find_symbol`: the class's row says `lands` the same; its methods' rows say `requests`, as before, and no
  `lands` beside them.
- `DeliveryController`'s row says no `lands`: a call into a class it injects is that class's request.
