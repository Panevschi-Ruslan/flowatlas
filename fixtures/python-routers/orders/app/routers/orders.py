from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends

from ..deps import CurrentUser, Page
from ..services.notices import Notifier, send_receipt
from ..services.orders import OrderService
from . import lines

router = APIRouter(prefix="/orders", tags=["orders"])
router.include_router(lines.router, prefix="/{order_id}")

Orders = Annotated[OrderService, Depends()]


# Open on purpose: a dependency that pages is not a guard.
@router.get("")
def list_orders(page: Page, orders: Orders):
    return orders.list(page)


@router.get("/{order_id}")
def read_order(order_id: int, user: CurrentUser, orders: Orders):
    return orders.find(order_id)


@router.post("", status_code=201)
def place_order(item: dict, user: CurrentUser, orders: Orders, tasks: BackgroundTasks, notifier: Annotated[Notifier, Depends()]):
    order = orders.place(item)
    # Handed over, and called once the request was answered.
    tasks.add_task(send_receipt, order)
    notifier.notify(order)
    return order
