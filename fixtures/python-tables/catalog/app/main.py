from typing import Annotated

from fastapi import Depends, FastAPI

from app import products, reports
from app.db import OldSessionDep, SessionDep
from app.models import StockIn
from app.orders import OrderRepository

app = FastAPI()

Orders = Annotated[OrderRepository, Depends()]


@app.get("/orders/{order_id}")
async def get_order(order_id: int, orders: Orders):
    return await orders.find(order_id)


@app.post("/orders", status_code=201)
async def place_order(orders: Orders, note: str = ""):
    return await orders.place(note)


@app.delete("/orders/{order_id}", status_code=204)
async def cancel_order(order_id: int, orders: Orders):
    await orders.cancel(order_id)


@app.patch("/orders/{order_id}")
async def rename_order(order_id: int, note: str, orders: Orders):
    await orders.rename(order_id, note)


@app.post("/orders/{order_id}/items")
async def copy_items(order_id: int, orders: Orders):
    await orders.copy_items(order_id)


@app.get("/labels/{text}/orders")
async def orders_by_label(text: str, orders: Orders):
    return await orders.by_label(text)


@app.get("/paid")
async def paid_orders(orders: Orders, items: bool = False):
    return {"orders": await orders.paid(items), "empty": await orders.count_empty(), "refunds": await orders.refunds()}


@app.get("/reports/totals")
async def get_totals(session: SessionDep):
    return await reports.totals(session)


@app.get("/reports/{table}")
async def get_rows(table: str, session: SessionDep):
    return await reports.rows_of(session, table)


@app.get("/products/{product_id}")
def get_product(product_id: int, db: OldSessionDep):
    return products.product_of(db, product_id)


@app.get("/products")
def get_products(db: OldSessionDep, text: str | None = None):
    return products.search(db, text)


@app.put("/products/{product_id}")
def put_product(product_id: int, title: str, amount: int, db: OldSessionDep):
    products.rename(db, product_id, title)
    products.set_price(db, product_id, amount)


@app.delete("/products/{product_id}")
def delete_product(product_id: int, db: OldSessionDep):
    products.remove(db, product_id)


@app.post("/stock")
def post_stock(body: StockIn):
    return products.fill(body)


@app.get("/stock")
def get_stock():
    return products.in_stock()
