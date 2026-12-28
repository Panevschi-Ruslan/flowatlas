"""What of a function's parameters is the body of a request."""

from typing import Annotated

from fastapi import APIRouter, Body, Form, Query

from .needs import Product, Remark

router = APIRouter()


@router.post("/two")
def two(product: Product, remark: Remark) -> None: ...


@router.post("/embedded")
def embedded(product: Annotated[Product, Body(embed=True)]) -> None: ...


@router.post("/beside/{shelf_id}")
def beside(shelf_id: int, product: Product, q: str = Query(""), page: int = 1) -> None: ...


@router.post("/form")
def form(name: Annotated[str, Form()]) -> None: ...
