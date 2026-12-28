# python-setup fixture

One project of four directories: a React shop, two FastAPI services and one
Flask service. The configuration is there for the snapshots; `init` writes the
same three services without it.

Never executed, and no Python need be installed to read it.

## What it is for

P437. Which directory is a service is read off its manifest:

| Directory | Manifest | What `init` and `link` make of it |
|---|---|---|
| `shop-web` | `package.json` | `react` |
| `catalog` | `pyproject.toml` | `fastapi` |
| `stock` | `requirements.txt`, which takes in `requirements/base.txt` | `fastapi`; the framework is named in the second file only |
| `reports` | `requirements.txt` | nothing: Flask is not read. It is named, with how to join it by its OpenAPI document |

## Where a function ends

`catalog/app/exports.py` holds functions whose end no count of braces finds: a
signature over several lines, a dict and a text with its lines at the margin, a
comment at the margin inside a function, a function in a function, decorators
over several lines, and a last function with no newline after it.

## A check that is only probable

`require_token` turns away whoever sends no token, on every path: a guard.
`maybe_token` lets some of them by, so it is a guard only probably, and every
answer that lists it says so.
