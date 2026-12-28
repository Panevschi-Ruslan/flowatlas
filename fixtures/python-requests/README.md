# python-requests fixture

An Express service and two FastAPI services that ask each other: Python asks TypeScript, TypeScript asks Python, and Python asks Python.

Never executed, and no Python need be installed to read it.

## What it is for

P439. Each request is an edge, an outside service or a row:

| Asked in | Request | Lands on | How the address comes about |
|---|---|---|---|
| `catalog` `lines_of` | `GET /orders/{id}/lines` | `orders` | `base_url` is a field of a settings class: `SHOP_ORDERS_URL`, given in `compose.yaml` |
| `catalog` `place` | `POST /orders` | `orders` | the same; its body has fields nobody can name (`**note`) |
| `catalog` `OrdersClient.cancel`, `.all` | `DELETE /orders/{id}`, `GET /orders` | `orders` | through `_request(method, path)`, read where it is called: a best guess |
| `catalog` `price_of` | `GET /prices/{sku}` | `pricing` | `os.getenv("PRICING_URL")`, given in `catalog/.env.example`, on the port `pricing` is started on |
| `catalog` `rules` | `GET /rules` | `pricing` | `urljoin` with a path that begins with a slash: it takes the place of `/api/` |
| `catalog` `discounts` | `GET /api/discounts` | `pricing` | `urljoin` with one that does not |
| `catalog` `rate` | `GET /v1/rates/{currency}` | `rates.example.com` | an outside service |
| `catalog` `announce` | `POST` | nothing | whoever subscribed said where: a row |
| `orders` `itemOf` | `GET /items/{sku}` | `catalog` | the name and the port of the compose file |

`GET /orders/:id/lines` is asked for by `catalog` alone. `who_calls` names the
Python function, and `dead` does not offer the route.

## Where the Python services listen

Neither names its port in the code. `catalog` listens on 80 by the `CMD` of its
Dockerfile, `pricing` on 8001 by the `command:` the compose file gives it, so
`http://localhost:8001` is `pricing`.
