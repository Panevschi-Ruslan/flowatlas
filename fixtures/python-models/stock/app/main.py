"""What Pydantic 1 does in another way than 2, and what it only writes in another way."""

from datetime import timedelta
from decimal import Decimal
from typing import Generic, List, Optional, TypeVar

from fastapi import FastAPI
from pydantic import BaseModel, Extra, Field, validator
from pydantic.generics import GenericModel
from pydantic.utils import to_camel, to_lower_camel

app = FastAPI(title="Stock")

T = TypeVar("T")


class Remark(BaseModel):
    text: Optional[str]


class NeededRemark(BaseModel):
    text: Optional[str] = ...


class Either(BaseModel):
    unit_price: int = Field(..., alias="unitPrice")

    class Config:
        allow_population_by_field_name = True


class Pascal(BaseModel):
    unit_price: int
    sold_out: bool

    class Config:
        alias_generator = to_camel


class Camel(BaseModel):
    unit_price: int
    sold_out: bool

    class Config:
        alias_generator = to_lower_camel


class Offer(BaseModel):
    amount: Decimal
    lasts: timedelta


class Store(BaseModel):
    name: str


class Prepared(BaseModel):
    stock: int

    @validator("stock", pre=True)
    def from_words(cls, value):
        return {"one": 1}.get(value, value)


class Strict(BaseModel):
    sku: str

    class Config:
        extra = Extra.forbid


class Page(GenericModel, Generic[T]):
    items: List[T]


@app.post("/nullable", response_model=Remark)
def nullable(remark: Remark): ...


@app.post("/needed", response_model=NeededRemark)
def needed(remark: NeededRemark): ...


@app.post("/either")
def either(body: Either): ...


@app.post("/pascal", response_model=Pascal)
def pascal(body: Pascal): ...


@app.post("/camel", response_model=Camel)
def camel(body: Camel): ...


@app.get("/offer", response_model=Offer)
def offer(): ...


@app.post("/text")
def text(store: Store): ...


@app.post("/prepared", response_model=Prepared)
def prepared(body: Prepared): ...


@app.post("/closed")
def closed(product: Strict): ...


@app.get("/generic", response_model=Page[Store])
def generic(): ...
