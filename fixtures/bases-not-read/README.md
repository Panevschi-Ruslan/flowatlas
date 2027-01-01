# bases-not-read fixture

Two services that ask others at addresses nobody can read in the code, and at addresses whose path a request replaces.

Never executed, and no Python need be installed to read it.

## What it is for

**R245: the path is written and the address is not.** The method and the path are kept, and the row names who may be asked:

| Asked in | Request | Lands on | How |
|---|---|---|---|
| `shop` `scoreOf` | `POST /predict` | `scoring` | `baseUrlAt` in the configuration says whose address `url` of that file is: `marker` |
| `catalog` `scores_of` | `POST /predict` | `scoring` | the same, in Python |
| `shop` `modelsOf` | `GET /models` | nothing | one service answers it: named in the row, never an edge |
| `catalog` `checked` | `GET /health` | nothing | two do: both named |
| `catalog` `retrained` | `POST /train` | nothing | none does |

**R248: a path that begins with a slash replaces the path of its base.** `CATALOG_URL` is `http://localhost:8000/api`:

| Asked in | Written | Asks for |
|---|---|---|
| `itemsOf` | `new URL('/items', base)` | `/items` |
| `searchOf` | `new URL('search', base)` | `/search`: what follows the last slash of the base is replaced |
| `healthOf` | `` `${base}/health` `` | `/api/health` |
