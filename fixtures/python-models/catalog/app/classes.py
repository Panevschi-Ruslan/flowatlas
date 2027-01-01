"""The classes that are models, beside a plain `BaseModel`."""

from dataclasses import dataclass
from typing import ClassVar, Generic, TypeVar

from fastapi import APIRouter
from pydantic import BaseModel, PrivateAttr, RootModel, computed_field
from sqlmodel import Field, SQLModel
from typing_extensions import NotRequired, TypedDict

from . import needs

router = APIRouter()

T = TypeVar("T")


class Base(BaseModel):
    limit: ClassVar[int] = 10
    _seen: int = PrivateAttr(0)

    id: int
    name: str


class Child(Base):
    name: int
    colour: str


class Total(BaseModel):
    stock: int

    @computed_field
    @property
    def doubled(self) -> int:
        return self.stock * 2


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int


class Products(RootModel[list[needs.Product]]):
    pass


@dataclass
class Point:
    x: int
    y: int = 0


class Options(TypedDict):
    size: int
    colour: NotRequired[str]


class Shelf(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    name: str


class Product(BaseModel):
    """The second class of this name in the service."""

    title: str


@router.post("/inherited")
def inherited(child: Child) -> Child: ...


@router.post("/computed")
def computed(total: Total) -> Total: ...


@router.get("/generic")
def generic() -> Page[needs.Product]: ...


@router.post("/root")
def root(products: Products) -> Products: ...


@router.post("/dataclass")
def as_dataclass(point: Point) -> Point: ...


@router.post("/typed-dict")
def as_typed_dict(options: Options) -> Options: ...


@router.post("/table")
def table(shelf: Shelf) -> Shelf: ...


@router.post("/namesake")
def namesake(product: Product) -> Product: ...
