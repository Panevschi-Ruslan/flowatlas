from fastapi import APIRouter, Depends

from ..deps import require_admin
from ..services.orders import OrderService

router = APIRouter(prefix="/admin", dependencies=[Depends(require_admin)])


@router.delete("/orders/{order_id}")
def remove_order(order_id: int, orders: OrderService = Depends(OrderService)):
    orders.remove(order_id)
