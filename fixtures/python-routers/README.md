# python-routers fixture

A React shop and a FastAPI service laid out over several files: the application
is made by a function, and every route is on a router of another module.

Never executed, and no Python need be installed to read it.

## What it is for

P436. Every route has the address it answers on, with each prefix on the way:

| Request | Handler | How the address comes about |
|---|---|---|
| `GET /api/orders/${id}` | `read_order` | `/api` where the router is included, `/orders` on the router |
| `POST /api/orders` | `place_order` | the same, with an empty path |
| `GET /api/orders/${id}/lines` | `read_lines` | a router inside that router, under `/{order_id}` |
| `GET /v2/items` | `list_items` | one router included under `/v1` and `/v2`: two ways in, one handler |
| `GET /drafts` | nothing | nobody includes the router, and the link report says so |

`admin` and `stock` are included in a loop over a tuple, and `orders` by the
name `routers/__init__.py` gives it.

From a route the graph goes on: through `Depends()` to `OrderService.__init__`,
through the methods of the service to its store, and to `send_receipt`, which is
handed to `add_task`.

## What is in front of a route

- `CurrentUser` is an alias for `Annotated[str, Depends(get_current_user)]`,
  which raises 401: a guard. So is `require_admin`, in the list of a router.
- `Page` is written the same way and refuses nobody: it is called, and it is no
  guard. `GET /api/orders` has none.
- `MaybeUser` catches that 401 and goes on without a user: no guard either.
- The CORS middleware of the application is in front of all of them.

## What is not drawn, and says so

- `reports` is included under a prefix a call returns: a row that names its
  route.
- `drafts` is included by nothing: one row for the router.
- `/v2` is the default of a setting, and `.env.example` has `/v3`: the way in is
  drawn as a best guess, and a row says both. `flowatlas explain` lists it.
- `/stock/changes` is a socket.
- `Channel.send` is abstract with two classes that have it, so which one runs is
  a row. `Receipts.write` has one, and the call is drawn to it, not certain.
