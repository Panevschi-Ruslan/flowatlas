"""What a route answers with, by what it is registered with."""

from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .needs import Product, Remark

router = APIRouter()


class Sparse(BaseModel):
    sku: str
    note: str | None = None
    stock: int = Field(default=1, alias="inStock")


@router.get("/model", response_model=Product)
def model() -> Remark: ...


@router.get("/no-model", response_model=None)
def no_model() -> Product: ...


@router.get("/response")
def response() -> Response: ...


@router.get("/made", response_model=Product)
def made():
    return JSONResponse({"sku": "a"})


@router.get("/unset", response_model_exclude_unset=True)
def unset() -> Sparse: ...


@router.get("/without-none", response_model_exclude_none=True)
def without_none() -> Sparse: ...


@router.get("/without", response_model_exclude={"note"})
def without() -> Sparse: ...


@router.get("/only", response_model_include={"sku"})
def only() -> Sparse: ...
