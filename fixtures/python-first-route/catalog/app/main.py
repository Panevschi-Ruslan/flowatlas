"""The catalogue's own routes, each written on the application it creates."""
from fastapi import APIRouter, FastAPI as Web

from .settings import path_of

# The prefix a proxy strips again: no address here carries it.
app = Web(title="catalog", root_path="/proxied")

ITEMS = "/items"

router = APIRouter()


@app.get("/items/{item_id}")
async def read_item(item_id: int):
    return {"id": item_id}


# NOTE: the shop sends the title alone.
@app.post(ITEMS, status_code=201)
def add_item(item: dict) -> dict:
    return item


@app.get("/files/{name:path}")
async def read_file(name: str):
    return name


@app.api_route("/stock/{item_id:int}/", methods=["GET", "PUT"])
def stock(item_id: int):
    return {"id": item_id}


# Decided when the program runs: a row, and no way in.
@app.get(path_of("reports"))
def reports():
    return []


# On a router, which the application includes below.
@router.get("/orders")
def orders():
    return []


app.include_router(router)


class FastAPI:
    """Called what the framework's class is called, and nothing to do with it."""

    def get(self, path):
        return lambda function: function


local = FastAPI()


@local.get("/not-a-route")
def not_a_route():
    return None
