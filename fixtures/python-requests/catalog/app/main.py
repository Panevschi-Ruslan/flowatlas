from fastapi import Depends, FastAPI

from .orders_client import NewOrder, OrdersClient, lines_of, orders_client, place
from .pricing import announce, discounts, price_of, rate, rules

app = FastAPI()


@app.get("/items/{sku}")
def read_item(sku: str):
    return {"sku": sku, "price": price_of(sku), "rate": rate("EUR"), "rules": rules(), "discounts": discounts()}


@app.get("/orders/{order_id}/lines")
async def read_lines(order_id: int):
    return await lines_of(order_id)


@app.post("/orders")
async def order(new: NewOrder):
    await place(new, {"from": "catalog"})


@app.delete("/orders/{order_id}")
async def cancel(order_id: int, client: OrdersClient = Depends(orders_client)):
    await client.all()
    await client.cancel(order_id)


@app.post("/hooks")
def hooks(hook):
    announce(hook)
