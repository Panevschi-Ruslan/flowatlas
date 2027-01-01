from typing import Generic, TypeVar

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI()
T = TypeVar("T")


class Wanted(BaseModel):
    name: str
    count: int


class Failed(BaseModel):
    name: str
    error: str


class Page(BaseModel, Generic[T]):
    items: list[T]


@app.post("/things/plain")
def plain(body: Wanted) -> None: ...


@app.post("/things/named")
def named(body: Wanted) -> None: ...


@app.post("/things/box-good")
def box_good(body: Wanted) -> None: ...


@app.post("/things/box-bad")
def box_bad(body: Wanted) -> None: ...


@app.post("/things/error")
def error(body: Failed) -> None: ...


@app.post("/things/url")
def url(body: Failed) -> None: ...


@app.get("/things/page-good")
def page_good() -> Page[Wanted]: ...


@app.get("/things/page-bad")
def page_bad() -> Page[Wanted]: ...
