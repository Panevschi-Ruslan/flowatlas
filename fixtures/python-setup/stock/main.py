"""How many of each item there are."""
from fastapi import FastAPI

app = FastAPI()


@app.get("/levels/{item_id}")
def read_level(item_id: int):
    return {"id": item_id, "level": 3}
