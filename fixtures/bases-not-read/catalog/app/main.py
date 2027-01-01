import uvicorn
from fastapi import FastAPI

from .scores import checked, retrained, scores_of

app = FastAPI()


@app.get("/items")
def read_items():
    return scores_of([], "a")


@app.get("/search")
def search(address: str):
    return retrained(address)


@app.get("/api/health")
def health(address: str):
    return checked(address)


uvicorn.run(app, port=8000)
