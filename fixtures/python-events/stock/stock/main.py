from fastapi import FastAPI

from stock.audit import tell_tenant
from stock.shelves import refill
from stock.tasks import cleanup

app = FastAPI()


@app.post("/shelves/{sku}")
async def fill(sku: str) -> None:
    await refill(sku)


@app.post("/tenants/{tenant}")
async def tell(tenant: str) -> None:
    await tell_tenant(tenant)


@app.delete("/shelves")
async def clear() -> None:
    cleanup.delay()
