"""The catalogue: its routes, and what stands in front of them."""
from fastapi import Depends, FastAPI

from .access import maybe_token, require_token
from .exports import Shelf, last_of, prices

app = FastAPI(title="catalog")


@app.get("/items/{item_id}")
def read_item(item_id: int):
    return Shelf().find(item_id)


@app.get("/exports/prices", dependencies=[Depends(require_token)])
def read_prices():
    return prices([last_of(["chair"])], currency="EUR")


@app.delete("/items/{item_id}", dependencies=[Depends(maybe_token)])
def remove_item(item_id: int):
    return Shelf().remove(item_id)
