"""Which fields a request has to have, and what else it may have."""

from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter()


class Product(BaseModel):
    sku: str
    stock: int = 1
    tags: list[str] = Field(default_factory=list)


class Remark(BaseModel):
    text: Optional[str]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sku: str


@router.post("/default")
def with_default(product: Product) -> Product: ...


@router.post("/nullable")
def nullable(remark: Remark) -> Remark: ...


@router.post("/closed")
def closed(product: Strict) -> None: ...
