# python-first-route fixture

A React shop and a FastAPI catalogue: the first service here that is not
written in TypeScript, read into the same graph and joined to by the same
linker.

Never executed, and no Python need be installed to read it.

## What it is for

P435. `web` asks the catalogue for four addresses, and `catalog/app/main.py`
answers three of them:

| Request | Handler |
|---|---|
| `GET /items/${id}` | `read_item`, whose path is `/items/{item_id}` |
| `POST /items` | `add_item`, whose path is a name the module gives one string |
| `GET /files/a/b.txt` | `read_file`, whose `{name:path}` takes both segments |
| `GET /missing` | nothing, and the link report says so |

The application is made by `FastAPI` imported under another name, so it is
found by what the import says and not by how the call is spelled. The other way
round, the class the module itself calls `FastAPI` makes no application, and
`/not-a-route` is not one. `root_path` is a prefix a proxy strips again and is
in no address.

`stock` is one function with two methods, so two ways in. `orders` is on an
`APIRouter` of the same module that the application includes (P436).

## What is not drawn, and says so

- `reports`: the path is what a call returns, so it is known only when the
  program runs.
- One statement of `app/broken.py` cannot be parsed. The routes above and below
  it are in the graph, and the file's row says how many statements are not.

## What is not looked at

`tests/test_main.py` and everything under `venv/` are left out, each holding a
route that would be in the graph if it were read.
