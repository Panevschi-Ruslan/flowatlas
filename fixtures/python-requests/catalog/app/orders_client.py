import httpx
from pydantic import BaseModel

from .config import get_settings


class Line(BaseModel):
    sku: str
    qty: int


class NewOrder(BaseModel):
    sku: str
    qty: int = 1


class OrdersClient:
    """Every request goes through `_request`, so each is read where that is called."""

    def __init__(self, base_url: str) -> None:
        self._client = httpx.AsyncClient(base_url=base_url)

    async def _request(self, method: str, path: str, **options):
        response = await self._client.request(method, path, **options)
        response.raise_for_status()
        return response

    async def cancel(self, order_id: int) -> None:
        await self._request("DELETE", f"/orders/{order_id}")

    async def all(self):
        return await self._request("GET", "/orders")


async def lines_of(order_id: int) -> list[Line]:
    settings = get_settings()
    async with httpx.AsyncClient(base_url=settings.orders_url) as client:
        response = await client.get(f"/orders/{order_id}/lines")
        return [Line(**each) for each in response.json()]


async def place(order: NewOrder, note: dict) -> None:
    async with httpx.AsyncClient(base_url=get_settings().orders_url) as client:
        await client.post("/orders", json={"sku": order.sku, **note})


def orders_client() -> OrdersClient:
    return OrdersClient(get_settings().orders_url)
