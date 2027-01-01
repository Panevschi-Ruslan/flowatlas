"""A model for each kind of value."""

from collections.abc import Sequence
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Any, Literal, Union
from uuid import UUID

import numpy as np
from fastapi import APIRouter
from pydantic import AnyUrl, BaseModel, BeforeValidator, ConfigDict, EmailStr, Field, conint, constr, field_serializer, field_validator

router = APIRouter()


class Text(BaseModel):
    id: UUID
    contact: EmailStr
    page: AnyUrl
    code: constr(min_length=2)
    raw: bytes


class Number(BaseModel):
    stock: int
    weight: float
    rank: conint(gt=0)


class Exact(BaseModel):
    model_config = ConfigDict(strict=True)

    stock: int


class Switch(BaseModel):
    on_sale: bool


class Moment(BaseModel):
    made_at: datetime
    sold_on: date


class Span(BaseModel):
    opens: time
    lasts: timedelta


class Price(BaseModel):
    amount: Decimal


class Many(BaseModel):
    tags: list[str]
    colours: set[str]
    sizes: tuple[int, ...]
    ranks: Sequence[int]


class Counts(BaseModel):
    by_store: dict[str, int]


class Colour(StrEnum):
    RED = "red"
    BLUE = "blue"


class Choice(BaseModel):
    size: Literal["s", "m"]
    colour: Colour


class Union_(BaseModel):
    parent: Union[int, None]
    title: str | None
    stock: Annotated[int, Field(gt=0)]


class Open(BaseModel):
    extra: Any
    thing: object
    vector: np.ndarray


class Prepared(BaseModel):
    stock: int
    rank: Annotated[int, BeforeValidator(int)]

    @field_validator("stock", mode="before")
    @classmethod
    def from_words(cls, value):
        return {"one": 1}.get(value, value)


class Written(BaseModel):
    made_at: datetime
    rank: int

    @field_serializer("made_at")
    def as_seconds(self, value: datetime) -> int:
        return int(value.timestamp())

    @field_serializer("rank")
    def as_it_likes(self, value):
        return value


@router.post("/text")
def text(body: Text) -> Text: ...


@router.post("/number")
def number(body: Number) -> Number: ...


@router.post("/exact")
def exact(body: Exact) -> None: ...


@router.post("/switch")
def switch(body: Switch) -> Switch: ...


@router.post("/moment")
def moment(body: Moment) -> Moment: ...


@router.post("/span")
def span(body: Span) -> Span: ...


@router.post("/price")
def price(body: Price) -> Price: ...


@router.post("/many")
def many(body: Many) -> Many: ...


@router.post("/counts")
def counts(body: Counts) -> Counts: ...


@router.post("/choice")
def choice(body: Choice) -> Choice: ...


@router.post("/union")
def union(body: Union_) -> Union_: ...


@router.post("/open")
def open_(body: Open) -> Open: ...


@router.post("/prepared")
def prepared(body: Prepared) -> Prepared: ...


@router.get("/written")
def written() -> Written: ...
